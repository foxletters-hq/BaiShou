import React, { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { View, StyleSheet } from 'react-native'
import { useTranslation } from 'react-i18next'
import { IncrementalSyncConfirmDialog, useDialog, useNativeToast } from '@baishou/ui/native'
import { useRouter } from 'expo-router'
import { type IncrementalSyncPlanPreview, type IncrementalSyncRunOptions } from '@baishou/shared'
import { mobileBaiShouCloudRealtimeClient } from '../services/mobile-baishou-cloud-realtime.service'
import { friendlyMobileSyncError } from '../utils/friendly-sync-error'
import { isExpectedAutoSyncNetworkError } from '../utils/transient-network-error.util'
import type { MobileSyncErrorInfo } from './sync-error-state.types'
import { useBaishou } from './BaishouProvider'
import { useNetworkStatus } from './NetworkProvider'
import {
  IncrementalSyncOverlayHost,
  type IncrementalSyncOverlayHandle
} from './IncrementalSyncOverlayHost'
import { IncrementalSyncActionsContext, useIncrementalSync } from './IncrementalSyncContext'
import { useFinishMobileIncrementalSync } from './useFinishMobileIncrementalSync'
import {
  runMobileSyncWithDivergenceConfirm,
  useIncrementalSyncConfirm
} from './useIncrementalSyncConfirm'
import {
  buildAutoSyncConfirmState,
  evaluateCellularTrafficWarning,
  useGlobalCloudAuthRevokedToast,
  useOfficialCloudAutoSync,
  useSyncBlockingHardwareBack,
  useWifiReadySyncPrompt
} from './useOfficialCloudAutoSync'
import { useRunMobileIncrementalSync } from './useRunMobileIncrementalSync'
import { useMobileSyncMonotonicProgress } from './useMobileSyncMonotonicProgress'
import {
  useMobileDiarySyncCloudFeedback,
  useMobileSyncEntryConfig
} from './mobile-sync-entry-visibility.util'

export type { IncrementalSyncOverlayHandle } from './IncrementalSyncOverlayHost'
export type { MobileSyncErrorInfo } from './sync-error-state.types'
export type { MobileDiarySyncMode } from './mobile-sync-entry-visibility.util'
export { useIncrementalSync }

/** 「等 Wi-Fi」pending：进程内有效，重启失效可接受 */
let pendingSyncAfterWifi = false

export function IncrementalSyncProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  const toast = useNativeToast()
  const dialog = useDialog()
  const router = useRouter()
  const { services, dbReady } = useBaishou()
  const { isOnline, connectionType, isMetered } = useNetworkStatus()

  const rawOverlayRef = useRef<IncrementalSyncOverlayHandle>(null)
  const {
    syncProgressPercent,
    reportSyncProgress,
    resetSyncProgress,
    overlayBridgeRef: overlayRef
  } = useMobileSyncMonotonicProgress(rawOverlayRef)
  const [isSyncing, setIsSyncing] = useState(false)
  const [isPlanning, setIsPlanning] = useState(false)
  const [isConfirmingPlan, setIsConfirmingPlan] = useState(false)
  const [planPreview, setPlanPreview] = useState<IncrementalSyncPlanPreview | null>(null)
  const [planDialogOpen, setPlanDialogOpen] = useState(false)
  const [planConfirmEligibleAt, setPlanConfirmEligibleAt] = useState<number | null>(null)
  const [planNotice, setPlanNotice] = useState<string | null>(null)
  const [showCellularTrafficWarning, setShowCellularTrafficWarning] = useState(false)
  const [lastSelfHostedSyncDurationMs, setLastSelfHostedSyncDurationMs] = useState<number | null>(
    null
  )
  const [lastSyncError, setLastSyncError] = useState<MobileSyncErrorInfo | null>(null)
  const [manualServerUnreachable, setManualServerUnreachable] = useState(false)
  const planPreparedAtRef = useRef<number | null>(null)
  const suppressAutoSyncRef = useRef<() => void>(() => {})
  const clearAutoSyncSuppressionRef = useRef<() => void>(() => {})
  const markSyncCompletedRef = useRef<() => void>(() => {})
  const markPendingChangesRef = useRef<(options?: { countAsMutation?: boolean }) => void>(() => {})
  const isOfficialCloudActiveRef = useRef(false)
  const planVaultRegistryFingerprintRef = useRef<string | null>(null)
  const planReadonlyGraceRef = useRef(false)
  const planGenerationRef = useRef(0)
  const syncingRef = useRef(false)
  const confirmingRef = useRef(false)
  const syncAbortRef = useRef<AbortController | null>(null)
  const pendingWifiRef = useRef(pendingSyncAfterWifi)

  const clearPendingWifi = useCallback(() => {
    pendingSyncAfterWifi = false
    pendingWifiRef.current = false
  }, [])

  const beginSyncAbortController = useCallback((): AbortSignal => {
    syncAbortRef.current?.abort()
    const controller = new AbortController()
    syncAbortRef.current = controller
    return controller.signal
  }, [])

  const abortActiveSyncFlow = useCallback(() => {
    syncAbortRef.current?.abort()
    syncAbortRef.current = null
    planGenerationRef.current += 1
    confirmingRef.current = false
    syncingRef.current = false
    setIsPlanning(false)
    setIsSyncing(false)
    setIsConfirmingPlan(false)
    setPlanPreview(null)
    setPlanDialogOpen(false)
    setPlanConfirmEligibleAt(null)
    setPlanNotice(null)
    setShowCellularTrafficWarning(false)
    planPreparedAtRef.current = null
    planVaultRegistryFingerprintRef.current = null
    planReadonlyGraceRef.current = false
    overlayRef.current?.reset()
  }, [overlayRef])

  const clearPlanPreview = useCallback(() => {
    setPlanPreview(null)
    setPlanDialogOpen(false)
    setPlanConfirmEligibleAt(null)
    setPlanNotice(null)
    setShowCellularTrafficWarning(false)
    planPreparedAtRef.current = null
    planVaultRegistryFingerprintRef.current = null
    planReadonlyGraceRef.current = false
  }, [])

  const recordSyncError = useCallback(
    (
      rawMessage: string,
      friendlyMessage?: string,
      options?: { fromBackgroundAutoSync?: boolean }
    ) => {
      suppressAutoSyncRef.current()
      if (
        !options?.fromBackgroundAutoSync &&
        isOfficialCloudActiveRef.current &&
        isExpectedAutoSyncNetworkError(rawMessage)
      ) {
        setManualServerUnreachable(true)
      }
      setLastSyncError({
        message: friendlyMessage ?? friendlyMobileSyncError(rawMessage, t),
        detail: rawMessage,
        occurredAt: new Date().toISOString()
      })
    },
    [t]
  )

  const handleManualSyncStart = useCallback(() => {
    setLastSyncError(null)
    setManualServerUnreachable(false)
    clearAutoSyncSuppressionRef.current()
    mobileBaiShouCloudRealtimeClient.retryConnection?.()
  }, [])

  const handleCancelConfirmDialog = useCallback(() => {
    suppressAutoSyncRef.current()
    clearPlanPreview()
  }, [clearPlanPreview])

  const resolveCellularTrafficWarning = useCallback(
    (preview: IncrementalSyncPlanPreview) => evaluateCellularTrafficWarning(preview, isMetered),
    [isMetered]
  )

  const { isConfigured, isEnabled, diarySyncMode, refreshConfigured } = useMobileSyncEntryConfig({
    incrementalSyncService: services?.incrementalSyncService,
    dbReady,
    isOnline
  })

  useGlobalCloudAuthRevokedToast(t, toast, () => {
    void refreshConfigured()
  })

  const executeIncrementalSync = useCallback(
    (runOptions?: IncrementalSyncRunOptions, abortSignal?: AbortSignal) =>
      runMobileSyncWithDivergenceConfirm({
        services,
        t,
        confirmDialog: dialog.confirm,
        onProgress: (p) => overlayRef.current?.publish(p),
        runOptions,
        abortSignal
      }),
    [dialog, overlayRef, services, t]
  )

  const finishIncrementalSync = useFinishMobileIncrementalSync({
    services,
    t,
    dialog,
    toast,
    clearPendingWifi,
    markSyncCompletedRef,
    setLastSelfHostedSyncDurationMs,
    setLastSyncError,
    setManualServerUnreachable
  })

  const confirmSyncPlan = useIncrementalSyncConfirm({
    services,
    t,
    toast,
    planPreview,
    planConfirmEligibleAt,
    planPreparedAtRef,
    planVaultRegistryFingerprintRef,
    planReadonlyGraceRef,
    showCellularTrafficWarning,
    confirmingRef,
    syncingRef,
    overlayRef,
    beginSyncAbortController,
    resolveCellularTrafficWarning,
    executeIncrementalSync,
    finishIncrementalSync,
    clearPlanPreview,
    setPlanPreview,
    setPlanConfirmEligibleAt,
    setPlanNotice,
    setShowCellularTrafficWarning,
    setIsConfirmingPlan,
    setIsSyncing,
    syncAbortRef,
    onSyncStart: () => setLastSyncError(null),
    onSyncError: recordSyncError
  })

  const confirmNotConfigured = useCallback(
    () =>
      dialog.confirm(t('data_sync.error_not_configured'), {
        title: t('data_sync.incremental_sync'),
        confirmText: t('settings.go_to_settings')
      }),
    [dialog, t]
  )

  const navigateToSettings = useCallback(() => {
    router.push('/incremental-sync')
  }, [router])

  const activeAutoSyncPromiseRef = useRef<Promise<void> | null>(null)

  const runIncrementalSync = useRunMobileIncrementalSync({
    services,
    dbReady,
    isConfigured,
    isSyncing,
    isPlanning,
    planDialogOpen,
    syncingRef,
    confirmingRef,
    activeAutoSyncPromiseRef,
    planGenerationRef,
    planPreparedAtRef,
    planVaultRegistryFingerprintRef,
    planReadonlyGraceRef,
    syncAbortRef,
    overlayRef,
    t,
    toast,
    confirmNotConfigured,
    navigateToSettings,
    beginSyncAbortController,
    abortActiveSyncFlow,
    resolveCellularTrafficWarning,
    executeIncrementalSync,
    finishIncrementalSync,
    clearPendingWifi,
    setIsPlanning,
    setIsSyncing,
    setShowCellularTrafficWarning,
    setPlanPreview,
    setPlanDialogOpen,
    setPlanConfirmEligibleAt,
    onManualSyncStart: handleManualSyncStart,
    onManualUpToDate: () => {
      setManualServerUnreachable(false)
      markSyncCompletedRef.current()
    },
    onManualPendingChanges: () => markPendingChangesRef.current({ countAsMutation: false }),
    onSyncError: (rawMessage, friendlyMessage) => recordSyncError(rawMessage, friendlyMessage)
  })

  const handleWaitForWifi = useCallback(() => {
    pendingSyncAfterWifi = true
    pendingWifiRef.current = true
    suppressAutoSyncRef.current()
    clearPlanPreview()
    overlayRef.current?.reset()
    toast.showInfo(t('data_sync.plan_wait_for_wifi_marked', '已记下，连上 Wi-Fi 后会提醒你'))
  }, [clearPlanPreview, overlayRef, t, toast])

  const handleSurfaceAutoSyncConfirm = useCallback(
    (params: {
      preview: IncrementalSyncPlanPreview
      warnCellular: boolean
      vaultRegistryFingerprint: string | null
    }) => {
      const state = buildAutoSyncConfirmState(params.preview)
      planPreparedAtRef.current = state.preparedAtMs
      planVaultRegistryFingerprintRef.current = params.vaultRegistryFingerprint
      planReadonlyGraceRef.current = false
      setShowCellularTrafficWarning(params.warnCellular)
      setPlanNotice(null)
      setPlanPreview(params.preview)
      setPlanDialogOpen(true)
      setPlanConfirmEligibleAt(state.eligibleAtMs)
    },
    []
  )

  const isOfficialCloudActive = diarySyncMode === 'official-cloud'
  isOfficialCloudActiveRef.current = isOfficialCloudActive

  const {
    isAutoSyncing,
    lastAutoSyncAt,
    lastSyncSummary,
    realtimeStatus,
    suppressAutoSyncPrompt,
    clearAutoSyncPromptSuppression
  } = useOfficialCloudAutoSync({
    services,
    dbReady,
    isOfficialCloudActive,
    isOnline,
    isEnabled,
    isConfigured,
    isPlanning,
    planDialogOpen,
    syncingRef,
    confirmingRef,
    activeAutoSyncPromiseRef,
    resolveCellularTrafficWarning,
    onSurfaceConfirmDialog: handleSurfaceAutoSyncConfirm,
    onAutoSyncError: (rawMessage) =>
      recordSyncError(rawMessage, undefined, { fromBackgroundAutoSync: true }),
    onAutoSyncSuccess: () => {
      setLastSyncError(null)
      setManualServerUnreachable(false)
      mobileBaiShouCloudRealtimeClient.notifyServerReachable?.()
      markSyncCompletedRef.current()
    },
    onAutoSyncUpToDate: () => {
      setLastSyncError(null)
      setManualServerUnreachable(false)
      markSyncCompletedRef.current()
    },
    onAutoSyncPendingChanges: () => {
      markPendingChangesRef.current({ countAsMutation: false })
    },
    onAutoSyncConflictToast: (message) => toast.showWarning(message),
    onAutoSyncProgress: reportSyncProgress,
    t
  })
  suppressAutoSyncRef.current = suppressAutoSyncPrompt
  clearAutoSyncSuppressionRef.current = clearAutoSyncPromptSuppression

  useEffect(() => {
    if (!isOfficialCloudActive || realtimeStatus === 'connected') {
      setManualServerUnreachable(false)
    }
  }, [isOfficialCloudActive, realtimeStatus])

  const isSyncingNow = isSyncing || isPlanning || isAutoSyncing
  useEffect(() => {
    if (!isSyncingNow) {
      resetSyncProgress()
    }
  }, [isSyncingNow, resetSyncProgress])

  const { hasPendingSync, justSynced, markPendingChanges, markSyncCompleted } =
    useMobileDiarySyncCloudFeedback({
      diarySyncMode,
      isSyncingNow
    })
  markSyncCompletedRef.current = markSyncCompleted
  markPendingChangesRef.current = markPendingChanges

  const isServerDisconnected =
    isOfficialCloudActive &&
    (!isOnline || realtimeStatus === 'disconnected' || manualServerUnreachable)

  useWifiReadySyncPrompt({
    connectionType,
    pendingSyncAfterWifiRef: pendingWifiRef,
    isBlocked:
      syncingRef.current || confirmingRef.current || isSyncing || isPlanning || planDialogOpen,
    confirmWifiSync: () =>
      dialog.confirm(t('data_sync.wifi_ready_sync_prompt', '已连上 Wi-Fi，现在同步？'), {
        title: t('data_sync.incremental_sync'),
        confirmText: t('data_sync.sync_now', '同步'),
        cancelText: t('common.cancel', '取消')
      }),
    runIncrementalSync
  })

  const showProgressOverlay = isSyncing || isPlanning
  const showBlockingOverlay = showProgressOverlay && !planDialogOpen
  const isBusy = isSyncing || isPlanning || isConfirmingPlan || planDialogOpen

  const handleBlockingBack = useCallback(() => {
    if (isPlanning) {
      abortActiveSyncFlow()
      toast.showInfo(t('data_sync.plan_cancelled', '已取消同步分析'))
      return
    }
    if (isSyncing) {
      syncAbortRef.current?.abort()
      return
    }
    toast.showWarning(
      t('data_sync.sync_in_progress_leave_blocked', '同步进行中，请稍候完成后再操作')
    )
  }, [abortActiveSyncFlow, isPlanning, isSyncing, t, toast])

  useSyncBlockingHardwareBack(isBusy, handleBlockingBack)

  const blockingTitle = isPlanning
    ? t('data_sync.planning', '正在分析同步变更…')
    : t('data_sync.syncing', '同步中…')

  const actionsValue = useMemo(
    () => ({
      isSyncing,
      isAutoSyncing,
      syncProgressPercent,
      lastAutoSyncAt,
      lastSyncSummary,
      lastSelfHostedSyncDurationMs,
      lastSyncError,
      isPlanning,
      isPlanDialogOpen: planDialogOpen,
      isBusy,
      isConfigured,
      isEnabled,
      diarySyncMode,
      hasPendingSync,
      justSynced,
      isServerDisconnected,
      refreshConfigured,
      runIncrementalSync
    }),
    [
      diarySyncMode,
      hasPendingSync,
      isAutoSyncing,
      isBusy,
      isConfigured,
      isEnabled,
      isPlanning,
      isServerDisconnected,
      isSyncing,
      justSynced,
      lastAutoSyncAt,
      lastSelfHostedSyncDurationMs,
      lastSyncSummary,
      lastSyncError,
      planDialogOpen,
      refreshConfigured,
      runIncrementalSync,
      syncProgressPercent
    ]
  )

  return (
    <IncrementalSyncActionsContext.Provider value={actionsValue}>
      <View style={styles.root}>
        {children}
        <IncrementalSyncOverlayHost
          ref={rawOverlayRef}
          isSyncing={showProgressOverlay}
          blocking={showBlockingOverlay}
          blockingTitle={blockingTitle}
          onRequestClose={handleBlockingBack}
        />
        <IncrementalSyncConfirmDialog
          visible={planDialogOpen}
          preview={planPreview}
          confirmEligibleAtMs={planConfirmEligibleAt}
          isConfirming={isConfirmingPlan}
          showCellularTrafficWarning={showCellularTrafficWarning}
          notice={planNotice}
          onConfirm={(choice) => {
            clearPendingWifi()
            void confirmSyncPlan(choice)
          }}
          onCancel={handleCancelConfirmDialog}
          onWaitForWifi={handleWaitForWifi}
        />
      </View>
    </IncrementalSyncActionsContext.Provider>
  )
}

const styles = StyleSheet.create({
  root: {
    flex: 1
  }
})
