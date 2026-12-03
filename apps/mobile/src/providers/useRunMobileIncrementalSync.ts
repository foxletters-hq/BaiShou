import { useCallback, useRef, type MutableRefObject } from 'react'
import type { TFunction } from 'i18next'
import {
  isPlanSafeForSilentAutoSync,
  isSeamlessAutoSyncAllowedForTarget,
  logger,
  readVaultRegistryFingerprint,
  resolvePlanConfirmEligibleAt,
  waitForIdle,
  type IncrementalSyncPlanPreview,
  type IncrementalSyncRunOptions
} from '@baishou/shared'
import type { BaishouContextValue } from './baishou-provider/types'
import type { IncrementalSyncOverlayHandle } from './IncrementalSyncOverlayHost'
import type {
  IncrementalSyncProgress,
  IncrementalSyncResult
} from '../services/mobile-incremental-sync.service'
import { planIncrementalSyncWithVaultRegistry } from '../services/incremental-sync-vault-registry'
import { mobileBaiShouCloudRealtimeClient } from '../services/mobile-baishou-cloud-realtime.service'
import { mobileBaiShouCloudSessionStore } from '../services/mobile-baishou-cloud-session.store'
import {
  buildReadonlyGracePlanPreview,
  executeMobileDirectOfficialCloudSync,
  executeMobileReadonlyGraceSync,
  verifyMobileOfficialCloudBeforePlan
} from '../services/mobile-official-cloud-sync-guard'
import { friendlyMobileSyncError } from '../utils/friendly-sync-error'

export interface UseRunMobileIncrementalSyncParams {
  services: BaishouContextValue['services']
  dbReady: boolean
  isConfigured: boolean | null
  isSyncing: boolean
  isPlanning: boolean
  planDialogOpen: boolean
  syncingRef: MutableRefObject<boolean>
  confirmingRef: MutableRefObject<boolean>
  activeAutoSyncPromiseRef?: MutableRefObject<Promise<void> | null>
  planGenerationRef: MutableRefObject<number>
  planPreparedAtRef: MutableRefObject<number | null>
  planVaultRegistryFingerprintRef: MutableRefObject<string | null>
  planReadonlyGraceRef?: MutableRefObject<boolean>
  syncAbortRef: MutableRefObject<AbortController | null>
  overlayRef: MutableRefObject<IncrementalSyncOverlayHandle | null>
  t: TFunction
  toast: {
    showSuccess: (msg: string) => void
    showError: (msg: string) => void
    showWarning: (msg: string) => void
    showInfo: (msg: string) => void
  }
  confirmNotConfigured: () => Promise<boolean>
  navigateToSettings: () => void
  beginSyncAbortController: () => AbortSignal
  abortActiveSyncFlow: () => void
  resolveCellularTrafficWarning: (preview: IncrementalSyncPlanPreview) => Promise<boolean>
  executeIncrementalSync: (
    runOptions?: IncrementalSyncRunOptions,
    abortSignal?: AbortSignal
  ) => Promise<IncrementalSyncResult | undefined>
  finishIncrementalSync: (result: IncrementalSyncResult) => Promise<void>
  clearPendingWifi: () => void
  setIsPlanning: (v: boolean) => void
  setIsSyncing: (v: boolean) => void
  setShowCellularTrafficWarning: (v: boolean) => void
  setPlanPreview: (v: IncrementalSyncPlanPreview | null) => void
  setPlanDialogOpen: (v: boolean) => void
  setPlanConfirmEligibleAt: (v: number | null) => void
  onManualSyncStart?: () => void
  onManualUpToDate?: () => void
  onManualPendingChanges?: () => void
  onSyncError?: (rawMessage: string, friendlyMessage: string) => void
}

export function useRunMobileIncrementalSync(params: UseRunMobileIncrementalSyncParams) {
  const {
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
    onManualSyncStart,
    onManualUpToDate,
    onManualPendingChanges,
    onSyncError
  } = params

  const manualPreflightRef = useRef(false)

  return useCallback(async (): Promise<IncrementalSyncResult | undefined> => {
    if (!services?.incrementalSyncService || !dbReady) {
      toast.showError(t('workspace.service_unavailable'))
      return undefined
    }

    // 若官方云后台自动同步正在执行，平滑合并等待其完成并反馈，绝不抛撞锁错误或吞掉点击；
    // 若当前配置已为自建目标（非官方云白名单），等待旧任务收尾后继续执行本次手动同步，绝不吞掉点击
    const activeAutoSync = activeAutoSyncPromiseRef?.current
    if (activeAutoSync) {
      await activeAutoSync.catch(() => {})
      const postCfg = await services.incrementalSyncService.getConfig().catch(() => null)
      if (isSeamlessAutoSyncAllowedForTarget(postCfg?.target)) {
        if (!syncingRef.current && !confirmingRef.current && !planDialogOpen) {
          toast.showSuccess(t('data_sync.sync_completed'))
        }
        return undefined
      }
    }

    if (
      manualPreflightRef.current ||
      syncingRef.current ||
      confirmingRef.current ||
      isSyncing ||
      isPlanning ||
      planDialogOpen
    ) {
      return undefined
    }

    manualPreflightRef.current = true
    onManualSyncStart?.()

    try {
      const configured = isConfigured ?? (await services.incrementalSyncService.isConfigured())
      if (!configured) {
        const goConfigure = await confirmNotConfigured()
        if (goConfigure) navigateToSettings()
        return undefined
      }

      const activeCfg = await services.incrementalSyncService.getConfig()
      const cloudGate = await verifyMobileOfficialCloudBeforePlan({
        target: activeCfg.target,
        cloudApiBaseUrl: activeCfg.cloudApiBaseUrl,
        t,
        toast
      })
      if (cloudGate === 'blocked') return undefined

      await waitForIdle()

      const planGeneration = ++planGenerationRef.current
      setIsPlanning(true)
      overlayRef.current?.publish({ phase: 'scanning', current: 0, total: 0 })

      let openedDialog = false
      try {
        const preview = await planIncrementalSyncWithVaultRegistry(
          {
            pathService: services.pathService,
            fileSystem: services.fileSystem,
            vaultService: services.vaultService,
            incrementalSyncService: services.incrementalSyncService
          },
          {
            onProgress: (p: IncrementalSyncProgress) => overlayRef.current?.publish(p)
          }
        )

        if (planGeneration !== planGenerationRef.current) return undefined

        if (cloudGate === 'readonly_grace') {
          const readonlyPreview = buildReadonlyGracePlanPreview(preview)
          if (readonlyPreview.changeCount > 0) {
            const warnCellular = await resolveCellularTrafficWarning(readonlyPreview)
            if (planGeneration !== planGenerationRef.current) return undefined
            if (warnCellular) {
              openedDialog = true
              planPreparedAtRef.current =
                readonlyPreview.planReuseBaseline?.preparedAtMs ?? Date.now()
              planVaultRegistryFingerprintRef.current = await readVaultRegistryFingerprint(
                services.fileSystem,
                `${await services.pathService.getRootDirectory()}/vault_registry.json`
              )
              if (planReadonlyGraceRef) planReadonlyGraceRef.current = true
              setShowCellularTrafficWarning(true)
              setPlanPreview(readonlyPreview)
              setPlanDialogOpen(true)
              setPlanConfirmEligibleAt(resolvePlanConfirmEligibleAt(readonlyPreview))
              return undefined
            }
          }
          setIsPlanning(false)
          return await executeMobileReadonlyGraceSync({
            preview,
            t,
            toast,
            setIsSyncing,
            syncingRef,
            beginSyncAbortController,
            executeIncrementalSync,
            finishIncrementalSync
          })
        }

        if (preview.changeCount === 0 && preview.warnings.length === 0) {
          clearPendingWifi()
          if (isSeamlessAutoSyncAllowedForTarget(activeCfg.target)) {
            mobileBaiShouCloudRealtimeClient.notifyServerReachable?.()
            await mobileBaiShouCloudSessionStore
              .setLastAutoSyncAt(new Date().toISOString())
              .catch(() => {})
          }
          onManualUpToDate?.()
          toast.showSuccess(t('data_sync.plan_up_to_date', '本地与云端已一致，无需同步'))
          return undefined
        }

        if (isSeamlessAutoSyncAllowedForTarget(activeCfg.target) && preview.changeCount > 0) {
          onManualPendingChanges?.()
        }

        const warnCellular = await resolveCellularTrafficWarning(preview)
        if (planGeneration !== planGenerationRef.current) return undefined

        if (
          isSeamlessAutoSyncAllowedForTarget(activeCfg.target) &&
          !warnCellular &&
          isPlanSafeForSilentAutoSync(preview, activeCfg.target)
        ) {
          const latestCfg = await services.incrementalSyncService.getConfig().catch(() => null)
          if (planGeneration !== planGenerationRef.current) return undefined
          if (
            isSeamlessAutoSyncAllowedForTarget(latestCfg?.target) &&
            latestCfg?.enabled === true &&
            isPlanSafeForSilentAutoSync(preview, latestCfg.target)
          ) {
            setIsPlanning(false)
            return await executeMobileDirectOfficialCloudSync({
              t,
              toast,
              setIsSyncing,
              syncingRef,
              syncAbortRef,
              beginSyncAbortController,
              setPostSyncProgressListener: (l) =>
                services.incrementalSyncService.setPostSyncProgressListener(l),
              publishOverlay: (p) => overlayRef.current?.publish(p),
              executeIncrementalSync,
              finishIncrementalSync
            })
          }
        }

        openedDialog = true
        planPreparedAtRef.current = preview.planReuseBaseline?.preparedAtMs ?? Date.now()
        planVaultRegistryFingerprintRef.current = await readVaultRegistryFingerprint(
          services.fileSystem,
          `${await services.pathService.getRootDirectory()}/vault_registry.json`
        )
        if (planReadonlyGraceRef) planReadonlyGraceRef.current = false
        setShowCellularTrafficWarning(warnCellular)
        setPlanPreview(preview)
        setPlanDialogOpen(true)
        setPlanConfirmEligibleAt(resolvePlanConfirmEligibleAt(preview))
        return undefined
      } finally {
        if (planGeneration === planGenerationRef.current) {
          setIsPlanning(false)
        }
        if (!openedDialog) {
          overlayRef.current?.reset()
        }
      }
    } catch (e) {
      const rawMessage = e instanceof Error ? e.message : String(e)
      const friendly = friendlyMobileSyncError(rawMessage || t('data_sync.sync_failed_generic'), t)
      logger.error('增量同步规划失败', e instanceof Error ? e : rawMessage)
      abortActiveSyncFlow()
      onSyncError?.(rawMessage, friendly)
      setTimeout(() => {
        toast.showError(friendly)
      }, 80)
      return undefined
    } finally {
      manualPreflightRef.current = false
    }
  }, [
    abortActiveSyncFlow,
    activeAutoSyncPromiseRef,
    beginSyncAbortController,
    clearPendingWifi,
    confirmNotConfigured,
    confirmingRef,
    dbReady,
    executeIncrementalSync,
    finishIncrementalSync,
    isConfigured,
    isPlanning,
    isSyncing,
    navigateToSettings,
    onManualSyncStart,
    onManualUpToDate,
    onManualPendingChanges,
    onSyncError,
    overlayRef,
    planDialogOpen,
    planGenerationRef,
    planPreparedAtRef,
    planReadonlyGraceRef,
    planVaultRegistryFingerprintRef,
    resolveCellularTrafficWarning,
    services,
    setIsPlanning,
    setIsSyncing,
    setPlanConfirmEligibleAt,
    setPlanDialogOpen,
    setPlanPreview,
    setShowCellularTrafficWarning,
    syncAbortRef,
    syncingRef,
    t,
    toast
  ])
}
