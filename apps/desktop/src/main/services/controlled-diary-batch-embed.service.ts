import { BrowserWindow } from 'electron'
import {
  buildDiaryEmbeddingSourceId,
  buildDiaryEmbeddingTextArgs,
  clearRagDiaryEmbedFailure,
  filterUnindexedDiaries,
  formatAiApiCallError,
  hasRagDiaryEmbedFailure,
  isRagMemoryEnabled,
  i18n,
  logger,
  markRagDiaryEmbedFailure,
  resolveBatchEmbedConcurrency,
  resolveDiaryTagsFromSources,
  sortDiariesByDateAsc,
  type RagConfig
} from '@baishou/shared'
import {
  assertBatchEmbedCanContinue,
  checkpointBatchEmbed,
  isBatchEmbedAbortRequested,
  throwIfBatchEmbedAborted
} from './batch-embed-control.service'
import { buildDesktopDiaryReEmbedArgs } from './diary-embed-text.util'
import { loadEmbeddedDiaryIndex } from './controlled-diary-batch-embed.helpers'
import { getEmbeddingService, getEmbeddingConfig } from '../ipc/rag.ipc'
import { settingsManager } from '../ipc/settings.ipc'
import { vaultService } from '../ipc/vault.ipc'
import { getDiaryManagerForVault } from './diary-vault.factory'
import { purgeLegacyDiaryEmbeddingsForVault } from './diary-embedding.util'
import { probeEmbeddingApi } from './embed-api-probe.util'

/** 跨篇合并批处理目标分块数（16~24 块/批） */
const DIARY_BATCH_MAX_CHUNKS = 20

export type ControlledDiaryBatchEmbedProgress = {
  completed: number
  total: number
  statusText?: string
}

export type ControlledDiaryBatchEmbedResult = {
  embedded: number
  /** 无正文、无法读取而跳过的日记篇数 */
  loadSkipped: number
  /** 嵌入 API/写入失败而跳过的日记篇数 */
  failed: number
  total: number
  skipped: boolean
  skipReason?: string
  lastError?: string
}

type RunControlledDiaryBatchEmbedOptions = {
  onProgress?: (progress: ControlledDiaryBatchEmbedProgress) => void
  broadcastProgress?: boolean
  groupId?: string
}

function broadcastRagProgress(payload: Record<string, unknown>): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send('agent:rag-progress', payload)
  }
}

function reportProgress(
  options: RunControlledDiaryBatchEmbedOptions | undefined,
  progress: ControlledDiaryBatchEmbedProgress,
  total: number
): void {
  options?.onProgress?.(progress)
  if (!options?.broadcastProgress) return
  broadcastRagProgress({
    isRunning: true,
    type: 'batchEmbed',
    progress: progress.completed,
    total,
    statusText: progress.statusText
  })
}

export async function runControlledDiaryBatchEmbed(
  options?: RunControlledDiaryBatchEmbedOptions
): Promise<ControlledDiaryBatchEmbedResult> {
  const config = getEmbeddingConfig()
  await config.load()

  const ragConfig = (await settingsManager.get<RagConfig>('rag_config')) || ({} as RagConfig)
  if (!isRagMemoryEnabled(ragConfig)) {
    return {
      embedded: 0,
      loadSkipped: 0,
      failed: 0,
      total: 0,
      skipped: true,
      skipReason: 'rag-disabled'
    }
  }

  const embeddingService = getEmbeddingService()
  if (!embeddingService.isConfigured) {
    return {
      embedded: 0,
      loadSkipped: 0,
      failed: 0,
      total: 0,
      skipped: true,
      skipReason: 'embedding-not-configured'
    }
  }

  if (embeddingService.isMigrationRunning()) {
    return {
      embedded: 0,
      loadSkipped: 0,
      failed: 0,
      total: 0,
      skipped: true,
      skipReason: 'migration-running'
    }
  }

  const batchRagConfig =
    (await settingsManager.get<{ batchEmbedConcurrency?: number }>('rag_config')) || {}
  const batchConcurrency = resolveBatchEmbedConcurrency(batchRagConfig.batchEmbedConcurrency)

  await embeddingService.prepareEmbeddingIndex()
  await assertBatchEmbedCanContinue()

  const activeVault = vaultService.getActiveVault()
  const vaults = activeVault ? [activeVault] : []
  type DiaryDetectionList = Awaited<
    ReturnType<Awaited<ReturnType<typeof getDiaryManagerForVault>>['listForEmbedDetection']>
  >
  const vaultPlans: Array<{
    vaultId: string
    vaultName: string
    diariesToEmbed: DiaryDetectionList
    allDiaryIds: Array<number | string>
  }> = []
  let globalTotal = 0

  for (const vault of vaults) {
    await assertBatchEmbedCanContinue()
    const diaryManager = await getDiaryManagerForVault(vault.name)
    const diaries = await diaryManager.listForEmbedDetection()
    const { embeddedIds, embeddedUpdatedAtMap, embeddedContentHashMap, embeddedDateMap } =
      await loadEmbeddedDiaryIndex(vault.id)
    const resolveSourceId = (meta: { id: unknown }) =>
      buildDiaryEmbeddingSourceId(vault.id, meta.id as number | string)
    const diariesToEmbed = sortDiariesByDateAsc(
      filterUnindexedDiaries(diaries, embeddedIds, embeddedUpdatedAtMap, {
        resolveSourceId,
        embeddedContentHashMap,
        embeddedDateMap
      })
    )
    if (diariesToEmbed.length === 0) continue
    vaultPlans.push({
      vaultId: vault.id,
      vaultName: vault.name,
      diariesToEmbed,
      allDiaryIds: diaries.map((d) => d.id)
    })
    globalTotal += diariesToEmbed.length
  }

  if (globalTotal === 0) {
    throwIfBatchEmbedAborted()
    if (hasRagDiaryEmbedFailure(ragConfig)) {
      await settingsManager.set('rag_config', clearRagDiaryEmbedFailure(ragConfig))
      for (const win of BrowserWindow.getAllWindows()) {
        win.webContents.send('diary:sync-event', { type: 'embed-failure-cleared' })
      }
    }
    return {
      embedded: 0,
      loadSkipped: 0,
      failed: 0,
      total: 0,
      skipped: true,
      skipReason: 'nothing-to-embed'
    }
  }

  reportProgress(
    options,
    {
      completed: 0,
      total: globalTotal,
      statusText: i18n.t('settings.rag_indexing_diary', '正在嵌入日记…')
    },
    globalTotal
  )

  const probe = await probeEmbeddingApi((text) => embeddingService.embedQuery(text))
  if (!probe.ok) {
    await settingsManager.set('rag_config', markRagDiaryEmbedFailure(ragConfig, probe.message))
    return {
      embedded: 0,
      loadSkipped: 0,
      failed: globalTotal,
      total: globalTotal,
      skipped: false,
      lastError: probe.message
    }
  }

  let globalCompleted = 0
  let embedded = 0
  let loadSkipped = 0
  let failed = 0
  let lastError: string | undefined
  let stopAfterApiFailures = false

  for (const plan of vaultPlans) {
    await assertBatchEmbedCanContinue()
    const vaultResult = await embedVaultDiaries(plan, {
      embeddingService,
      batchConcurrency,
      globalTotal,
      getGlobalCompleted: () => globalCompleted,
      setGlobalCompleted: (n) => {
        globalCompleted = n
      },
      getGlobalEmbedded: () => embedded,
      getGlobalFailed: () => failed,
      shouldStop: () => stopAfterApiFailures,
      options
    })
    embedded += vaultResult.embedded
    loadSkipped += vaultResult.loadSkipped
    failed += vaultResult.failed
    if (vaultResult.lastError) lastError = vaultResult.lastError
    if (vaultResult.failed > 0) {
      stopAfterApiFailures = true
      break
    }
  }
  throwIfBatchEmbedAborted()

  if (options?.broadcastProgress) {
    broadcastRagProgress({
      isRunning: false,
      progress: globalTotal,
      total: globalTotal,
      type: 'idle'
    })
  }

  const latestRagConfig = (await settingsManager.get<RagConfig>('rag_config')) || ({} as RagConfig)
  if (failed > 0 && embedded === 0) {
    await settingsManager.set(
      'rag_config',
      markRagDiaryEmbedFailure(
        latestRagConfig,
        lastError ||
          i18n.t('settings.rag_diary_embed_no_vectors', '嵌入接口不可用，没有写入任何日记向量')
      )
    )
  } else if (failed === 0 && hasRagDiaryEmbedFailure(latestRagConfig)) {
    await settingsManager.set('rag_config', clearRagDiaryEmbedFailure(latestRagConfig))
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send('diary:sync-event', { type: 'embed-failure-cleared' })
    }
  }

  logger.info('[ControlledDiaryBatchEmbed] finished', {
    embedded,
    loadSkipped,
    failed,
    total: globalTotal,
    vaultCount: vaultPlans.length
  })
  return { embedded, loadSkipped, failed, total: globalTotal, skipped: false, lastError }
}

type VaultEmbedPlan = {
  vaultId: string
  vaultName: string
  diariesToEmbed: Awaited<
    ReturnType<Awaited<ReturnType<typeof getDiaryManagerForVault>>['listForEmbedDetection']>
  >
  allDiaryIds: Array<number | string>
}

type EmbedVaultDiariesContext = {
  embeddingService: ReturnType<typeof getEmbeddingService>
  batchConcurrency: number
  globalTotal: number
  getGlobalCompleted: () => number
  setGlobalCompleted: (value: number) => void
  getGlobalEmbedded: () => number
  getGlobalFailed: () => number
  shouldStop?: () => boolean
  options?: RunControlledDiaryBatchEmbedOptions
}

type PreparedBatchDiary = {
  dateLabel: string
  hasContent: boolean
  embedArgs: ReturnType<typeof buildDesktopDiaryReEmbedArgs> & { replaceExisting: true }
}

async function embedVaultDiaries(
  plan: VaultEmbedPlan,
  ctx: EmbedVaultDiariesContext
): Promise<{
  embedded: number
  loadSkipped: number
  failed: number
  lastError?: string
}> {
  const { vaultId, vaultName, diariesToEmbed } = plan
  const diaryManager = await getDiaryManagerForVault(vaultName)
  await purgeLegacyDiaryEmbeddingsForVault(vaultId, plan.allDiaryIds)

  let embedded = 0
  let loadSkipped = 0
  let failed = 0
  let lastError: string | undefined
  let abortAfterRetryExhausted = false

  const diaryById = await diaryManager.findByIdsForEmbedding(diariesToEmbed.map((meta) => meta.id))
  const preparedItems: PreparedBatchDiary[] = []

  for (const meta of diariesToEmbed) {
    const dateLabel = new Date(meta.date).toLocaleDateString()
    let diary = diaryById.get(meta.id)
    diaryById.delete(meta.id)
    if (!diary) {
      diary = (await diaryManager.findByIdsForEmbedding([meta.id])).get(meta.id)
    }
    if (!diary?.id) {
      loadSkipped++
      ctx.setGlobalCompleted(ctx.getGlobalCompleted() + 1)
      logger.warn('[ControlledDiaryBatchEmbed] 跳过无法读取的日记', {
        vaultName,
        diaryId: meta.id,
        date: dateLabel
      })
      continue
    }
    const content = diary.content ?? ''
    const tags = resolveDiaryTagsFromSources(diary.tags, content)
    const baseArgs = buildDesktopDiaryReEmbedArgs({
      content,
      date: diary.date,
      vaultId,
      diaryId: diary.id,
      updatedAt: diary.updatedAt ?? Date.now(),
      skipIndexPrep: true
    })
    const { chunkPrefix } = buildDiaryEmbeddingTextArgs(content, diary.date, { tags })
    preparedItems.push({
      dateLabel,
      hasContent: Boolean(content.trim()),
      embedArgs: { ...baseArgs, chunkPrefix, replaceExisting: true }
    })
  }

  // 跨篇按 ~20 块/批估算分组（避免预分词与 embedTextsBatch 二次分词；底层严格按 20 块/批调 embedMany）
  const batches: PreparedBatchDiary[][] = []
  let currentBatch: PreparedBatchDiary[] = []
  let currentChunkEstimate = 0
  for (const item of preparedItems) {
    const estChunks = item.hasContent ? Math.max(1, Math.ceil(item.embedArgs.text.length / 450)) : 0
    if (currentBatch.length > 0 && currentChunkEstimate + estChunks > DIARY_BATCH_MAX_CHUNKS) {
      batches.push(currentBatch)
      currentBatch = []
      currentChunkEstimate = 0
    }
    currentBatch.push(item)
    currentChunkEstimate += estChunks
  }
  if (currentBatch.length > 0) batches.push(currentBatch)

  const supportsBatch = typeof ctx.embeddingService.embedTextsBatch === 'function'

  for (const batch of batches) {
    if (isBatchEmbedAbortRequested() || Boolean(ctx.shouldStop?.()) || abortAfterRetryExhausted) {
      break
    }
    if ((await checkpointBatchEmbed()) === 'aborted') break

    const lastDateLabel = batch[batch.length - 1]?.dateLabel ?? ''
    try {
      if (supportsBatch && batch.length > 1) {
        await ctx.embeddingService.embedTextsBatch(batch.map((item) => item.embedArgs))
      } else {
        for (const item of batch) {
          await ctx.embeddingService.reEmbedText(item.embedArgs)
        }
      }
      for (const item of batch) {
        if (item.hasContent) embedded++
        else loadSkipped++
      }
      ctx.setGlobalCompleted(ctx.getGlobalCompleted() + batch.length)
    } catch (error) {
      failed += batch.length
      abortAfterRetryExhausted = true
      lastError = formatAiApiCallError(error)
      logger.warn('[ControlledDiaryBatchEmbed] 批量嵌入失败，中止剩余队列', {
        vaultName,
        batchSize: batch.length,
        date: lastDateLabel,
        error
      })
    }

    if (ctx.options) {
      reportProgress(
        ctx.options,
        {
          completed: ctx.getGlobalCompleted(),
          total: ctx.globalTotal,
          statusText: `[${vaultName}] 已嵌入 ${ctx.getGlobalEmbedded() + embedded}/${ctx.globalTotal}${ctx.getGlobalFailed() + failed > 0 ? `（失败 ${ctx.getGlobalFailed() + failed}）` : ''}（${lastDateLabel}）`
        },
        ctx.globalTotal
      )
    }
  }

  return { embedded, loadSkipped, failed, lastError }
}

/** 同步后不再自动批量嵌入。保留导出以免旧 import 断裂。 */
export function schedulePostSyncDiaryBatchEmbed(): void {
  // no-op
}
