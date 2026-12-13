import type { TFunction } from 'i18next'
import {
  resolveEffectiveBaiShouCloudSubscriptionStatus,
  type BaiShouCloudSubscriptionStatus,
  type IncrementalSyncPlanPreview,
  type IncrementalSyncRunOptions
} from '@baishou/shared'
import type {
  IncrementalSyncProgress,
  IncrementalSyncResult
} from './mobile-incremental-sync.service'
import { isIncrementalSyncAbortedError } from './mobile-incremental-sync-abort.util'
import { mobileBaiShouCloudRealtimeClient } from './mobile-baishou-cloud-realtime.service'
import { mobileBaiShouCloudSessionStore } from './mobile-baishou-cloud-session.store'

export type MobileOfficialCloudSyncGate = 'proceed' | 'blocked' | 'readonly_grace'

interface ToastLike {
  showSuccess: (msg: string) => void
  showWarning: (msg: string) => void
  showError: (msg: string) => void
  showInfo: (msg: string) => void
}

let lastAutoOverviewRefreshMs = 0
const AUTO_OVERVIEW_REFRESH_COOLDOWN_MS = 5 * 60_000

async function refreshMobileSubscriptionStatusSilently(
  apiBaseUrl?: string
): Promise<{ status: BaiShouCloudSubscriptionStatus | null; networkFailed: boolean }> {
  try {
    const overview = await mobileBaiShouCloudSessionStore
      .createApiClient(apiBaseUrl)
      .getAccountOverview()
    const nextStatus = resolveEffectiveBaiShouCloudSubscriptionStatus(overview.subscription)
    await mobileBaiShouCloudSessionStore.setSubscriptionStatus(nextStatus)
    lastAutoOverviewRefreshMs = Date.now()
    mobileBaiShouCloudRealtimeClient.notifyServerReachable?.()
    return { status: nextStatus, networkFailed: false }
  } catch {
    return {
      status: mobileBaiShouCloudSessionStore.getSubscriptionStatus(),
      networkFailed: true
    }
  }
}

/**
 * 后台无感自动同步前置门禁：仅当订阅严格处于 `active` 时允许自动同步，
 * 到期 / 宽限期 / 未订阅状态或网络不可达时绝不发起后台扫描或弹出确认窗。
 */
export async function verifyMobileOfficialCloudForAutoSync(apiBaseUrl?: string): Promise<boolean> {
  await mobileBaiShouCloudSessionStore.ensureLoaded()
  const cached = mobileBaiShouCloudSessionStore.getSubscriptionStatus()
  const stale = Date.now() - lastAutoOverviewRefreshMs > AUTO_OVERVIEW_REFRESH_COOLDOWN_MS
  if (cached === null || stale) {
    const refreshed = await refreshMobileSubscriptionStatusSilently(apiBaseUrl)
    if (refreshed.networkFailed) return false
    return refreshed.status === 'active'
  }
  return cached === 'active'
}

/**
 * 手动点击同步时的前置订阅门禁（在生成同步计划或上传任何文件之前拦截）。
 */
export async function verifyMobileOfficialCloudBeforePlan(params: {
  target?: string
  cloudApiBaseUrl?: string
  t: TFunction
  toast: ToastLike
}): Promise<MobileOfficialCloudSyncGate> {
  const { target, cloudApiBaseUrl, t, toast } = params
  if (target !== 'baishou-cloud') return 'proceed'

  await mobileBaiShouCloudSessionStore.ensureLoaded()
  const { status } = await refreshMobileSubscriptionStatusSilently(cloudApiBaseUrl)

  if (status === 'active') return 'proceed'
  if (status === 'expired_readonly') return 'readonly_grace'

  toast.showWarning(
    status === 'inactive' || !status
      ? t(
          'official_cloud.toast_sync_blocked_inactive',
          '尚未开通白守官方云会员，请先前往「官方云同步」开通套餐后再开始同步'
        )
      : status === 'expired_purged'
        ? t(
            'official_cloud.toast_sync_blocked_purged',
            '原白守官方云订阅已超期且云端数据已完成清理，请前往「官方云同步」重新开通套餐后再同步'
          )
        : t(
            'official_cloud.toast_sync_blocked_expired',
            '白守官方云会员已超过 30 天宽限期并进入自动清理队列（7 天内完成清除），请尽快前往「官方云同步」续费恢复'
          )
  )
  return 'blocked'
}

/**
 * 官方云在 `isPlanSafeForSilentAutoSync(preview)` 通过时的无感直通执行：
 * 对齐桌面端无需弹出 3 秒倒计时确认框，直接完成传输与后置对账。
 */
export async function executeMobileDirectOfficialCloudSync(params: {
  t: TFunction
  toast: ToastLike
  setIsSyncing: (v: boolean) => void
  syncingRef: { current: boolean }
  syncAbortRef: { current: AbortController | null }
  beginSyncAbortController: () => AbortSignal
  setPostSyncProgressListener?: (listener: ((p: IncrementalSyncProgress) => void) | null) => void
  publishOverlay?: (p: IncrementalSyncProgress) => void
  executeIncrementalSync: (
    runOptions?: IncrementalSyncRunOptions,
    abortSignal?: AbortSignal
  ) => Promise<IncrementalSyncResult | undefined>
  finishIncrementalSync: (result: IncrementalSyncResult) => Promise<void>
}): Promise<IncrementalSyncResult | undefined> {
  const {
    t,
    toast,
    setIsSyncing,
    syncingRef,
    syncAbortRef,
    beginSyncAbortController,
    setPostSyncProgressListener,
    publishOverlay,
    executeIncrementalSync,
    finishIncrementalSync
  } = params

  syncingRef.current = true
  setIsSyncing(true)
  setPostSyncProgressListener?.((p) => publishOverlay?.(p))
  try {
    const res = await executeIncrementalSync(undefined, beginSyncAbortController())
    if (res) {
      publishOverlay?.({
        phase: 'finalizing',
        current: 1,
        total: 1,
        statusText: 'data_sync.progress_finalizing'
      })
      await finishIncrementalSync(res)
    }
    return res
  } catch (err) {
    if (isIncrementalSyncAbortedError(err)) {
      toast.showInfo(t('data_sync.sync_cancelled', '已取消同步'))
      return undefined
    }
    throw err
  } finally {
    setPostSyncProgressListener?.(null)
    syncAbortRef.current = null
    syncingRef.current = false
    setIsSyncing(false)
  }
}

/**
 * 将同步计划裁剪为 30 天只读宽限期实际会执行的下载视图（严格 downloadOnly）：
 * 仅保留云端下载与本地删除项，待上传字节归零，避免未执行的本地上传误触蜂窝流量警告或误导确认弹窗。
 */
export function buildReadonlyGracePlanPreview(
  preview: IncrementalSyncPlanPreview
): IncrementalSyncPlanPreview {
  const readonlyItems = preview.items.filter(
    (item) =>
      item.action === 'download' ||
      item.action === 'delete-local' ||
      (item.action === 'conflict-resolved' && item.direction === 'download')
  )
  const conflictDownloadByVault = new Map<string, number>()
  for (const item of readonlyItems) {
    if (item.action === 'conflict-resolved') {
      conflictDownloadByVault.set(
        item.vaultScope,
        (conflictDownloadByVault.get(item.vaultScope) ?? 0) + 1
      )
    }
  }
  const readonlyVaultSummaries = preview.vaultSummaries
    .map((summary) => ({
      ...summary,
      upload: 0,
      deleteRemote: 0,
      uploadBytes: 0,
      conflict: conflictDownloadByVault.get(summary.vaultName) ?? 0,
      samplePaths: readonlyItems
        .filter((item) => item.vaultScope === summary.vaultName)
        .slice(0, 5)
        .map((item) => item.filePath)
    }))
    .filter((summary) => summary.download > 0 || summary.deleteLocal > 0 || summary.conflict > 0)

  const keepLocalDeleteBlock =
    preview.deletePropagationBlocked && preview.blockedDeleteDirection !== 'remote'

  return {
    ...preview,
    items: readonlyItems,
    vaultSummaries: readonlyVaultSummaries,
    changeCount: readonlyItems.length,
    totalUploadBytes: 0,
    totalDownloadBytes: preview.totalDownloadBytes,
    deletePropagationBlocked: keepLocalDeleteBlock,
    requiresDeletePropagationChoice: keepLocalDeleteBlock
      ? preview.requiresDeletePropagationChoice
      : false,
    ...(keepLocalDeleteBlock
      ? {}
      : {
          deletePropagationReason: undefined,
          blockedDeleteCount: undefined,
          blockedDeleteDirection: undefined
        })
  }
}

/**
 * 30 天只读宽限期手动同步处理：
 * - 若仅有本地上传/远端删除而无云端下载，立即友好提示并终止；
 * - 若存在云端下载变更，仅以 `downloadOnly: true` 拉取云端更新。
 */
export async function executeMobileReadonlyGraceSync(params: {
  preview: IncrementalSyncPlanPreview
  t: TFunction
  toast: ToastLike
  setIsSyncing: (v: boolean) => void
  syncingRef: { current: boolean }
  beginSyncAbortController: () => AbortSignal
  executeIncrementalSync: (
    runOptions?: IncrementalSyncRunOptions,
    abortSignal?: AbortSignal
  ) => Promise<IncrementalSyncResult | undefined>
  finishIncrementalSync: (result: IncrementalSyncResult) => Promise<void>
}): Promise<IncrementalSyncResult | undefined> {
  const {
    preview,
    t,
    toast,
    setIsSyncing,
    syncingRef,
    beginSyncAbortController,
    executeIncrementalSync,
    finishIncrementalSync
  } = params

  const uploadCount = preview.vaultSummaries.reduce(
    (s, v) => s + v.upload + v.deleteRemote + v.conflict,
    0
  )
  const downloadCount = preview.vaultSummaries.reduce((s, v) => s + v.download + v.deleteLocal, 0)

  if (downloadCount <= 0) {
    if (uploadCount > 0) {
      toast.showWarning(
        t(
          'official_cloud.toast_readonly_grace_upload_blocked',
          '当前会员处于 30 天只读宽限期，暂不支持上传新增或修改内容，续费后即可恢复双向同步'
        )
      )
    } else {
      toast.showSuccess(t('data_sync.plan_up_to_date', '本地与云端已一致，无需同步'))
    }
    return undefined
  }

  syncingRef.current = true
  setIsSyncing(true)
  try {
    const res = await executeIncrementalSync({ downloadOnly: true }, beginSyncAbortController())
    if (res) {
      await finishIncrementalSync(res)
      if (uploadCount > 0) {
        toast.showWarning(
          t(
            'official_cloud.toast_readonly_grace_partial_pull',
            '已拉取云端更新；当前处于 30 天只读宽限期，本地新增或修改暂未上传，续费后可自动恢复双向同步'
          )
        )
      }
    }
    return res
  } finally {
    syncingRef.current = false
    setIsSyncing(false)
  }
}
