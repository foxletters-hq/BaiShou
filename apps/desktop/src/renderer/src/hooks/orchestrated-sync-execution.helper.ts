import type { TFunction } from 'i18next'
import { useSyncStore } from '@baishou/store'
import {
  assertSyncConfirmAllowed,
  canExecuteIncrementalSyncPlan,
  formatIncrementalSyncPlanReconfirmNotice,
  formatSilentSyncConflictToast,
  formatSyncCompletionDialogContent,
  isBaiShouCloudSubscriptionError,
  isIncrementalSyncReady,
  logger,
  resolvePlanConfirmEligibleAt,
  runIncrementalSyncWithDivergenceConfirmation,
  shouldRequireIncrementalSyncReconfirmAfterReplan,
  shouldScheduleRemoteHeadFollowUp,
  shouldScheduleRevisionConflictFollowUp,
  type IncrementalSyncPlanPreview,
  type IncrementalSyncResult,
  type IncrementalSyncRunOptions,
  type SyncDeletePropagationChoice
} from '@baishou/shared'
import { friendlySyncError } from '../utils/friendly-sync-error'
import { withSyncProgressStallAndRetry } from '../utils/sync-ipc-timeout'
import {
  clearDesktopAutoSyncPromptSuppression,
  handleDesktopSyncOperationError,
  invalidateDesktopSubscriptionGateCache,
  isOfficialCloudServerUnreachableError,
  notifyOfficialCloudServerUnreachable,
  notifyOfficialCloudSyncedNow,
  queueOfficialCloudFollowUpSync,
  readDesktopIncrementalSyncConfig,
  resolveConfirmPlanWithDriftCheck,
  resolveDesktopSyncNotReadyMessage,
  sharedDesktopSyncCoordinator,
  summarizeSyncResult,
  type SyncSummaryResult
} from './official-cloud-sync-guard.helper'

export interface SyncToastApi {
  showSuccess: (msg: string) => void
  showWarning: (msg: string) => void
  showError: (msg: string) => void
}

export interface SyncDialogApi {
  confirm: (message: string, title?: string) => Promise<boolean>
  alert: (message: string, title?: string) => Promise<void> | void
}

type DesktopSyncStoreState = ReturnType<typeof useSyncStore.getState>

export interface SyncStoreMutators {
  setStatus: DesktopSyncStoreState['setStatus']
  setMessage: DesktopSyncStoreState['setMessage']
  setSyncResult: DesktopSyncStoreState['setSyncResult']
  setProgress: DesktopSyncStoreState['setProgress']
  setPlanNotice: DesktopSyncStoreState['setPlanNotice']
  showPlanConfirmDialog: (preview: IncrementalSyncPlanPreview, eligibleAt: number) => void
  clearPlanPreview: DesktopSyncStoreState['clearPlanPreview']
  resetSyncIdleUi: () => void
}

export function extractDesktopSyncErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  if (typeof err === 'string') return err
  if (err && typeof err === 'object' && 'message' in err) {
    const raw = (err as { message?: unknown }).message
    if (typeof raw === 'string') return raw
  }
  return ''
}

export async function executeOrchestratedSyncRun(params: {
  initialRunOptions?: IncrementalSyncRunOptions
  uiOptions?: {
    silentSuccessToast?: boolean
    isOfficialCloud?: boolean
    showCompletionDialog?: boolean
    isFirstSync?: boolean
  }
  mutators: Pick<SyncStoreMutators, 'setStatus' | 'setMessage' | 'setSyncResult' | 'setProgress'>
  notifySyncRetry: (retryIndex: number, maxRetries: number) => void
  confirmHighDivergence: (divergence: number, limit: number) => Promise<boolean>
  t: TFunction
  toast: SyncToastApi
  dialog: SyncDialogApi
}): Promise<SyncSummaryResult | null> {
  const {
    initialRunOptions,
    uiOptions,
    mutators,
    notifySyncRetry,
    confirmHighDivergence,
    t,
    toast,
    dialog
  } = params

  mutators.setStatus('syncing')
  mutators.setMessage(t('data_sync.syncing', 'Syncing...'))
  mutators.setSyncResult(null)
  mutators.setProgress({ phase: 'scanning', current: 0, total: 0 })

  let result: IncrementalSyncResult | null = null
  try {
    result = await runIncrementalSyncWithDivergenceConfirmation<IncrementalSyncResult>(
      (runOptions) =>
        withSyncProgressStallAndRetry(
          () =>
            window.api.incrementalSync.orchestratedSync({
              ...initialRunOptions,
              ...runOptions
            }),
          (onBeat) => window.api.incrementalSync.onSyncProgress(() => onBeat()),
          { onRetry: notifySyncRetry }
        ),
      confirmHighDivergence
    )
  } catch (err: unknown) {
    if (uiOptions?.isOfficialCloud && isBaiShouCloudSubscriptionError(err)) {
      invalidateDesktopSubscriptionGateCache()
    }
    mutators.setProgress(null)
    throw err
  }

  if (!result) {
    mutators.setProgress(null)
    mutators.setStatus('idle')
    mutators.setMessage('')
    return null
  }

  const summary = summarizeSyncResult(result)
  mutators.setSyncResult(result)
  mutators.setProgress(null)
  mutators.setMessage(t('data_sync.sync_completed', 'Sync Completed'))
  mutators.setStatus('success')
  if (uiOptions?.isOfficialCloud) await notifyOfficialCloudSyncedNow()

  const revisionConflictCount = result.revisionConflicts?.length ?? 0
  if (
    uiOptions?.isOfficialCloud &&
    shouldScheduleRevisionConflictFollowUp({
      revisionConflictCount,
      consecutiveFollowUpCount: sharedDesktopSyncCoordinator.consecutiveRevisionConflictFollowUps
    })
  ) {
    sharedDesktopSyncCoordinator.consecutiveRevisionConflictFollowUps += 1
    queueOfficialCloudFollowUpSync('full', 'remote-head')
  } else if (revisionConflictCount === 0) {
    sharedDesktopSyncCoordinator.consecutiveRevisionConflictFollowUps = 0
  }

  if (
    uiOptions?.isOfficialCloud &&
    shouldScheduleRemoteHeadFollowUp({
      pendingRemoteHeadRevision: result.pendingRemoteHeadRevision,
      consecutiveFollowUpCount: sharedDesktopSyncCoordinator.consecutiveRemoteHeadFollowUps
    })
  ) {
    sharedDesktopSyncCoordinator.consecutiveRemoteHeadFollowUps += 1
    queueOfficialCloudFollowUpSync('full', 'remote-head')
  } else if (result.pendingRemoteHeadRevision == null) {
    sharedDesktopSyncCoordinator.consecutiveRemoteHeadFollowUps = 0
  }

  if (uiOptions?.showCompletionDialog) {
    const completion = formatSyncCompletionDialogContent({
      isFirstSync: Boolean(uiOptions.isFirstSync),
      isOfficialCloud: Boolean(uiOptions.isOfficialCloud),
      uploaded: summary.uploaded,
      downloaded: summary.downloaded,
      deletedLocal: summary.deletedLocal,
      deletedRemote: summary.deletedRemote,
      conflictedPaths: result.conflicted ?? [],
      t: (key, opts) => t(key, opts)
    })
    void dialog.alert(completion.message, completion.title)
  } else {
    const conflictNotice = formatSilentSyncConflictToast({
      conflictedPaths: result.conflicted ?? [],
      t: (key, opts) => t(key, opts)
    })
    if (conflictNotice) {
      toast.showWarning(conflictNotice.message)
    } else if (!uiOptions?.silentSuccessToast) {
      toast.showSuccess(t('data_sync.sync_completed', 'Sync Completed'))
    }
  }
  return summary
}

export async function executeConfirmSyncPlanFlow(params: {
  deletePropagationChoice?: SyncDeletePropagationChoice
  planVaultRegistryFingerprintRef: { current: string | null }
  mutators: SyncStoreMutators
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
    deletePropagationChoice,
    planVaultRegistryFingerprintRef,
    mutators,
    notifySyncRetry,
    runOrchestratedSync,
    t,
    toast
  } = params

  const { planPreview: stalePreview, planConfirmEligibleAt } = useSyncStore.getState()
  if (!stalePreview) return null

  const syncConfig = await readDesktopIncrementalSyncConfig()
  if (!isIncrementalSyncReady(syncConfig)) {
    mutators.clearPlanPreview()
    const errorMessage = resolveDesktopSyncNotReadyMessage(syncConfig, t)
    mutators.setProgress(null)
    mutators.setMessage(errorMessage)
    mutators.setStatus('idle')
    toast.showWarning(errorMessage)
    return null
  }
  if (stalePreview.requiresDeletePropagationChoice && !deletePropagationChoice) return null

  try {
    assertSyncConfirmAllowed({
      canExecuteSync: canExecuteIncrementalSyncPlan(stalePreview),
      eligibleAtMs: planConfirmEligibleAt
    })
  } catch {
    return null
  }

  const initialRunOptions: IncrementalSyncRunOptions | undefined =
    stalePreview.requiresHighDivergenceConfirm ? { highDivergenceConfirmed: true } : undefined
  const isOfficialCloud = syncConfig?.target === 'baishou-cloud'

  try {
    const replanRunOptions: IncrementalSyncRunOptions = {
      ...initialRunOptions,
      unknownVaultPaths: stalePreview.boundaryIssues.unknownVaultPaths,
      ...(deletePropagationChoice ? { deletePropagationChoice } : {})
    }
    const evaluated = await resolveConfirmPlanWithDriftCheck({
      stalePreview,
      replanRunOptions,
      previousFingerprint: planVaultRegistryFingerprintRef.current,
      highDivergenceConfirmed: Boolean(initialRunOptions?.highDivergenceConfirmed),
      deletePropagationChoiceProvided: Boolean(deletePropagationChoice),
      onRetry: notifySyncRetry
    })
    const {
      preview,
      needsReplan,
      vaultRegistryChanged,
      localTreeDrifted,
      remoteManifestDrifted,
      nextFingerprint
    } = evaluated
    planVaultRegistryFingerprintRef.current = nextFingerprint

    if (preview.changeCount === 0 && preview.warnings.length === 0) {
      mutators.clearPlanPreview()
      if (isOfficialCloud) await notifyOfficialCloudSyncedNow()
      toast.showSuccess(t('data_sync.plan_up_to_date', '本地与云端已一致，无需同步'))
      mutators.resetSyncIdleUi()
      return null
    }

    if (
      shouldRequireIncrementalSyncReconfirmAfterReplan(
        needsReplan,
        stalePreview,
        preview,
        Boolean(deletePropagationChoice),
        Boolean(initialRunOptions?.highDivergenceConfirmed)
      )
    ) {
      const { notice, changedKeys } = formatIncrementalSyncPlanReconfirmNotice({
        before: stalePreview,
        after: preview,
        localTreeDrifted,
        remoteManifestDrifted,
        vaultRegistryChanged,
        t
      })
      logger.warn('[IncrementalSync] plan changed after replan, require reconfirm', {
        vaultRegistryChanged,
        localTreeDrifted,
        remoteManifestDrifted,
        staleChangeCount: stalePreview.changeCount,
        freshChangeCount: preview.changeCount,
        changedKeys: changedKeys.slice(0, 8)
      })
      mutators.showPlanConfirmDialog(preview, resolvePlanConfirmEligibleAt(preview))
      mutators.setPlanNotice(notice)
      mutators.resetSyncIdleUi()
      toast.showWarning(notice)
      return null
    }

    if (preview.requiresDeletePropagationChoice && !deletePropagationChoice) {
      mutators.showPlanConfirmDialog(preview, resolvePlanConfirmEligibleAt(preview))
      mutators.resetSyncIdleUi()
      return null
    }

    const isFirstSync = Boolean(preview.isFirstSync || stalePreview.isFirstSync)
    clearDesktopAutoSyncPromptSuppression()
    mutators.clearPlanPreview()
    mutators.setStatus('syncing')
    mutators.setProgress({
      phase: 'comparing',
      current: 0,
      total: 1,
      statusText: 'data_sync.progress_registering_vaults'
    })
    return await runOrchestratedSync(replanRunOptions, {
      isOfficialCloud,
      showCompletionDialog: true,
      isFirstSync
    })
  } catch (e: unknown) {
    if (isOfficialCloud) {
      handleDesktopSyncOperationError(e, { isOfficialCloud: true, recordCooldown: true })
      if (isOfficialCloudServerUnreachableError(e)) {
        notifyOfficialCloudServerUnreachable()
      }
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
