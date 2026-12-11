import { useCallback, useEffect, useRef, type MutableRefObject } from 'react'
import { getSharedSessionInbox, isAgentStreamSessionBusy } from '@baishou/ai'
import { useAgentStore, type AgentMessagePart } from '@baishou/store'
import { agentDbRuntimeRef } from '../services/mobile-agent-db-runtime-ref'
import { refreshMobileAttachmentPathRemapper } from '../services/mobile-attachment-path-remapper'
import { mapSessionMessageFromDb } from '../utils/map-session-message.util'
import {
  CHAT_MESSAGE_FETCH_LIMIT,
  CHAT_ROUNDS_PER_PAGE,
  computeInitialRoundWindowStart,
  dedupeMessagesById,
  enrichCacheForRoundWindow,
  expandRoundWindowStart,
  groupMessagesIntoRounds
} from '../utils/chat-round-pagination'
import { messageHasUsageStats } from '../utils/message-usage.util'

export type MobileCompactionAnchor = {
  messageId: string
  record: {
    streamTranscript?: string
    streamReasoning?: string
    phase?: 'auto' | 'manual'
    status?: 'completed' | 'failed'
    thoughtDurationMs?: number
    summaryDurationMs?: number
  }
}

export function resolveLatestCompactionAnchor(
  messages: readonly SessionMessage[]
): MobileCompactionAnchor | null {
  let best: MobileCompactionAnchor | null = null
  let bestOrder = -1

  for (const msg of messages) {
    const rec = (msg as SessionMessage & { compactionRecord?: MobileCompactionAnchor['record'] })
      .compactionRecord
    if (msg.role !== 'user' || !rec) continue
    if (rec.status === 'failed') continue
    const orderIndex =
      typeof (msg as { orderIndex?: number }).orderIndex === 'number'
        ? ((msg as { orderIndex?: number }).orderIndex as number)
        : bestOrder + 1
    if (orderIndex >= bestOrder) {
      bestOrder = orderIndex
      best = { messageId: msg.id, record: rec }
    }
  }

  return best
}

export async function resolveCompactionAnchorWithSnapshotFallback(params: {
  sessionId: string
  cachedMessages: readonly SessionMessage[]
  snapshotRepo?: {
    getLatestSnapshot?: (sessionId: string) => Promise<{
      summaryText?: string | null
      tailStartMessageId?: string | null
      coveredUpToMessageId?: string | null
    } | null>
  }
}): Promise<MobileCompactionAnchor | null> {
  const fromCache = resolveLatestCompactionAnchor(params.cachedMessages)
  if (fromCache) return fromCache
  if (!params.snapshotRepo?.getLatestSnapshot) return null
  try {
    const snap = await params.snapshotRepo.getLatestSnapshot(params.sessionId)
    const summaryText = snap?.summaryText?.trim()
    if (!summaryText) return null
    return {
      messageId: snap?.tailStartMessageId || snap?.coveredUpToMessageId || '__snapshot__',
      record: {
        status: 'completed',
        phase: 'auto',
        streamTranscript: summaryText
      }
    }
  } catch {
    return null
  }
}

export interface SessionMessage {
  id: string
  role: 'user' | 'assistant' | 'system'
  content: string
  reasoning?: string
  timestamp: Date
  toolInvocations?: any[]
  attachments?: any[]
  parts?: AgentMessagePart[]
  inputTokens?: number
  outputTokens?: number
  cacheReadInputTokens?: number
  cacheWriteInputTokens?: number
  costMicros?: number
}

export interface UseAgentSessionOptions {
  assistantId?: string
  providerId?: string
  modelId?: string
}

export interface RefreshSessionMessagesOptions {
  preserveWindow?: boolean
  retryCount?: number
  waitForLatestUsage?: boolean
  commitToUi?: boolean
  skipVaultCheck?: boolean
}

export interface SessionPaginationRefs {
  messageCacheRef: MutableRefObject<SessionMessage[]>
  roundWindowStartRef: MutableRefObject<number>
  loadedFromEndRef: MutableRefObject<number>
  fetchHasMoreRef: MutableRefObject<boolean>
}

export function resetPaginationRefs(refs: SessionPaginationRefs): void {
  refs.messageCacheRef.current = []
  refs.roundWindowStartRef.current = 0
  refs.loadedFromEndRef.current = 0
  refs.fetchHasMoreRef.current = false
}

/**
 * True while a stream turn holds the session claim OR queued messages are waiting
 * in the mobile session inbox (e.g. right after `handleSend` on `wasNewSession`).
 */
export function isMobileSessionActivelyStreaming(sessionId?: string | null): boolean {
  if (!sessionId) return false
  return (
    isAgentStreamSessionBusy(sessionId) || getSharedSessionInbox().listPending(sessionId).length > 0
  )
}

export function useSessionStorageContextResolver(
  services: {
    pathService: {
      getRootDirectory: () => Promise<string>
      getAttachmentsBaseDirectory: () => Promise<string>
    }
  } | null,
  vaultRevision: number
) {
  const storageRootRef = useRef<string | null>(null)
  const attachmentsBasePathRef = useRef<string | null>(null)

  useEffect(() => {
    storageRootRef.current = null
    attachmentsBasePathRef.current = null
    if (!services) return
    let cancelled = false
    void (async () => {
      const [root, attachmentsBase] = await Promise.all([
        refreshMobileAttachmentPathRemapper(() => services.pathService.getRootDirectory()),
        services.pathService.getAttachmentsBaseDirectory()
      ])
      if (!cancelled) {
        storageRootRef.current = root
        attachmentsBasePathRef.current = attachmentsBase
      }
    })()
    return () => {
      cancelled = true
    }
  }, [services, vaultRevision])

  return useCallback(async (): Promise<{
    storageRoot?: string
    attachmentsBasePath?: string
  }> => {
    if (storageRootRef.current && attachmentsBasePathRef.current) {
      return {
        storageRoot: storageRootRef.current,
        attachmentsBasePath: attachmentsBasePathRef.current
      }
    }
    const livePathService = agentDbRuntimeRef.current?.pathService ?? services?.pathService
    if (!livePathService) return {}
    const [storageRoot, attachmentsBasePath] = await Promise.all([
      refreshMobileAttachmentPathRemapper(() => livePathService.getRootDirectory()),
      livePathService.getAttachmentsBaseDirectory()
    ])
    storageRootRef.current = storageRoot
    attachmentsBasePathRef.current = attachmentsBasePath
    return { storageRoot, attachmentsBasePath }
  }, [services])
}

export function stabilizeFetchedSessionMessages(
  fetched: SessionMessage[],
  cachedMessages: SessionMessage[],
  storeMessages: SessionMessage[]
): SessionMessage[] {
  const prevById = new Map<string, SessionMessage>()
  for (const prev of cachedMessages) {
    prevById.set(prev.id, prev)
  }
  for (const prev of storeMessages) {
    if (prev?.id && !prevById.has(prev.id)) {
      prevById.set(prev.id, prev)
    }
  }
  return fetched.map((next) => {
    const prev = prevById.get(next.id)
    if (
      prev &&
      prev.role === next.role &&
      prev.content === next.content &&
      prev.reasoning === next.reasoning &&
      prev.inputTokens === next.inputTokens &&
      prev.outputTokens === next.outputTokens &&
      prev.cacheReadInputTokens === next.cacheReadInputTokens &&
      prev.cacheWriteInputTokens === next.cacheWriteInputTokens &&
      prev.costMicros === next.costMicros &&
      (prev.parts?.length ?? 0) === (next.parts?.length ?? 0) &&
      (prev.toolInvocations?.length ?? 0) === (next.toolInvocations?.length ?? 0) &&
      (prev.attachments?.length ?? 0) === (next.attachments?.length ?? 0)
    ) {
      return prev
    }
    return next
  })
}

export function areSameMessageRefList(prev: readonly unknown[], next: readonly unknown[]): boolean {
  if (prev === next) return true
  if (prev.length !== next.length) return false
  for (let i = 0; i < prev.length; i += 1) {
    if (prev[i] !== next[i]) return false
  }
  return true
}

export function applyIngestedTailToPagination(params: {
  fetched: SessionMessage[]
  preserveWindow: boolean
  storeMessages: SessionMessage[]
  paginationRefs: SessionPaginationRefs
}): number {
  const { fetched, preserveWindow, storeMessages, paginationRefs } = params
  const prevCache = paginationRefs.messageCacheRef.current
  const prevFetchHasMore = paginationRefs.fetchHasMoreRef.current
  const stabilized = stabilizeFetchedSessionMessages(fetched, prevCache, storeMessages)

  let nextCache = dedupeMessagesById(stabilized)
  let preservedOlderPrefix = false
  if (preserveWindow && prevCache.length > 0 && nextCache.length > 0) {
    // 对话结束刷新尾部消息时，保留已被新消息顶出尾部查询窗口、但此前已在当前会话加载过的较早消息，
    // 防止可视区顶部的旧轮次被突然裁掉导致 ScrollView 内容高度骤减。
    const firstFetchedId = nextCache[0]!.id
    const overlapIdx = prevCache.findIndex((msg) => msg.id === firstFetchedId)
    if (overlapIdx > 0) {
      nextCache = dedupeMessagesById([...prevCache.slice(0, overlapIdx), ...nextCache])
      preservedOlderPrefix = true
    }
  }

  paginationRefs.messageCacheRef.current = nextCache
  paginationRefs.loadedFromEndRef.current = nextCache.length
  paginationRefs.fetchHasMoreRef.current =
    fetched.length >= CHAT_MESSAGE_FETCH_LIMIT || (preservedOlderPrefix && prevFetchHasMore)

  const rounds = groupMessagesIntoRounds(nextCache)
  const initialStart = computeInitialRoundWindowStart(rounds.length)
  if (!preserveWindow) {
    return initialStart
  }

  // 优先按当前屏幕最顶部已渲染消息锚定窗口起点，确保同一会话内连续对话时不会把顶部轮次裁走。
  const firstVisibleId = storeMessages[0]?.id
  if (firstVisibleId) {
    const anchorRoundIndex = rounds.findIndex((round) =>
      round.some((msg) => msg.id === firstVisibleId)
    )
    if (anchorRoundIndex >= 0) {
      return Math.min(anchorRoundIndex, initialStart)
    }
  }

  const start = paginationRefs.roundWindowStartRef.current
  if (start >= Math.max(0, rounds.length - CHAT_ROUNDS_PER_PAGE)) {
    return initialStart
  }
  return Math.min(start, initialStart)
}

export async function fetchSessionTailWithRetries(params: {
  sessionId: string
  fetchLimit: number
  retryCount: number
  waitForLatestUsage: boolean
  isAppActive: boolean
  resolveStorageContext: () => Promise<{ storageRoot?: string; attachmentsBasePath?: string }>
  fallbackSessionManager: {
    getMessagesBySession: (sessionId: string, limit?: number, offset?: number) => Promise<any[]>
  }
}): Promise<SessionMessage[] | null> {
  const {
    sessionId,
    fetchLimit,
    retryCount,
    waitForLatestUsage,
    isAppActive,
    resolveStorageContext,
    fallbackSessionManager
  } = params

  let mapped: SessionMessage[] | null = null
  for (let attempt = 0; attempt < retryCount; attempt++) {
    try {
      const { storageRoot, attachmentsBasePath } = await resolveStorageContext()
      const sessionManager = agentDbRuntimeRef.current?.sessionManager ?? fallbackSessionManager
      const rows = await sessionManager.getMessagesBySession(sessionId, fetchLimit, 0)
      const initialMapped = (rows ?? []).map(
        (msg: any) =>
          mapSessionMessageFromDb(msg, { storageRoot, attachmentsBasePath }) as SessionMessage
      )
      const initialHasMore = (rows?.length ?? 0) >= fetchLimit
      const enriched = initialHasMore
        ? await enrichCacheForRoundWindow({
            cache: initialMapped,
            loadedFromEnd: initialMapped.length,
            fetchHasMore: initialHasMore,
            targetVisibleRounds: CHAT_ROUNDS_PER_PAGE,
            fetchPage: async (limit, offset) => {
              const olderRows = await sessionManager.getMessagesBySession(sessionId, limit, offset)
              return (olderRows ?? []).map(
                (msg: any) =>
                  mapSessionMessageFromDb(msg, {
                    storageRoot,
                    attachmentsBasePath
                  }) as SessionMessage
              )
            }
          })
        : { cache: initialMapped }
      mapped = enriched.cache

      const latestAssistant = [...mapped].reverse().find((m) => m.role === 'assistant')
      if (
        waitForLatestUsage &&
        latestAssistant &&
        !messageHasUsageStats(latestAssistant) &&
        attempt < retryCount - 1 &&
        isAppActive
      ) {
        await new Promise((r) => setTimeout(r, 80 * (attempt + 1)))
        continue
      }
      break
    } catch (e) {
      console.error('Failed to refresh session messages', e)
      mapped = null
      if (attempt < retryCount - 1 && isAppActive) {
        await new Promise((r) => setTimeout(r, 80 * (attempt + 1)))
        continue
      }
    }
  }
  return mapped
}

export async function loadOlderSessionRoundWindow(params: {
  currentSessionId: string
  paginationRefs: SessionPaginationRefs
  resolveStorageContext: () => Promise<{ storageRoot?: string; attachmentsBasePath?: string }>
  fallbackSessionManager: {
    getMessagesBySession: (sessionId: string, limit?: number, offset?: number) => Promise<any[]>
  }
  syncFromCache: (roundWindowStart: number) => unknown
  setHasMore: (value: boolean) => void
}): Promise<void> {
  const {
    currentSessionId,
    paginationRefs,
    resolveStorageContext,
    fallbackSessionManager,
    syncFromCache,
    setHasMore
  } = params

  if (paginationRefs.roundWindowStartRef.current > 0) {
    paginationRefs.roundWindowStartRef.current = expandRoundWindowStart(
      paginationRefs.roundWindowStartRef.current
    )
    syncFromCache(paginationRefs.roundWindowStartRef.current)
    return
  }

  if (!paginationRefs.fetchHasMoreRef.current) {
    setHasMore(false)
    return
  }

  const { storageRoot, attachmentsBasePath } = await resolveStorageContext()
  const sessionManager = agentDbRuntimeRef.current?.sessionManager ?? fallbackSessionManager
  const fetched = await sessionManager.getMessagesBySession(
    currentSessionId,
    CHAT_MESSAGE_FETCH_LIMIT,
    paginationRefs.loadedFromEndRef.current
  )

  if (!fetched?.length) {
    paginationRefs.fetchHasMoreRef.current = false
    setHasMore(false)
    return
  }

  paginationRefs.fetchHasMoreRef.current = fetched.length >= CHAT_MESSAGE_FETCH_LIMIT
  paginationRefs.loadedFromEndRef.current += fetched.length

  const mapped = fetched.map(
    (msg: any) =>
      mapSessionMessageFromDb(msg, { storageRoot, attachmentsBasePath }) as SessionMessage
  )
  const oldRoundsCount = groupMessagesIntoRounds(paginationRefs.messageCacheRef.current).length
  const nextCache = dedupeMessagesById([...mapped, ...paginationRefs.messageCacheRef.current])
  const targetVisibleRounds =
    Math.max(0, oldRoundsCount - paginationRefs.roundWindowStartRef.current) + CHAT_ROUNDS_PER_PAGE
  const enriched = await enrichCacheForRoundWindow({
    cache: nextCache,
    loadedFromEnd: paginationRefs.loadedFromEndRef.current,
    fetchHasMore: paginationRefs.fetchHasMoreRef.current,
    targetVisibleRounds,
    fetchPage: async (limit, offset) => {
      const olderRows = await sessionManager.getMessagesBySession(currentSessionId, limit, offset)
      return (olderRows ?? []).map(
        (msg: any) =>
          mapSessionMessageFromDb(msg, { storageRoot, attachmentsBasePath }) as SessionMessage
      )
    }
  })

  paginationRefs.messageCacheRef.current = dedupeMessagesById(enriched.cache)
  paginationRefs.loadedFromEndRef.current = enriched.loadedFromEnd
  paginationRefs.fetchHasMoreRef.current = enriched.fetchHasMore

  const totalRounds = groupMessagesIntoRounds(paginationRefs.messageCacheRef.current).length
  paginationRefs.roundWindowStartRef.current = Math.max(0, totalRounds - targetVisibleRounds)
  syncFromCache(paginationRefs.roundWindowStartRef.current)
}

export function useAgentSessionSyncEffects(params: {
  currentSessionId: string | null
  dbReady: boolean
  hasServices: boolean
  vaultSwitching: boolean
  handledSessionIdRef: MutableRefObject<string | null>
  prevEffectSessionIdRef: MutableRefObject<string | null>
  setLastSwitchWasCached: (value: boolean) => void
  setIsSessionLoading: (value: boolean) => void
  clearPaginationAndCompaction: () => void
  tryHydrateFromSessionCache: (
    sessionId: string,
    options?: { requireNonEmpty?: boolean; markHandled?: boolean; selectSession?: boolean }
  ) => boolean
  finishSessionLoadingIfActive: (sessionId: string) => void
  loadMessages: (sessionId: string, options?: { skipVaultCheck?: boolean }) => Promise<void>
  refreshSessionMessages: (
    sessionId: string,
    options?: { preserveWindow?: boolean }
  ) => Promise<boolean>
}): void {
  const {
    currentSessionId,
    dbReady,
    hasServices,
    vaultSwitching,
    handledSessionIdRef,
    prevEffectSessionIdRef,
    setLastSwitchWasCached,
    setIsSessionLoading,
    clearPaginationAndCompaction,
    tryHydrateFromSessionCache,
    finishSessionLoadingIfActive,
    loadMessages,
    refreshSessionMessages
  } = params

  useEffect(() => {
    if (!currentSessionId) {
      handledSessionIdRef.current = null
      prevEffectSessionIdRef.current = null
      setLastSwitchWasCached(false)
      setIsSessionLoading(false)
      clearPaginationAndCompaction()
      return
    }
    if (!dbReady || !hasServices || vaultSwitching) return
    const prevEffectSessionId = prevEffectSessionIdRef.current
    prevEffectSessionIdRef.current = currentSessionId
    if (handledSessionIdRef.current === currentSessionId) return
    if (isMobileSessionActivelyStreaming(currentSessionId)) {
      handledSessionIdRef.current = currentSessionId
      // 仅在新建会话首条发送（null -> newId）且 store 已有乐观消息时保留现场；
      // 若是从其他会话切入正在压缩/流式的会话，必须清掉旧会话消息并加载目标会话的真实历史。
      const isInlineNewSessionSend =
        prevEffectSessionId === null && useAgentStore.getState().messages.length > 0
      setLastSwitchWasCached(false)
      if (isInlineNewSessionSend) {
        setIsSessionLoading(false)
        return
      }
      setIsSessionLoading(true)
      clearPaginationAndCompaction()
      void refreshSessionMessages(currentSessionId, { preserveWindow: false }).finally(() => {
        finishSessionLoadingIfActive(currentSessionId)
      })
      return
    }
    handledSessionIdRef.current = currentSessionId
    if (tryHydrateFromSessionCache(currentSessionId)) return
    void loadMessages(currentSessionId)
  }, [
    currentSessionId,
    dbReady,
    hasServices,
    vaultSwitching,
    handledSessionIdRef,
    prevEffectSessionIdRef,
    setLastSwitchWasCached,
    setIsSessionLoading,
    tryHydrateFromSessionCache,
    finishSessionLoadingIfActive,
    loadMessages,
    refreshSessionMessages,
    clearPaginationAndCompaction
  ])
}
