import { useCallback, useEffect, useRef, useState } from 'react'
import { domainMutationBus } from '@baishou/core-mobile'
import {
  isIncrementalSyncReady,
  type BaiShouCloudSessionStateDto,
  type S3SyncConfig
} from '@baishou/shared'
import { subscribeDiaryListSavedPatch } from '@baishou/shared/cache'
import {
  mobileBaiShouCloudSessionStore,
  subscribeMobileCloudAutoSyncTrigger,
  subscribeMobileCloudSessionChange
} from '../services/mobile-baishou-cloud-session.store'

export type MobileDiarySyncMode = 'official-cloud' | 'self-hosted' | null

export interface MobileDiarySyncEntryState {
  syncMode: MobileDiarySyncMode
  isConfigured: boolean
  isEnabled: boolean
}

const JUST_SYNCED_BADGE_DURATION_MS = 2_500
const POST_SYNC_ECHO_GUARD_MS = 1_500
const PENDING_MUTATION_DOMAINS = new Set([
  'diary',
  'summary',
  'settings',
  'vault',
  'assistant',
  'session'
])

/**
 * 统一判定移动端日记页同步按钮可见性与就绪态（对齐桌面端 TitleBar 严格门禁）：
 * - 官方云模式：仅当开关开启、已登录、加密密钥已解锁且会员订阅为 `active` 时展示官方云小云朵；
 * - 自建 S3 / WebDAV 模式：仅当开关开启且端点与凭据配置完整时展示小云朵同步入口；
 * - 未登录、未解锁、订阅失效或配置不完整时一律返回 `syncMode: null`（不展示按钮）。
 */
export function resolveMobileDiarySyncEntryState(params: {
  config: Partial<S3SyncConfig> | null | undefined
  session:
    | Pick<BaiShouCloudSessionStateDto, 'loggedIn' | 'unlocked' | 'subscriptionStatus'>
    | null
    | undefined
}): MobileDiarySyncEntryState {
  const { config, session } = params
  if (!config) {
    return { syncMode: null, isConfigured: false, isEnabled: false }
  }

  const ready = isIncrementalSyncReady(config)
  if (config.target === 'baishou-cloud') {
    const authedAndUnlocked = Boolean(session?.loggedIn && session?.unlocked)
    const activeSub = session?.subscriptionStatus === 'active'
    const isOfficialReady = ready && authedAndUnlocked
    return {
      syncMode: isOfficialReady && activeSub ? 'official-cloud' : null,
      isConfigured: isOfficialReady,
      isEnabled: Boolean(config.enabled === true && isOfficialReady)
    }
  }

  return {
    syncMode: ready ? 'self-hosted' : null,
    isConfigured: ready,
    isEnabled: Boolean(config.enabled === true)
  }
}

/** 维护同步配置就绪态与日记页入口模式，并订阅官方云会话变化即时刷新 */
export function useMobileSyncEntryConfig(params: {
  incrementalSyncService?: { getConfig: () => Promise<S3SyncConfig> } | null
  dbReady: boolean
  isOnline: boolean
}) {
  const { incrementalSyncService, dbReady, isOnline } = params
  const [isConfigured, setIsConfigured] = useState<boolean | null>(null)
  const [isEnabled, setIsEnabled] = useState<boolean | null>(null)
  const [diarySyncMode, setDiarySyncMode] = useState<MobileDiarySyncMode>(null)

  const verifySeqRef = useRef(0)
  const overviewCheckedForKeyRef = useRef<string | null>(null)

  const refreshConfigured = useCallback(async () => {
    const seq = ++verifySeqRef.current
    if (!incrementalSyncService || !dbReady) {
      setIsConfigured(false)
      setIsEnabled(false)
      setDiarySyncMode(null)
      return
    }
    try {
      const [config, session] = await Promise.all([
        incrementalSyncService.getConfig(),
        mobileBaiShouCloudSessionStore.getSessionState()
      ])
      if (seq !== verifySeqRef.current) return

      const resolved = resolveMobileDiarySyncEntryState({ config, session })
      setIsEnabled(resolved.isEnabled)
      setIsConfigured(resolved.isConfigured)
      setDiarySyncMode(resolved.syncMode)

      // 已登录且解锁但本地尚未拉取过订阅状态时，联网下静默校准一次（对齐桌面端 TitleBar）
      if (
        config.target === 'baishou-cloud' &&
        resolved.isConfigured &&
        session.subscriptionStatus === null &&
        isOnline
      ) {
        const probeKey = `${session.apiBaseUrl}:${session.user?.id ?? ''}`
        if (overviewCheckedForKeyRef.current !== probeKey) {
          overviewCheckedForKeyRef.current = probeKey
          void mobileBaiShouCloudSessionStore
            .createApiClient(config.cloudApiBaseUrl)
            .getAccountOverview()
            .then(async (overview) => {
              const nextStatus = overview.subscription?.status ?? 'inactive'
              await mobileBaiShouCloudSessionStore.setSubscriptionStatus(nextStatus)
            })
            .catch(() => {
              overviewCheckedForKeyRef.current = null
            })
        }
      }
    } catch {
      if (seq !== verifySeqRef.current) return
      setIsConfigured(false)
      setIsEnabled(false)
      setDiarySyncMode(null)
    }
  }, [dbReady, incrementalSyncService, isOnline])

  useEffect(() => {
    void refreshConfigured()
  }, [refreshConfigured])

  useEffect(() => {
    return subscribeMobileCloudSessionChange(() => {
      void refreshConfigured()
    })
  }, [refreshConfigured])

  return {
    isConfigured,
    isEnabled,
    diarySyncMode,
    refreshConfigured
  }
}

/** 维护移动端小云朵待同步黄点与同步完成 2.5s 绿色对勾反馈 */
export function useMobileDiarySyncCloudFeedback(params: {
  diarySyncMode: MobileDiarySyncMode
  isSyncingNow: boolean
}) {
  const { diarySyncMode, isSyncingNow } = params
  const [hasPendingSync, setHasPendingSync] = useState(false)
  const [justSynced, setJustSynced] = useState(false)

  const isSyncingRef = useRef(isSyncingNow)
  const lastSyncEndedAtRef = useRef(0)
  const pendingMutationSeqRef = useRef(0)
  const syncStartMutationSeqRef = useRef(0)
  const justSyncedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearJustSyncedTimer = useCallback(() => {
    if (justSyncedTimerRef.current) {
      clearTimeout(justSyncedTimerRef.current)
      justSyncedTimerRef.current = null
    }
  }, [])

  const markPendingChanges = useCallback(
    (options?: { countAsMutation?: boolean }) => {
      if (options?.countAsMutation !== false) {
        pendingMutationSeqRef.current += 1
      }
      setHasPendingSync(true)
      setJustSynced(false)
      clearJustSyncedTimer()
    },
    [clearJustSyncedTimer]
  )

  const markSyncCompleted = useCallback(() => {
    lastSyncEndedAtRef.current = Date.now()
    if (pendingMutationSeqRef.current === syncStartMutationSeqRef.current) {
      setHasPendingSync(false)
    }
    setJustSynced(true)
    clearJustSyncedTimer()
    justSyncedTimerRef.current = setTimeout(() => {
      justSyncedTimerRef.current = null
      setJustSynced(false)
    }, JUST_SYNCED_BADGE_DURATION_MS)
  }, [clearJustSyncedTimer])

  useEffect(() => {
    if (isSyncingNow && !isSyncingRef.current) {
      syncStartMutationSeqRef.current = pendingMutationSeqRef.current
      setJustSynced(false)
      clearJustSyncedTimer()
    } else if (isSyncingRef.current && !isSyncingNow) {
      lastSyncEndedAtRef.current = Date.now()
    }
    isSyncingRef.current = isSyncingNow
  }, [clearJustSyncedTimer, isSyncingNow])

  useEffect(() => {
    if (diarySyncMode !== 'official-cloud') {
      pendingMutationSeqRef.current = 0
      syncStartMutationSeqRef.current = 0
      setHasPendingSync(false)
      return
    }
    const markPending = (bypassEchoGuard = false) => {
      if (
        !isSyncingRef.current &&
        !bypassEchoGuard &&
        Date.now() - lastSyncEndedAtRef.current < POST_SYNC_ECHO_GUARD_MS
      ) {
        return
      }
      pendingMutationSeqRef.current += 1
      setHasPendingSync(true)
      setJustSynced(false)
      clearJustSyncedTimer()
    }
    const unsubDiary = subscribeDiaryListSavedPatch(() => markPending(true))
    const unsubDomain = domainMutationBus.subscribe((event) => {
      if (!event?.domain || event.action === 'switch') return
      if (!PENDING_MUTATION_DOMAINS.has(event.domain)) return
      markPending(false)
    })
    const unsubTrigger = subscribeMobileCloudAutoSyncTrigger((reason) => {
      if (reason === 'dek-unlocked' || reason === 'cloud-sync-enabled') return
      markPending(true)
    })
    return () => {
      unsubDiary()
      unsubDomain()
      unsubTrigger()
    }
  }, [clearJustSyncedTimer, diarySyncMode])

  useEffect(() => {
    return () => {
      clearJustSyncedTimer()
    }
  }, [clearJustSyncedTimer])

  return {
    hasPendingSync,
    justSynced,
    markPendingChanges,
    markSyncCompleted
  }
}
