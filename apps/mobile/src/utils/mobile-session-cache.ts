import { LruCache } from '@baishou/shared/cache'
import type { MobileCompactionAnchor, SessionMessage } from '../hooks/useAgentSession.helpers'
import { CHAT_MESSAGE_FETCH_LIMIT } from './chat-round-pagination'

export interface MobileSessionMessageCacheEntry {
  vaultId: string
  messages: SessionMessage[]
  loadedFromEnd: number
  fetchHasMore: boolean
  compactionAnchor: MobileCompactionAnchor | null
  compactionAnchorResolved: boolean
}

export interface MobileSessionMeta {
  id: string
  vaultId: string
  assistantId?: string | null
  providerId?: string | null
  modelId?: string | null
  totalInputTokens?: number | null
  totalOutputTokens?: number | null
  totalCacheReadInputTokens?: number | null
  totalCacheWriteInputTokens?: number | null
  totalCostMicros?: number | null
}

/** 失效代际令牌：用于拦截在途预取或已失效快照回写覆盖更新数据 */
export interface MobileSessionCacheToken {
  sessionId: string
  globalEpoch: number
  sessionVersion: number
}

export type MessageTextPatchResult<T extends { content: string; parts?: SessionMessage['parts'] }> =
  | { kind: 'patched'; message: T }
  | { kind: 'complex' }

function isReasoningTextPart(data: unknown): boolean {
  if (!data) return false
  if (typeof data === 'string') {
    try {
      const parsed = JSON.parse(data) as Record<string, unknown>
      return Boolean(parsed?.isReasoning)
    } catch {
      return false
    }
  }
  return Boolean(typeof data === 'object' && (data as Record<string, unknown>).isReasoning)
}

function normalizePatchedTextPartData(data: unknown, newContent: string): Record<string, unknown> {
  let obj: Record<string, unknown> = {}
  if (typeof data === 'string') {
    try {
      const parsed = JSON.parse(data)
      if (parsed && typeof parsed === 'object') {
        obj = { ...(parsed as Record<string, unknown>) }
      }
    } catch {
      obj = {}
    }
  } else if (data && typeof data === 'object') {
    obj = { ...(data as Record<string, unknown>) }
  }
  delete obj.displayText
  obj.text = newContent
  return obj
}

/**
 * 对齐 DB `updateMessageTextPartDb` 语义原地同步消息文本与 `parts`：
 * - 无 `parts`：原地更新 `content`；
 * - 仅含单个非 reasoning `text` part：同步更新 `content` 与该 `text` part（置 `text` 并清除旧 `displayText`）；
 * - 含多段 `text` part、含 `isReasoning` 或仅有非 text part：返回 `'complex'`，交由调用方保守失效并重查 DB。
 */
export function patchSessionMessageTextInPlace<
  T extends { content: string; parts?: SessionMessage['parts'] }
>(msg: T, newContent: string): MessageTextPatchResult<T> {
  const parts = msg.parts
  if (!parts || parts.length === 0) {
    return { kind: 'patched', message: { ...msg, content: newContent } }
  }

  let textPartIndex = -1
  let textPartCount = 0
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i]
    if (!part || part.type !== 'text') continue
    if (isReasoningTextPart(part.data)) {
      return { kind: 'complex' }
    }
    textPartCount += 1
    if (textPartCount > 1) {
      return { kind: 'complex' }
    }
    textPartIndex = i
  }

  if (textPartCount === 0) {
    return { kind: 'complex' }
  }

  const nextParts = parts.map((part, idx) => {
    if (idx !== textPartIndex) return part
    return {
      ...part,
      data: normalizePatchedTextPartData(part.data, newContent)
    }
  })

  return {
    kind: 'patched',
    message: {
      ...msg,
      content: newContent,
      parts: nextParts
    }
  }
}

const MESSAGE_CACHE_LIMIT = 8
const META_CACHE_LIMIT = 64
const SESSION_VERSION_LIMIT = 512

class MobileSessionMessageLruCache {
  private readonly lru = new LruCache<string, MobileSessionMessageCacheEntry>(MESSAGE_CACHE_LIMIT)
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
      // 版本表发生淘汰时递增全局代际，确保被淘汰会话的旧令牌绝不会误判有效
      this.globalEpoch += 1
    }
  }

  captureToken(sessionId: string): MobileSessionCacheToken {
    return {
      sessionId,
      globalEpoch: this.globalEpoch,
      sessionVersion: this.sessionVersions.peek(sessionId) ?? 0
    }
  }

  isTokenCurrent(token: MobileSessionCacheToken | null | undefined, sessionId?: string): boolean {
    if (!token || !token.sessionId) return false
    if (sessionId !== undefined && token.sessionId !== sessionId) return false
    return (
      token.globalEpoch === this.globalEpoch &&
      (this.sessionVersions.peek(token.sessionId) ?? 0) === token.sessionVersion
    )
  }

  has(vaultId: string, sessionId: string): boolean {
    if (!vaultId || !sessionId) return false
    const entry = this.lru.peek(sessionId)
    return Boolean(entry && entry.vaultId === vaultId)
  }

  get(vaultId: string, sessionId: string): MobileSessionMessageCacheEntry | undefined {
    const entry = this.lru.peek(sessionId)
    if (!entry) return undefined
    if (entry.vaultId !== vaultId) {
      this.lru.delete(sessionId)
      return undefined
    }
    return this.lru.get(sessionId)
  }

  set(sessionId: string, entry: MobileSessionMessageCacheEntry): void {
    if (!sessionId || !entry.vaultId) return
    const trimmedMessages =
      entry.messages.length > CHAT_MESSAGE_FETCH_LIMIT
        ? entry.messages.slice(-CHAT_MESSAGE_FETCH_LIMIT)
        : entry.messages.slice()
    const trimmedCount = entry.messages.length - trimmedMessages.length
    const normalized: MobileSessionMessageCacheEntry = {
      vaultId: entry.vaultId,
      messages: trimmedMessages,
      loadedFromEnd: trimmedMessages.length,
      fetchHasMore: entry.fetchHasMore || trimmedCount > 0,
      compactionAnchor: entry.compactionAnchor,
      compactionAnchorResolved: entry.compactionAnchorResolved
    }
    this.lru.set(sessionId, normalized)
  }

  setIfCurrent(
    sessionId: string,
    entry: MobileSessionMessageCacheEntry,
    token: MobileSessionCacheToken | null | undefined
  ): boolean {
    if (!this.isTokenCurrent(token, sessionId)) return false
    this.set(sessionId, entry)
    return true
  }

  patchMessageContent(
    vaultId: string,
    sessionId: string,
    messageId: string,
    newContent: string
  ): boolean {
    if (!vaultId || !sessionId || !messageId) return false
    const entry = this.lru.peek(sessionId)
    if (!entry || entry.vaultId !== vaultId) return false
    let updated = false
    let needsInvalidate = false
    const nextMessages = entry.messages.map((msg) => {
      if (msg.id !== messageId) return msg
      const patched = patchSessionMessageTextInPlace(msg, newContent)
      if (patched.kind === 'complex') {
        needsInvalidate = true
        return msg
      }
      updated = true
      return patched.message
    })
    if (needsInvalidate) {
      this.delete(sessionId)
      return false
    }
    if (!updated) return false
    entry.messages = nextMessages
    return true
  }

  updateCompactionAnchor(
    vaultId: string,
    sessionId: string,
    anchor: MobileCompactionAnchor | null,
    token?: MobileSessionCacheToken | null
  ): void {
    if (token !== undefined && !this.isTokenCurrent(token, sessionId)) return
    const entry = this.lru.peek(sessionId)
    if (!entry || entry.vaultId !== vaultId) return
    entry.compactionAnchor = anchor
    entry.compactionAnchorResolved = true
  }

  delete(sessionId: string): void {
    if (!sessionId) return
    this.bumpSessionVersion(sessionId)
    this.lru.delete(sessionId)
  }

  /** 清空除保留会话外的所有消息缓存，同时递增全局失效代际以阻断非当前会话在途预取 */
  clearExcept(keepSessionId: string | null | undefined): void {
    this.bumpGlobalEpoch()
    if (!keepSessionId) {
      this.lru.clear()
      return
    }
    const kept = this.lru.peek(keepSessionId)
    this.lru.clear()
    if (kept) {
      this.lru.set(keepSessionId, kept)
    }
  }

  clear(): void {
    this.bumpGlobalEpoch()
    this.lru.clear()
  }
}

class MobileSessionMetaLruCache {
  private readonly lru = new LruCache<string, MobileSessionMeta>(META_CACHE_LIMIT)

  get(vaultId: string, sessionId: string): MobileSessionMeta | undefined {
    const entry = this.lru.peek(sessionId)
    if (!entry) return undefined
    if (entry.vaultId !== vaultId) {
      this.lru.delete(sessionId)
      return undefined
    }
    return this.lru.get(sessionId)
  }

  set(meta: MobileSessionMeta): void {
    if (!meta.id || !meta.vaultId) return
    this.lru.set(meta.id, meta)
  }

  primeMany(
    vaultId: string,
    rows: ReadonlyArray<{
      id: string
      assistantId?: string | null
      providerId?: string | null
      modelId?: string | null
      totalInputTokens?: number | null
      totalOutputTokens?: number | null
      totalCacheReadInputTokens?: number | null
      totalCacheWriteInputTokens?: number | null
      totalCostMicros?: number | null
    }>
  ): void {
    if (!vaultId || rows.length === 0) return
    // 逆序插入，确保列表最靠前的最近会话留在 LRU 最新位置
    for (let i = Math.min(rows.length, META_CACHE_LIMIT) - 1; i >= 0; i -= 1) {
      const row = rows[i]
      if (!row?.id) continue
      this.set({
        id: row.id,
        vaultId,
        assistantId: row.assistantId ?? null,
        providerId: row.providerId ?? null,
        modelId: row.modelId ?? null,
        totalInputTokens: row.totalInputTokens ?? null,
        totalOutputTokens: row.totalOutputTokens ?? null,
        totalCacheReadInputTokens: row.totalCacheReadInputTokens ?? null,
        totalCacheWriteInputTokens: row.totalCacheWriteInputTokens ?? null,
        totalCostMicros: row.totalCostMicros ?? null
      })
    }
  }

  /**
   * 仅更新已存在且同小窝的元信息条目；未命中时绝不写入缺字段半残条目（防止 assistantId 丢失导致误判）
   */
  patch(
    vaultId: string,
    sessionId: string,
    partial: Partial<Omit<MobileSessionMeta, 'id' | 'vaultId'>>
  ): boolean {
    if (!vaultId || !sessionId) return false
    const prev = this.lru.peek(sessionId)
    if (!prev || prev.vaultId !== vaultId) {
      return false
    }
    this.set({ ...prev, ...partial })
    return true
  }

  delete(sessionId: string): void {
    if (!sessionId) return
    this.lru.delete(sessionId)
  }

  clearExcept(keepSessionId: string | null | undefined): void {
    if (!keepSessionId) {
      this.lru.clear()
      return
    }
    const kept = this.lru.peek(keepSessionId)
    this.lru.clear()
    if (kept) {
      this.lru.set(keepSessionId, kept)
    }
  }

  clear(): void {
    this.lru.clear()
  }
}

export const mobileSessionMessageCache = new MobileSessionMessageLruCache()
export const mobileSessionMetaCache = new MobileSessionMetaLruCache()

export function captureMobileSessionCacheToken(sessionId: string): MobileSessionCacheToken {
  return mobileSessionMessageCache.captureToken(sessionId)
}

export function isMobileSessionCacheTokenCurrent(
  token: MobileSessionCacheToken | null | undefined,
  sessionId?: string
): boolean {
  return mobileSessionMessageCache.isTokenCurrent(token, sessionId)
}

export function invalidateMobileSessionCache(sessionId: string | null | undefined): void {
  if (!sessionId) return
  mobileSessionMessageCache.delete(sessionId)
  mobileSessionMetaCache.delete(sessionId)
}

export function invalidateMobileSessionMessageCache(sessionId: string | null | undefined): void {
  if (!sessionId) return
  mobileSessionMessageCache.delete(sessionId)
}

export function invalidateOtherMobileSessionCaches(
  keepSessionId: string | null | undefined
): MobileSessionCacheToken | null {
  mobileSessionMessageCache.clearExcept(keepSessionId)
  mobileSessionMetaCache.clearExcept(keepSessionId)
  return keepSessionId ? mobileSessionMessageCache.captureToken(keepSessionId) : null
}

export function clearAllMobileSessionMessageCaches(): void {
  mobileSessionMessageCache.clear()
}

export function clearAllMobileSessionMetaCaches(): void {
  mobileSessionMetaCache.clear()
}

export function clearAllMobileSessionCaches(): void {
  mobileSessionMessageCache.clear()
  mobileSessionMetaCache.clear()
}
