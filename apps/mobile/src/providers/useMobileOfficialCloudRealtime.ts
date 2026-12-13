import { useEffect, useRef, useState, type MutableRefObject } from 'react'
import { AppState, type AppStateStatus } from 'react-native'
import {
  createCoalescedSseTrigger,
  isSeamlessAutoSyncAllowedForTarget,
  shouldTriggerPullForRemoteHead,
  SSE_REMOTE_HEAD_DEBOUNCE_MS,
  type BaiShouCloudRealtimeConnectionStatus
} from '@baishou/shared'
import type { IFileSystem } from '@baishou/core-mobile'
import {
  mobileBaiShouCloudSessionStore,
  subscribeMobileCloudSessionChange
} from '../services/mobile-baishou-cloud-session.store'
import {
  mobileBaiShouCloudRealtimeClient,
  readMobileLocalKnownHeadRevision,
  type MobileSyncRootPathProvider
} from '../services/mobile-baishou-cloud-realtime.service'

export interface UseMobileOfficialCloudRealtimeParams {
  dbReady: boolean
  isOfficialCloudActive: boolean
  isEnabled: boolean | null
  isConfigured: boolean | null
  isOnline: boolean
  isOnlineRef: MutableRefObject<boolean>
  incrementalSyncService?: {
    getConfig: () => Promise<{ target?: string; enabled?: boolean; cloudApiBaseUrl?: string }>
  } | null
  pathService?: MobileSyncRootPathProvider | null
  fileSystem?: IFileSystem | null
  onRemoteHeadChanged: () => void
  onRemoteChangesPending?: () => void
}

/**
 * 移动端白守官方云前台轻量 SSE 实时游标监听 Hook：
 * - 严格仅在官方云模式激活（`isOfficialCloudActive === true`）、App 处于 `active` 且联网解锁就绪时挂连；
 * - 自建 S3 / WebDAV 模式下零监听器注册、零 `getConfig()` 读盘空转；
 * - 切后台、锁屏、断网、切换自建或退出登录瞬间立即断开连接（0 后台保活耗电）。
 */
export function useMobileOfficialCloudRealtime(
  params: UseMobileOfficialCloudRealtimeParams
): BaiShouCloudRealtimeConnectionStatus {
  const {
    dbReady,
    isOfficialCloudActive,
    isEnabled,
    isConfigured,
    isOnline,
    isOnlineRef,
    incrementalSyncService,
    pathService,
    fileSystem,
    onRemoteHeadChanged,
    onRemoteChangesPending
  } = params

  const [realtimeStatus, setRealtimeStatus] = useState<BaiShouCloudRealtimeConnectionStatus>(
    () => mobileBaiShouCloudRealtimeClient.getConnectionStatus?.() ?? 'idle'
  )

  const onRemoteHeadChangedRef = useRef(onRemoteHeadChanged)
  const onRemoteChangesPendingRef = useRef(onRemoteChangesPending)
  const pathServiceRef = useRef(pathService)
  const fileSystemRef = useRef(fileSystem)
  const prevOnlineRef = useRef(isOnline)
  onRemoteHeadChangedRef.current = onRemoteHeadChanged
  onRemoteChangesPendingRef.current = onRemoteChangesPending
  pathServiceRef.current = pathService
  fileSystemRef.current = fileSystem

  useEffect(() => {
    const unsubStatus = mobileBaiShouCloudRealtimeClient.subscribeStatus?.((next) => {
      setRealtimeStatus(next)
    })
    return () => {
      unsubStatus?.()
    }
  }, [])

  useEffect(() => {
    const recoveredOnline = !prevOnlineRef.current && isOnline
    prevOnlineRef.current = isOnline

    if (!dbReady || !isOfficialCloudActive) {
      mobileBaiShouCloudRealtimeClient.setForegroundActive(false)
      setRealtimeStatus('idle')
      return
    }

    let cancelled = false
    let applySeq = 0

    const sseHeadTrigger = createCoalescedSseTrigger(() => {
      if (cancelled || !isOnlineRef.current) return
      onRemoteHeadChangedRef.current()
    }, SSE_REMOTE_HEAD_DEBOUNCE_MS)

    const applyRealtimeConnection = (
      appState: AppStateStatus = AppState.currentState,
      forceRetry = false
    ): void => {
      const seq = ++applySeq
      const shouldConnect = Boolean(
        !cancelled &&
        dbReady &&
        isOfficialCloudActive &&
        isEnabled &&
        isConfigured &&
        isOnlineRef.current &&
        appState === 'active' &&
        incrementalSyncService
      )
      if (!shouldConnect) {
        mobileBaiShouCloudRealtimeClient.setForegroundActive(false)
        return
      }
      void incrementalSyncService!
        .getConfig()
        .then((cfg) => {
          if (cancelled || seq !== applySeq) return
          const ok =
            isSeamlessAutoSyncAllowedForTarget(cfg.target) &&
            cfg.enabled === true &&
            mobileBaiShouCloudSessionStore.isSyncReady(cfg.cloudApiBaseUrl) &&
            isOnlineRef.current &&
            AppState.currentState === 'active'
          mobileBaiShouCloudRealtimeClient.setForegroundActive(
            ok,
            cfg.cloudApiBaseUrl,
            forceRetry ? { forceRetry: true } : undefined
          )
        })
        .catch(() => {
          if (cancelled || seq !== applySeq) return
          mobileBaiShouCloudRealtimeClient.setForegroundActive(false)
        })
    }

    applyRealtimeConnection(AppState.currentState, recoveredOnline)
    const unsubSession = subscribeMobileCloudSessionChange(() => applyRealtimeConnection())
    const unsubHead = mobileBaiShouCloudRealtimeClient.subscribe((ev) => {
      if (cancelled) return
      setRealtimeStatus('connected')
      const curPathService = pathServiceRef.current
      const curFileSystem = fileSystemRef.current
      if (!isOnlineRef.current || !curPathService || !curFileSystem) return
      if (ev.type === 'head') {
        onRemoteChangesPendingRef.current?.()
        sseHeadTrigger.schedule()
        return
      }
      void readMobileLocalKnownHeadRevision({
        pathService: curPathService,
        fileSystem: curFileSystem
      }).then((localHead) => {
        if (cancelled || !isOnlineRef.current) return
        if (shouldTriggerPullForRemoteHead(ev.headRevision, localHead)) {
          onRemoteChangesPendingRef.current?.()
          sseHeadTrigger.cancel()
          onRemoteHeadChangedRef.current()
        }
      })
    })
    const appStateSub = AppState.addEventListener('change', (next: AppStateStatus) => {
      applyRealtimeConnection(next)
    })

    return () => {
      cancelled = true
      applySeq += 1
      sseHeadTrigger.cancel()
      unsubSession()
      unsubHead()
      appStateSub.remove()
      mobileBaiShouCloudRealtimeClient.setForegroundActive(false)
    }
  }, [
    dbReady,
    incrementalSyncService,
    isConfigured,
    isEnabled,
    isOfficialCloudActive,
    isOnline,
    isOnlineRef
  ])

  return realtimeStatus
}
