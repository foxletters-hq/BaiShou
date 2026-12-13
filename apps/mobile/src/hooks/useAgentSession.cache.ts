import { useCallback, useEffect, useRef, type MutableRefObject } from 'react'
import { AppState } from 'react-native'
import { isAgentStreamSessionBusy } from '@baishou/ai'
import { useBaishou } from '../providers/BaishouProvider'
import { agentDbRuntimeRef } from '../services/mobile-agent-db-runtime-ref'
import { subscribeMobileSessionChanged } from '../services/mobile-session-events'
import {
  resolveMobileActiveVaultId,
  withMobileActiveVaultService
} from '../utils/mobile-session-vault.util'
import {
  CHAT_MESSAGE_FETCH_LIMIT,
  applyCacheToWindow,
  computeInitialRoundWindowStart,
  groupMessagesIntoRounds
} from '../utils/chat-round-pagination'
import { useAgentStore } from '@baishou/store'
import {
  captureMobileSessionCacheToken,
  clearAllMobileSessionCaches,
  invalidateMobileSessionCache,
  invalidateMobileSessionMessageCache,
  invalidateOtherMobileSessionCaches,
  isMobileSessionCacheTokenCurrent,
  mobileSessionMessageCache,
  patchSessionMessageTextInPlace,
  type MobileSessionCacheToken,
  type MobileSessionMessageCacheEntry
} from '../utils/mobile-session-cache'
import {
  areSameMessageRefList,
  fetchSessionTailWithRetries,
  isMobileSessionActivelyStreaming,
  resolveCompactionAnchorWithSnapshotFallback,
  resolveLatestCompactionAnchor,
  type MobileCompactionAnchor,
  type SessionMessage,
  type SessionPaginationRefs
} from './useAgentSession.helpers'

export interface UseAgentSessionCacheParams {
  mountedRef: MutableRefObject<boolean>
  activeSessionIdRef: MutableRefObject<string | null>
  compactionAnchorRef: MutableRefObject<MobileCompactionAnchor | null>
  compactionAnchorResolvedRef: MutableRefObject<boolean>
  vaultRevisionRef: MutableRefObject<number>
  vaultSwitchingRef: MutableRefObject<boolean>
  reloadEpochRef: MutableRefObject<number>
  loadedCacheTokenRef: MutableRefObject<MobileSessionCacheToken | null>
  paginationRefs: SessionPaginationRefs
  resolveStorageContext: () => Promise<{ storageRoot?: string; attachmentsBasePath?: string }>
  setHasMore: (value: boolean) => void
  setCompactionAnchor: (anchor: MobileCompactionAnchor | null) => void
  setIsSessionLoading: (loading: boolean) => void
}

export function useAgentSessionCache({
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
}: UseAgentSessionCacheParams) {
  const { services, dbReady } = useBaishou()
  const setMessages = useAgentStore((s) => s.setMessages)
  /** 抽屉点选后台预取去重表（sessionId -> in-flight Promise） */
  const prefetchInFlightRef = useRef<Map<string, Promise<boolean>>>(new Map())

  const isSessionCached = useCallback(
    (sessionId: string): boolean => {
      if (!sessionId || !services || vaultSwitchingRef.current) return false
      const vaultId = resolveMobileActiveVaultId(services)
      return mobileSessionMessageCache.has(vaultId, sessionId)
    },
    [services, vaultSwitchingRef]
  )

  const saveSessionToLruCache = useCallback(
    (sessionId: string | null) => {
      if (!sessionId || !services || vaultSwitchingRef.current) return
      if (paginationRefs.messageCacheRef.current.length === 0) return
      if (isMobileSessionActivelyStreaming(sessionId)) return
      const token = loadedCacheTokenRef.current
      if (!isMobileSessionCacheTokenCurrent(token, sessionId)) return
      const vaultId = resolveMobileActiveVaultId(services)
      mobileSessionMessageCache.setIfCurrent(
        sessionId,
        {
          vaultId,
          messages: paginationRefs.messageCacheRef.current,
          loadedFromEnd: paginationRefs.loadedFromEndRef.current,
          fetchHasMore: paginationRefs.fetchHasMoreRef.current,
          compactionAnchor: compactionAnchorRef.current,
          compactionAnchorResolved: compactionAnchorResolvedRef.current
        },
        token
      )
    },
    [
      compactionAnchorRef,
      compactionAnchorResolvedRef,
      loadedCacheTokenRef,
      paginationRefs,
      services,
      vaultSwitchingRef
    ]
  )

  const invalidateSessionMessages = useCallback(
    (sessionId: string | null | undefined) => {
      if (!sessionId) return
      invalidateMobileSessionMessageCache(sessionId)
      if (activeSessionIdRef.current === sessionId) {
        loadedCacheTokenRef.current = null
      }
    },
    [activeSessionIdRef, loadedCacheTokenRef]
  )

  const patchCachedMessageContent = useCallback(
    (sessionId: string | null | undefined, messageId: string, newContent: string): boolean => {
      if (!sessionId || !messageId) return false
      const isActive = activeSessionIdRef.current === sessionId
      if (isActive && paginationRefs.messageCacheRef.current.length > 0) {
        let matched = false
        let complex = false
        const next = paginationRefs.messageCacheRef.current.map((msg) => {
          if (msg.id !== messageId) return msg
          const result = patchSessionMessageTextInPlace(msg, newContent)
          if (result.kind === 'complex') {
            complex = true
            return msg
          }
          matched = true
          return result.message
        })
        if (matched && !complex) {
          paginationRefs.messageCacheRef.current = next
        } else {
          // 复杂 parts 结构或内存缓存缺少该消息时保守失效，交由调用方重查 DB
          loadedCacheTokenRef.current = null
          invalidateMobileSessionMessageCache(sessionId)
          return false
        }
      }

      if (services && !vaultSwitchingRef.current) {
        const vaultId = resolveMobileActiveVaultId(services)
        const patched = mobileSessionMessageCache.patchMessageContent(
          vaultId,
          sessionId,
          messageId,
          newContent
        )
        if (!patched) {
          if (isActive) {
            loadedCacheTokenRef.current = null
          }
          invalidateMobileSessionMessageCache(sessionId)
          return false
        }
        return true
      }

      if (isActive) {
        loadedCacheTokenRef.current = null
      }
      invalidateMobileSessionMessageCache(sessionId)
      return false
    },
    [activeSessionIdRef, loadedCacheTokenRef, paginationRefs, services, vaultSwitchingRef]
  )

  const syncFromCache = useCallback(
    (roundWindowStart: number, options?: { persistSessionId?: string | null }) => {
      const result = applyCacheToWindow(
        paginationRefs.messageCacheRef.current,
        roundWindowStart,
        paginationRefs.fetchHasMoreRef.current
      )
      paginationRefs.roundWindowStartRef.current = result.roundWindowStart
      const cacheAnchor = resolveLatestCompactionAnchor(paginationRefs.messageCacheRef.current)
      if (cacheAnchor) {
        compactionAnchorRef.current = cacheAnchor
        compactionAnchorResolvedRef.current = true
        setCompactionAnchor(cacheAnchor)
      }
      const prevMessages = useAgentStore.getState().messages
      if (!areSameMessageRefList(prevMessages, result.display)) {
        setMessages(result.display as any)
      }
      setHasMore(result.hasMore)
      const targetPersistId = options?.persistSessionId ?? activeSessionIdRef.current
      if (targetPersistId) {
        saveSessionToLruCache(targetPersistId)
      }
      return result
    },
    [
      activeSessionIdRef,
      compactionAnchorRef,
      compactionAnchorResolvedRef,
      paginationRefs,
      saveSessionToLruCache,
      setCompactionAnchor,
      setHasMore,
      setMessages
    ]
  )

  const resolveSnapshotAnchorAsync = useCallback(
    (
      sessionId: string,
      commitEpoch: number,
      cachedMessages: readonly SessionMessage[],
      vaultId: string,
      cacheToken?: MobileSessionCacheToken | null
    ) => {
      if (!services) return
      const liveServices = withMobileActiveVaultService(
        agentDbRuntimeRef.current ?? services,
        services.vaultService
      )
      void resolveCompactionAnchorWithSnapshotFallback({
        sessionId,
        cachedMessages,
        snapshotRepo: 'snapshotRepo' in liveServices ? liveServices.snapshotRepo : undefined
      }).then((anchor) => {
        if (vaultSwitchingRef.current) return
        mobileSessionMessageCache.updateCompactionAnchor(vaultId, sessionId, anchor, cacheToken)
        if (
          mountedRef.current &&
          activeSessionIdRef.current === sessionId &&
          commitEpoch === reloadEpochRef.current
        ) {
          compactionAnchorRef.current = anchor
          compactionAnchorResolvedRef.current = true
          setCompactionAnchor(anchor)
        }
      })
    },
    [
      activeSessionIdRef,
      compactionAnchorRef,
      compactionAnchorResolvedRef,
      mountedRef,
      reloadEpochRef,
      services,
      setCompactionAnchor,
      vaultSwitchingRef
    ]
  )

  const hydrateFromCacheEntry = useCallback(
    (sessionId: string, entry: MobileSessionMessageCacheEntry) => {
      const commitEpoch = reloadEpochRef.current
      const cacheToken = captureMobileSessionCacheToken(sessionId)
      loadedCacheTokenRef.current = cacheToken
      paginationRefs.messageCacheRef.current = entry.messages.slice()
      paginationRefs.loadedFromEndRef.current = entry.loadedFromEnd
      paginationRefs.fetchHasMoreRef.current = entry.fetchHasMore
      compactionAnchorRef.current = entry.compactionAnchor
      compactionAnchorResolvedRef.current = entry.compactionAnchorResolved
      setCompactionAnchor(entry.compactionAnchor)

      const rounds = groupMessagesIntoRounds(paginationRefs.messageCacheRef.current)
      const initialStart = computeInitialRoundWindowStart(rounds.length)
      syncFromCache(initialStart, { persistSessionId: sessionId })
      setIsSessionLoading(false)

      if (!entry.compactionAnchorResolved && !entry.compactionAnchor) {
        resolveSnapshotAnchorAsync(
          sessionId,
          commitEpoch,
          paginationRefs.messageCacheRef.current,
          entry.vaultId,
          cacheToken
        )
      }
    },
    [
      compactionAnchorRef,
      compactionAnchorResolvedRef,
      loadedCacheTokenRef,
      paginationRefs,
      reloadEpochRef,
      resolveSnapshotAnchorAsync,
      setCompactionAnchor,
      setIsSessionLoading,
      syncFromCache
    ]
  )

  const prefetchSession = useCallback(
    async (sessionId: string): Promise<boolean> => {
      if (!dbReady || !services || vaultSwitchingRef.current || !sessionId) return false
      if (isMobileSessionActivelyStreaming(sessionId)) return false

      const vaultId = resolveMobileActiveVaultId(services)
      if (mobileSessionMessageCache.get(vaultId, sessionId)) {
        return true
      }

      const existing = prefetchInFlightRef.current.get(sessionId)
      if (existing) return existing

      const startVaultRevision = vaultRevisionRef.current
      const prefetchToken = captureMobileSessionCacheToken(sessionId)
      const task = (async (): Promise<boolean> => {
        try {
          const mapped = await fetchSessionTailWithRetries({
            sessionId,
            fetchLimit: CHAT_MESSAGE_FETCH_LIMIT,
            retryCount: 1,
            waitForLatestUsage: false,
            isAppActive: AppState.currentState === 'active',
            resolveStorageContext,
            fallbackSessionManager: services.sessionManager
          })
          if (!mapped) return false
          if (
            vaultSwitchingRef.current ||
            vaultRevisionRef.current !== startVaultRevision ||
            isMobileSessionActivelyStreaming(sessionId) ||
            !isMobileSessionCacheTokenCurrent(prefetchToken, sessionId)
          ) {
            return false
          }
          const cacheAnchor = resolveLatestCompactionAnchor(mapped)
          const liveServices = withMobileActiveVaultService(
            agentDbRuntimeRef.current ?? services,
            services.vaultService
          )
          const resolvedAnchor =
            cacheAnchor ??
            (await resolveCompactionAnchorWithSnapshotFallback({
              sessionId,
              cachedMessages: mapped,
              snapshotRepo: 'snapshotRepo' in liveServices ? liveServices.snapshotRepo : undefined
            }))
          if (
            vaultSwitchingRef.current ||
            vaultRevisionRef.current !== startVaultRevision ||
            isMobileSessionActivelyStreaming(sessionId) ||
            !isMobileSessionCacheTokenCurrent(prefetchToken, sessionId)
          ) {
            return false
          }
          return mobileSessionMessageCache.setIfCurrent(
            sessionId,
            {
              vaultId,
              messages: mapped,
              loadedFromEnd: mapped.length,
              fetchHasMore: mapped.length >= CHAT_MESSAGE_FETCH_LIMIT,
              compactionAnchor: resolvedAnchor,
              compactionAnchorResolved: true
            },
            prefetchToken
          )
        } catch {
          return false
        }
      })()

      prefetchInFlightRef.current.set(sessionId, task)
      void task.finally(() => {
        if (prefetchInFlightRef.current.get(sessionId) === task) {
          prefetchInFlightRef.current.delete(sessionId)
        }
      })
      return task
    },
    [dbReady, services, resolveStorageContext, vaultRevisionRef, vaultSwitchingRef]
  )

  return {
    prefetchInFlightRef,
    isSessionCached,
    saveSessionToLruCache,
    invalidateSessionMessages,
    patchCachedMessageContent,
    syncFromCache,
    resolveSnapshotAnchorAsync,
    hydrateFromCacheEntry,
    prefetchSession
  }
}

export function useAgentSessionCacheLifecycle(params: {
  currentSessionId: string | null
  activeSessionIdRef: MutableRefObject<string | null>
  loadedCacheTokenRef: MutableRefObject<MobileSessionCacheToken | null>
  prefetchInFlightRef: MutableRefObject<Map<string, Promise<boolean>>>
  vaultSwitching: boolean
  vaultRevision: number
  storageIndexing: boolean
  ecosystemResyncEpoch: number
  resetSessionState: () => void
  refreshSessionMessages: (
    sessionId: string,
    options?: { preserveWindow?: boolean }
  ) => Promise<boolean>
}): void {
  const {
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
  } = params
  const lastVaultRevisionRef = useRef(vaultRevision)
  const lastEcosystemResyncEpochRef = useRef(ecosystemResyncEpoch)

  useEffect(() => {
    if (vaultSwitching) {
      clearAllMobileSessionCaches()
      prefetchInFlightRef.current.clear()
      loadedCacheTokenRef.current = null
      resetSessionState()
    }
  }, [vaultSwitching, prefetchInFlightRef, loadedCacheTokenRef, resetSessionState])

  useEffect(() => {
    const vaultChanged = lastVaultRevisionRef.current !== vaultRevision
    const ecosystemResynced = lastEcosystemResyncEpochRef.current !== ecosystemResyncEpoch
    lastVaultRevisionRef.current = vaultRevision
    lastEcosystemResyncEpochRef.current = ecosystemResyncEpoch

    if (!vaultChanged && !ecosystemResynced) return
    clearAllMobileSessionCaches()
    prefetchInFlightRef.current.clear()
    loadedCacheTokenRef.current = null
    if (!currentSessionId || vaultSwitching || storageIndexing) return
    if (
      isAgentStreamSessionBusy(currentSessionId) ||
      isMobileSessionActivelyStreaming(currentSessionId)
    ) {
      return
    }

    void refreshSessionMessages(currentSessionId, { preserveWindow: true })
  }, [
    vaultRevision,
    ecosystemResyncEpoch,
    storageIndexing,
    currentSessionId,
    vaultSwitching,
    prefetchInFlightRef,
    loadedCacheTokenRef,
    refreshSessionMessages
  ])

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active' || vaultSwitching || storageIndexing) return
      // 回前台时非当前会话可能已在后台同步/落盘变更，清掉其他会话缓存并使旧预取令牌失效
      const wasCurrent = Boolean(
        currentSessionId &&
        isMobileSessionCacheTokenCurrent(loadedCacheTokenRef.current, currentSessionId)
      )
      const keptToken = invalidateOtherMobileSessionCaches(currentSessionId)
      if (currentSessionId && wasCurrent && keptToken) {
        loadedCacheTokenRef.current = keptToken
      } else if (!wasCurrent) {
        loadedCacheTokenRef.current = null
      }
      if (
        currentSessionId &&
        !isAgentStreamSessionBusy(currentSessionId) &&
        !isMobileSessionActivelyStreaming(currentSessionId)
      ) {
        void refreshSessionMessages(currentSessionId, { preserveWindow: true })
      }
    })
    return () => sub.remove()
  }, [
    currentSessionId,
    vaultSwitching,
    storageIndexing,
    loadedCacheTokenRef,
    refreshSessionMessages
  ])

  useEffect(() => {
    return subscribeMobileSessionChanged(({ sessionId, newTitle }) => {
      if (newTitle !== undefined) return
      if (sessionId === '__bootstrap_hydrate__' || sessionId === '__assistant_import__') {
        clearAllMobileSessionCaches()
        prefetchInFlightRef.current.clear()
        loadedCacheTokenRef.current = null
        return
      }
      invalidateMobileSessionCache(sessionId)
      if (activeSessionIdRef.current === sessionId) {
        loadedCacheTokenRef.current = null
      }
    })
  }, [activeSessionIdRef, loadedCacheTokenRef, prefetchInFlightRef])
}
