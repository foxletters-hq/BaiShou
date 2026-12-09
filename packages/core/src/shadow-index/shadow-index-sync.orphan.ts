import { ShadowIndexRepository, normalizeShadowFilePath } from '@baishou/database'
import { buildDiaryEmbeddingSourceId, logger } from '@baishou/shared'
import * as path from '../fs/path.util'
import { isJournalPathUnderSkippedDir } from '../journal/journal-files.util'
import type { IEmbeddingCallback } from './shadow-index-sync.types'

export function stripTrailingSlashes(p: string): string {
  const normalized = p.replace(/\\/g, '/')
  if (/^\/+$/.test(normalized)) return '/'
  if (/^[A-Za-z]:\/+$/.test(normalized)) return `${normalized.slice(0, 2)}/`
  return normalized.replace(/\/+$/, '')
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
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e)
      logger.warn(`[ShadowSync] 批量更新文件指纹失败，降级逐条更新:`, msg)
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
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e)
      logger.warn(`[ShadowSync] 更新文件指纹失败 (${update.dateStr}):`, msg)
    }
  }
}

export async function pruneOrphanShadowRecords(params: {
  journalsDir: string
  pathsByDate: ReadonlyMap<string, string>
  shadowRepo: ShadowIndexRepository
  embeddingCallback?: IEmbeddingCallback
}): Promise<void> {
  const { journalsDir, pathsByDate, shadowRepo, embeddingCallback } = params
  const cleanJournalsDir = stripTrailingSlashes(journalsDir)
  const journalsParent = path.dirname(cleanJournalsDir)
  const validRelativePaths = new Set(
    [...pathsByDate.values()].map((absPath) =>
      normalizeShadowFilePath(path.relative(journalsParent, absPath))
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
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e)
        logger.warn(`[ShadowSync] 清理孤立 RAG 向量失败 (ID=${orphan.id}):`, msg)
      }
    }
    logger.info(
      `[ShadowSync] 已清理索引 (${orphan.reason}): path=${orphan.filePath}, ID=${orphan.id}`
    )
  }
}
