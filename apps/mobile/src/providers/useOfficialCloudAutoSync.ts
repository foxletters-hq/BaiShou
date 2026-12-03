import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState, BackHandler, type AppStateStatus } from 'react-native'
import type { TFunction } from 'i18next'
import { domainMutationBus } from '@baishou/core-mobile'
import {
  formatSilentSyncConflictToast,
  isIncrementalSyncAssetPath,
  isPlanSafeForSilentAutoSync,
  isSeamlessAutoSyncAllowedForTarget,
  logger,
  normalizeWorkspacePathKey,
  readVaultRegistryFingerprint,
  resolvePlanConfirmEligibleAt,
  shouldScheduleRemoteHeadFollowUp,
  shouldScheduleRevisionConflictFollowUp,
  shouldWarnCellularSyncTraffic,
  syncTrafficThresholdMbToBytes,
  waitForIdle,
  type IncrementalSyncPlanPreview
} from '@baishou/shared'
import { subscribeDiaryListSavedPatch } from '@baishou/shared/cache'
import { isExpectedAutoSyncNetworkError } from '../utils/transient-network-error.util'
import {
  getSyncTrafficSettings,
  type SyncTrafficSettings
} from '../services/mobile-sync-traffic-settings.service'
import {
  planIncrementalSyncWithVaultRegistry,
  reconcileVaultRegistryForIncrementalSync
} from '../services/incremental-sync-vault-registry'
import type { IncrementalSyncProgress } from '../services/mobile-incremental-sync.service'
import {
  clearPendingMobileCloudAutoSyncTrigger,
  consumePendingMobileCloudAutoSyncTrigger,
  isMobileCloudActivationAutoSyncReason
} from '../services/mobile-baishou-cloud-session.events'
import {
  mobileBaiShouCloudSessionStore,
  subscribeMobileCloudAuthRevoked,
  subscribeMobileCloudAutoSyncTrigger,
  subscribeMobileCloudSessionChange,
  type MobileCloudSyncSummary
} from '../services/mobile-baishou-cloud-session.store'
import {
  checkMobileOfficialCloudRemoteHead,
  mobileBaiShouCloudRealtimeClient,
  readMobileLocalKnownHeadRevision
} from '../services/mobile-baishou-cloud-realtime.service'
import { verifyMobileOfficialCloudForAutoSync } from '../services/mobile-official-cloud-sync-guard'
import { useMobileOfficialCloudRealtime } from './useMobileOfficialCloudRealtime'
import type { useBaishou } from './BaishouProvider'

type BaishouServices = NonNullable<ReturnType<typeof useBaishou>['services']>
export type MobileAutoSyncReason = 'local-mutation' | 'remote-head' | 'patrol'

/** 合并同周期内到来的多次自动同步原因，确保高优先级本地变更 / 远端新 head 不会被低优先级巡检覆盖 */
export function mergeMobileAutoSyncReason(
  current: MobileAutoSyncReason | null,
  incoming: MobileAutoSyncReason
): MobileAutoSyncReason {
  if (!current || current === 'patrol') return incoming
  if (incoming === 'patrol') return current
  if (current === 'local-mutation' || incoming === 'local-mutation') {
    return 'local-mutation'
  }
  return incoming
}

/**
 * 移动端官方云同步后检查远端游标是否已推进：
 * 对齐桌面端逻辑，先查内存 SSE / head 预检观测游标；若本轮仅拉下 Phase 1 附件/图片（不含主文档）或 SSE 未连上，
 * 补充一次轻量 `GET /v1/sync/head` 兜底确认，防止对端分阶段上传时漏拉后续 `.md` / 图片。
 */
export async function resolveMobilePendingRemoteHeadAfterSync(params: {
  downloadedPaths: readonly string[]
  localHeadAfterSync: number | null
  getObservedPendingHead: (localHead: number | null) => number | null
  getRealtimeStatus: () => string
  checkRemoteHead: () => Promise<{ headRevision: number; hasRemoteChanges: boolean }>
}): Promise<number | null> {
  const observedPending = params.getObservedPendingHead(params.localHeadAfterSync)
  if (observedPending !== null) {
    return observedPending
  }
  if (params.downloadedPaths.length === 0) {
    return null
  }
  const downloadedOnlyPhase1Assets = params.downloadedPaths.every((filePath) =>
    isIncrementalSyncAssetPath(filePath)
  )
  const realtimeNotConnected = params.getRealtimeStatus() !== 'connected'
  if (!downloadedOnlyPhase1Assets && !realtimeNotConnected) {
    return null
  }
  try {
    const remoteCheck = await params.checkRemoteHead()
    if (remoteCheck.hasRemoteChanges) {
      return remoteCheck.headRevision
    }
  } catch {
    // 尾检失败不影响已完成同步
  }
  return null
}

const AUTO_SYNC_MUTATION_DEBOUNCE_MS = 1_500
const AUTO_SYNC_STARTUP_DELAY_MS = 1_000
const AUTO_SYNC_FOREGROUND_DELAY_MS = 300
const AUTO_SYNC_FOREGROUND_COOLDOWN_MS = 3_000
const AUTO_SYNC_PERIODIC_INTERVAL_MS = 90_000
/** 用户取消/忽略自动同步确认弹窗后的冷却时间，避免后台轮询或前台切换死循环重复弹窗 */
export const AUTO_SYNC_PROMPT_COOLDOWN_MS = 15 * 60 * 1000
/** 自动同步发生错误后的冷却时间，避免 30s 切后台回前台循环打爆错误请求 */
export const AUTO_SYNC_ERROR_COOLDOWN_MS = 5 * 60 * 1000

/** 自动同步弹窗与失败退避控制器（纯逻辑状态机，便于单测确定性验证） */
export function createAutoSyncCooldownController() {
  let promptSuppressedUntil = 0
  let errorCooldownUntil = 0

  return {
    canRunAutoSync(nowMs = Date.now()): boolean {
      return nowMs >= errorCooldownUntil
    },
    canSurfacePrompt(nowMs = Date.now()): boolean {
      return nowMs >= promptSuppressedUntil && nowMs >= errorCooldownUntil
    },
    suppressPrompt(durationMs = AUTO_SYNC_PROMPT_COOLDOWN_MS, nowMs = Date.now()): void {
      promptSuppressedUntil = Math.max(promptSuppressedUntil, nowMs + Math.max(0, durationMs))
    },
    recordError(durationMs = AUTO_SYNC_ERROR_COOLDOWN_MS, nowMs = Date.now()): void {
      const nextPromptUntil = nowMs + AUTO_SYNC_PROMPT_COOLDOWN_MS
      promptSuppressedUntil = Math.max(promptSuppressedUntil, nextPromptUntil)
      errorCooldownUntil = Math.max(errorCooldownUntil, nowMs + Math.max(0, durationMs))
    },
    clear(): void {
      promptSuppressedUntil = 0
      errorCooldownUntil = 0
    }
  }
}

/** 解锁加密密码、开启官方云同步或续费激活时应立即清除旧账号/旧失败留下的冷却窗口 */
export function shouldClearAutoSyncCooldownForTrigger(reason: string): boolean {
  return isMobileCloudActivationAutoSyncReason(reason)
}

function findNormalizedRootOwnerUserId(
  rootOwnersByPath: Record<string, { userId?: string | null }> | null | undefined,
  rootKey: string
): string {
  if (!rootOwnersByPath || !rootKey) return ''
  const direct = (rootOwnersByPath[rootKey]?.userId ?? '').trim()
  if (direct) return direct
  for (const [rawKey, record] of Object.entries(rootOwnersByPath)) {
    if (normalizeWorkspacePathKey(rawKey) === rootKey) {
      const uid = (record?.userId ?? '').trim()
      if (uid) return uid
    }
  }
  return ''
}

/**
 * 校验当前存储目录/同步配置归属是否与当前已登录官方云账号冲突：
 * 只要磁盘配置 `cloudUserId` 或本地目录归属表 `rootOwnersByPath`（按归一化路径匹配）指向其它 userId，
 * 立即阻止后台静默同步，彻底杜绝切换账号窗口期把旧目录数据误传到新账号云端。
 */
export function hasCrossAccountSyncConfigConflict(params: {
  configCloudUserId?: string | null
  sessionUserId?: string | null
  currentRootPath?: string | null
  rootOwnersByPath?: Record<string, { userId?: string | null }> | null
}): boolean {
  const sessionUid = (params.sessionUserId ?? '').trim()
  if (!sessionUid) return false
  const cfgUid = (params.configCloudUserId ?? '').trim()
  if (cfgUid && cfgUid !== sessionUid) return true
  const rootKey = normalizeWorkspacePathKey(params.currentRootPath)
  const ownerUid = findNormalizedRootOwnerUserId(params.rootOwnersByPath, rootKey)
  if (ownerUid && ownerUid !== sessionUid) return true
  return false
}

const AUTO_SYNC_TRIGGER_DOMAINS = new Set([
  'diary',
  'summary',
  'settings',
  'vault',
  'assistant',
  'session'
])

export { isExpectedAutoSyncNetworkError }

export interface UseOfficialCloudAutoSyncOptions {
  services: BaishouServices | null | undefined
  dbReady: boolean
  isOfficialCloudActive: boolean
  isOnline?: boolean
  isEnabled: boolean | null
  isConfigured: boolean | null
  isPlanning?: boolean
  planDialogOpen: boolean
  syncingRef: React.MutableRefObject<boolean>
  confirmingRef: React.MutableRefObject<boolean>
  activeAutoSyncPromiseRef?: React.MutableRefObject<Promise<void> | null>
  resolveCellularTrafficWarning: (preview: IncrementalSyncPlanPreview) => Promise<boolean>
  onSurfaceConfirmDialog: (params: {
    preview: IncrementalSyncPlanPreview
    warnCellular: boolean
    vaultRegistryFingerprint: string | null
  }) => void
  onAutoSyncError?: (rawMessage: string) => void
  onAutoSyncSuccess?: () => void
  onAutoSyncUpToDate?: () => void
  onAutoSyncPendingChanges?: () => void
  onAutoSyncConflictToast?: (message: string) => void
  onAutoSyncProgress?: (progress: IncrementalSyncProgress | null) => void
  t?: TFunction
}

export function useOfficialCloudAutoSync(options: UseOfficialCloudAutoSyncOptions) {
  const {
    services,
    dbReady,
    isOfficialCloudActive,
    isOnline = true,
    isEnabled,
    isConfigured,
    isPlanning = false,
    planDialogOpen,
    syncingRef,
    confirmingRef,
    activeAutoSyncPromiseRef: externalActiveAutoSyncPromiseRef,
    resolveCellularTrafficWarning,
    onSurfaceConfirmDialog,
    onAutoSyncError,
    onAutoSyncSuccess,
    onAutoSyncUpToDate,
    onAutoSyncPendingChanges,
    onAutoSyncConflictToast,
    onAutoSyncProgress,
    t
  } = options

  const [isAutoSyncing, setIsAutoSyncing] = useState(false)
  const [lastAutoSyncAt, setLastAutoSyncAt] = useState<string | null>(() =>
    mobileBaiShouCloudSessionStore.getLastAutoSyncAt()
  )
  const [lastSyncSummary, setLastSyncSummary] = useState<MobileCloudSyncSummary | null>(() =>
    mobileBaiShouCloudSessionStore.getLastSyncSummary()
  )
  const inFlightRef = useRef(false)
  const internalActiveAutoSyncPromiseRef = useRef<Promise<void> | null>(null)
  const activeAutoSyncPromiseRef =
    externalActiveAutoSyncPromiseRef ?? internalActiveAutoSyncPromiseRef
  const pendingFollowUpRef = useRef<MobileAutoSyncReason | null>(null)
  const isOfficialCloudActiveRef = useRef(isOfficialCloudActive)
  const isOnlineRef = useRef(isOnline)
  const prevOnlineRef = useRef(isOnline)
  isOfficialCloudActiveRef.current = isOfficialCloudActive
  isOnlineRef.current = isOnline
  const suppressUntilRef = useRef(0)
  const cooldownRef = useRef<ReturnType<typeof createAutoSyncCooldownController> | null>(null)
  if (!cooldownRef.current) {
    cooldownRef.current = createAutoSyncCooldownController()
  }
  const lastCheckAtRef = useRef(0)
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingDebounceReasonRef = useRef<MobileAutoSyncReason | null>(null)
  const consecutiveRevisionConflictFollowUpsRef = useRef(0)
  const consecutiveRemoteHeadFollowUpsRef = useRef(0)
  const isPlanningRef = useRef(isPlanning)
  const planDialogOpenRef = useRef(planDialogOpen)
  const resolveCellularTrafficWarningRef = useRef(resolveCellularTrafficWarning)
  const onSurfaceConfirmDialogRef = useRef(onSurfaceConfirmDialog)
  const onAutoSyncErrorRef = useRef(onAutoSyncError)
  const onAutoSyncSuccessRef = useRef(onAutoSyncSuccess)
  const onAutoSyncUpToDateRef = useRef(onAutoSyncUpToDate)
  const onAutoSyncPendingChangesRef = useRef(onAutoSyncPendingChanges)
  const onAutoSyncConflictToastRef = useRef(onAutoSyncConflictToast)
  const onAutoSyncProgressRef = useRef(onAutoSyncProgress)
  const tRef = useRef(t)
  isPlanningRef.current = isPlanning
  planDialogOpenRef.current = planDialogOpen
  resolveCellularTrafficWarningRef.current = resolveCellularTrafficWarning
  onSurfaceConfirmDialogRef.current = onSurfaceConfirmDialog
  onAutoSyncErrorRef.current = onAutoSyncError
  onAutoSyncSuccessRef.current = onAutoSyncSuccess
  onAutoSyncUpToDateRef.current = onAutoSyncUpToDate
  onAutoSyncPendingChangesRef.current = onAutoSyncPendingChanges
  onAutoSyncConflictToastRef.current = onAutoSyncConflictToast
  onAutoSyncProgressRef.current = onAutoSyncProgress
  tRef.current = t

  const suppressAutoSyncPrompt = useCallback((durationMs = AUTO_SYNC_PROMPT_COOLDOWN_MS) => {
    cooldownRef.current?.suppressPrompt(durationMs)
  }, [])

  const clearAutoSyncPromptSuppression = useCallback(() => {
    cooldownRef.current?.clear()
  }, [])

  const syncFromSessionStore = useCallback(() => {
    setLastAutoSyncAt(mobileBaiShouCloudSessionStore.getLastAutoSyncAt())
    setLastSyncSummary(mobileBaiShouCloudSessionStore.getLastSyncSummary())
  }, [])

  const runSilentAutoSync = useCallback(
    async (reason: MobileAutoSyncReason = 'local-mutation') => {
      if (!services?.incrementalSyncService || !dbReady) return
      if (!isOfficialCloudActiveRef.current) return
      if (!isOnlineRef.current) return
      if (
        inFlightRef.current ||
        syncingRef.current ||
        confirmingRef.current ||
        isPlanningRef.current ||
        planDialogOpenRef.current
      ) {
        if (reason === 'local-mutation' || reason === 'remote-head') {
          pendingFollowUpRef.current = mergeMobileAutoSyncReason(pendingFollowUpRef.current, reason)
        }
        return
      }
      if (cooldownRef.current && !cooldownRef.current.canRunAutoSync()) {
        return
      }

      inFlightRef.current = true
      let cfg: Awaited<ReturnType<typeof services.incrementalSyncService.getConfig>>
      let loadedSession: Awaited<
        ReturnType<typeof mobileBaiShouCloudSessionStore.ensureLoaded>
      > | null = null
      try {
        loadedSession = (await mobileBaiShouCloudSessionStore.ensureLoaded()) ?? null
        cfg = await services.incrementalSyncService.getConfig()
      } catch (err: unknown) {
        inFlightRef.current = false
        pendingFollowUpRef.current = null
        const rawMessage = err instanceof Error ? err.message : String(err)
        logger.warn('[OfficialCloudAutoSync] 读取同步配置失败，跳过本轮自动同步', rawMessage)
        return
      }

      const cachedSession = mobileBaiShouCloudSessionStore.peekCached?.() ?? loadedSession
      const currentRootPath =
        typeof services.pathService?.getRootDirectory === 'function'
          ? await services.pathService.getRootDirectory().catch(() => '')
          : ''
      const crossAccountConflict = hasCrossAccountSyncConfigConflict({
        configCloudUserId: cfg.cloudUserId,
        sessionUserId: cachedSession?.user?.id,
        currentRootPath,
        rootOwnersByPath: cachedSession?.rootOwnersByPath
      })

      const officialCloudUnavailable =
        !isOfficialCloudActiveRef.current ||
        !isOnlineRef.current ||
        !isSeamlessAutoSyncAllowedForTarget(cfg.target) ||
        cfg.enabled !== true ||
        !mobileBaiShouCloudSessionStore.isSyncReady(cfg.cloudApiBaseUrl) ||
        crossAccountConflict

      if (officialCloudUnavailable) {
        inFlightRef.current = false
        pendingFollowUpRef.current = null
        return
      }

      if (
        syncingRef.current ||
        confirmingRef.current ||
        isPlanningRef.current ||
        planDialogOpenRef.current
      ) {
        inFlightRef.current = false
        if (reason === 'local-mutation' || reason === 'remote-head') {
          pendingFollowUpRef.current = mergeMobileAutoSyncReason(pendingFollowUpRef.current, reason)
        }
        return
      }

      // 仅在通过官方云权威白名单与就绪态预检后，再暴露 activeAutoSyncPromiseRef，
      // 避免自建用户在异步读盘窗口内点击手动同步被误判合并而吞掉操作。
      let task: Promise<void> | null = null
      task = (async () => {
        try {
          if (!(await verifyMobileOfficialCloudForAutoSync(cfg.cloudApiBaseUrl))) {
            return
          }
          if (!isOfficialCloudActiveRef.current) return

          // 切前台 / 定时巡检先走 10ms GET /v1/sync/head 游标预检；
          // 首次尚未同步过官方云（localHeadRevision === null）时允许进入规划以发现本地待上传文件
          if (reason === 'patrol') {
            lastCheckAtRef.current = Date.now()
            const headCheck = await checkMobileOfficialCloudRemoteHead({
              pathService: services.pathService,
              fileSystem: services.fileSystem,
              apiBaseUrl: cfg.cloudApiBaseUrl
            })
            if (
              !isOfficialCloudActiveRef.current ||
              headCheck.subscriptionStatus !== 'active' ||
              (!headCheck.hasRemoteChanges && headCheck.localHeadRevision !== null)
            ) {
              return
            }
          }

          await waitForIdle()
          if (!isOfficialCloudActiveRef.current) return
          if (syncingRef.current || confirmingRef.current) {
            if (reason === 'local-mutation' || reason === 'remote-head') {
              pendingFollowUpRef.current = mergeMobileAutoSyncReason(
                pendingFollowUpRef.current,
                reason
              )
            }
            return
          }

          lastCheckAtRef.current = Date.now()
          const preview = await planIncrementalSyncWithVaultRegistry({
            pathService: services.pathService,
            fileSystem: services.fileSystem,
            vaultService: services.vaultService,
            incrementalSyncService: services.incrementalSyncService
          })
          if (!isOfficialCloudActiveRef.current) return

          if (preview.changeCount === 0 && preview.warnings.length === 0) {
            const localHead = await readMobileLocalKnownHeadRevision({
              pathService: services.pathService,
              fileSystem: services.fileSystem
            })
            const pendingRemoteHead =
              mobileBaiShouCloudRealtimeClient.getPendingRemoteHeadRevision(localHead)
            if (
              shouldScheduleRemoteHeadFollowUp({
                pendingRemoteHeadRevision: pendingRemoteHead,
                consecutiveFollowUpCount: consecutiveRemoteHeadFollowUpsRef.current
              })
            ) {
              consecutiveRemoteHeadFollowUpsRef.current += 1
              pendingFollowUpRef.current = mergeMobileAutoSyncReason(
                pendingFollowUpRef.current,
                'remote-head'
              )
              return
            }
            if (pendingRemoteHead === null) {
              consecutiveRemoteHeadFollowUpsRef.current = 0
            }
            const nowIso = new Date().toISOString()
            await mobileBaiShouCloudSessionStore.setLastAutoSyncAt(nowIso)
            setLastAutoSyncAt(nowIso)
            onAutoSyncUpToDateRef.current?.()
            return
          }

          onAutoSyncPendingChangesRef.current?.()
          const warnCellular = await resolveCellularTrafficWarningRef.current(preview)
          if (!isOfficialCloudActiveRef.current) return

          // 同步执行/弹窗前再次读取最新配置，彻底杜绝规划耗时期间切换为自建或跨账号切目录后误用旧 cfg 静默直通
          const latestCfg = await services.incrementalSyncService.getConfig()
          const latestSession = mobileBaiShouCloudSessionStore.peekCached?.() ?? loadedSession
          const latestRootPath =
            typeof services.pathService?.getRootDirectory === 'function'
              ? await services.pathService.getRootDirectory().catch(() => '')
              : ''
          if (
            !isOfficialCloudActiveRef.current ||
            !isSeamlessAutoSyncAllowedForTarget(latestCfg.target) ||
            latestCfg.enabled !== true ||
            !mobileBaiShouCloudSessionStore.isSyncReady(latestCfg.cloudApiBaseUrl) ||
            hasCrossAccountSyncConfigConflict({
              configCloudUserId: latestCfg.cloudUserId,
              sessionUserId: latestSession?.user?.id,
              currentRootPath: latestRootPath,
              rootOwnersByPath: latestSession?.rootOwnersByPath
            })
          ) {
            return
          }

          if (!isPlanSafeForSilentAutoSync(preview, latestCfg.target) || warnCellular) {
            if (cooldownRef.current && !cooldownRef.current.canSurfacePrompt()) {
              return
            }
            const fingerprint = await readVaultRegistryFingerprint(
              services.fileSystem,
              `${await services.pathService.getRootDirectory()}/vault_registry.json`
            )
            if (!isOfficialCloudActiveRef.current) return
            onSurfaceConfirmDialogRef.current({
              preview,
              warnCellular,
              vaultRegistryFingerprint: fingerprint
            })
            return
          }

          if (!isOfficialCloudActiveRef.current || !isOnlineRef.current) {
            return
          }
          if (syncingRef.current || confirmingRef.current) {
            if (reason === 'local-mutation' || reason === 'remote-head') {
              pendingFollowUpRef.current = mergeMobileAutoSyncReason(
                pendingFollowUpRef.current,
                reason
              )
            }
            return
          }
          syncingRef.current = true
          setIsAutoSyncing(true)
          onAutoSyncProgressRef.current?.({ phase: 'comparing', current: 1, total: 1 })
          services.incrementalSyncService.setPostSyncProgressListener?.((p) => {
            onAutoSyncProgressRef.current?.(p)
          })
          try {
            const syncRes = await services.incrementalSyncService.sync((p) => {
              onAutoSyncProgressRef.current?.(p)
            })
            if (services.vaultService) {
              await reconcileVaultRegistryForIncrementalSync(services.vaultService)
            }
            suppressUntilRef.current = Date.now() + 3_000
            onAutoSyncProgressRef.current?.({ phase: 'finalizing', current: 0, total: 1 })
            await services.incrementalSyncService.awaitPostSyncMaintenance().catch(() => {})
            onAutoSyncProgressRef.current?.({ phase: 'finalizing', current: 1, total: 1 })
            const syncedIso = new Date().toISOString()
            await mobileBaiShouCloudSessionStore.recordSyncCompleted({
              syncedAt: syncedIso,
              uploaded: syncRes.uploaded,
              downloaded: syncRes.downloaded,
              deletedLocal: syncRes.deletedLocal ?? syncRes.deletedLocalPaths?.length ?? 0,
              deletedRemote: syncRes.deletedRemote ?? syncRes.deletedRemotePaths?.length ?? 0,
              conflicts: syncRes.conflicts,
              skipped: syncRes.skipped,
              durationMs: syncRes.duration ?? 0
            })
            syncFromSessionStore()
            onAutoSyncSuccessRef.current?.()
            const revisionConflictCount = syncRes.revisionConflicts?.length ?? 0
            if (
              shouldScheduleRevisionConflictFollowUp({
                revisionConflictCount,
                consecutiveFollowUpCount: consecutiveRevisionConflictFollowUpsRef.current
              })
            ) {
              consecutiveRevisionConflictFollowUpsRef.current += 1
              pendingFollowUpRef.current = mergeMobileAutoSyncReason(
                pendingFollowUpRef.current,
                'remote-head'
              )
            } else if (revisionConflictCount === 0) {
              consecutiveRevisionConflictFollowUpsRef.current = 0
            }
            const localHeadAfterSync = await readMobileLocalKnownHeadRevision({
              pathService: services.pathService,
              fileSystem: services.fileSystem
            })
            const pendingRemoteHead = await resolveMobilePendingRemoteHeadAfterSync({
              downloadedPaths: syncRes.downloadedPaths ?? [],
              localHeadAfterSync,
              getObservedPendingHead: (localHead) =>
                mobileBaiShouCloudRealtimeClient.getPendingRemoteHeadRevision(localHead),
              getRealtimeStatus: () => mobileBaiShouCloudRealtimeClient.getConnectionStatus(),
              checkRemoteHead: () =>
                checkMobileOfficialCloudRemoteHead({
                  pathService: services.pathService,
                  fileSystem: services.fileSystem,
                  apiBaseUrl: latestCfg.cloudApiBaseUrl
                })
            })
            if (
              shouldScheduleRemoteHeadFollowUp({
                pendingRemoteHeadRevision: pendingRemoteHead,
                consecutiveFollowUpCount: consecutiveRemoteHeadFollowUpsRef.current
              })
            ) {
              consecutiveRemoteHeadFollowUpsRef.current += 1
              pendingFollowUpRef.current = mergeMobileAutoSyncReason(
                pendingFollowUpRef.current,
                'remote-head'
              )
            } else if (pendingRemoteHead === null) {
              consecutiveRemoteHeadFollowUpsRef.current = 0
            }
            const conflictPaths = syncRes.conflictedPaths ?? []
            if (conflictPaths.length > 0 && onAutoSyncConflictToastRef.current) {
              const translate = tRef.current
              const notice = formatSilentSyncConflictToast({
                conflictedPaths: conflictPaths,
                t: (key, opts) =>
                  translate
                    ? translate(key, opts)
                    : typeof opts?.defaultValue === 'string'
                      ? opts.defaultValue
                      : key
              })
              if (notice) {
                onAutoSyncConflictToastRef.current(notice.message)
              }
            }
          } finally {
            services.incrementalSyncService.setPostSyncProgressListener?.(null)
            onAutoSyncProgressRef.current?.(null)
            syncingRef.current = false
            setIsAutoSyncing(false)
          }
        } catch (err: unknown) {
          cooldownRef.current?.recordError()
          const rawMessage = err instanceof Error ? err.message : String(err)
          const isNetworkSkipped = !isOnlineRef.current || isExpectedAutoSyncNetworkError(err)
          if (isNetworkSkipped) {
            logger.warn('[OfficialCloudAutoSync] 后台自动增量同步跳过（网络不可用）', rawMessage)
          } else {
            logger.error('[OfficialCloudAutoSync] 后台自动增量同步失败', rawMessage)
          }
          if (isOnlineRef.current && isOfficialCloudActiveRef.current) {
            onAutoSyncErrorRef.current?.(rawMessage)
          }
        } finally {
          inFlightRef.current = false
          if (activeAutoSyncPromiseRef.current === task) {
            activeAutoSyncPromiseRef.current = null
          }
          const followUp = pendingFollowUpRef.current
          pendingFollowUpRef.current = null
          if (followUp && isOnlineRef.current && isOfficialCloudActiveRef.current) {
            setTimeout(() => {
              void runSilentAutoSync(followUp)
            }, 150)
          }
        }
      })()

      activeAutoSyncPromiseRef.current = task
      await task
    },
    [activeAutoSyncPromiseRef, confirmingRef, dbReady, services, syncFromSessionStore, syncingRef]
  )

  const scheduleDebouncedSync = useCallback(
    (
      delayMs: number,
      reason: MobileAutoSyncReason = 'local-mutation',
      options?: { bypassEchoGuard?: boolean }
    ) => {
      if (!isOfficialCloudActiveRef.current) return
      if (!options?.bypassEchoGuard && Date.now() < suppressUntilRef.current) return
      if (inFlightRef.current || syncingRef.current) {
        if (reason === 'local-mutation' || reason === 'remote-head') {
          pendingFollowUpRef.current = mergeMobileAutoSyncReason(pendingFollowUpRef.current, reason)
        }
        return
      }
      const nextReason = mergeMobileAutoSyncReason(pendingDebounceReasonRef.current, reason)
      pendingDebounceReasonRef.current = nextReason
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current)
      }
      debounceTimerRef.current = setTimeout(() => {
        debounceTimerRef.current = null
        const resolvedReason = pendingDebounceReasonRef.current ?? nextReason
        pendingDebounceReasonRef.current = null
        void runSilentAutoSync(resolvedReason)
      }, delayMs)
    },
    [runSilentAutoSync, syncingRef]
  )

  useEffect(() => {
    void mobileBaiShouCloudSessionStore.ensureLoaded().then(() => {
      syncFromSessionStore()
    })
    return subscribeMobileCloudSessionChange(syncFromSessionStore)
  }, [syncFromSessionStore])

  const handleRemoteHeadChanged = useCallback(() => {
    void runSilentAutoSync('remote-head')
  }, [runSilentAutoSync])

  const handleRemoteChangesPending = useCallback(() => {
    onAutoSyncPendingChangesRef.current?.()
  }, [])

  const realtimeStatus = useMobileOfficialCloudRealtime({
    dbReady,
    isOfficialCloudActive,
    isEnabled,
    isConfigured,
    isOnline,
    isOnlineRef,
    incrementalSyncService: services?.incrementalSyncService,
    pathService: services?.pathService,
    fileSystem: services?.fileSystem,
    onRemoteHeadChanged: handleRemoteHeadChanged,
    onRemoteChangesPending: handleRemoteChangesPending
  })

  useEffect(() => {
    if (!dbReady || !isOfficialCloudActive || !isEnabled || !isConfigured || !isOnlineRef.current) {
      return
    }
    const pendingReason = consumePendingMobileCloudAutoSyncTrigger()
    if (pendingReason) {
      cooldownRef.current?.clear()
      scheduleDebouncedSync(AUTO_SYNC_STARTUP_DELAY_MS, 'local-mutation', {
        bypassEchoGuard: true
      })
      return
    }
    scheduleDebouncedSync(AUTO_SYNC_STARTUP_DELAY_MS, 'patrol')
  }, [dbReady, isConfigured, isEnabled, isOfficialCloudActive, scheduleDebouncedSync])

  useEffect(() => {
    const wasOnline = prevOnlineRef.current
    prevOnlineRef.current = isOnline
    if (!wasOnline && isOnline) {
      cooldownRef.current?.clear()
      if (dbReady && isOfficialCloudActive && isEnabled && isConfigured) {
        scheduleDebouncedSync(AUTO_SYNC_FOREGROUND_DELAY_MS, 'patrol', { bypassEchoGuard: true })
      }
    }
  }, [dbReady, isConfigured, isEnabled, isOfficialCloudActive, isOnline, scheduleDebouncedSync])

  useEffect(() => {
    if (!dbReady || !isOfficialCloudActive) {
      // 退出登录、暂停官方云同步或切换目录期间清空冷却，避免旧账号 15min 弹窗 / 5min 错误冷却阻塞新登录账号首次同步
      cooldownRef.current?.clear()
      pendingFollowUpRef.current = null
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current)
        debounceTimerRef.current = null
      }
      pendingDebounceReasonRef.current = null
      return
    }
    const unsubDiary = subscribeDiaryListSavedPatch(() => {
      scheduleDebouncedSync(AUTO_SYNC_MUTATION_DEBOUNCE_MS, 'local-mutation', {
        bypassEchoGuard: true
      })
    })
    const unsubDomain = domainMutationBus.subscribe((event) => {
      if (!event?.domain || !AUTO_SYNC_TRIGGER_DOMAINS.has(event.domain)) return
      scheduleDebouncedSync(AUTO_SYNC_MUTATION_DEBOUNCE_MS, 'local-mutation')
    })
    const unsubTrigger = subscribeMobileCloudAutoSyncTrigger((reason) => {
      const isActivationTrigger = shouldClearAutoSyncCooldownForTrigger(reason)
      if (isActivationTrigger) {
        clearPendingMobileCloudAutoSyncTrigger()
        cooldownRef.current?.clear()
      }
      scheduleDebouncedSync(
        isActivationTrigger ? AUTO_SYNC_STARTUP_DELAY_MS : AUTO_SYNC_MUTATION_DEBOUNCE_MS,
        'local-mutation',
        { bypassEchoGuard: true }
      )
    })
    // 兜底消费在监听挂载前已触发、但尚未被上面启动 effect 消费的激活事件
    const pendingReason = consumePendingMobileCloudAutoSyncTrigger()
    if (pendingReason && isOnlineRef.current) {
      cooldownRef.current?.clear()
      scheduleDebouncedSync(AUTO_SYNC_STARTUP_DELAY_MS, 'local-mutation', {
        bypassEchoGuard: true
      })
    }
    const appStateSub = AppState.addEventListener('change', (next: AppStateStatus) => {
      if (
        next === 'active' &&
        Date.now() - lastCheckAtRef.current >= AUTO_SYNC_FOREGROUND_COOLDOWN_MS
      ) {
        scheduleDebouncedSync(AUTO_SYNC_FOREGROUND_DELAY_MS, 'patrol', { bypassEchoGuard: true })
      }
    })
    const periodicTimer = setInterval(() => {
      if (AppState.currentState === 'active') {
        void runSilentAutoSync('patrol')
      }
    }, AUTO_SYNC_PERIODIC_INTERVAL_MS)

    return () => {
      unsubDiary()
      unsubDomain()
      unsubTrigger()
      appStateSub.remove()
      clearInterval(periodicTimer)
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current)
        debounceTimerRef.current = null
      }
      pendingDebounceReasonRef.current = null
    }
  }, [dbReady, isOfficialCloudActive, runSilentAutoSync, scheduleDebouncedSync])

  return {
    isAutoSyncing,
    lastAutoSyncAt,
    lastSyncSummary,
    realtimeStatus,
    activeAutoSyncPromiseRef,
    suppressAutoSyncPrompt,
    clearAutoSyncPromptSuppression
  }
}

export function useGlobalCloudAuthRevokedToast(
  t: TFunction,
  toast: { showError: (msg: string) => void },
  onAfterRevoked?: () => void
): void {
  const authRevokedText = t(
    'official_cloud.toast_auth_revoked',
    '登录凭证已失效或设备已被移除，请重新登录'
  )
  const authRevokedTextRef = useRef(authRevokedText)
  const toastRef = useRef(toast)
  const afterRef = useRef(onAfterRevoked)
  const lastNotifiedMsRef = useRef(0)
  authRevokedTextRef.current = authRevokedText
  toastRef.current = toast
  afterRef.current = onAfterRevoked

  useEffect(() => {
    return subscribeMobileCloudAuthRevoked(() => {
      const now = Date.now()
      if (now - lastNotifiedMsRef.current >= 2_000) {
        lastNotifiedMsRef.current = now
        toastRef.current.showError(authRevokedTextRef.current)
      }
      afterRef.current?.()
    })
  }, [])
}

export async function evaluateCellularTrafficWarning(
  preview: IncrementalSyncPlanPreview,
  isMetered: boolean
): Promise<boolean> {
  let settings: SyncTrafficSettings
  try {
    settings = await getSyncTrafficSettings()
  } catch {
    settings = { enabled: true, thresholdMb: 50 }
  }
  return shouldWarnCellularSyncTraffic({
    enabled: settings.enabled,
    thresholdBytes: syncTrafficThresholdMbToBytes(settings.thresholdMb),
    isMetered,
    totalUploadBytes: preview.totalUploadBytes,
    totalDownloadBytes: preview.totalDownloadBytes
  })
}

export function buildAutoSyncConfirmState(preview: IncrementalSyncPlanPreview) {
  return {
    preparedAtMs: preview.planReuseBaseline?.preparedAtMs ?? Date.now(),
    eligibleAtMs: resolvePlanConfirmEligibleAt(preview)
  }
}

export function useWifiReadySyncPrompt(params: {
  connectionType: string
  pendingSyncAfterWifiRef: React.MutableRefObject<boolean>
  isBlocked: boolean
  confirmWifiSync: () => Promise<boolean>
  runIncrementalSync: () => Promise<unknown>
}) {
  const {
    connectionType,
    pendingSyncAfterWifiRef,
    isBlocked,
    confirmWifiSync,
    runIncrementalSync
  } = params
  const prevConnectionTypeRef = useRef(connectionType)
  const wifiPromptInFlightRef = useRef(false)

  useEffect(() => {
    const prev = prevConnectionTypeRef.current
    prevConnectionTypeRef.current = connectionType
    if (prev !== 'cellular' || connectionType !== 'wifi') return
    if (!pendingSyncAfterWifiRef.current || wifiPromptInFlightRef.current || isBlocked) return

    wifiPromptInFlightRef.current = true
    void (async () => {
      try {
        const confirmed = await confirmWifiSync()
        pendingSyncAfterWifiRef.current = false
        if (confirmed) await runIncrementalSync()
      } finally {
        wifiPromptInFlightRef.current = false
      }
    })()
  }, [confirmWifiSync, connectionType, isBlocked, pendingSyncAfterWifiRef, runIncrementalSync])
}

export function useSyncBlockingHardwareBack(isBusy: boolean, onBack: () => void) {
  useEffect(() => {
    if (!isBusy) return
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack()
      return true
    })
    return () => subscription.remove()
  }, [isBusy, onBack])
}
