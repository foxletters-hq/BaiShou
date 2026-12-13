import { useCallback } from 'react'
import type { TFunction } from 'i18next'
import type { IncrementalSyncPlanPreview } from '@baishou/shared'
import {
  assertSyncConfirmAllowed,
  canExecuteIncrementalSyncPlan,
  formatIncrementalSyncPlanReconfirmNotice,
  INCREMENTAL_SYNC_PLAN_REUSE_TTL_MS,
  logger,
  readVaultRegistryFingerprint,
  resolveIncrementalSyncConfirmReplan,
  resolvePlanConfirmEligibleAt,
  runIncrementalSyncWithDivergenceConfirmation,
  shouldRequireIncrementalSyncReconfirmAfterReplan,
  type IncrementalSyncRunOptions,
  type SyncDeletePropagationChoice
} from '@baishou/shared'
import type {
  IncrementalSyncProgress,
  IncrementalSyncResult
} from '../services/mobile-incremental-sync.service'
import {
  planIncrementalSyncWithVaultRegistry,
  reconcileVaultRegistryForIncrementalSync
} from '../services/incremental-sync-vault-registry'
import { detectLocalSyncTreeDrift } from '../services/mobile-incremental-sync-drift.util'
import { buildReadonlyGracePlanPreview } from '../services/mobile-official-cloud-sync-guard'
import { friendlyMobileSyncError } from '../utils/friendly-sync-error'
import { isIncrementalSyncAbortedError } from '../services/mobile-incremental-sync-abort.util'
import type { IncrementalSyncOverlayHandle } from './IncrementalSyncOverlayHost'
import type { useBaishou } from './BaishouProvider'

type BaishouServices = NonNullable<ReturnType<typeof useBaishou>['services']>

export type IncrementalSyncConfirmDeps = {
  services: BaishouServices | null
  t: TFunction
  toast: {
    showSuccess: (msg: string) => void
    showWarning: (msg: string) => void
    showError: (msg: string) => void
    showInfo: (msg: string) => void
  }
  planPreview: IncrementalSyncPlanPreview | null
  planConfirmEligibleAt: number | null
  planPreparedAtRef: React.MutableRefObject<number | null>
  planVaultRegistryFingerprintRef: React.MutableRefObject<string | null>
  planReadonlyGraceRef?: React.MutableRefObject<boolean>
  showCellularTrafficWarning?: boolean
  confirmingRef: React.MutableRefObject<boolean>
  syncingRef: React.MutableRefObject<boolean>
  overlayRef: React.RefObject<IncrementalSyncOverlayHandle | null>
  beginSyncAbortController: () => AbortSignal
  resolveCellularTrafficWarning?: (preview: IncrementalSyncPlanPreview) => Promise<boolean>
  executeIncrementalSync: (
    runOptions?: IncrementalSyncRunOptions,
    abortSignal?: AbortSignal
  ) => Promise<IncrementalSyncResult | undefined>
  finishIncrementalSync: (
    result: IncrementalSyncResult,
    options?: {
      showCompletionDialog?: boolean
      isFirstSync?: boolean
      onBeforeShowDialog?: () => void
    }
  ) => Promise<void>
  clearPlanPreview: () => void
  setPlanPreview: (preview: IncrementalSyncPlanPreview | null) => void
  setPlanConfirmEligibleAt: (at: number | null) => void
  setPlanNotice?: (notice: string | null) => void
  setShowCellularTrafficWarning?: (v: boolean) => void
  setIsConfirmingPlan: (v: boolean) => void
  setIsSyncing: (v: boolean) => void
  syncAbortRef: React.MutableRefObject<AbortController | null>
  onSyncStart?: () => void
  onSyncError?: (rawMessage: string, friendlyMessage: string) => void
}

export function useIncrementalSyncConfirm(deps: IncrementalSyncConfirmDeps) {
  const {
    services,
    t,
    toast,
    planPreview,
    planConfirmEligibleAt,
    planPreparedAtRef,
    planVaultRegistryFingerprintRef,
    planReadonlyGraceRef,
    showCellularTrafficWarning = false,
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
    onSyncStart,
    onSyncError
  } = deps

  return useCallback(
    async (deletePropagationChoice?: SyncDeletePropagationChoice) => {
      if (confirmingRef.current || syncingRef.current) return

      const stalePreview = planPreview
      if (!stalePreview || !services?.incrementalSyncService || !services.vaultService) return

      if (stalePreview.requiresDeletePropagationChoice && !deletePropagationChoice) {
        return
      }

      const canExecute = canExecuteIncrementalSyncPlan(stalePreview)
      try {
        assertSyncConfirmAllowed({
          canExecuteSync: canExecute,
          eligibleAtMs: planConfirmEligibleAt
        })
      } catch {
        return
      }

      const isReadonlyGrace = Boolean(planReadonlyGraceRef?.current)
      const initialRunOptions: IncrementalSyncRunOptions | undefined =
        stalePreview.requiresHighDivergenceConfirm || isReadonlyGrace
          ? {
              ...(stalePreview.requiresHighDivergenceConfirm
                ? { highDivergenceConfirmed: true }
                : {}),
              ...(isReadonlyGrace ? { downloadOnly: true } : {})
            }
          : undefined

      confirmingRef.current = true
      setIsConfirmingPlan(true)

      let preview = stalePreview
      try {
        const registryPath = `${await services.pathService.getRootDirectory()}/vault_registry.json`
        const currentFingerprint = await readVaultRegistryFingerprint(
          services.fileSystem,
          registryPath
        )
        const vaultRegistryChanged =
          planVaultRegistryFingerprintRef.current != null &&
          planVaultRegistryFingerprintRef.current !== currentFingerprint

        let localTreeDrifted = false
        let remoteManifestDrifted = false
        const withinPlanReuseTtl =
          planPreparedAtRef.current != null &&
          Date.now() - planPreparedAtRef.current <= INCREMENTAL_SYNC_PLAN_REUSE_TTL_MS
        if (
          withinPlanReuseTtl &&
          !vaultRegistryChanged &&
          !stalePreview.deletePropagationBlocked &&
          !(
            stalePreview.requiresHighDivergenceConfirm &&
            !initialRunOptions?.highDivergenceConfirmed
          )
        ) {
          const pendingLocal = services.incrementalSyncService.peekPendingSyncPlanLocalManifest()
          if (pendingLocal || stalePreview.planReuseBaseline?.localFilesFingerprint) {
            const syncRoot = await services.pathService.getRootDirectory()
            localTreeDrifted = await detectLocalSyncTreeDrift(
              services.fileSystem,
              syncRoot,
              pendingLocal ?? { version: 1, updatedAt: 0, deviceId: '', files: {} },
              stalePreview.planReuseBaseline?.localFilesFingerprint
            )
          }
          if (!localTreeDrifted) {
            remoteManifestDrifted =
              await services.incrementalSyncService.detectRemoteManifestDrift()
          }
        }

        const replanRunOptions: IncrementalSyncRunOptions | undefined =
          initialRunOptions || deletePropagationChoice
            ? {
                ...initialRunOptions,
                ...(deletePropagationChoice ? { deletePropagationChoice } : {})
              }
            : undefined

        const { needsReplan } = resolveIncrementalSyncConfirmReplan({
          stalePreview,
          planPreparedAtMs:
            stalePreview.planReuseBaseline?.preparedAtMs ?? planPreparedAtRef.current,
          planReuseBaseline: stalePreview.planReuseBaseline,
          vaultRegistryChanged,
          highDivergenceConfirmed: Boolean(initialRunOptions?.highDivergenceConfirmed),
          deletePropagationChoiceProvided: Boolean(deletePropagationChoice),
          drift: { localTreeDrifted, remoteManifestDrifted }
        })

        if (needsReplan) {
          const replanned = await planIncrementalSyncWithVaultRegistry(
            {
              pathService: services.pathService,
              fileSystem: services.fileSystem,
              vaultService: services.vaultService,
              incrementalSyncService: services.incrementalSyncService
            },
            { runOptions: replanRunOptions }
          )
          preview = isReadonlyGrace ? buildReadonlyGracePlanPreview(replanned) : replanned
          planPreparedAtRef.current = Date.now()
          planVaultRegistryFingerprintRef.current = await readVaultRegistryFingerprint(
            services.fileSystem,
            registryPath
          )
        }

        if (preview.changeCount === 0) {
          clearPlanPreview()
          if (preview.warnings.length === 0) {
            toast.showSuccess(t('data_sync.plan_up_to_date', '本地与云端已一致，无需同步'))
          }
          return
        }

        let refreshedWarnCellular = showCellularTrafficWarning
        if (resolveCellularTrafficWarning && (needsReplan || !showCellularTrafficWarning)) {
          refreshedWarnCellular = await resolveCellularTrafficWarning(preview)
          setShowCellularTrafficWarning?.(refreshedWarnCellular)
        }
        const newlyTriggeredCellularWarning = !showCellularTrafficWarning && refreshedWarnCellular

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
            staleDeleteBlocked: stalePreview.deletePropagationBlocked,
            freshDeleteBlocked: preview.deletePropagationBlocked,
            changedKeys: changedKeys.slice(0, 8)
          })
          setPlanPreview(preview)
          setPlanConfirmEligibleAt(resolvePlanConfirmEligibleAt(preview))
          setPlanNotice?.(notice)
          toast.showWarning(notice)
          return
        }

        if (newlyTriggeredCellularWarning) {
          setPlanPreview(preview)
          setPlanConfirmEligibleAt(resolvePlanConfirmEligibleAt(preview))
          setPlanNotice?.(null)
          return
        }

        if (preview.requiresDeletePropagationChoice && !deletePropagationChoice) {
          setPlanPreview(preview)
          setPlanConfirmEligibleAt(resolvePlanConfirmEligibleAt(preview))
          return
        }

        const isFirstSync = Boolean(preview.isFirstSync || stalePreview.isFirstSync)
        clearPlanPreview()
        onSyncStart?.()
        syncingRef.current = true
        setIsSyncing(true)
        services?.incrementalSyncService?.setPostSyncProgressListener((p) => {
          overlayRef.current?.publish(p)
        })
        overlayRef.current?.publish({
          phase: 'comparing',
          current: 0,
          total: 1,
          statusText: 'data_sync.progress_registering_vaults'
        })
        const abortSignal = beginSyncAbortController()
        let syncResult: IncrementalSyncResult | undefined

        const closeSyncProgressOverlay = () => {
          services?.incrementalSyncService?.setPostSyncProgressListener(null)
          syncAbortRef.current = null
          syncingRef.current = false
          setIsSyncing(false)
          overlayRef.current?.reset()
        }

        try {
          syncResult = await executeIncrementalSync(
            {
              ...initialRunOptions,
              ...(deletePropagationChoice ? { deletePropagationChoice } : {})
            },
            abortSignal
          )
          if (syncResult) {
            overlayRef.current?.publish({
              phase: 'finalizing',
              current: 1,
              total: 1,
              statusText: 'data_sync.progress_finalizing'
            })
            await finishIncrementalSync(syncResult, {
              showCompletionDialog: true,
              isFirstSync,
              onBeforeShowDialog: closeSyncProgressOverlay
            })
          }
        } catch (e) {
          closeSyncProgressOverlay()
          if (isIncrementalSyncAbortedError(e)) {
            setTimeout(() => {
              toast.showInfo(t('data_sync.sync_cancelled', '已取消同步'))
            }, 80)
          } else {
            const rawMessage = e instanceof Error ? e.message : String(e)
            const friendly = friendlyMobileSyncError(
              rawMessage || t('data_sync.sync_failed_generic'),
              t
            )
            logger.error('增量同步失败', e instanceof Error ? e : rawMessage)
            onSyncError?.(rawMessage, friendly)
            setTimeout(() => {
              toast.showError(friendly)
            }, 80)
          }
        } finally {
          closeSyncProgressOverlay()
        }
      } catch (e) {
        const rawMessage = e instanceof Error ? e.message : String(e)
        const friendly = friendlyMobileSyncError(
          rawMessage || t('data_sync.sync_failed_generic'),
          t
        )
        logger.error('增量同步确认失败', e instanceof Error ? e : rawMessage)
        onSyncError?.(rawMessage, friendly)
        setPlanNotice?.(friendly)
        setTimeout(() => {
          toast.showError(friendly)
        }, 80)
      } finally {
        confirmingRef.current = false
        setIsConfirmingPlan(false)
      }
    },
    [
      beginSyncAbortController,
      clearPlanPreview,
      confirmingRef,
      executeIncrementalSync,
      finishIncrementalSync,
      overlayRef,
      planConfirmEligibleAt,
      planPreparedAtRef,
      planPreview,
      planReadonlyGraceRef,
      planVaultRegistryFingerprintRef,
      resolveCellularTrafficWarning,
      onSyncError,
      onSyncStart,
      services,
      setIsConfirmingPlan,
      setIsSyncing,
      setPlanConfirmEligibleAt,
      setPlanNotice,
      setPlanPreview,
      setShowCellularTrafficWarning,
      showCellularTrafficWarning,
      syncAbortRef,
      syncingRef,
      t,
      toast
    ]
  )
}

export async function runMobileSyncWithDivergenceConfirm(params: {
  services: BaishouServices | null | undefined
  t: TFunction
  confirmDialog: (message: string, options: Record<string, unknown>) => Promise<boolean>
  onProgress: (p: IncrementalSyncProgress) => void
  runOptions?: IncrementalSyncRunOptions
  abortSignal?: AbortSignal
}): Promise<IncrementalSyncResult | undefined> {
  const { services, t, confirmDialog, onProgress, runOptions, abortSignal } = params
  if (!services?.incrementalSyncService) return undefined

  const confirmHighDivergence = (divergence: number, limit: number) =>
    confirmDialog(
      t('data_sync.error_divergence_first_sync_confirm_message', { divergence, limit }),
      {
        title: t('data_sync.error_divergence_first_sync_confirm_title'),
        confirmText: t('common.confirm', '确认'),
        cancelText: t('common.cancel', '取消'),
        destructive: true
      }
    )

  const run = (options?: IncrementalSyncRunOptions) =>
    services.incrementalSyncService.sync(onProgress, { ...runOptions, ...options }, abortSignal)

  const result = await runIncrementalSyncWithDivergenceConfirmation(run, confirmHighDivergence)
  if (!result) return undefined

  if (services.vaultService) {
    await reconcileVaultRegistryForIncrementalSync(services.vaultService)
  }
  return result
}
