import { useState, useCallback, useEffect, useMemo, useRef } from 'react'
import { AppState } from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import { useTranslation } from 'react-i18next'
import { useNativeToast } from '@baishou/ui/native'
import { useAgentStore } from '@baishou/store'
import { useBaishou } from '../providers/BaishouProvider'
import { agentDbRuntimeRef } from '../services/mobile-agent-db-runtime-ref'
import {
  assertMobileSessionInActiveVault,
  resolveMobileActiveVaultId,
  withMobileActiveVaultService
} from '../utils/mobile-session-vault.util'
import { CHAT_MESSAGE_FETCH_LIMIT } from '../utils/chat-round-pagination'
import {
  captureMobileSessionCacheToken,
  invalidateMobileSessionMessageCache,
  mobileSessionMessageCache,
  type MobileSessionCacheToken
} from '../utils/mobile-session-cache'
import { logAgentScrollEvent } from '../utils/agent-scroll-diagnostics'
import {
  applyIngestedTailToPagination,
  fetchSessionTailWithRetries,
  isMobileSessionActivelyStreaming,
  loadOlderSessionRoundWindow,
  resetPaginationRefs,
  resolveLatestCompactionAnchor,
  useSessionStorageContextResolver,
  type MobileCompactionAnchor,
  type SessionMessage,
  type UseAgentSessionOptions
} from './useAgentSession.helpers'
import { useAgentSessionCache, useAgentSessionCacheLifecycle } from './useAgentSession.cache'
import { useAgentSessionMutations } from './useAgentSession.mutations'

export type { UseAgentSessionOptions } from './useAgentSession.helpers'

export function useAgentSession(_options: UseAgentSessionOptions = {}) {
  const { t } = useTranslation()
  const toast = useNativeToast()
  const messages = useAgentStore((s) => s.messages)
  const clearSession = useAgentStore((s) => s.clearSession)
  const currentSessionId = useAgentStore((s) => s.currentSessionId)
  const storeSetCurrentSessionId = useAgentStore((s) => s.setCurrentSessionId)
  const {
    services,
    dbReady,
    vaultSwitching,
    vaultRevision,
    storageIndexing,
    ecosystemResyncEpoch
  } = useBaishou()

  const [hasMore, setHasMore] = useState(false)
  const [compactionAnchor, setCompactionAnchor] = useState<MobileCompactionAnchor | null>(null)
  const [isSessionLoading, setIsSessionLoading] = useState(false)
  const [lastSwitchWasCached, setLastSwitchWasCached] = useState(false)

  const mountedRef = useRef(true)
  const activeSessionIdRef = useRef<string | null>(currentSessionId)
  activeSessionIdRef.current = currentSessionId
  const compactionAnchorRef = useRef<MobileCompactionAnchor | null>(compactionAnchor)
  compactionAnchorRef.current = compactionAnchor
  const compactionAnchorResolvedRef = useRef(false)
  const vaultRevisionRef = useRef(vaultRevision)
  vaultRevisionRef.current = vaultRevision
  const vaultSwitchingRef = useRef(vaultSwitching)
  vaultSwitchingRef.current = vaultSwitching
  const loadedCacheTokenRef = useRef<MobileSessionCacheToken | null>(null)

  const messageCacheRef = useRef<SessionMessage[]>([])
  const roundWindowStartRef = useRef(0)
  const loadedFromEndRef = useRef(0)
  const fetchHasMoreRef = useRef(false)
  const loadMoreLockRef = useRef(false)
  const paginationRefs = useMemo(
    () => ({ messageCacheRef, roundWindowStartRef, loadedFromEndRef, fetchHasMoreRef }),
    []
  )
  /** 递增后使进行中的 DB 刷新放弃写回 UI，避免截断前发起的 reload 覆盖乐观截断 */
  const reloadEpochRef = useRef(0)
  /** 单调递增请求序号：保证乱序并发 DB 刷新中仅最新请求可提交 UI（latest-wins） */
  const fetchSeqRef = useRef(0)
  const selectSeqRef = useRef(0)
  const lastCommittedSeqBySessionRef = useRef<Map<string, number>>(new Map())
  /** 已由 handleSelectSession / handleCreateSession 直接接管加载的会话 ID，避免 effect 重复清屏重查 */
  const handledSessionIdRef = useRef<string | null>(null)

  const resolveStorageContext = useSessionStorageContextResolver(services, vaultRevision)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const setCurrentSessionId = useCallback(
    (nextId: string | null) => {
      activeSessionIdRef.current = nextId
      storeSetCurrentSessionId(nextId)
    },
    [storeSetCurrentSessionId]
  )

  const clearPaginationAndCompaction = useCallback(() => {
    resetPaginationRefs(paginationRefs)
    loadedCacheTokenRef.current = null
    compactionAnchorRef.current = null
    compactionAnchorResolvedRef.current = false
    setCompactionAnchor(null)
    setHasMore(false)
    clearSession()
  }, [clearSession, paginationRefs])

  const resetSessionState = useCallback(() => {
    handledSessionIdRef.current = null
    setCurrentSessionId(null)
    setIsSessionLoading(false)
    setLastSwitchWasCached(false)
    lastCommittedSeqBySessionRef.current.clear()
    clearPaginationAndCompaction()
  }, [clearPaginationAndCompaction, setCurrentSessionId])

  const {
    prefetchInFlightRef,
    isSessionCached,
    saveSessionToLruCache,
    invalidateSessionMessages,
    patchCachedMessageContent,
    syncFromCache,
    resolveSnapshotAnchorAsync,
    hydrateFromCacheEntry,
    prefetchSession
  } = useAgentSessionCache({
    mountedRef,
    activeSessionIdRef,
    compactionAnchorRef,
    compactionAnchorResolvedRef,
    vaultRevisionRef,
    vaultSwitchingRef,
    reloadEpochRef,
    loadedCacheTokenRef,
    paginationRefs,
    resolveStorageContext,
    setHasMore,
    setCompactionAnchor,
    setIsSessionLoading
  })

  const bumpReloadEpoch = useCallback(() => {
    reloadEpochRef.current += 1
    lastCommittedSeqBySessionRef.current.clear()
    loadedCacheTokenRef.current = null
    invalidateMobileSessionMessageCache(activeSessionIdRef.current)
  }, [])

  const ingestFetchedTail = useCallback(
    (
      fetched: SessionMessage[],
      preserveWindow: boolean,
      sessionId?: string,
      cacheToken?: MobileSessionCacheToken | null
    ) => {
      const start = applyIngestedTailToPagination({
        fetched,
        preserveWindow,
        storeMessages: useAgentStore.getState().messages as unknown as SessionMessage[],
        paginationRefs
      })
      loadedCacheTokenRef.current =
        cacheToken !== undefined
          ? cacheToken
          : sessionId
            ? captureMobileSessionCacheToken(sessionId)
            : null
      const cacheAnchor = resolveLatestCompactionAnchor(messageCacheRef.current)
      compactionAnchorRef.current = cacheAnchor
      compactionAnchorResolvedRef.current = Boolean(cacheAnchor)
      if (!cacheAnchor) {
        setCompactionAnchor(null)
      }
      const result = syncFromCache(start, { persistSessionId: sessionId })
      logAgentScrollEvent('messages_reload', {
        fetchedCount: fetched.length,
        displayCount: result.display.length,
        roundWindowStart: result.roundWindowStart,
        preserveWindow
      })
      return result
    },
    [paginationRefs, syncFromCache]
  )

  const refreshSessionMessages = useCallback(
    async (
      sessionId: string,
      options?: {
        preserveWindow?: boolean
        retryCount?: number
        waitForLatestUsage?: boolean
        commitToUi?: boolean
        skipVaultCheck?: boolean
      }
    ) => {
      if (!dbReady || !services) return false

      const mySeq = ++fetchSeqRef.current
      const commitEpoch = reloadEpochRef.current
      const liveServices = withMobileActiveVaultService(
        agentDbRuntimeRef.current ?? services,
        services.vaultService
      )

      if (
        !options?.skipVaultCheck &&
        !(await assertMobileSessionInActiveVault(liveServices, sessionId))
      ) {
        if (
          mountedRef.current &&
          activeSessionIdRef.current === sessionId &&
          commitEpoch === reloadEpochRef.current
        ) {
          resetSessionState()
        }
        return false
      }

      const isAppActive = AppState.currentState === 'active'
      const retryCount = isAppActive ? (options?.retryCount ?? 1) : 1
      const waitForLatestUsage = isAppActive && (options?.waitForLatestUsage ?? false)
      const commitToUi = options?.commitToUi ?? true
      const fetchLimit = Math.max(loadedFromEndRef.current, CHAT_MESSAGE_FETCH_LIMIT)
      const fetchToken = captureMobileSessionCacheToken(sessionId)

      const mapped = await fetchSessionTailWithRetries({
        sessionId,
        fetchLimit,
        retryCount,
        waitForLatestUsage,
        isAppActive,
        resolveStorageContext,
        fallbackSessionManager: services.sessionManager
      })

      if (!mapped) return false
      if (!commitToUi) return true

      const isLatestSeq = mySeq === fetchSeqRef.current
      const isSameEpoch = commitEpoch === reloadEpochRef.current
      const isActiveTarget = mountedRef.current && activeSessionIdRef.current === sessionId

      if (isLatestSeq && isSameEpoch && isActiveTarget) {
        ingestFetchedTail(mapped, options?.preserveWindow ?? false, sessionId, fetchToken)
        lastCommittedSeqBySessionRef.current.set(sessionId, mySeq)
        const vaultId = resolveMobileActiveVaultId(services)
        if (!compactionAnchorResolvedRef.current) {
          resolveSnapshotAnchorAsync(
            sessionId,
            commitEpoch,
            messageCacheRef.current,
            vaultId,
            fetchToken
          )
        }
        return true
      }

      const lastCommittedSeq = lastCommittedSeqBySessionRef.current.get(sessionId) ?? 0
      if (isSameEpoch && isActiveTarget && lastCommittedSeq > mySeq) {
        return true
      }

      return false
    },
    [
      dbReady,
      services,
      ingestFetchedTail,
      resolveStorageContext,
      resolveSnapshotAnchorAsync,
      resetSessionState
    ]
  )

  const loadMessages = useCallback(
    async (sessionId: string, options?: { skipVaultCheck?: boolean }) => {
      if (!dbReady || !services) return
      // Guard active stream / queued turn (e.g. `wasNewSession` right after `handleSend`):
      // never wipe optimistic `userMsg` via `clearSession()` or run pre-persist DB reads.
      if (isMobileSessionActivelyStreaming(sessionId)) return
      setLastSwitchWasCached(false)
      setIsSessionLoading(true)
      clearPaginationAndCompaction()
      try {
        await refreshSessionMessages(sessionId, {
          preserveWindow: false,
          skipVaultCheck: options?.skipVaultCheck
        })
      } finally {
        if (mountedRef.current && activeSessionIdRef.current === sessionId) {
          setIsSessionLoading(false)
        }
      }
    },
    [dbReady, services, clearPaginationAndCompaction, refreshSessionMessages]
  )

  const handleLoadMore = useCallback(async () => {
    if (!dbReady || !currentSessionId || !services || loadMoreLockRef.current) return
    loadMoreLockRef.current = true
    try {
      await loadOlderSessionRoundWindow({
        currentSessionId,
        paginationRefs,
        resolveStorageContext,
        fallbackSessionManager: services.sessionManager,
        syncFromCache,
        setHasMore
      })
    } catch (e) {
      console.error('Failed to load more messages', e)
    } finally {
      loadMoreLockRef.current = false
    }
  }, [dbReady, currentSessionId, services, paginationRefs, syncFromCache, resolveStorageContext])

  const handleSelectSession = useCallback(
    async (sessionId: string) => {
      if (!dbReady || !services || vaultSwitching) return
      const mySelectSeq = ++selectSeqRef.current
      const liveServices = withMobileActiveVaultService(
        agentDbRuntimeRef.current ?? services,
        services.vaultService
      )
      if (!(await assertMobileSessionInActiveVault(liveServices, sessionId))) {
        if (mySelectSeq === selectSeqRef.current) {
          toast.showError(t('agent.sessions.cross_vault_denied', '无权访问其他小窝的会话'))
        }
        return
      }
      if (mySelectSeq !== selectSeqRef.current || vaultSwitchingRef.current) return

      const prevSessionId = useAgentStore.getState().currentSessionId
      if (sessionId === prevSessionId) {
        if (
          useAgentStore.getState().messages.length > 0 ||
          isMobileSessionActivelyStreaming(sessionId)
        ) {
          setIsSessionLoading(false)
          return
        }
        handledSessionIdRef.current = sessionId
        await loadMessages(sessionId, { skipVaultCheck: true })
        return
      }

      saveSessionToLruCache(prevSessionId)

      if (isMobileSessionActivelyStreaming(sessionId)) {
        handledSessionIdRef.current = sessionId
        setLastSwitchWasCached(false)
        setIsSessionLoading(false)
        setCurrentSessionId(sessionId)
        return
      }

      const vaultId = resolveMobileActiveVaultId(services)
      const cached = mobileSessionMessageCache.get(vaultId, sessionId)
      if (cached) {
        handledSessionIdRef.current = sessionId
        setLastSwitchWasCached(true)
        setCurrentSessionId(sessionId)
        hydrateFromCacheEntry(sessionId, cached)
        return
      }

      handledSessionIdRef.current = sessionId
      const commitEpoch = reloadEpochRef.current
      setLastSwitchWasCached(false)
      setIsSessionLoading(true)
      clearPaginationAndCompaction()
      setCurrentSessionId(sessionId)

      try {
        const inFlight = prefetchInFlightRef.current.get(sessionId)
        if (inFlight) {
          await inFlight
          if (
            !mountedRef.current ||
            activeSessionIdRef.current !== sessionId ||
            commitEpoch !== reloadEpochRef.current
          ) {
            return
          }
          const warmed = mobileSessionMessageCache.get(vaultId, sessionId)
          if (warmed) {
            hydrateFromCacheEntry(sessionId, warmed)
            return
          }
        }
        await refreshSessionMessages(sessionId, {
          preserveWindow: false,
          skipVaultCheck: true
        })
      } finally {
        if (mountedRef.current && activeSessionIdRef.current === sessionId) {
          setIsSessionLoading(false)
        }
      }
    },
    [
      setCurrentSessionId,
      dbReady,
      services,
      vaultSwitching,
      loadMessages,
      saveSessionToLruCache,
      hydrateFromCacheEntry,
      prefetchInFlightRef,
      clearPaginationAndCompaction,
      refreshSessionMessages,
      toast,
      t
    ]
  )

  useFocusEffect(
    useCallback(() => {
      if (!currentSessionId || !dbReady || !services || vaultSwitching) return
      if (isMobileSessionActivelyStreaming(currentSessionId)) return
      const { messages: storeMessages, isLoading } = useAgentStore.getState()
      if (storeMessages.length === 0 && !isLoading) {
        const vaultId = resolveMobileActiveVaultId(services)
        const cached = mobileSessionMessageCache.get(vaultId, currentSessionId)
        if (cached && cached.messages.length > 0) {
          setLastSwitchWasCached(true)
          hydrateFromCacheEntry(currentSessionId, cached)
          return
        }
        void loadMessages(currentSessionId)
      }
    }, [currentSessionId, dbReady, services, vaultSwitching, hydrateFromCacheEntry, loadMessages])
  )

  useEffect(() => {
    if (!currentSessionId) {
      handledSessionIdRef.current = null
      setLastSwitchWasCached(false)
      setIsSessionLoading(false)
      clearPaginationAndCompaction()
      return
    }
    if (!dbReady || !services || vaultSwitching) return
    if (handledSessionIdRef.current === currentSessionId) return
    if (isMobileSessionActivelyStreaming(currentSessionId)) {
      handledSessionIdRef.current = currentSessionId
      setLastSwitchWasCached(false)
      setIsSessionLoading(false)
      return
    }

    const vaultId = resolveMobileActiveVaultId(services)
    const cached = mobileSessionMessageCache.get(vaultId, currentSessionId)
    handledSessionIdRef.current = currentSessionId
    if (cached) {
      setLastSwitchWasCached(true)
      hydrateFromCacheEntry(currentSessionId, cached)
      return
    }

    void loadMessages(currentSessionId)
  }, [
    currentSessionId,
    dbReady,
    services,
    vaultSwitching,
    hydrateFromCacheEntry,
    loadMessages,
    clearPaginationAndCompaction
  ])

  const {
    handleAssistantSwitched,
    handleCreateSession,
    handleDeleteSession,
    handleDeleteSessions,
    handlePinSession,
    handleRenameSession
  } = useAgentSessionMutations({
    currentSessionId,
    activeSessionIdRef,
    handledSessionIdRef,
    compactionAnchorRef,
    compactionAnchorResolvedRef,
    paginationRefs,
    setCurrentSessionId,
    setHasMore,
    setCompactionAnchor,
    setIsSessionLoading,
    saveSessionToLruCache,
    resetSessionState
  })

  useAgentSessionCacheLifecycle({
    currentSessionId,
    activeSessionIdRef,
    loadedCacheTokenRef,
    prefetchInFlightRef,
    vaultSwitching,
    vaultRevision,
    storageIndexing,
    ecosystemResyncEpoch,
    resetSessionState,
    refreshSessionMessages
  })

  return {
    currentSessionId,
    setCurrentSessionId,
    hasMore,
    compactionAnchor,
    isSessionLoading,
    lastSwitchWasCached,
    isSessionCached,
    messages,
    loadMessages,
    prefetchSession,
    refreshSessionMessages,
    invalidateSessionMessages,
    patchCachedMessageContent,
    bumpReloadEpoch,
    handleLoadMore,
    handleSelectSession,
    handleAssistantSwitched,
    handleCreateSession,
    handleDeleteSession,
    handleDeleteSessions,
    handlePinSession,
    handleRenameSession,
    invalidateCurrentSession: resetSessionState
  }
}
