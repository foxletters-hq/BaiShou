import type { TFunction } from 'i18next'
import {
  isBaiShouCloudSubscriptionError,
  isPlanSafeForSilentAutoSync,
  isSeamlessAutoSyncAllowedForTarget,
  resolveEffectiveBaiShouCloudSubscriptionStatus,
  resolveIncrementalSyncConfirmReplan,
  SILENT_AUTO_SYNC_MAX_DELETE_ITEMS,
  type BaiShouCloudSubscriptionStatus,
  type IncrementalSyncPlanPreview,
  type IncrementalSyncResult,
  type IncrementalSyncRunOptions,
  type S3SyncConfig
} from '@baishou/shared'
import {
  SYNC_IPC_FAST_TIMEOUT_MS,
  SYNC_IPC_PLAN_TIMEOUT_MS,
  withSyncIpcTimeoutAndRetry
} from '../utils/sync-ipc-timeout'
import {
  canRunDesktopAutoSync,
  canSurfaceDesktopAutoSyncPrompt,
  clearDesktopAutoSyncCooldown,
  clearDesktopAutoSyncPromptSuppression,
  createDesktopAutoSyncCooldownController,
  DESKTOP_AUTO_SYNC_ERROR_COOLDOWN_MS,
  DESKTOP_AUTO_SYNC_PROMPT_COOLDOWN_MS,
  handleDesktopSyncOperationError,
  hasValidDesktopSubscriptionActiveCache,
  invalidateDesktopSubscriptionGateCache,
  markDesktopSubscriptionActiveVerified,
  recordDesktopAutoSyncError,
  resetDesktopSubscriptionGateCacheForTesting,
  shouldNotifyDesktopAuthRevokedToast,
  suppressDesktopAutoSyncPrompt
} from './official-cloud-auto-sync-cooldown.helper'

export {
  canRunDesktopAutoSync,
  canSurfaceDesktopAutoSyncPrompt,
  clearDesktopAutoSyncCooldown,
  clearDesktopAutoSyncPromptSuppression,
  createDesktopAutoSyncCooldownController,
  DESKTOP_AUTO_SYNC_ERROR_COOLDOWN_MS,
  DESKTOP_AUTO_SYNC_PROMPT_COOLDOWN_MS,
  handleDesktopSyncOperationError,
  hasValidDesktopSubscriptionActiveCache,
  invalidateDesktopSubscriptionGateCache,
  isPlanSafeForSilentAutoSync,
  isSeamlessAutoSyncAllowedForTarget,
  markDesktopSubscriptionActiveVerified,
  recordDesktopAutoSyncError,
  resetDesktopSubscriptionGateCacheForTesting,
  shouldNotifyDesktopAuthRevokedToast,
  SILENT_AUTO_SYNC_MAX_DELETE_ITEMS,
  suppressDesktopAutoSyncPrompt
}

export const BAISHOU_CLOUD_AUTO_SYNC_UPDATED_EVENT = 'baishou:official-cloud-auto-sync-updated'
export const BAISHOU_CLOUD_AUTO_SYNC_TRIGGER_EVENT = 'baishou:official-cloud-auto-sync-trigger'
export const BAISHOU_CLOUD_SERVER_UNREACHABLE_EVENT = 'baishou:official-cloud-server-unreachable'
export const BAISHOU_CLOUD_PENDING_CHANGES_EVENT = 'baishou:official-cloud-pending-changes'
const PENDING_AUTO_SYNC_TRIGGER_TTL_MS = 15_000

export type DesktopCloudAutoSyncTriggerReason =
  | 'dek-unlocked'
  | 'cloud-sync-enabled'
  | 'workspace-switched'

const SERVER_UNREACHABLE_RE =
  /fetch failed|failed to fetch|network request failed|networkerror|err_network|err_connection|econnrefused|etimedout|enotfound|ehostunreach|econnreset|socket hang up|load failed|http 502|http 503|http 504/i

export function isOfficialCloudServerUnreachableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '')
  return SERVER_UNREACHABLE_RE.test(msg)
}

export function notifyOfficialCloudServerUnreachable(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(BAISHOU_CLOUD_SERVER_UNREACHABLE_EVENT))
  }
}

export function notifyOfficialCloudPendingChanges(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(BAISHOU_CLOUD_PENDING_CHANGES_EVENT))
  }
}

let pendingDesktopCloudAutoSyncTriggerAtMs = 0
const SILENT_ACTIVE_SUB_CACHE_TTL_MS = 5 * 60_000
const MANUAL_ACTIVE_SUB_CACHE_TTL_MS = 60_000

/**
 * 在解锁加密密码、开启官方云同步或完成多账号目录切换后立即清除弹窗冷却并通知后台同步协程立刻触发。
 * 同时记录短期 pending 标记，避免 TitleBar 胶囊尚未挂载时事件丢失。
 */
export function emitDesktopCloudAutoSyncTrigger(
  reason: DesktopCloudAutoSyncTriggerReason,
  nowMs = Date.now()
): void {
  clearDesktopAutoSyncPromptSuppression()
  pendingDesktopCloudAutoSyncTriggerAtMs = nowMs
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent(BAISHOU_CLOUD_AUTO_SYNC_TRIGGER_EVENT, { detail: { reason } })
    )
  }
}

export function consumePendingDesktopCloudAutoSyncTrigger(nowMs = Date.now()): boolean {
  const ts = pendingDesktopCloudAutoSyncTriggerAtMs
  pendingDesktopCloudAutoSyncTriggerAtMs = 0
  return ts > 0 && nowMs - ts >= 0 && nowMs - ts <= PENDING_AUTO_SYNC_TRIGGER_TTL_MS
}
export async function notifyOfficialCloudSyncedNow(): Promise<void> {
  const iso = new Date().toISOString()
  await window.api?.baishouCloud?.recordLastSyncedAt?.(iso).catch(() => {})
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent(BAISHOU_CLOUD_AUTO_SYNC_UPDATED_EVENT, { detail: { lastSyncedAt: iso } })
    )
  }
}

export function summarizeSyncResult(result: IncrementalSyncResult) {
  return {
    uploaded: result.uploaded.length,
    downloaded: result.downloaded.length,
    deletedRemote: result.deletedRemote.length,
    deletedLocal: result.deletedLocal.length,
    conflicts: result.conflicted.length,
    skipped: result.skipped.length,
    duration: result.duration,
    sessionId: result.sessionId
  }
}

export type OfficialCloudAutoSyncReason = 'local-mutation' | 'remote-head' | 'patrol'
export type SyncSummaryResult = ReturnType<typeof summarizeSyncResult>

export const sharedDesktopSyncCoordinator: {
  inFlightPromise: Promise<SyncSummaryResult | null> | null
  wantsManualFeedback: boolean
  followUpMode: 'none' | 'patrol' | 'full'
  followUpReason: OfficialCloudAutoSyncReason | null
  consecutiveRevisionConflictFollowUps: number
  consecutiveRemoteHeadFollowUps: number
} = {
  inFlightPromise: null,
  wantsManualFeedback: false,
  followUpMode: 'none',
  followUpReason: null,
  consecutiveRevisionConflictFollowUps: 0,
  consecutiveRemoteHeadFollowUps: 0
}

export function resetOrchestratedSyncCoordinatorForTesting(): void {
  sharedDesktopSyncCoordinator.inFlightPromise = null
  sharedDesktopSyncCoordinator.wantsManualFeedback = false
  sharedDesktopSyncCoordinator.followUpMode = 'none'
  sharedDesktopSyncCoordinator.followUpReason = null
  sharedDesktopSyncCoordinator.consecutiveRevisionConflictFollowUps = 0
  sharedDesktopSyncCoordinator.consecutiveRemoteHeadFollowUps = 0
  pendingDesktopCloudAutoSyncTriggerAtMs = 0
}

export function queueOfficialCloudFollowUpSync(
  mode: 'patrol' | 'full' = 'full',
  reason?: OfficialCloudAutoSyncReason
): void {
  if (mode === 'full' || sharedDesktopSyncCoordinator.followUpMode === 'none') {
    sharedDesktopSyncCoordinator.followUpMode = mode
    const resolvedReason: OfficialCloudAutoSyncReason =
      reason ?? (mode === 'patrol' ? 'patrol' : 'local-mutation')
    if (
      mode === 'full' ||
      sharedDesktopSyncCoordinator.followUpReason === null ||
      sharedDesktopSyncCoordinator.followUpReason === 'patrol'
    ) {
      sharedDesktopSyncCoordinator.followUpReason = resolvedReason
    }
  }
}

/**
 * 桌面端远端轻巡检 / 窗口切前台 10ms `GET /v1/sync/head` 游标预检：
 * 若云端游标无推进且未发生清库回档、订阅有效则直接返回 `false` 跳过全盘扫描。
 */
export async function shouldProceedAfterDesktopPatrolHeadCheck(): Promise<boolean> {
  const checkHead = (
    window as unknown as {
      api?: {
        baishouCloud?: {
          checkRemoteHead?: () => Promise<{
            headRevision?: number
            hasRemoteChanges: boolean
            localHeadRevision?: number | null
            subscriptionStatus: string
          }>
        }
      }
    }
  ).api?.baishouCloud?.checkRemoteHead
  if (typeof checkHead !== 'function') return true
  try {
    const headCheck = await checkHead()
    if (headCheck.subscriptionStatus !== 'active') {
      invalidateDesktopSubscriptionGateCache()
      return false
    }
    const remoteResetBelowLocal =
      typeof headCheck.localHeadRevision === 'number' &&
      headCheck.localHeadRevision > 0 &&
      typeof headCheck.headRevision === 'number' &&
      headCheck.headRevision < headCheck.localHeadRevision
    // 首次尚未同步过官方云（localHeadRevision === null）或云端清库回档时允许进入规划对账
    return (
      headCheck.hasRemoteChanges || headCheck.localHeadRevision === null || remoteResetBelowLocal
    )
  } catch (err: unknown) {
    if (isBaiShouCloudSubscriptionError(err)) {
      invalidateDesktopSubscriptionGateCache()
    }
    recordDesktopAutoSyncError()
    return false
  }
}

export async function readDesktopIncrementalSyncConfig(): Promise<S3SyncConfig | null> {
  try {
    return (await window.api.incrementalSync.getConfig()) as S3SyncConfig
  } catch {
    return null
  }
}

export function resolveDesktopSyncNotReadyMessage(
  config: S3SyncConfig | null,
  t: TFunction
): string {
  if (config?.enabled === false) {
    return t('data_sync.error_sync_disabled', '请先在设置中开启「文件同步」开关后再同步')
  }
  return t('data_sync.error_not_configured', '同步服务尚未启用或配置不完整')
}

export async function resolveConfirmPlanWithDriftCheck(params: {
  stalePreview: IncrementalSyncPlanPreview
  replanRunOptions: IncrementalSyncRunOptions
  previousFingerprint: string | null
  highDivergenceConfirmed: boolean
  deletePropagationChoiceProvided: boolean
  onRetry: (retryIndex: number, maxRetries: number) => void
}): Promise<{
  preview: IncrementalSyncPlanPreview
  needsReplan: boolean
  vaultRegistryChanged: boolean
  localTreeDrifted: boolean
  remoteManifestDrifted: boolean
  nextFingerprint: string | null
}> {
  const {
    stalePreview,
    replanRunOptions,
    previousFingerprint,
    highDivergenceConfirmed,
    deletePropagationChoiceProvided,
    onRetry
  } = params

  const currentFingerprint = await withSyncIpcTimeoutAndRetry(
    () => window.api.incrementalSync.readVaultRegistryFingerprint(),
    { timeoutMs: SYNC_IPC_FAST_TIMEOUT_MS, onRetry }
  )
  const vaultRegistryChanged =
    previousFingerprint != null && previousFingerprint !== currentFingerprint

  let localTreeDrifted = false
  let remoteManifestDrifted = false
  if (stalePreview.planReuseBaseline) {
    const drift = await withSyncIpcTimeoutAndRetry(
      () => window.api.incrementalSync.evaluatePlanDrift(stalePreview.planReuseBaseline!),
      { timeoutMs: SYNC_IPC_PLAN_TIMEOUT_MS, onRetry }
    )
    localTreeDrifted = drift.localTreeDrifted
    remoteManifestDrifted = drift.remoteManifestDrifted
  }

  const { needsReplan } = resolveIncrementalSyncConfirmReplan({
    stalePreview,
    planPreparedAtMs: stalePreview.planReuseBaseline?.preparedAtMs ?? null,
    planReuseBaseline: stalePreview.planReuseBaseline,
    vaultRegistryChanged,
    highDivergenceConfirmed,
    deletePropagationChoiceProvided,
    drift: { localTreeDrifted, remoteManifestDrifted }
  })

  let preview = stalePreview
  let nextFingerprint = previousFingerprint
  if (needsReplan) {
    preview = await withSyncIpcTimeoutAndRetry(
      () => window.api.incrementalSync.planSync(replanRunOptions),
      { timeoutMs: SYNC_IPC_PLAN_TIMEOUT_MS, onRetry }
    )
    nextFingerprint = await withSyncIpcTimeoutAndRetry(
      () => window.api.incrementalSync.readVaultRegistryFingerprint(),
      { timeoutMs: SYNC_IPC_FAST_TIMEOUT_MS, onRetry }
    )
  }

  return {
    preview,
    needsReplan,
    vaultRegistryChanged,
    localTreeDrifted,
    remoteManifestDrifted,
    nextFingerprint
  }
}

export interface OfficialCloudSyncGateResult {
  allowed: boolean
  status: BaiShouCloudSubscriptionStatus | null
  readonlyGrace?: boolean
  warningMessage?: string
}

export interface ReadonlyGracePlanCheckResult {
  canPull: boolean
  message?: string
  skippedUploadsNotice?: string | null
}

/**
 * 判断当前目录同步配置绑定的官方云 userId 是否与当前登录账号冲突。
 */
export function hasDesktopCrossAccountSyncConflict(
  syncConfig: Pick<S3SyncConfig, 'target' | 'cloudUserId'> | null | undefined,
  sessionUserId: string | null | undefined
): boolean {
  if (syncConfig?.target !== 'baishou-cloud') return false
  const cfgUid = syncConfig.cloudUserId?.trim() || ''
  const activeUid = sessionUserId?.trim() || ''
  return Boolean(cfgUid && activeUid && cfgUid !== activeUid)
}

/**
 * Verifies official-cloud login, E2EE unlock, workspace account ownership, and live/cached subscription status
 * BEFORE starting `planSync()` or `orchestratedSync()`.
 * - Cross-account directory conflict (`cloudUserId !== session.user.id` or `inspectWorkspaceBinding().required`): strictly blocked.
 * - Silent auto-sync (`silent === true`): strictly allowed ONLY when `status === 'active'`.
 * - Manual sync (`silent === false`):
 *   - `'active'`: full bidirectional sync allowed.
 *   - `'expired_readonly'`: 30-day read-only grace period allowed (download-only pull, upfront block if only uploads).
 *   - `'inactive' | 'expired_frozen' | 'expired_purged' | null`: blocked upfront with a gentle toast.
 */
export async function verifyOfficialCloudSubscriptionForSync(
  silent: boolean,
  t: TFunction,
  syncConfigOrNowMs?: S3SyncConfig | number | null,
  explicitNowMs?: number
): Promise<OfficialCloudSyncGateResult> {
  const syncConfig = typeof syncConfigOrNowMs === 'number' ? null : (syncConfigOrNowMs ?? null)
  const nowMs =
    typeof syncConfigOrNowMs === 'number' ? syncConfigOrNowMs : (explicitNowMs ?? Date.now())
  const api = window.api?.baishouCloud
  if (!api?.getSessionState) {
    return { allowed: !silent, status: null }
  }

  let cachedStatus: BaiShouCloudSubscriptionStatus | null = null
  let sessionScopeKey = ''
  let activeUserId: string | null = null
  try {
    const session = await api.getSessionState()
    if (!session?.loggedIn || !session?.unlocked) {
      invalidateDesktopSubscriptionGateCache()
      return {
        allowed: false,
        status: null,
        warningMessage: !silent
          ? t('official_cloud.toast_unlock_required', '请先登录并验证云同步加密密码后再同步')
          : undefined
      }
    }
    cachedStatus = session.subscriptionStatus ?? null
    activeUserId = session.user?.id ?? null
    if (session.apiBaseUrl && session.user?.id) {
      sessionScopeKey = `${session.apiBaseUrl}::${session.user.id}`
    }
  } catch {
    if (silent) return { allowed: false, status: null }
  }

  const crossAccountWarning = !silent
    ? t('official_cloud.workspace_switch_modal_title', '检测到切换官方云账号')
    : undefined

  if (hasDesktopCrossAccountSyncConflict(syncConfig, activeUserId)) {
    return {
      allowed: false,
      status: cachedStatus,
      warningMessage: crossAccountWarning
    }
  }

  const inspectWorkspaceBinding = (
    api as { inspectWorkspaceBinding?: () => Promise<{ required?: boolean } | null> }
  ).inspectWorkspaceBinding
  if (typeof inspectWorkspaceBinding === 'function') {
    try {
      const switchPrompt = await inspectWorkspaceBinding()
      if (switchPrompt?.required) {
        return {
          allowed: false,
          status: cachedStatus,
          warningMessage: crossAccountWarning
        }
      }
    } catch {
      // 兼容旧主进程或 IPC 瞬时异常时沿用 cloudUserId 校验结果
    }
  }

  const cacheTtlMs = silent ? SILENT_ACTIVE_SUB_CACHE_TTL_MS : MANUAL_ACTIVE_SUB_CACHE_TTL_MS
  if (
    cachedStatus === 'active' &&
    hasValidDesktopSubscriptionActiveCache(sessionScopeKey, cacheTtlMs, nowMs)
  ) {
    return { allowed: true, status: 'active' }
  }

  let effectiveStatus: BaiShouCloudSubscriptionStatus | null = cachedStatus
  let overviewNetworkFailed = false
  if (api.getAccountOverview) {
    try {
      const overview = await api.getAccountOverview()
      effectiveStatus = resolveEffectiveBaiShouCloudSubscriptionStatus(
        overview?.subscription,
        nowMs
      )
      if (effectiveStatus === 'active' && sessionScopeKey) {
        markDesktopSubscriptionActiveVerified(
          sessionScopeKey,
          nowMs,
          overview?.subscription?.currentPeriodEnd
        )
      } else {
        invalidateDesktopSubscriptionGateCache()
      }
    } catch {
      overviewNetworkFailed = true
    }
  }

  if (silent) {
    if (overviewNetworkFailed) {
      return {
        allowed: false,
        status: effectiveStatus
      }
    }
    return {
      allowed: effectiveStatus === 'active',
      status: effectiveStatus
    }
  }

  if (effectiveStatus === 'active') {
    return { allowed: true, status: 'active' }
  }

  if (effectiveStatus === 'expired_readonly') {
    return { allowed: true, status: 'expired_readonly', readonlyGrace: true }
  }

  const warningMessage =
    effectiveStatus === 'inactive' || !effectiveStatus
      ? t(
          'official_cloud.toast_sync_need_subscribe',
          '当前尚未开通有效订阅，请先开通订阅方案后再开启云同步'
        )
      : t(
          'official_cloud.toast_sync_expired_paused',
          '当前会员已到期暂停，请先续费订阅后再恢复云同步'
        )

  return {
    allowed: false,
    status: effectiveStatus,
    warningMessage
  }
}

/**
 * Inspects a generated sync plan during the 30-day read-only grace period (`expired_readonly`)
 * so local uploads never execute mid-way and fail with HTTP 403.
 */
export function inspectReadonlyGracePlan(
  preview: IncrementalSyncPlanPreview,
  t: TFunction
): ReadonlyGracePlanCheckResult {
  const hasUploadsOrRemoteDeletes = preview.items.some(
    (item) =>
      item.action === 'upload' ||
      item.action === 'delete-remote' ||
      item.action === 'conflict-resolved'
  )
  const hasDownloads = preview.items.some(
    (item) => item.action === 'download' || item.action === 'delete-local'
  )

  if (!hasDownloads && hasUploadsOrRemoteDeletes) {
    return {
      canPull: false,
      message: t(
        'official_cloud.toast_readonly_grace_upload_blocked',
        '当前会员处于 30 天只读宽限期，暂不支持上传新增或修改内容，续费后即可恢复双向同步'
      )
    }
  }

  return {
    canPull: true,
    skippedUploadsNotice: hasUploadsOrRemoteDeletes
      ? t(
          'official_cloud.toast_readonly_grace_pull_only',
          '当前会员处于 30 天只读宽限期，已为你拉取云端更新；本地新增或修改内容需续费后上传'
        )
      : null
  }
}
