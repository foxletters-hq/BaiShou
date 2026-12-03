import type { EmbeddingAdapter } from '@baishou/ai'
import {
  buildDiaryEmbeddingGroupId,
  buildDiaryEmbeddingSourceId,
  buildDiaryEmbeddingTextArgs,
  coerceDiaryCalendarDate,
  diaryDateToSourceCreatedSeconds,
  formatAiApiCallError,
  formatLocalDate,
  hashEmbedSourceContent,
  isLegacyDiaryEmbeddingSourceId,
  logger,
  mergeEmbedContentHashIntoMetadata,
  resolveDiaryTagsFromSources,
  toSafeAiErrorLogMeta,
  type DiaryEmbedDetectionRow
} from '@baishou/shared'
import {
  assertMobileRagCanContinue,
  mobileRagOperationControl
} from './mobile-rag-operation-control'
import { embedDiaryEntry, type MobileRagServiceDeps } from './mobile-rag-core.helpers'

/** 跨篇合并批量嵌入每批目标分块数（16~24 区间） */
const MOBILE_DIARY_BATCH_MAX_CHUNKS = 20

export type MobileBatchDiaryRecord = {
  id?: number
  content?: string | null
  date?: Date | string
  updatedAt?: Date
  tags?: string[] | string | null
}

type PreparedMobileDiary = {
  diaryId: number
  sourceId: string
  dateLabel: string
  date: Date
  updatedAt: Date
  content: string
  tags: string[]
  contentHash: string
  hasContent: boolean
}

function resolveBatchDiaryTags(diary: MobileBatchDiaryRecord, content: string): string[] {
  if (Array.isArray(diary.tags)) {
    return resolveDiaryTagsFromSources(diary.tags, content)
  }
  return resolveDiaryTagsFromSources(diary.tags ?? '', content)
}

export async function embedMobileVaultDiariesInBatches(input: {
  deps: MobileRagServiceDeps
  adapter: EmbeddingAdapter
  vaultId: string
  vaultName: string
  diariesToEmbed: DiaryEmbedDetectionRow[]
  diaryById: Map<number, MobileBatchDiaryRecord>
  globalTotal: number
  progress: {
    embedded: number
    failed: number
    loadSkipped: number
    completed: number
    lastError?: string
  }
  reportProgress: (status: string) => void
}): Promise<{ abortAfterRetryExhausted: boolean }> {
  const {
    deps,
    adapter,
    vaultId,
    vaultName,
    diariesToEmbed,
    diaryById,
    globalTotal,
    progress,
    reportProgress
  } = input

  const prepared: PreparedMobileDiary[] = []
  for (const meta of diariesToEmbed) {
    const dateLabel = meta.date
      ? formatLocalDate(coerceDiaryCalendarDate(meta.date) ?? new Date())
      : ''
    const diary = diaryById.get(meta.id)
    diaryById.delete(meta.id)
    if (!diary) {
      progress.loadSkipped++
      progress.completed++
      continue
    }
    const content = typeof diary.content === 'string' ? diary.content : ''
    const d = coerceDiaryCalendarDate(diary.date ?? meta.date) ?? new Date()
    const updatedAt =
      (diary.updatedAt instanceof Date ? diary.updatedAt : meta.updatedAt) ?? new Date()
    const tags = resolveBatchDiaryTags(diary, content)
    prepared.push({
      diaryId: meta.id,
      sourceId: buildDiaryEmbeddingSourceId(vaultId, meta.id),
      dateLabel,
      date: d,
      updatedAt,
      content,
      tags,
      contentHash: meta.contentHash?.trim() || hashEmbedSourceContent(content),
      hasContent: Boolean(content.trim())
    })
  }

  // 按 ~20 块/批估算分组（避免二次分词；底层 embedTextsBatch 严格按 20 块/批调 embedMany）
  const batches: PreparedMobileDiary[][] = []
  let currentBatch: PreparedMobileDiary[] = []
  let currentChunks = 0
  for (const item of prepared) {
    const estChunks = item.hasContent ? Math.max(1, Math.ceil(item.content.length / 450)) : 0
    if (currentBatch.length > 0 && currentChunks + estChunks > MOBILE_DIARY_BATCH_MAX_CHUNKS) {
      batches.push(currentBatch)
      currentBatch = []
      currentChunks = 0
    }
    currentBatch.push(item)
    currentChunks += estChunks
  }
  if (currentBatch.length > 0) batches.push(currentBatch)

  let abortAfterRetryExhausted = false

  for (const batch of batches) {
    if (abortAfterRetryExhausted) break
    await assertMobileRagCanContinue()
    if (mobileRagOperationControl.isAborted) break

    const lastDateLabel = batch[batch.length - 1]?.dateLabel ?? ''
    reportProgress(
      `[${vaultName}] 处理日记: ${lastDateLabel}（${progress.completed}/${globalTotal}）`
    )
    if (mobileRagOperationControl.isAborted) break

    try {
      if (batch.length === 1) {
        const item = batch[0]!
        await embedDiaryEntry(
          deps,
          {
            diaryId: item.diaryId,
            content: item.content,
            tags: item.tags,
            date: item.date,
            updatedAt: item.updatedAt,
            vaultName
          },
          {
            adapter,
            skipIndexPrep: true,
            skipRagEnabledCheck: true,
            contentHash: item.contentHash,
            debounceMs: 0
          }
        )
      } else {
        const groupId = buildDiaryEmbeddingGroupId()
        await adapter.embedTextsBatch(
          batch.map((item) => {
            const { text, chunkPrefix } = buildDiaryEmbeddingTextArgs(item.content, item.date, {
              tags: item.tags
            })
            const metadataJson = mergeEmbedContentHashIntoMetadata(
              JSON.stringify({
                updated_at: item.updatedAt.getTime(),
                date: formatLocalDate(item.date)
              }),
              item.contentHash
            )
            return {
              text,
              chunkPrefix,
              sourceType: 'diary',
              sourceId: item.sourceId,
              groupId,
              vaultId,
              sourceCreatedAt: diaryDateToSourceCreatedSeconds(item.date) * 1000,
              metadataJson,
              requireSuccess: true as const,
              contentHash: item.contentHash
            }
          })
        )
        for (const item of batch) {
          const legacy = String(item.diaryId)
          if (legacy !== item.sourceId && isLegacyDiaryEmbeddingSourceId(legacy)) {
            await deps.hsRepo.deleteEmbeddingsBySource('diary', legacy).catch(() => {})
          }
        }
      }

      for (const item of batch) {
        if (item.hasContent) progress.embedded++
        else progress.loadSkipped++
      }
      progress.completed += batch.length
    } catch (error) {
      if (mobileRagOperationControl.isAborted) break
      progress.failed += batch.length
      abortAfterRetryExhausted = true
      progress.lastError = formatAiApiCallError(error)
      logger.warn('[MobileRag] diary batch embed failed after retries', {
        vaultName,
        batchSize: batch.length,
        date: lastDateLabel,
        error: toSafeAiErrorLogMeta(error)
      })
    } finally {
      reportProgress(
        `[${vaultName}] 已嵌入 ${progress.embedded}/${globalTotal}${progress.failed > 0 ? `（失败 ${progress.failed}）` : ''}${progress.loadSkipped > 0 ? `（跳过 ${progress.loadSkipped}）` : ''}（${lastDateLabel}）`
      )
    }
  }

  return { abortAfterRetryExhausted }
}
