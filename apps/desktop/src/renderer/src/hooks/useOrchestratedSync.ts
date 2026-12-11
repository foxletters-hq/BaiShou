import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSyncStore } from '@baishou/store'
import { useToast, useDialog } from '@baishou/ui'
import type {
  BaiShouCloudSessionStateDto,
  IncrementalSyncRunOptions,
  SyncDeletePropagationChoice
} from '@baishou/shared'
import { subscribeDesktopVaultScope } from '../cache/desktop-vault-scope'
import {
  BAISHOU_CLOUD_STATUS_CHANGED_EVENT,
  INCREMENTAL_SYNC_CONFIG_CHANGED_EVENT
} from '../lib/incremental-sync-config-events'
import {
  BAISHOU_CLOUD_AUTO_SYNC_TRIGGER_EVENT,
  BAISHOU_CLOUD_AUTO_SYNC_UPDATED_EVENT,
  canRunDesktopAutoSync,
  clearDesktopAutoSyncCooldown,
  clearDesktopAutoSyncPromptSuppression,
  emitDesktopCloudAutoSyncTrigger,
  invalidateDesktopSubscriptionGateCache,
  isPlanSafeForSilentAutoSync,
  isSeamlessAutoSyncAllowedForTarget,
  queueOfficialCloudFollowUpSync,
  resetOrchestratedSyncCoordinatorForTesting,
  sharedDesktopSyncCoordinator,
  suppressDesktopAutoSyncPrompt,
  type DesktopCloudAutoSyncTriggerReason,
  type OfficialCloudAutoSyncReason,
  type SyncSummaryResult
} from './official-cloud-sync-guard.helper'
import {
  executeConfirmSyncPlanFlow,
  executeOrchestratedSyncRun
} from './orchestrated-sync-execution.helper'
import { executePlannedSyncTask } from './orchestrated-sync-trigger.helper'
import { flushActiveDiaryEditorBeforeSync } from '../lib/active-diary-editor-sync-bridge'

export {
  BAISHOU_CLOUD_AUTO_SYNC_TRIGGER_EVENT,
  BAISHOU_CLOUD_AUTO_SYNC_UPDATED_EVENT,
  emitDesktopCloudAutoSyncTrigger,
  isPlanSafeForSilentAutoSync,
  isSeamlessAutoSyncAllowedForTarget,
  queueOfficialCloudFollowUpSync,
  resetOrchestratedSyncCoordinatorForTesting,
  type DesktopCloudAutoSyncTriggerReason,
  type OfficialCloudAutoSyncReason
}

interface DesktopCacheMutationWindow {
  api?: {
    cache?: {
      onDomainMutation?: (cb: (event: { domain?: string; action?: string }) => void) => () => void
    }
  }
}

const sharedConfirmingRef = { current: false }
const sharedPlanVaultRegistryFingerprintRef: { current: string | null } = { current: null }

export function useIncrementalSyncPlanConfirmActions() {
  const { t } = useTranslation()
  const toast = useToast()
  const dialog = useDialog()
  const [isConfirmingPlan, setIsConfirmingPlan] = useState(false)
  const triggerPlannedSyncRef = useRef<
    | ((silent: boolean, reason?: OfficialCloudAutoSyncReason) => Promise<SyncSummaryResult | null>)
    | null
  >(null)

  const setStatus = useSyncStore((s) => s.setStatus)
  const setMessage = useSyncStore((s) => s.setMessage)
  const setSyncResult = useSyncStore((s) => s.setSyncResult)
  const setProgress = useSyncStore((s) => s.setProgress)
  const setPlanNotice = useSyncStore((s) => s.setPlanNotice)
  const showPlanConfirmDialog = useSyncStore((s) => s.showPlanConfirmDialog)
  const clearPlanPreview = useSyncStore((s) => s.clearPlanPreview)

  const resetSyncIdleUi = useCallback(() => {
    setProgress(null)
    setStatus('idle')
    setMessage('')
  }, [setMessage, setProgress, setStatus])

  // 用户续费、切换账号、切换小窝或网络恢复时立即重置 5 分钟自动同步错误冷却
  useEffect(() => {
    let lastSessionIdentity: string | null = null
    let lastSubStatus: string | null = null

    const handleResetCooldown = (): void => {
      clearDesktopAutoSyncCooldown()
    }

    window.addEventListener(BAISHOU_CLOUD_STATUS_CHANGED_EVENT, handleResetCooldown)
    window.addEventListener(INCREMENTAL_SYNC_CONFIG_CHANGED_EVENT, handleResetCooldown)
    window.addEventListener('online', handleResetCooldown)

    const unsubVaultScope = subscribeDesktopVaultScope(handleResetCooldown)
    const unsubMutation = (
      window as unknown as DesktopCacheMutationWindow
    ).api?.cache?.onDomainMutation?.((event) => {
      if (event?.domain === 'vault' && event?.action === 'switch') {
        clearDesktopAutoSyncCooldown()
      }
    })

    const unsubSession = window.api?.baishouCloud?.onSessionUpdated?.(
      (session: BaiShouCloudSessionStateDto) => {
        const nextIdentity =
          session?.loggedIn && session?.user?.id ? `${session.apiBaseUrl}::${session.user.id}` : ''
        const nextSubStatus = session?.subscriptionStatus ?? null
        const identityChanged = lastSessionIdentity !== null && lastSessionIdentity !== nextIdentity
        const subBecameActive = nextSubStatus === 'active' && lastSubStatus !== 'active'

        lastSessionIdentity = nextIdentity
        lastSubStatus = nextSubStatus

        if (identityChanged) {
          invalidateDesktopSubscriptionGateCache()
          clearDesktopAutoSyncCooldown()
        } else if (subBecameActive) {
          clearDesktopAutoSyncCooldown()
        } else if (nextSubStatus !== null && nextSubStatus !== 'active') {
          invalidateDesktopSubscriptionGateCache()
        }
      }
    )

    return () => {
      window.removeEventListener(BAISHOU_CLOUD_STATUS_CHANGED_EVENT, handleResetCooldown)
      window.removeEventListener(INCREMENTAL_SYNC_CONFIG_CHANGED_EVENT, handleResetCooldown)
      window.removeEventListener('online', handleResetCooldown)
      unsubVaultScope()
      unsubMutation?.()
      unsubSession?.()
    }
  }, [])

  const notifySyncRetry = useCallback(
    (retryIndex: number, maxRetries: number) => {
      setMessage(
        t('data_sync.sync_retrying', {
          attempt: retryIndex,
          max: maxRetries,
          defaultValue: `同步请求超时，正在重试 (${retryIndex}/${maxRetries})…`
        })
      )
    },
    [setMessage, t]
  )

  const confirmHighDivergence = useCallback(
    (divergence: number, limit: number) =>
      dialog.confirm(
        t('data_sync.error_divergence_first_sync_confirm_message', { divergence, limit }),
        t('data_sync.error_divergence_first_sync_confirm_title')
      ),
    [dialog, t]
  )

  const runOrchestratedSync = useCallback(
    async (
      initialRunOptions?: IncrementalSyncRunOptions,
      uiOptions?: {
        silentSuccessToast?: boolean
        isOfficialCloud?: boolean
        showCompletionDialog?: boolean
        isFirstSync?: boolean
      }
    ) =>
      executeOrchestratedSyncRun({
        initialRunOptions,
        uiOptions,
        mutators: { setStatus, setMessage, setSyncResult, setProgress },
        notifySyncRetry,
        confirmHighDivergence,
        t,
        toast,
        dialog
      }),
    [
      confirmHighDivergence,
      dialog,
      notifySyncRetry,
      setMessage,
      setProgress,
      setStatus,
      setSyncResult,
      t,
      toast
    ]
  )

  const cancelSyncPlan = useCallback(() => {
    suppressDesktopAutoSyncPrompt()
    sharedPlanVaultRegistryFingerprintRef.current = null
    clearPlanPreview()
  }, [clearPlanPreview])

  const confirmSyncPlan = useCallback(
    async (deletePropagationChoice?: SyncDeletePropagationChoice) => {
      if (sharedConfirmingRef.current) return null
      if (!useSyncStore.getState().planPreview) return null

      sharedConfirmingRef.current = true
      setIsConfirmingPlan(true)
      try {
        return await executeConfirmSyncPlanFlow({
          deletePropagationChoice,
          planVaultRegistryFingerprintRef: sharedPlanVaultRegistryFingerprintRef,
          mutators: {
            setStatus,
            setMessage,
            setSyncResult,
            setProgress,
            setPlanNotice,
            showPlanConfirmDialog,
            clearPlanPreview,
            resetSyncIdleUi
          },
          notifySyncRetry,
          runOrchestratedSync,
          t,
          toast
        })
      } finally {
        sharedConfirmingRef.current = false
        setIsConfirmingPlan(false)
        if (
          sharedDesktopSyncCoordinator.followUpMode !== 'none' &&
          !sharedDesktopSyncCoordinator.inFlightPromise &&
          !useSyncStore.getState().planDialogOpen &&
          canRunDesktopAutoSync()
        ) {
          const nextMode = sharedDesktopSyncCoordinator.followUpMode
          const nextReason =
            sharedDesktopSyncCoordinator.followUpReason ??
            (nextMode === 'patrol' ? 'patrol' : 'remote-head')
          sharedDesktopSyncCoordinator.followUpMode = 'none'
          sharedDesktopSyncCoordinator.followUpReason = null
          setTimeout(() => {
            void triggerPlannedSyncRef.current?.(true, nextReason)
          }, 250)
        }
      }
    },
    [
      clearPlanPreview,
      notifySyncRetry,
      resetSyncIdleUi,
      runOrchestratedSync,
      setMessage,
      setPlanNotice,
      setProgress,
      setStatus,
      setSyncResult,
      showPlanConfirmDialog,
      t,
      toast
    ]
  )

  const triggerPlannedSync = useCallback(
    async (silent: boolean, reason: OfficialCloudAutoSyncReason = 'local-mutation') => {
      if (silent && typeof navigator !== 'undefined' && navigator.onLine === false) {
        return null
      }
      if (silent && !canRunDesktopAutoSync()) {
        return null
      }

      let flushedDirtyEditor = false
      if (!silent) {
        clearDesktopAutoSyncPromptSuppression()
        const flushResult = await flushActiveDiaryEditorBeforeSync()
        if (flushResult === 'failed') {
          return null
        }
        flushedDirtyEditor = flushResult === 'saved'
      }

      if (sharedDesktopSyncCoordinator.inFlightPromise) {
        if (!silent) {
          sharedDesktopSyncCoordinator.wantsManualFeedback = true
          if (flushedDirtyEditor) {
            queueOfficialCloudFollowUpSync('full', 'local-mutation')
          }
          return await sharedDesktopSyncCoordinator.inFlightPromise
        }
        if (reason === 'local-mutation' || reason === 'remote-head') {
          queueOfficialCloudFollowUpSync('full', reason)
        }
        return null
      }

      const currentState = useSyncStore.getState()
      if (
        currentState.status === 'syncing' ||
        currentState.status === 'planning' ||
        currentState.planDialogOpen ||
        sharedConfirmingRef.current
      ) {
        if (silent && (reason === 'local-mutation' || reason === 'remote-head')) {
          queueOfficialCloudFollowUpSync('full', reason)
        }
        return null
      }

      sharedDesktopSyncCoordinator.wantsManualFeedback = !silent

      const task = executePlannedSyncTask({
        silent,
        reason,
        planVaultRegistryFingerprintRef: sharedPlanVaultRegistryFingerprintRef,
        mutators: {
          setStatus,
          setMessage,
          setSyncResult,
          setProgress,
          showPlanConfirmDialog,
          resetSyncIdleUi
        },
        notifySyncRetry,
        runOrchestratedSync,
        t,
        toast
      })

      sharedDesktopSyncCoordinator.inFlightPromise = task
      try {
        return await task
      } finally {
        const nextFollowUp = sharedDesktopSyncCoordinator.followUpMode
        const nextReason =
          sharedDesktopSyncCoordinator.followUpReason ??
          (nextFollowUp === 'patrol' ? 'patrol' : 'local-mutation')
        const carryManualFeedback =
          nextFollowUp !== 'none' && sharedDesktopSyncCoordinator.wantsManualFeedback
        sharedDesktopSyncCoordinator.inFlightPromise = null
        sharedDesktopSyncCoordinator.followUpMode = 'none'
        sharedDesktopSyncCoordinator.followUpReason = null
        sharedDesktopSyncCoordinator.wantsManualFeedback = false

        const canDispatchFollowUp = carryManualFeedback || canRunDesktopAutoSync()
        if (
          nextFollowUp !== 'none' &&
          canDispatchFollowUp &&
          !useSyncStore.getState().planDialogOpen
        ) {
          setTimeout(() => {
            void triggerPlannedSync(!carryManualFeedback, nextReason)
          }, 150)
        }
      }
    },
    [
      notifySyncRetry,
      resetSyncIdleUi,
      runOrchestratedSync,
      setMessage,
      setProgress,
      setStatus,
      setSyncResult,
      showPlanConfirmDialog,
      t,
      toast
    ]
  )

  triggerPlannedSyncRef.current = triggerPlannedSync

  const startSync = useCallback(
    () => triggerPlannedSync(false, 'local-mutation'),
    [triggerPlannedSync]
  )
  const runBackgroundOfficialCloudSync = useCallback(
    (reason: OfficialCloudAutoSyncReason = 'local-mutation') => triggerPlannedSync(true, reason),
    [triggerPlannedSync]
  )

  return {
    isConfirmingPlan,
    startSync,
    runBackgroundOfficialCloudSync,
    confirmSyncPlan,
    cancelSyncPlan
  }
}

export function useOrchestratedSync() {
  const status = useSyncStore((s) => s.status)
  const message = useSyncStore((s) => s.message)
  const syncResult = useSyncStore((s) => s.syncResult)
  const progress = useSyncStore((s) => s.progress)
  const progressPercent = useSyncStore((s) => s.progressPercent)
  const planPreview = useSyncStore((s) => s.planPreview)
  const planDialogOpen = useSyncStore((s) => s.planDialogOpen)
  const planConfirmEligibleAt = useSyncStore((s) => s.planConfirmEligibleAt)
  const planNotice = useSyncStore((s) => s.planNotice)
  const actions = useIncrementalSyncPlanConfirmActions()

  return {
    status,
    isSyncing: status === 'syncing',
    isPlanning: status === 'planning',
    message,
    syncResult,
    progress,
    progressPercent,
    planPreview,
    planDialogOpen,
    planConfirmEligibleAt,
    planNotice,
    ...actions
  }
}
