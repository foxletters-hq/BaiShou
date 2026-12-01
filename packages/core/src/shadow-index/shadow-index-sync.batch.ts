import {
  ShadowIndexRepository,
  UpsertShadowIndexPayload,
  normalizeShadowFilePath
} from '@baishou/database'
import {
  buildDiaryEmbeddingSourceId,
  DiaryMeta,
  logger,
  normalizeDiaryPreviewMarkdown,
  normalizeMoodId,
  normalizeWeatherId,
  parseDateStr,
  truncateTextSafe
} from '@baishou/shared'
import type { IFileSystem } from '../fs/file-system.types'
import { md5Hex } from '../fs/md5'
import * as path from '../fs/path.util'
import {
  buildCanonicalJournalFilePath,
  isJournalPathUnderSkippedDir,
  resolveJournalFilePath
} from '../journal/journal-files.util'
import {
  IEmbeddingCallback,
  JournalSyncEvent,
  JournalSyncResult,
  ParsedJournal
} from './shadow-index-sync.types'
import { parseJournalMarkdown } from './shadow-index-sync.utils'

export type PreloadedJournalFile = {
  filePath: string
  rawContent: string
}

export async function deleteShadowIdsPreferBatch(
  shadowRepo: ShadowIndexRepository,
  ids: number[]
): Promise<void> {
  if (ids.length === 0) return
  if (typeof shadowRepo.deleteByIds === 'function') {
    await shadowRepo.deleteByIds(ids)
    return
  }
  for (const id of ids) {
    await shadowRepo.deleteById(id)
  }
}

export async function updateShadowFileStatsPreferBatch(
  shadowRepo: ShadowIndexRepository,
  updates: Array<{
    dateStr: string
    fileMtimeMs: number | null
    fileSize: number | null
    filePath?: string
  }>
): Promise<void> {
  if (updates.length === 0) return
  if (typeof shadowRepo.batchUpdateFileStats === 'function') {
    try {
      await shadowRepo.batchUpdateFileStats(
        updates.map((u) => ({
          dateStr: u.dateStr,
          fileMtimeMs: u.fileMtimeMs,
          fileSize: u.fileSize,
          ...(u.filePath !== undefined ? { filePath: u.filePath } : {})
        }))
      )
      return
    } catch (e: any) {
      logger.warn(`[ShadowSync] 批量更新文件指纹失败，降级逐条更新:`, e?.message ?? e)
    }
  }
  for (const update of updates) {
    try {
      if (update.filePath !== undefined) {
        await shadowRepo.updateFileStat(
          update.dateStr,
          update.fileMtimeMs,
          update.fileSize,
          update.filePath
        )
      } else {
        await shadowRepo.updateFileStat(update.dateStr, update.fileMtimeMs, update.fileSize)
      }
    } catch (e: any) {
      logger.warn(`[ShadowSync] 更新文件指纹失败 (${update.dateStr}):`, e?.message ?? e)
    }
  }
}

export async function syncJournalsChunk(params: {
  chunk: string[]
  journalBase: string
  skipRag: boolean
  shadowRepo: ShadowIndexRepository
  fileSystem: IFileSystem
  embeddingCallback?: IEmbeddingCallback
  pendingReextractHook: ((filePath: string, contentHash: string) => void | Promise<void>) | null
  triggerEmbeddingAsync: (diary: ParsedJournal) => void
  pathsByDate?: ReadonlyMap<string, string>
  preloadedFilesByDate?: ReadonlyMap<string, PreloadedJournalFile>
}): Promise<{ chunkResults: JournalSyncResult[]; chunkEvents: JournalSyncEvent[] }> {
  const {
    chunk,
    journalBase,
    skipRag,
    shadowRepo,
    fileSystem,
    embeddingCallback,
    pendingReextractHook,
    triggerEmbeddingAsync,
    pathsByDate,
    preloadedFilesByDate
  } = params

  const chunkResults: JournalSyncResult[] = []
  const payloads: UpsertShadowIndexPayload[] = []
  const parsedDiaries: ParsedJournal[] = []
  const chunkEvents: JournalSyncEvent[] = []
  const idsToDelete: { id: number; dateStr: string }[] = []
  const fileStatUpdates: {
    dateStr: string
    fileMtimeMs: number | null
    fileSize: number | null
    filePath?: string
  }[] = []
  const existingFingerprints = await shadowRepo.getHashesByDates(chunk)

  await Promise.all(
    chunk.map(async (dateStr) => {
      const preloaded = preloadedFilesByDate?.get(dateStr)
      const filePath = preloaded?.filePath
        ? preloaded.filePath
        : await resolveJournalFilePath(fileSystem, journalBase, dateStr, pathsByDate?.get(dateStr))
      const dateKey = dateStr

      if (!filePath) {
        const existingRows = await shadowRepo.findByDatePrefix(dateStr)
        if (existingRows.length > 0) {
          for (const row of existingRows) {
            idsToDelete.push({ id: row.id, dateStr })
          }
          chunkResults.push({ meta: null, isChanged: true })
          chunkEvents.push({
            filePath: buildCanonicalJournalFilePath(journalBase, dateStr),
            result: { meta: null, isChanged: true }
          })
        } else {
          chunkResults.push({ meta: null, isChanged: false })
        }
        return
      }

      const relFilePath = normalizeShadowFilePath(
        path.relative(path.dirname(journalBase), filePath)
      )

      const fileStat = await fileSystem.stat(filePath)
      const fileMtimeMs =
        fileStat.mtimeMs != null && Number.isFinite(fileStat.mtimeMs)
          ? Math.round(fileStat.mtimeMs)
          : null
      const fileSize =
        fileStat.size != null && Number.isFinite(fileStat.size) ? Math.round(fileStat.size) : null
      const existing = existingFingerprints.get(dateKey) ?? null
      const existingPathNormalized =
        existing?.filePath != null ? normalizeShadowFilePath(existing.filePath) : null
      const pathNeedsUpdate =
        existingPathNormalized !== null && existingPathNormalized !== relFilePath

      const canSkipByStat =
        !preloaded &&
        existing != null &&
        existing.fileMtimeMs != null &&
        existing.fileSize != null &&
        fileMtimeMs != null &&
        fileSize != null &&
        existing.fileMtimeMs === fileMtimeMs &&
        existing.fileSize === fileSize

      if (canSkipByStat) {
        if (pathNeedsUpdate) {
          fileStatUpdates.push({ dateStr, fileMtimeMs, fileSize, filePath: relFilePath })
        }
        chunkResults.push({ meta: null, isChanged: false })
        return
      }

      const rawContent =
        preloaded !== undefined ? preloaded.rawContent : await fileSystem.readFile(filePath, 'utf8')
      const currentHash = md5Hex(rawContent)
      const existingHash = existing?.contentHash ?? null

      if (existingHash !== null && existingHash === currentHash) {
        if ((fileMtimeMs != null && fileSize != null) || pathNeedsUpdate) {
          fileStatUpdates.push({
            dateStr,
            fileMtimeMs,
            fileSize,
            ...(pathNeedsUpdate ? { filePath: relFilePath } : {})
          })
        }
        chunkResults.push({ meta: null, isChanged: false })
        return
      }

      const diary = parseJournalMarkdown(rawContent, dateStr)
      if (!diary) {
        chunkResults.push({ meta: null, isChanged: false })
        return
      }

      payloads.push({
        id: diary.id || undefined,
        filePath: relFilePath,
        date: diary.date,
        createdAt: diary.createdAt.toISOString(),
        updatedAt: diary.updatedAt.toISOString(),
        contentHash: currentHash,
        fileMtimeMs,
        fileSize,
        weather: diary.weather ? normalizeWeatherId(diary.weather) || null : null,
        mood: diary.mood ? normalizeMoodId(diary.mood) || null : null,
        location: diary.location ?? null,
        locationDetail: diary.locationDetail ?? null,
        isFavorite: diary.isFavorite,
        hasMedia: (diary.mediaPaths?.length ?? 0) > 0,
        rawContent: diary.content ?? '',
        tags: (diary.tags ?? []).join(','),
        tagColors:
          Object.keys(diary.tagColors ?? {}).length > 0 ? JSON.stringify(diary.tagColors) : null
      })
      parsedDiaries.push(diary)
    })
  )

  if (idsToDelete.length > 0) {
    await deleteShadowIdsPreferBatch(
      shadowRepo,
      idsToDelete.map((req) => req.id)
    )
    for (const req of idsToDelete) {
      logger.info(`[ShadowSync] 已批量清理孤立索引 ID=${req.id} (日期: ${req.dateStr})`)
      if (embeddingCallback) {
        try {
          await embeddingCallback.deleteEmbeddingsBySource(
            'diary',
            buildDiaryEmbeddingSourceId(shadowRepo.vaultId, req.id)
          )
        } catch {}
      }
    }
  }

  await updateShadowFileStatsPreferBatch(shadowRepo, fileStatUpdates)

  if (payloads.length > 0) {
    logger.info(`[ShadowSync] 批量写入影子索引：${payloads.length} 篇日记`)
    const rowIds = await shadowRepo.batchUpsert(payloads)

    for (let j = 0; j < payloads.length; j++) {
      const p = payloads[j]!
      const d = parsedDiaries[j]!
      const id = rowIds[j]!

      if (embeddingCallback) {
        if (!skipRag) {
          triggerEmbeddingAsync({ ...d, id })
        } else if (embeddingCallback.enqueueDiaryEmbed) {
          void embeddingCallback.enqueueDiaryEmbed({
            diaryId: id,
            contentHash: p.contentHash,
            date: d.date,
            vaultName: shadowRepo.vaultId
          })
        }
      }

      const meta: DiaryMeta = {
        id,
        date: parseDateStr(d.date),
        preview: normalizeDiaryPreviewMarkdown(truncateTextSafe(d.content ?? '', 500)),
        content: d.content ?? '',
        tags: d.tags ?? [],
        tagColors: d.tagColors ?? {},
        updatedAt: d.updatedAt,
        weather: d.weather || undefined,
        mood: d.mood || undefined,
        location: d.location || undefined,
        isFavorite: d.isFavorite || false
      }
      const res = { meta, isChanged: true }
      chunkResults.push(res)
      chunkEvents.push({ filePath: p.filePath, result: res })

      if (pendingReextractHook) {
        try {
          await pendingReextractHook(p.filePath, p.contentHash)
        } catch (e: any) {
          logger.warn(`[ShadowSync] pending-reextract hook failed for ${p.filePath}:`, e)
        }
      }
    }
  }

  return { chunkResults, chunkEvents }
}

export async function pruneOrphanShadowRecords(params: {
  journalsDir: string
  pathsByDate: ReadonlyMap<string, string>
  shadowRepo: ShadowIndexRepository
  embeddingCallback?: IEmbeddingCallback
}): Promise<void> {
  const { journalsDir, pathsByDate, shadowRepo, embeddingCallback } = params
  const validRelativePaths = new Set(
    [...pathsByDate.values()].map((absPath) =>
      normalizeShadowFilePath(path.relative(path.dirname(journalsDir), absPath))
    )
  )
  const allRecords = await shadowRepo.getAllRecords()
  const orphans: Array<{ id: number; filePath: string; reason: 'summary-path' | 'orphan-path' }> =
    []

  for (const record of allRecords) {
    const normalizedRecordPath = normalizeShadowFilePath(record.filePath)
    const underSkippedDir = isJournalPathUnderSkippedDir(record.filePath)
    const pathStillValid = validRelativePaths.has(normalizedRecordPath)
    if (!underSkippedDir && pathStillValid) continue
    orphans.push({
      id: record.id,
      filePath: record.filePath,
      reason: underSkippedDir ? 'summary-path' : 'orphan-path'
    })
  }

  if (orphans.length === 0) return

  await deleteShadowIdsPreferBatch(
    shadowRepo,
    orphans.map((o) => o.id)
  )

  for (const orphan of orphans) {
    if (embeddingCallback) {
      try {
        await embeddingCallback.deleteEmbeddingsBySource(
          'diary',
          buildDiaryEmbeddingSourceId(shadowRepo.vaultId, orphan.id)
        )
      } catch (e: any) {
        logger.warn(`[ShadowSync] 清理孤立 RAG 向量失败 (ID=${orphan.id}):`, e.message)
      }
    }
    logger.info(
      `[ShadowSync] 已清理索引 (${orphan.reason}): path=${orphan.filePath}, ID=${orphan.id}`
    )
  }
}
