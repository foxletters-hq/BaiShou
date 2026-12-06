import { LruCache } from '@baishou/shared/cache'
import {
  CHAT_MESSAGE_FETCH_LIMIT,
  CHAT_ROUNDS_PER_PAGE,
  computeInitialRoundWindowStart,
  enrichCacheForRoundWindow,
  groupMessagesIntoRounds
} from './chat-round-pagination'

export type SessionMessageCacheEntry = {
  messages: any[]
  loadedFromEnd: number
  roundWindowStart: number
  fetchHasMore: boolean
  compactionAnchor: {
    messageId: string
    record: Record<string, unknown>
  } | null
}

export interface ChatSessionCacheToken {
  sessionId: string
  globalEpoch: number
  sessionVersion: number
}

const SESSION_CACHE_LIMIT = 10
const SESSION_VERSION_LIMIT = 512

class SessionMessageLruCache {
  private readonly lru = new LruCache<string, SessionMessageCacheEntry>(SESSION_CACHE_LIMIT)
  private readonly sessionVersions = new LruCache<string, number>(SESSION_VERSION_LIMIT)
  private globalEpoch = 0

  private bumpGlobalEpoch(): void {
    this.globalEpoch += 1
    this.sessionVersions.clear()
  }

  private bumpSessionVersion(sessionId: string): void {
    if (!sessionId) return
    const prev = this.sessionVersions.get(sessionId) ?? 0
    const evicted = this.sessionVersions.set(sessionId, prev + 1)
    if (evicted.length > 0) {
      this.globalEpoch += 1
    }
  }

  captureToken(sessionId: string): ChatSessionCacheToken {
    return {
      sessionId,
      globalEpoch: this.globalEpoch,
      sessionVersion: this.sessionVersions.peek(sessionId) ?? 0
    }
  }

  isTokenCurrent(token: ChatSessionCacheToken | null | undefined, sessionId?: string): boolean {
    if (!token || !token.sessionId) return false
    if (sessionId !== undefined && token.sessionId !== sessionId) return false
    return (
      token.globalEpoch === this.globalEpoch &&
      (this.sessionVersions.peek(token.sessionId) ?? 0) === token.sessionVersion
    )
  }

  peek(sessionId: string): SessionMessageCacheEntry | undefined {
    return this.lru.peek(sessionId)
  }

  get(sessionId: string): SessionMessageCacheEntry | undefined {
    return this.lru.get(sessionId)
  }

  set(sessionId: string, entry: SessionMessageCacheEntry): void {
    if (!sessionId) return
    this.lru.set(sessionId, entry)
  }

  setIfCurrent(
    sessionId: string,
    entry: SessionMessageCacheEntry,
    token: ChatSessionCacheToken | null | undefined
  ): boolean {
    if (!this.isTokenCurrent(token, sessionId)) return false
    this.set(sessionId, entry)
    return true
  }

  delete(sessionId: string): void {
    if (!sessionId) return
    this.bumpSessionVersion(sessionId)
    this.lru.delete(sessionId)
  }

  clear(): void {
    this.bumpGlobalEpoch()
    this.lru.clear()
  }
}

export const chatSessionMessageCache = new SessionMessageLruCache()

export function invalidateChatSessionMessageCache(sessionId: string | null | undefined): void {
  if (!sessionId) return
  chatSessionMessageCache.delete(sessionId)
}

export function clearChatSessionMessageCache(): void {
  chatSessionMessageCache.clear()
}

function resolveCompactionAnchorForPrefetch(
  messages: readonly any[]
): SessionMessageCacheEntry['compactionAnchor'] {
  let best: SessionMessageCacheEntry['compactionAnchor'] = null
  let bestOrder = -1
  for (const msg of messages) {
    if (msg?.role !== 'user' || !msg?.compactionRecord) continue
    if (msg.compactionRecord.status === 'failed') continue
    const orderIndex = typeof msg.orderIndex === 'number' ? msg.orderIndex : bestOrder + 1
    if (orderIndex >= bestOrder) {
      bestOrder = orderIndex
      best = { messageId: msg.id, record: msg.compactionRecord }
    }
  }
  return best
}

const inflightSessionPrefetches = new Map<string, Promise<boolean>>()

/**
 * 桌面端侧边栏悬停安全预取会话消息：
 * - 命中已有 LRU 或正在预取时直接跳过，避免重复 IPC；
 * - 全程使用失效代际令牌 `captureToken` + `setIfCurrent` 保护，
 *   预取期间一旦发生编辑/删除/切小窝/同步，自动丢弃结果绝不写回脏缓存。
 */
export async function prefetchChatSessionMessages(sessionId: string): Promise<boolean> {
  if (!sessionId) return false
  if (typeof window === 'undefined' || !window.electron?.ipcRenderer?.invoke) return false
  if (chatSessionMessageCache.peek(sessionId)?.messages?.length) return true

  const existing = inflightSessionPrefetches.get(sessionId)
  if (existing) return existing

  const token = chatSessionMessageCache.captureToken(sessionId)
  const fetchPage = async (limit: number, offset: number): Promise<any[] | null> => {
    const res = await window.electron.ipcRenderer.invoke(
      'agent:get-messages',
      sessionId,
      limit,
      offset,
      true
    )
    return Array.isArray(res) ? res : null
  }

  const task = (async (): Promise<boolean> => {
    try {
      const fetched = await fetchPage(CHAT_MESSAGE_FETCH_LIMIT, 0)
      if (!fetched?.length || !chatSessionMessageCache.isTokenCurrent(token, sessionId)) {
        return false
      }
      const enriched = await enrichCacheForRoundWindow({
        cache: fetched,
        loadedFromEnd: fetched.length,
        fetchHasMore: fetched.length >= CHAT_MESSAGE_FETCH_LIMIT,
        targetVisibleRounds: CHAT_ROUNDS_PER_PAGE,
        fetchPage,
        isCurrent: () => chatSessionMessageCache.isTokenCurrent(token, sessionId),
        pageLimit: CHAT_MESSAGE_FETCH_LIMIT
      })
      if (!enriched.cache.length || !chatSessionMessageCache.isTokenCurrent(token, sessionId)) {
        return false
      }
      const totalRounds = groupMessagesIntoRounds(enriched.cache).length
      return chatSessionMessageCache.setIfCurrent(
        sessionId,
        {
          messages: [...enriched.cache],
          loadedFromEnd: enriched.loadedFromEnd,
          roundWindowStart: computeInitialRoundWindowStart(totalRounds),
          fetchHasMore: enriched.fetchHasMore,
          compactionAnchor: resolveCompactionAnchorForPrefetch(enriched.cache)
        },
        token
      )
    } catch {
      return false
    } finally {
      inflightSessionPrefetches.delete(sessionId)
    }
  })()

  inflightSessionPrefetches.set(sessionId, task)
  return task
}
