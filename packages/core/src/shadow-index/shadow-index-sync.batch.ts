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
  resolveJournalFilePath,
  resolveShadowJournalAbsolutePath
} from '../journal/journal-files.util'
import {
  IEmbeddingCallback,
  JournalSyncEvent,
  JournalSyncResult,
  ParsedJournal
} from './shadow-index-sync.types'
import { parseJournalMarkdown } from './shadow-index-sync.utils'
import {
  deleteShadowIdsPreferBatch,
  pruneOrphanShadowRecords,
  stripTrailingSlashes,
  updateShadowFileStatsPreferBatch
} from './shadow-index-sync.orphan'

export { deleteShadowIdsPreferBatch, pruneOrphanShadowRecords, updateShadowFileStatsPreferBatch }

export type PreloadedJournalFile = {
  filePath: string
  rawContent: string
}

/** 批内文件读取并发上限，避免移动端 FUSE 与 Hermes 堆同时并发读入过多大文件 */
const JOURNAL_READ_CONCURRENCY = 4
/** 单篇日记物理文件读取上限（16MB），超出则跳过并记日志以防异常大文件/内嵌脏数据触发 OOM */
const MAX_SINGLE_JOURNAL_BYTES = 16 * 1024 * 1024
/** 单次 batchUpsert 前累计正文字符预算，达到阈值即提前落库释放引用并让出 GC */
const MAX_PENDING_RAW_CHARS = 1_500_000

function safeDateToIso(value: Date | undefined, fallbackIso: string): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString()
  }
  return fallbackIso
}

function yieldTick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

async function upsertPayloadsWithFallback(
  shadowRepo: ShadowIndexRepository,
  payloads: UpsertShadowIndexPayload[]
): Promise<Array<number | null>> {
  try {
    return await shadowRepo.batchUpsert(payloads)
  } catch (batchErr: unknown) {
    const batchMsg = batchErr instanceof Error ? batchErr.message : String(batchErr)
    logger.warn(
      `[ShadowSync] 批量写入影子索引失败 (${payloads.length} 篇)，降级逐条容错写入: ${batchMsg}`
    )
    const ids: Array<number | null> = []
    for (const payload of payloads) {
      try {
        const id = await shadowRepo.upsert(payload)
        ids.push(id)
      } catch (singleErr: unknown) {
        const singleMsg = singleErr instanceof Error ? singleErr.message : String(singleErr)
        logger.warn(
          `[ShadowSync] 单篇影子索引写入失败，已跳过 (date=${payload.date}, path=${payload.filePath}): ${singleMsg}`
        )
        ids.push(null)
      }
    }
    return ids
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
  omitResults?: boolean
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
    preloadedFilesByDate,
    omitResults = false
  } = params

  const cleanJournalBase = stripTrailingSlashes(journalBase)
  const journalParentDir = path.dirname(cleanJournalBase)
  const chunkResults: JournalSyncResult[] = []
  let payloads: UpsertShadowIndexPayload[] = []
  let parsedDiaries: ParsedJournal[] = []
  let pendingRawChars = 0
  const chunkEvents: JournalSyncEvent[] = []
  const idsToDelete: { id: number; dateStr: string }[] = []
  const fileStatUpdates: {
    dateStr: string
    fileMtimeMs: number | null
    fileSize: number | null
    filePath?: string
  }[] = []
  const existingFingerprints = await shadowRepo.getHashesByDates(chunk)
  let journalBaseExistsCached: boolean | null = null

  const ensureJournalBaseExists = async (): Promise<boolean> => {
    if (journalBaseExistsCached === null) {
      try {
        journalBaseExistsCached = await fileSystem.exists(cleanJournalBase)
      } catch {
        journalBaseExistsCached = false
      }
    }
    return journalBaseExistsCached
  }

  const flushPayloads = async (): Promise<void> => {
    if (payloads.length === 0) return
    const batchPayloads = payloads
    const batchDiaries = parsedDiaries
    payloads = []
    parsedDiaries = []
    pendingRawChars = 0

    logger.info(`[ShadowSync] 批量写入影子索引：${batchPayloads.length} 篇日记`)
    const rowIds = await upsertPayloadsWithFallback(shadowRepo, batchPayloads)

    for (let j = 0; j < batchPayloads.length; j++) {
      const p = batchPayloads[j]!
      const d = batchDiaries[j]!
      const id = rowIds[j]
      if (id == null) {
        if (!omitResults) chunkResults.push({ meta: null, isChanged: false })
        continue
      }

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

      if (!omitResults) {
        const meta: DiaryMeta = {
          id,
          date: parseDateStr(d.date),
          title: d.title || undefined,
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
      }

      if (pendingReextractHook) {
        try {
          await pendingReextractHook(p.filePath, p.contentHash)
        } catch (e: unknown) {
          logger.warn(`[ShadowSync] pending-reextract hook failed for ${p.filePath}:`, e as Error)
        }
      }
    }
  }

  const processSingleDate = async (dateStr: string): Promise<void> => {
    try {
      const preloaded = preloadedFilesByDate?.get(dateStr)
      const existing = existingFingerprints.get(dateStr) ?? null
      const explicitHint = pathsByDate?.get(dateStr)
      let safeExistingHint: string | undefined
      if (!explicitHint && existing?.filePath) {
        const candidateAbs = resolveShadowJournalAbsolutePath(cleanJournalBase, existing.filePath)
        if (path.isPathInside(cleanJournalBase, candidateAbs)) {
          safeExistingHint = candidateAbs
        }
      }

      let filePath = preloaded?.filePath
        ? preloaded.filePath
        : await resolveJournalFilePath(
            fileSystem,
            cleanJournalBase,
            dateStr,
            explicitHint ?? safeExistingHint
          )

      if (!filePath) {
        if (!(await ensureJournalBaseExists())) {
          logger.warn(`[ShadowSync] 日记根目录暂不可访问，跳过孤立清理 (${dateStr})`)
          if (!omitResults) chunkResults.push({ meta: null, isChanged: false })
          return
        }

        const existingRows = await shadowRepo.findByDatePrefix(dateStr)
        // 二次防线：若旧库日期格式为 ISO 导致指纹未命中，但行记录的磁盘路径仍在根目录树内且存在，直接恢复而不误删
        for (const row of existingRows) {
          if (!row.filePath || isJournalPathUnderSkippedDir(row.filePath)) continue
          const candidateAbs = resolveShadowJournalAbsolutePath(cleanJournalBase, row.filePath)
          if (
            path.isPathInside(cleanJournalBase, candidateAbs) &&
            (await fileSystem.exists(candidateAbs))
          ) {
            filePath = candidateAbs
            break
          }
        }

        if (!filePath) {
          if (existingRows.length > 0) {
            for (const row of existingRows) {
              idsToDelete.push({ id: row.id, dateStr })
            }
            if (!omitResults) {
              chunkResults.push({ meta: null, isChanged: true })
              chunkEvents.push({
                filePath: buildCanonicalJournalFilePath(cleanJournalBase, dateStr),
                result: { meta: null, isChanged: true }
              })
            }
          } else if (!omitResults) {
            chunkResults.push({ meta: null, isChanged: false })
          }
          return
        }
      }

      const relFilePath = normalizeShadowFilePath(path.relative(journalParentDir, filePath))
      const fileStat = await fileSystem.stat(filePath)
      const fileMtimeMs =
        fileStat.mtimeMs != null && Number.isFinite(fileStat.mtimeMs)
          ? Math.round(fileStat.mtimeMs)
          : null
      const fileSize =
        fileStat.size != null && Number.isFinite(fileStat.size) ? Math.round(fileStat.size) : null

      if (!preloaded && fileSize != null && fileSize > MAX_SINGLE_JOURNAL_BYTES) {
        logger.warn(
          `[ShadowSync] 跳过超大异常日记文件 (${dateStr}, size=${fileSize}B, path=${relFilePath})`
        )
        if (!omitResults) chunkResults.push({ meta: null, isChanged: false })
        return
      }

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
        if (!omitResults) chunkResults.push({ meta: null, isChanged: false })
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
        if (!omitResults) chunkResults.push({ meta: null, isChanged: false })
        return
      }

      const diary = parseJournalMarkdown(rawContent, dateStr)
      if (!diary) {
        if (!omitResults) chunkResults.push({ meta: null, isChanged: false })
        return
      }

      const fallbackIso = new Date().toISOString()
      const createdAtIso = safeDateToIso(diary.createdAt, fallbackIso)
      const updatedAtIso = safeDateToIso(diary.updatedAt, createdAtIso)
      const bodyContent = diary.content ?? ''

      payloads.push({
        id: diary.id || undefined,
        filePath: relFilePath,
        date: diary.date,
        createdAt: createdAtIso,
        updatedAt: updatedAtIso,
        contentHash: currentHash,
        fileMtimeMs,
        fileSize,
        title: diary.title ?? null,
        weather: diary.weather ? normalizeWeatherId(diary.weather) || null : null,
        mood: diary.mood ? normalizeMoodId(diary.mood) || null : null,
        location: diary.location ?? null,
        locationDetail: diary.locationDetail ?? null,
        isFavorite: diary.isFavorite,
        hasMedia: (diary.mediaPaths?.length ?? 0) > 0,
        rawContent: bodyContent,
        tags: (diary.tags ?? []).join(','),
        tagColors:
          Object.keys(diary.tagColors ?? {}).length > 0 ? JSON.stringify(diary.tagColors) : null
      })
      parsedDiaries.push(diary)
      pendingRawChars += bodyContent.length
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e)
      logger.warn(`[ShadowSync] 跳过损坏或无法解析的日记文件 (${dateStr}): ${msg}`)
      if (!omitResults) chunkResults.push({ meta: null, isChanged: false })
    }
  }

  for (let i = 0; i < chunk.length; i += JOURNAL_READ_CONCURRENCY) {
    const subGroup = chunk.slice(i, i + JOURNAL_READ_CONCURRENCY)
    await Promise.all(subGroup.map((dateStr) => processSingleDate(dateStr)))
    if (pendingRawChars >= MAX_PENDING_RAW_CHARS) {
      await flushPayloads()
      await yieldTick()
    }
  }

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
  await flushPayloads()

  return { chunkResults, chunkEvents }
}
