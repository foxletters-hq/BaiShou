/* eslint-disable max-lines -- 消息分页与流式刷新共享同一组闭包状态，拆分易引入依赖漂移 */
import { useState, useRef, useEffect, useLayoutEffect, useCallback } from 'react'
import {
  CHAT_MESSAGE_FETCH_LIMIT,
  CHAT_ROUNDS_PER_PAGE,
  CHAT_TAIL_FETCH_LIMIT,
  enrichCacheForRoundWindow,
  groupMessagesIntoRounds
} from '../utils/chat-round-pagination'
import { clearStreamBridgeForSession } from './useAgentStream'
import { isPersistedAssistantStreamInProgress } from '../utils/persisted-streaming-assistant.util'
import {
  chatSessionMessageCache,
  type ChatSessionCacheToken,
  type SessionMessageCacheEntry
} from '../utils/chat-session-message-cache'
import {
  type CompactionAnchor,
  resolveLatestCompactionAnchor,
  applyPendingUsageToMessages,
  mergeFetchedWithCache,
  mergeTailIntoCache,
  messageHasUsageStats,
  isViewingLatestRounds,
  resolveRoundWindowStart,
  applyCacheToWindow,
  buildSessionCacheSnapshot,
  fetchMessagesFromIpc
} from './useChatMessages.helpers'
import { useChatMessageMutations } from './useChatMessages.mutations'
import type { MockChatAttachment } from '@baishou/shared'

export type { CompactionAnchor } from './useChatMessages.helpers'

export interface UseChatMessagesParams {
  sessionId: string | undefined
  isStreaming: boolean
  streamingText: string
  streamingReasoning: string
}

export interface UseChatMessagesResult {
  messages: any[]
  setMessages: React.Dispatch<React.SetStateAction<any[]>>
  hasMore: boolean
  compactionAnchor: CompactionAnchor | null
  loadMore: () => Promise<void>
  refreshMessages: (retryCount?: number, overrideSessionId?: string) => Promise<boolean>
  refreshLatestMessages: (
    retryCount?: number,
    overrideSessionId?: string,
    options?: { resetPagination?: boolean }
  ) => Promise<boolean>
  appendSentUserMessage: (payload: {
    id: string
    content: string
    attachments?: MockChatAttachment[]
    skillRefs?: Array<{ command: string; content: string }>
    createdAt?: Date
  }) => void
  optimisticRemove: (optimisticId: string) => void
  setStreamSessionId: (id: string | null) => void
  truncateMessages: (messageId: string, options?: { content?: string }) => void
  ensureMessageAttachments: (messageId: string, attachments: MockChatAttachment[]) => void
}

/** @deprecated 兼容旧测试引用；首屏按轮分页，不再按固定条数估算 */
/**
 * 消息生命周期管理 Hook (去乐观化版本)
 * 所有的状态更新均建立在数据库真实数据之上。
 * 展示层按「每 3 轮」隐藏分页，避免首屏渲染过多导致滚动卡顿。
 */
export function useChatMessages(params: UseChatMessagesParams): UseChatMessagesResult {
  const { sessionId, isStreaming } = params

  const [messages, setMessages] = useState<any[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [compactionAnchor, setCompactionAnchor] = useState<CompactionAnchor | null>(null)
  const currentSessionIdRef = useRef<string | null>(null)
  const streamSessionIdRef = useRef<string | null>(null)
  const loadedFromEndRef = useRef(0)
  const messageCacheRef = useRef<any[]>([])
  const roundWindowStartRef = useRef(0)
  const fetchHasMoreRef = useRef(false)
  const loadedCacheTokenRef = useRef<ChatSessionCacheToken | null>(null)
  const pendingUsageByMessageIdRef = useRef(new Map<string, Record<string, number | undefined>>())
  const usageFallbackRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const streamFinishedHandledSessionRef = useRef<string | null>(null)
  const compactionAnchorRef = useRef<CompactionAnchor | null>(null)

  useEffect(() => {
    compactionAnchorRef.current = compactionAnchor
  }, [compactionAnchor])

  const messagesRef = useRef<any[]>(messages)
  useEffect(() => {
    messagesRef.current = messages
  }, [messages])

  const persistSessionCache = useCallback((targetSessionId: string) => {
    if (!targetSessionId || messageCacheRef.current.length === 0) return
    const token = loadedCacheTokenRef.current
    if (!token || !chatSessionMessageCache.isTokenCurrent(token, targetSessionId)) return
    chatSessionMessageCache.setIfCurrent(
      targetSessionId,
      buildSessionCacheSnapshot({
        messageCacheRef,
        loadedFromEndRef,
        roundWindowStartRef,
        fetchHasMoreRef,
        compactionAnchor: compactionAnchorRef.current
      }),
      token
    )
  }, [])

  const syncFromCache = useCallback((roundWindowStart: number) => {
    const result = applyCacheToWindow(
      messageCacheRef.current,
      roundWindowStart,
      fetchHasMoreRef.current
    )
    roundWindowStartRef.current = result.roundWindowStart
    setMessages(result.display)
    setHasMore(result.hasMore)
    return result
  }, [])

  const hydrateFromSessionCache = useCallback(
    (targetSessionId: string, cached: SessionMessageCacheEntry) => {
      messageCacheRef.current = [...cached.messages]
      loadedFromEndRef.current = cached.loadedFromEnd
      roundWindowStartRef.current = cached.roundWindowStart
      fetchHasMoreRef.current = cached.fetchHasMore
      loadedCacheTokenRef.current = chatSessionMessageCache.captureToken(targetSessionId)
      setCompactionAnchor(cached.compactionAnchor)
      syncFromCache(cached.roundWindowStart)
    },
    [syncFromCache]
  )

  const ingestFetchedTail = useCallback(
    (
      fetched: any[],
      preserveWindow: boolean,
      paginationMeta?: { loadedFromEnd: number; fetchHasMore: boolean },
      cacheToken?: ChatSessionCacheToken | null
    ) => {
      messageCacheRef.current = applyPendingUsageToMessages(
        mergeFetchedWithCache(messageCacheRef.current, fetched),
        pendingUsageByMessageIdRef.current
      )
      for (const msg of messageCacheRef.current) {
        if (messageHasUsageStats(msg)) {
          pendingUsageByMessageIdRef.current.delete(msg.id)
        }
      }
      loadedFromEndRef.current = paginationMeta?.loadedFromEnd ?? fetched.length
      fetchHasMoreRef.current =
        paginationMeta?.fetchHasMore ?? fetched.length >= CHAT_MESSAGE_FETCH_LIMIT
      loadedCacheTokenRef.current =
        cacheToken !== undefined
          ? cacheToken
          : currentSessionIdRef.current
            ? chatSessionMessageCache.captureToken(currentSessionIdRef.current)
            : null
      setCompactionAnchor(resolveLatestCompactionAnchor(fetched))

      const start = resolveRoundWindowStart(
        messageCacheRef.current,
        roundWindowStartRef.current,
        preserveWindow
      )

      return syncFromCache(start)
    },
    [syncFromCache]
  )

  const ingestTailMessages = useCallback(
    (tail: any[], preserveWindow: boolean, fetchToken?: ChatSessionCacheToken | null) => {
      const prevLength = messageCacheRef.current.length
      const sid = currentSessionIdRef.current
      const hadValidToken = Boolean(
        sid && chatSessionMessageCache.isTokenCurrent(loadedCacheTokenRef.current, sid)
      )
      messageCacheRef.current = applyPendingUsageToMessages(
        mergeTailIntoCache(messageCacheRef.current, tail),
        pendingUsageByMessageIdRef.current
      )
      for (const msg of messageCacheRef.current) {
        if (messageHasUsageStats(msg)) {
          pendingUsageByMessageIdRef.current.delete(msg.id)
        }
      }

      const addedCount = messageCacheRef.current.length - prevLength
      if (addedCount > 0) {
        loadedFromEndRef.current += addedCount
      }
      // 严禁洗白已失效令牌：仅原为空列表（首条写入）或原令牌仍有效时保留/设置令牌
      if (sid && prevLength === 0) {
        loadedCacheTokenRef.current =
          fetchToken !== undefined ? fetchToken : chatSessionMessageCache.captureToken(sid)
      } else if (!hadValidToken) {
        loadedCacheTokenRef.current = null
      }

      setCompactionAnchor(resolveLatestCompactionAnchor(messageCacheRef.current))

      const start = resolveRoundWindowStart(
        messageCacheRef.current,
        roundWindowStartRef.current,
        preserveWindow
      )

      return syncFromCache(start)
    },
    [syncFromCache]
  )

  const refreshLatestMessages = useCallback(
    async (
      retryCount = 3,
      overrideSessionId?: string,
      options?: { resetPagination?: boolean }
    ): Promise<boolean> => {
      const targetId = overrideSessionId || sessionId
      if (!targetId) return false

      for (let attempt = 0; attempt < retryCount; attempt++) {
        try {
          const fetchToken = chatSessionMessageCache.captureToken(targetId)
          const fetched = await fetchMessagesFromIpc(targetId, CHAT_TAIL_FETCH_LIMIT, 0)
          if (currentSessionIdRef.current !== targetId) return false
          if (!fetched?.length) {
            if (attempt === retryCount - 1) return messageCacheRef.current.length > 0
            continue
          }

          const preserveWindow =
            !options?.resetPagination &&
            !isViewingLatestRounds(messageCacheRef.current, roundWindowStartRef.current)
          ingestTailMessages(fetched, preserveWindow, fetchToken)

          const latestAssistant = [...fetched].reverse().find((m) => m.role === 'assistant')
          if (
            latestAssistant &&
            !messageHasUsageStats(latestAssistant) &&
            attempt < retryCount - 1
          ) {
            await new Promise((r) => setTimeout(r, 200 * (attempt + 1)))
            continue
          }

          return true
        } catch (e) {
          console.warn('[useChatMessages] refreshLatestMessages attempt', attempt + 1, 'failed:', e)
        }
        if (attempt < retryCount - 1) {
          await new Promise((r) => setTimeout(r, 200 * (attempt + 1)))
        }
      }
      return false
    },
    [sessionId, ingestTailMessages]
  )

  const refreshMessages = useCallback(
    async (retryCount = 1, overrideSessionId?: string): Promise<boolean> => {
      const targetId = overrideSessionId || sessionId
      if (!targetId) return false

      for (let attempt = 0; attempt < retryCount; attempt++) {
        try {
          const fetchLimit = Math.max(loadedFromEndRef.current, CHAT_MESSAGE_FETCH_LIMIT)
          const fetchToken = chatSessionMessageCache.captureToken(targetId)

          const fetched = await fetchMessagesFromIpc(targetId, fetchLimit, 0)
          if (currentSessionIdRef.current !== targetId) return false

          if (fetched) {
            const preserveWindow = !isViewingLatestRounds(
              messageCacheRef.current,
              roundWindowStartRef.current
            )
            const prevTotalRounds = groupMessagesIntoRounds(messageCacheRef.current).length
            const targetVisibleRounds = preserveWindow
              ? Math.max(CHAT_ROUNDS_PER_PAGE, prevTotalRounds - roundWindowStartRef.current)
              : CHAT_ROUNDS_PER_PAGE
            const enriched = await enrichCacheForRoundWindow({
              cache: fetched,
              loadedFromEnd: fetched.length,
              fetchHasMore: fetched.length >= fetchLimit,
              targetVisibleRounds,
              fetchPage: (limit, offset) => fetchMessagesFromIpc(targetId, limit, offset),
              isCurrent: () => currentSessionIdRef.current === targetId,
              pageLimit: CHAT_MESSAGE_FETCH_LIMIT
            })
            if (currentSessionIdRef.current !== targetId) return false
            ingestFetchedTail(
              enriched.cache,
              preserveWindow,
              {
                loadedFromEnd: enriched.loadedFromEnd,
                fetchHasMore: enriched.fetchHasMore
              },
              fetchToken
            )

            const latestAssistant = [...fetched].reverse().find((m) => m.role === 'assistant')
            if (
              latestAssistant &&
              !messageHasUsageStats(latestAssistant) &&
              attempt < retryCount - 1
            ) {
              await new Promise((r) => setTimeout(r, 200 * (attempt + 1)))
              continue
            }

            return true
          }
        } catch (e) {
          console.warn('[useChatMessages] refreshMessages attempt', attempt + 1, 'failed:', e)
        }
        if (attempt < retryCount - 1) {
          await new Promise((r) => setTimeout(r, 200 * (attempt + 1)))
        }
      }
      return false
    },
    [sessionId, ingestFetchedTail]
  )

  useLayoutEffect(() => {
    if (!sessionId) {
      if (currentSessionIdRef.current) {
        persistSessionCache(currentSessionIdRef.current)
      }
      setMessages([])
      setHasMore(false)
      loadedFromEndRef.current = 0
      messageCacheRef.current = []
      roundWindowStartRef.current = 0
      fetchHasMoreRef.current = false
      pendingUsageByMessageIdRef.current.clear()
      setCompactionAnchor(null)
      loadedCacheTokenRef.current = null
      currentSessionIdRef.current = null
      return
    }

    if (sessionId !== currentSessionIdRef.current) {
      const previousSessionId = currentSessionIdRef.current
      if (previousSessionId) {
        persistSessionCache(previousSessionId)
      }

      currentSessionIdRef.current = sessionId
      pendingUsageByMessageIdRef.current.clear()

      const cached = chatSessionMessageCache.get(sessionId)
      if (cached?.messages?.length) {
        hydrateFromSessionCache(sessionId, cached)
        return
      }

      setMessages([])
      setHasMore(false)
      loadedFromEndRef.current = 0
      messageCacheRef.current = []
      roundWindowStartRef.current = 0
      fetchHasMoreRef.current = false
      loadedCacheTokenRef.current = null
      setCompactionAnchor(null)

      const loadMessages = async () => {
        if (currentSessionIdRef.current !== sessionId) return
        const fetchToken = chatSessionMessageCache.captureToken(sessionId)
        try {
          const fetched = await fetchMessagesFromIpc(sessionId, CHAT_MESSAGE_FETCH_LIMIT, 0)
          if (currentSessionIdRef.current !== sessionId) return
          if (fetched) {
            const enriched = await enrichCacheForRoundWindow({
              cache: fetched,
              loadedFromEnd: fetched.length,
              fetchHasMore: fetched.length >= CHAT_MESSAGE_FETCH_LIMIT,
              targetVisibleRounds: CHAT_ROUNDS_PER_PAGE,
              fetchPage: (limit, offset) => fetchMessagesFromIpc(sessionId, limit, offset),
              isCurrent: () => currentSessionIdRef.current === sessionId,
              pageLimit: CHAT_MESSAGE_FETCH_LIMIT
            })
            if (currentSessionIdRef.current !== sessionId) return
            ingestFetchedTail(
              enriched.cache,
              false,
              {
                loadedFromEnd: enriched.loadedFromEnd,
                fetchHasMore: enriched.fetchHasMore
              },
              fetchToken
            )
          }
        } catch (e) {
          if (currentSessionIdRef.current !== sessionId) return
          console.error('[useChatMessages] DB fetch error:', e)
          setMessages([])
          setHasMore(false)
          loadedFromEndRef.current = 0
          messageCacheRef.current = []
          roundWindowStartRef.current = 0
          fetchHasMoreRef.current = false
        }
      }
      void loadMessages()
    }
  }, [sessionId, ingestFetchedTail, persistSessionCache, hydrateFromSessionCache])

  useEffect(() => {
    if (!sessionId) return

    const onAssistantUsage = (e: Event) => {
      const detail = (
        e as CustomEvent<{
          sessionId?: string
          messageId?: string
          inputTokens?: number
          outputTokens?: number
          cacheReadInputTokens?: number
          cacheWriteInputTokens?: number
          costMicros?: number
        }>
      ).detail
      if (!detail?.sessionId || detail.sessionId !== sessionId || !detail.messageId) return

      pendingUsageByMessageIdRef.current.set(detail.messageId, {
        inputTokens: detail.inputTokens,
        outputTokens: detail.outputTokens,
        cacheReadInputTokens: detail.cacheReadInputTokens,
        cacheWriteInputTokens: detail.cacheWriteInputTokens,
        costMicros: detail.costMicros
      })

      if (!messageCacheRef.current.some((m) => m.id === detail.messageId)) {
        // 回复结束瞬间 usage 事件紧挨 agent-stream-finished 到达：先暂存待合并，仅在未紧跟收尾刷新时延迟兜底，避免双次 IPC 风暴
        if (usageFallbackRefreshTimerRef.current) {
          clearTimeout(usageFallbackRefreshTimerRef.current)
        }
        const targetSessionId = detail.sessionId
        usageFallbackRefreshTimerRef.current = setTimeout(() => {
          usageFallbackRefreshTimerRef.current = null
          if (currentSessionIdRef.current !== targetSessionId) return
          void refreshLatestMessages(2, targetSessionId)
        }, 120)
        return
      }

      const patch = (msg: any) => {
        if (msg.id !== detail.messageId) return msg
        return {
          ...msg,
          inputTokens: detail.inputTokens ?? msg.inputTokens,
          outputTokens: detail.outputTokens ?? msg.outputTokens,
          cacheReadInputTokens: detail.cacheReadInputTokens ?? msg.cacheReadInputTokens,
          cacheWriteInputTokens: detail.cacheWriteInputTokens ?? msg.cacheWriteInputTokens,
          costMicros: detail.costMicros ?? msg.costMicros
        }
      }

      messageCacheRef.current = messageCacheRef.current.map(patch)
      if (
        messageCacheRef.current.some((m) => m.id === detail.messageId && messageHasUsageStats(m))
      ) {
        pendingUsageByMessageIdRef.current.delete(detail.messageId)
      }
      syncFromCache(roundWindowStartRef.current)

      window.dispatchEvent(
        new CustomEvent('baishou:session-token-usage-changed', {
          detail: { sessionId }
        })
      )
    }

    window.addEventListener('baishou:assistant-message-usage', onAssistantUsage)
    return () => {
      window.removeEventListener('baishou:assistant-message-usage', onAssistantUsage)
      if (usageFallbackRefreshTimerRef.current) {
        clearTimeout(usageFallbackRefreshTimerRef.current)
        usageFallbackRefreshTimerRef.current = null
      }
    }
  }, [sessionId, syncFromCache, refreshLatestMessages])

  useEffect(() => {
    if (!sessionId) return

    const onCompressionFinished = (e: Event) => {
      const detail = (e as CustomEvent<{ sessionId?: string }>).detail
      if (detail?.sessionId && detail.sessionId !== sessionId) return
      chatSessionMessageCache.delete(sessionId)
      void refreshMessages(5).then((ok) => {
        if (ok) {
          window.dispatchEvent(
            new CustomEvent('baishou:compression-stream-reset', {
              detail: { sessionId: detail?.sessionId ?? sessionId }
            })
          )
        }
      })
    }

    window.addEventListener('baishou:compression-finished', onCompressionFinished)
    return () => window.removeEventListener('baishou:compression-finished', onCompressionFinished)
  }, [sessionId, refreshMessages])

  useEffect(() => {
    if (!sessionId || typeof window === 'undefined' || !window.electron) return undefined

    const onSessionFileChanged = () => {
      if (isStreaming) return
      chatSessionMessageCache.delete(sessionId)
      void refreshMessages(3)
    }

    const removeListener = window.electron.ipcRenderer.on(
      'session:file-changed',
      onSessionFileChanged
    )
    return () => removeListener()
  }, [sessionId, isStreaming, refreshMessages])

  const syncStreamPassRef = useRef(0)
  const syncStreamFinishToMessages = useCallback(
    async (targetSessionId: string, expectedMessageId?: string) => {
      if (usageFallbackRefreshTimerRef.current) {
        clearTimeout(usageFallbackRefreshTimerRef.current)
        usageFallbackRefreshTimerRef.current = null
      }
      const pass = ++syncStreamPassRef.current
      const knownAssistantIds = new Set(
        messageCacheRef.current.filter((m) => m.role === 'assistant').map((m) => m.id)
      )

      for (let attempt = 0; attempt < 8; attempt++) {
        if (attempt > 0) {
          await new Promise((resolve) => setTimeout(resolve, Math.min(120 * attempt, 360)))
        }
        if (currentSessionIdRef.current !== targetSessionId || syncStreamPassRef.current !== pass) {
          return
        }

        const success = await refreshLatestMessages(1, targetSessionId)
        if (
          !success ||
          currentSessionIdRef.current !== targetSessionId ||
          syncStreamPassRef.current !== pass
        ) {
          continue
        }

        persistSessionCache(targetSessionId)

        if (expectedMessageId) {
          const expectedMsg = messageCacheRef.current.find((m) => m.id === expectedMessageId)
          if (expectedMsg && !isPersistedAssistantStreamInProgress(expectedMsg)) {
            clearStreamBridgeForSession(targetSessionId)
            return
          }
        } else {
          const lastAssistant = [...messageCacheRef.current]
            .reverse()
            .find((m) => m.role === 'assistant')
          if (
            lastAssistant &&
            !knownAssistantIds.has(lastAssistant.id) &&
            !isPersistedAssistantStreamInProgress(lastAssistant)
          ) {
            clearStreamBridgeForSession(targetSessionId)
            return
          }
        }
      }

      if (currentSessionIdRef.current === targetSessionId && syncStreamPassRef.current === pass) {
        clearStreamBridgeForSession(targetSessionId)
      }
    },
    [refreshLatestMessages, persistSessionCache]
  )

  const prevStreamingRef = useRef(isStreaming)
  useEffect(() => {
    if (isStreaming && sessionId) {
      streamSessionIdRef.current = sessionId
      streamFinishedHandledSessionRef.current = null
    }
    if (prevStreamingRef.current && !isStreaming && sessionId) {
      if (streamSessionIdRef.current && streamSessionIdRef.current !== sessionId) {
        prevStreamingRef.current = isStreaming
        return
      }
      if (streamFinishedHandledSessionRef.current === sessionId) {
        streamFinishedHandledSessionRef.current = null
        prevStreamingRef.current = isStreaming
        return
      }
      void syncStreamFinishToMessages(sessionId)
    }
    prevStreamingRef.current = isStreaming
  }, [isStreaming, sessionId, syncStreamFinishToMessages])

  useEffect(() => {
    if (!sessionId) return
    const onStreamFinished = (e: Event) => {
      const detail = (e as CustomEvent<{ sessionId?: string; messageId?: string; error?: string }>)
        .detail
      if (!detail?.sessionId || detail.sessionId !== sessionId) return
      streamFinishedHandledSessionRef.current = detail.sessionId
      void syncStreamFinishToMessages(detail.sessionId, detail.messageId)
    }
    window.addEventListener('baishou:agent-stream-finished', onStreamFinished)
    return () => window.removeEventListener('baishou:agent-stream-finished', onStreamFinished)
  }, [sessionId, syncStreamFinishToMessages])

  const {
    loadMore,
    optimisticRemove,
    setStreamSessionId,
    ensureMessageAttachments,
    truncateMessages,
    appendSentUserMessage
  } = useChatMessageMutations({
    sessionId,
    messageCacheRef,
    roundWindowStartRef,
    fetchHasMoreRef,
    loadedFromEndRef,
    streamSessionIdRef,
    syncFromCache,
    persistSessionCache,
    ingestTailMessages,
    setMessages,
    setHasMore,
    setCompactionAnchor
  })

  return {
    messages,
    setMessages,
    hasMore,
    compactionAnchor,
    loadMore,
    refreshMessages,
    refreshLatestMessages,
    appendSentUserMessage,
    optimisticRemove,
    setStreamSessionId,
    truncateMessages,
    ensureMessageAttachments
  }
}
