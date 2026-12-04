import type { TFunction } from 'i18next'
import type { IncrementalSyncRunOptions } from '@baishou/shared'
import {
  isIncrementalSyncReady,
  resolvePlanConfirmEligibleAt,
  shouldScheduleRemoteHeadFollowUp
} from '@baishou/shared'
import { friendlySyncError } from '../utils/friendly-sync-error'
import {
  SYNC_IPC_FAST_TIMEOUT_MS,
  SYNC_IPC_PLAN_TIMEOUT_MS,
  withSyncIpcTimeoutAndRetry
} from '../utils/sync-ipc-timeout'
import {
  canSurfaceDesktopAutoSyncPrompt,
  handleDesktopSyncOperationError,
  hasDesktopCrossAccountSyncConflict,
  inspectReadonlyGracePlan,
  isOfficialCloudServerUnreachableError,
  isPlanSafeForSilentAutoSync,
  isSeamlessAutoSyncAllowedForTarget,
  notifyOfficialCloudPendingChanges,
  notifyOfficialCloudServerUnreachable,
  notifyOfficialCloudSyncedNow,
  queueOfficialCloudFollowUpSync,
  readDesktopIncrementalSyncConfig,
  resolveDesktopSyncNotReadyMessage,
  sharedDesktopSyncCoordinator,
  shouldProceedAfterDesktopPatrolHeadCheck,
  verifyOfficialCloudSubscriptionForSync,
  type OfficialCloudAutoSyncReason,
  type SyncSummaryResult
} from './official-cloud-sync-guard.helper'
import {
  extractDesktopSyncErrorMessage,
  type SyncStoreMutators,
  type SyncToastApi
} from './orchestrated-sync-execution.helper'

export async function executePlannedSyncTask(params: {
  silent: boolean
  reason: OfficialCloudAutoSyncReason
  planVaultRegistryFingerprintRef: { current: string | null }
  mutators: Pick<
    SyncStoreMutators,
    | 'setStatus'
    | 'setMessage'
    | 'setSyncResult'
    | 'setProgress'
    | 'showPlanConfirmDialog'
    | 'resetSyncIdleUi'
  >
  notifySyncRetry: (retryIndex: number, maxRetries: number) => void
  runOrchestratedSync: (
    initialRunOptions?: IncrementalSyncRunOptions,
    uiOptions?: {
      silentSuccessToast?: boolean
      isOfficialCloud?: boolean
      showCompletionDialog?: boolean
      isFirstSync?: boolean
    }
  ) => Promise<SyncSummaryResult | null>
  t: TFunction
  toast: SyncToastApi
}): Promise<SyncSummaryResult | null> {
  const {
    silent,
    reason,
    planVaultRegistryFingerprintRef,
    mutators,
    notifySyncRetry,
    runOrchestratedSync,
    t,
    toast
  } = params

  const syncConfig = await readDesktopIncrementalSyncConfig()
  const isOfficialCloud = isSeamlessAutoSyncAllowedForTarget(syncConfig?.target)
  if (silent && !isOfficialCloud && !sharedDesktopSyncCoordinator.wantsManualFeedback) {
    return null
  }
  if (!isIncrementalSyncReady(syncConfig)) {
    if (!silent || sharedDesktopSyncCoordinator.wantsManualFeedback) {
      const errorMessage = resolveDesktopSyncNotReadyMessage(syncConfig, t)
      mutators.setProgress(null)
      mutators.setMessage(errorMessage)
      mutators.setStatus('idle')
      toast.showWarning(errorMessage)
    }
    return null
  }

  if (silent && isOfficialCloud && reason === 'patrol') {
    if (!(await shouldProceedAfterDesktopPatrolHeadCheck())) {
      return null
    }
  }

  mutators.setStatus('planning')
  mutators.setMessage(t('data_sync.planning', '正在分析同步变更…'))
  if (!silent) mutators.setSyncResult(null)
  mutators.setProgress(null)

  let readonlyGrace = false
  if (isOfficialCloud) {
    const subGate = await verifyOfficialCloudSubscriptionForSync(silent, t, syncConfig)
    if (!subGate.allowed) {
      mutators.setProgress(null)
      mutators.setStatus('idle')
      if ((!silent || sharedDesktopSyncCoordinator.wantsManualFeedback) && subGate.warningMessage) {
        mutators.setMessage(subGate.warningMessage)
        toast.showWarning(subGate.warningMessage)
      }
      return null
    }
    readonlyGrace = Boolean(subGate.readonlyGrace)
  }

  try {
    const preview = await withSyncIpcTimeoutAndRetry(() => window.api.incrementalSync.planSync(), {
      timeoutMs: SYNC_IPC_PLAN_TIMEOUT_MS,
      onRetry: notifySyncRetry
    })

    const shouldShowUserToast = !silent || sharedDesktopSyncCoordinator.wantsManualFeedback

    if (preview.changeCount === 0 && preview.warnings.length === 0) {
      if (isOfficialCloud) {
        if (
          shouldScheduleRemoteHeadFollowUp({
            pendingRemoteHeadRevision: preview.pendingRemoteHeadRevision,
            consecutiveFollowUpCount: sharedDesktopSyncCoordinator.consecutiveRemoteHeadFollowUps
          })
        ) {
          sharedDesktopSyncCoordinator.consecutiveRemoteHeadFollowUps += 1
          queueOfficialCloudFollowUpSync('full', 'remote-head')
        } else {
          if (preview.pendingRemoteHeadRevision == null) {
            sharedDesktopSyncCoordinator.consecutiveRemoteHeadFollowUps = 0
          }
          await notifyOfficialCloudSyncedNow()
        }
      }
      mutators.resetSyncIdleUi()
      if (shouldShowUserToast && sharedDesktopSyncCoordinator.followUpMode === 'none') {
        toast.showSuccess(t('data_sync.plan_up_to_date', '本地与云端已一致，无需同步'))
      }
      return null
    }

    if (isOfficialCloud && readonlyGrace) {
      const graceCheck = inspectReadonlyGracePlan(preview, t)
      if (!graceCheck.canPull) {
        mutators.resetSyncIdleUi()
        if (graceCheck.message) toast.showWarning(graceCheck.message)
        return null
      }
      const pullSummary = await runOrchestratedSync(
        { downloadOnly: true },
        {
          silentSuccessToast: Boolean(graceCheck.skippedUploadsNotice),
          isOfficialCloud: true
        }
      )
      if (graceCheck.skippedUploadsNotice) {
        toast.showWarning(graceCheck.skippedUploadsNotice)
      }
      return pullSummary
    }

    if (isOfficialCloud) {
      const [latestConfig, latestSession] = await Promise.all([
        readDesktopIncrementalSyncConfig(),
        window.api?.baishouCloud?.getSessionState?.().catch(() => null) ?? Promise.resolve(null)
      ])
      const crossAccountConflict = hasDesktopCrossAccountSyncConflict(
        latestConfig,
        latestSession?.user?.id
      )
      const stillOfficialCloud =
        !crossAccountConflict &&
        isSeamlessAutoSyncAllowedForTarget(latestConfig?.target) &&
        latestConfig?.enabled === true
      if (crossAccountConflict) {
        mutators.resetSyncIdleUi()
        return null
      }
      if (!stillOfficialCloud) {
        if (silent && !sharedDesktopSyncCoordinator.wantsManualFeedback) {
          mutators.resetSyncIdleUi()
          return null
        }
      } else if (isPlanSafeForSilentAutoSync(preview, latestConfig?.target)) {
        return await runOrchestratedSync(undefined, {
          silentSuccessToast: !shouldShowUserToast,
          isOfficialCloud: true
        })
      }
    }

    if (isOfficialCloud && preview.changeCount > 0) {
      notifyOfficialCloudPendingChanges()
    }

    if (
      silent &&
      !sharedDesktopSyncCoordinator.wantsManualFeedback &&
      !canSurfaceDesktopAutoSyncPrompt()
    ) {
      mutators.resetSyncIdleUi()
      return null
    }

    planVaultRegistryFingerprintRef.current = await withSyncIpcTimeoutAndRetry(
      () => window.api.incrementalSync.readVaultRegistryFingerprint(),
      { timeoutMs: SYNC_IPC_FAST_TIMEOUT_MS, onRetry: notifySyncRetry }
    )
    mutators.showPlanConfirmDialog(preview, resolvePlanConfirmEligibleAt(preview))
    mutators.resetSyncIdleUi()
    return null
  } catch (e: unknown) {
    handleDesktopSyncOperationError(e, {
      isOfficialCloud,
      recordCooldown: silent || isOfficialCloud
    })
    const shouldShowError = !silent || sharedDesktopSyncCoordinator.wantsManualFeedback
    if (!shouldShowError) {
      console.warn('[OfficialCloudAutoSync] background sync skipped:', e)
      mutators.resetSyncIdleUi()
      return null
    }
    if (isOfficialCloud && isOfficialCloudServerUnreachableError(e)) {
      notifyOfficialCloudServerUnreachable()
    }
    const rawMsg = extractDesktopSyncErrorMessage(e)
    const errorMessage = friendlySyncError(
      rawMsg || t('data_sync.sync_unknown_error', 'Unknown error'),
      t
    )
    mutators.setMessage(errorMessage)
    mutators.setStatus('error')
    mutators.setProgress(null)
    toast.showError(errorMessage)
    return null
  }
}
