import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import type { TFunction } from 'i18next'
import {
  formatSilentSyncConflictToast,
  formatSyncCompletionDialogContent,
  isSeamlessAutoSyncAllowedForTarget,
  logger
} from '@baishou/shared'
import type { BaishouContextValue } from './BaishouProvider'
import type { IncrementalSyncResult } from '../services/mobile-incremental-sync.service'
import { mobileBaiShouCloudRealtimeClient } from '../services/mobile-baishou-cloud-realtime.service'
import { mobileBaiShouCloudSessionStore } from '../services/mobile-baishou-cloud-session.store'
import type { MobileSyncErrorInfo } from './sync-error-state.types'

export interface UseFinishMobileIncrementalSyncParams {
  services: BaishouContextValue['services']
  t: TFunction
  dialog: {
    alert: (message: string, options?: { title?: string; confirmText?: string }) => Promise<unknown>
  }
  toast: {
    showWarning: (message: string) => void
    showSuccess: (message: string) => void
  }
  clearPendingWifi: () => void
  markSyncCompletedRef: MutableRefObject<() => void>
  setLastSelfHostedSyncDurationMs: Dispatch<SetStateAction<number | null>>
  setLastSyncError: Dispatch<SetStateAction<MobileSyncErrorInfo | null>>
  setManualServerUnreachable: Dispatch<SetStateAction<boolean>>
}

export function useFinishMobileIncrementalSync({
  services,
  t,
  dialog,
  toast,
  clearPendingWifi,
  markSyncCompletedRef,
  setLastSelfHostedSyncDurationMs,
  setLastSyncError,
  setManualServerUnreachable
}: UseFinishMobileIncrementalSyncParams) {
  return useCallback(
    async (
      result: IncrementalSyncResult,
      options?: {
        showCompletionDialog?: boolean
        isFirstSync?: boolean
        onBeforeShowDialog?: () => void
      }
    ) => {
      if (!services?.incrementalSyncService) return
      clearPendingWifi()

      try {
        await services.incrementalSyncService.awaitPostSyncMaintenance()
      } catch (e: unknown) {
        logger.warn(
          '[IncrementalSync] post-sync maintenance failed:',
          e instanceof Error ? e : String(e)
        )
      }

      let isOfficialCloud = false
      const deletedLocal = result.deletedLocal ?? result.deletedLocalPaths?.length ?? 0
      const deletedRemote = result.deletedRemote ?? result.deletedRemotePaths?.length ?? 0
      try {
        const activeCfg = await services.incrementalSyncService.getConfig()
        isOfficialCloud = isSeamlessAutoSyncAllowedForTarget(activeCfg.target)
        if (isOfficialCloud) {
          mobileBaiShouCloudRealtimeClient.notifyServerReachable?.()
          await mobileBaiShouCloudSessionStore.recordSyncCompleted({
            syncedAt: new Date().toISOString(),
            uploaded: result.uploaded,
            downloaded: result.downloaded,
            deletedLocal,
            deletedRemote,
            conflicts: result.conflicts,
            skipped: result.skipped,
            durationMs: result.duration ?? 0
          })
        } else {
          setLastSelfHostedSyncDurationMs(result.duration ?? 0)
        }
      } catch {
        // ignore session store summary write failure
      }

      setLastSyncError(null)
      setManualServerUnreachable(false)
      markSyncCompletedRef.current()

      const conflictedPaths = result.conflictedPaths ?? []
      if (options?.showCompletionDialog) {
        const completion = formatSyncCompletionDialogContent({
          isFirstSync: Boolean(options.isFirstSync),
          isOfficialCloud,
          uploaded: result.uploaded,
          downloaded: result.downloaded,
          deletedLocal,
          deletedRemote,
          conflictedPaths,
          t: (key, opts) => t(key, opts)
        })
        options.onBeforeShowDialog?.()
        // 等同步遮罩 Modal 卸载一帧后再展示完成结果弹窗，避免 RN 双 Modal 重叠
        setTimeout(() => {
          void dialog.alert(completion.message, {
            title: completion.title,
            confirmText: t('common.got_it', '我知道了')
          })
        }, 80)
        return
      }

      const conflictNotice = formatSilentSyncConflictToast({
        conflictedPaths,
        t: (key, opts) => t(key, opts)
      })
      if (conflictNotice) {
        toast.showWarning(conflictNotice.message)
      } else {
        toast.showSuccess(t('data_sync.sync_completed'))
      }
    },
    [
      clearPendingWifi,
      dialog,
      markSyncCompletedRef,
      services,
      setLastSelfHostedSyncDurationMs,
      setLastSyncError,
      setManualServerUnreachable,
      t,
      toast
    ]
  )
}
