import i18n from 'i18next'
import type { ControlledDiaryBatchEmbedResult } from './mobile-rag-core.helpers'
import { mobileRagOperationControl } from './mobile-rag-operation-control'

let batchEmbedInFlight: Promise<ControlledDiaryBatchEmbedResult> | null = null
let batchEmbedRerunRequested = false
let reembedInFlight = false

export function resolveControlledDiaryBatchEmbedCount(
  result: ControlledDiaryBatchEmbedResult
): number {
  if (result.skipped && result.skipReason === 'migration-running') {
    throw new Error(
      i18n.t(
        'auto.apps.mobile.src.services.mobile.rag.batch.embed.helpers.L51',
        '嵌入任务正在进行中，请稍后再试'
      )
    )
  }
  if (result.skipped && result.skipReason === 'embedding-not-configured') {
    throw new Error(
      i18n.t('auto.apps.mobile.src.services.mobile.rag.batch.embed.helpers.L54', '嵌入模型未配置')
    )
  }
  if (result.skipped && result.skipReason === 'prepare-failed') {
    throw new Error(
      i18n.t(
        'auto.apps.mobile.src.services.mobile.rag.batch.embed.helpers.L57',
        '嵌入 API 未返回有效向量，请检查模型配置与网络'
      )
    )
  }
  if (result.failed > 0) {
    throw new Error(
      result.lastError ||
        `成功嵌入 ${result.embedded} 篇，${result.failed} 篇失败（共 ${result.total} 篇待处理）`
    )
  }
  return result.embedded
}

export function isMobileRagBatchBusy(): boolean {
  return batchEmbedInFlight != null || reembedInFlight
}

export function isMobileRagReembedInFlight(): boolean {
  return reembedInFlight
}

export function requestDeferredPostSyncEmbed(): void {
  // 同步后自动嵌入已退休
}

export function isDeferredPostSyncEmbedPending(): boolean {
  return false
}

export async function flushDeferredPostSyncEmbed(): Promise<void> {
  // no-op：不再在 reembedAll / 同步后自动嵌入
}

export function resetMobileRagBatchStateForTests(): void {
  batchEmbedInFlight = null
  batchEmbedRerunRequested = false
  reembedInFlight = false
  mobileRagOperationControl.reset()
}

export function getBatchEmbedInFlight() {
  return batchEmbedInFlight
}
export function setBatchEmbedInFlight(p: typeof batchEmbedInFlight) {
  batchEmbedInFlight = p
}
export function isBatchEmbedRerunRequested() {
  return batchEmbedRerunRequested
}
export function setBatchEmbedRerunRequested(v: boolean) {
  batchEmbedRerunRequested = v
}
export function clearBatchEmbedRerunRequested() {
  batchEmbedRerunRequested = false
}
export function isReembedInFlight() {
  return reembedInFlight
}
export function setReembedInFlight(v: boolean) {
  reembedInFlight = v
}
