import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import {
  captureMobileSessionCacheToken,
  clearAllMobileSessionCaches,
  invalidateMobileSessionCache,
  invalidateMobileSessionMessageCache,
  invalidateOtherMobileSessionCaches,
  mobileSessionMessageCache,
  mobileSessionMetaCache,
  type MobileSessionCacheToken
} from '../mobile-session-cache'
import type { SessionMessage } from '../../hooks/useAgentSession.helpers'

interface PrefetchHandle {
  sessionId: string
  vaultId: string
  token: MobileSessionCacheToken
  snapshotMessages: SessionMessage[]
  valid: boolean
}

interface CacheModel {
  activeVaultId: string
  /** 仅记录当前仍有效且未失效的权威会话状态 */
  messageEntries: Map<string, { vaultId: string; messages: SessionMessage[] }>
  metaEntries: Map<string, { vaultId: string; assistantId: string | null; modelId: string | null }>
  inFlightPrefetches: PrefetchHandle[]
}

const VAULTS = ['vault-a', 'vault-b'] as const
const SESSIONS = ['s-1', 's-2', 's-3', 's-4', 's-5', 's-6', 's-7', 's-8', 's-9', 's-10'] as const

function makeMessage(id: string, content: string): SessionMessage {
  return {
    id,
    role: 'assistant',
    content,
    timestamp: new Date('2026-01-01T00:00:00.000Z')
  }
}

function invalidatePrefetches(model: CacheModel, sessionId?: string): void {
  for (const p of model.inFlightPrefetches) {
    if (!sessionId || p.sessionId === sessionId) {
      p.valid = false
    }
  }
}

class SetMessageCommand implements fc.Command<CacheModel, unknown> {
  constructor(
    readonly sessionId: string,
    readonly vaultId: string,
    readonly content: string
  ) {}
  check(): boolean {
    return true
  }
  run(model: CacheModel): void {
    const messages = [makeMessage('m-1', this.content)]
    mobileSessionMessageCache.set(this.sessionId, {
      vaultId: this.vaultId,
      messages,
      loadedFromEnd: 1,
      fetchHasMore: false,
      compactionAnchor: null,
      compactionAnchorResolved: true
    })
    model.messageEntries.set(this.sessionId, { vaultId: this.vaultId, messages })
    // 写入后同小窝可立即命中，跨小窝必须不命中
    const hit = mobileSessionMessageCache.get(this.vaultId, this.sessionId)
    expect(hit?.messages[0]?.content).toBe(this.content)
  }
  toString(): string {
    return `SetMessage(${this.sessionId}, ${this.vaultId}, ${this.content})`
  }
}

class StartPrefetchCommand implements fc.Command<CacheModel, unknown> {
  constructor(
    readonly sessionId: string,
    readonly vaultId: string,
    readonly staleContent: string
  ) {}
  check(): boolean {
    return true
  }
  run(model: CacheModel): void {
    const token = captureMobileSessionCacheToken(this.sessionId)
    model.inFlightPrefetches.push({
      sessionId: this.sessionId,
      vaultId: this.vaultId,
      token,
      snapshotMessages: [makeMessage('m-1', this.staleContent)],
      valid: true
    })
  }
  toString(): string {
    return `StartPrefetch(${this.sessionId}, ${this.vaultId})`
  }
}

class ResolvePrefetchCommand implements fc.Command<CacheModel, unknown> {
  constructor(readonly pickIndex: number) {}
  check(model: Readonly<CacheModel>): boolean {
    return model.inFlightPrefetches.length > 0
  }
  run(model: CacheModel): void {
    const idx = this.pickIndex % model.inFlightPrefetches.length
    const [req] = model.inFlightPrefetches.splice(idx, 1)
    if (!req) return
    const committed = mobileSessionMessageCache.setIfCurrent(
      req.sessionId,
      {
        vaultId: req.vaultId,
        messages: req.snapshotMessages,
        loadedFromEnd: req.snapshotMessages.length,
        fetchHasMore: false,
        compactionAnchor: null,
        compactionAnchorResolved: true
      },
      req.token
    )
    if (!req.valid) {
      // 核心不变量（P0 #2）：发生过失效或清空后，旧预取绝对不能写回覆盖缓存
      expect(committed).toBe(false)
    } else {
      expect(committed).toBe(true)
      model.messageEntries.set(req.sessionId, {
        vaultId: req.vaultId,
        messages: req.snapshotMessages
      })
    }
  }
  toString(): string {
    return `ResolvePrefetch(${this.pickIndex})`
  }
}

class EditMessageCommand implements fc.Command<CacheModel, unknown> {
  constructor(
    readonly sessionId: string,
    readonly vaultId: string,
    readonly newContent: string
  ) {}
  check(): boolean {
    return true
  }
  run(model: CacheModel): void {
    const patched = mobileSessionMessageCache.patchMessageContent(
      this.vaultId,
      this.sessionId,
      'm-1',
      this.newContent
    )
    const hit = mobileSessionMessageCache.get(this.vaultId, this.sessionId)
    if (patched) {
      expect(hit?.messages[0]?.content).toBe(this.newContent)
      model.messageEntries.set(this.sessionId, {
        vaultId: this.vaultId,
        messages: [makeMessage('m-1', this.newContent)]
      })
    }
  }
  toString(): string {
    return `EditMessage(${this.sessionId}, ${this.newContent})`
  }
}

class InvalidateMessageCommand implements fc.Command<CacheModel, unknown> {
  constructor(readonly sessionId: string) {}
  check(): boolean {
    return true
  }
  run(model: CacheModel): void {
    invalidateMobileSessionMessageCache(this.sessionId)
    model.messageEntries.delete(this.sessionId)
    invalidatePrefetches(model, this.sessionId)
    expect(mobileSessionMessageCache.has('vault-a', this.sessionId)).toBe(false)
    expect(mobileSessionMessageCache.has('vault-b', this.sessionId)).toBe(false)
  }
  toString(): string {
    return `InvalidateMessage(${this.sessionId})`
  }
}

class InvalidateOtherCommand implements fc.Command<CacheModel, unknown> {
  constructor(readonly keepSessionId: string | null) {}
  check(): boolean {
    return true
  }
  run(model: CacheModel): void {
    invalidateOtherMobileSessionCaches(this.keepSessionId)
    for (const key of Array.from(model.messageEntries.keys())) {
      if (key !== this.keepSessionId) model.messageEntries.delete(key)
    }
    for (const key of Array.from(model.metaEntries.keys())) {
      if (key !== this.keepSessionId) model.metaEntries.delete(key)
    }
    // clearExcept 递增 globalEpoch，所有在途旧令牌一律作废
    invalidatePrefetches(model)
    for (const sid of SESSIONS) {
      if (sid !== this.keepSessionId) {
        expect(mobileSessionMessageCache.has('vault-a', sid)).toBe(false)
        expect(mobileSessionMessageCache.has('vault-b', sid)).toBe(false)
      }
    }
  }
  toString(): string {
    return `InvalidateOther(${this.keepSessionId ?? 'null'})`
  }
}

class ClearAllCommand implements fc.Command<CacheModel, unknown> {
  check(): boolean {
    return true
  }
  run(model: CacheModel): void {
    clearAllMobileSessionCaches()
    model.messageEntries.clear()
    model.metaEntries.clear()
    invalidatePrefetches(model)
    for (const sid of SESSIONS) {
      expect(mobileSessionMessageCache.has('vault-a', sid)).toBe(false)
      expect(mobileSessionMessageCache.has('vault-b', sid)).toBe(false)
      expect(mobileSessionMetaCache.get('vault-a', sid)).toBeUndefined()
    }
  }
  toString(): string {
    return 'ClearAll()'
  }
}

class SetMetaCommand implements fc.Command<CacheModel, unknown> {
  constructor(
    readonly sessionId: string,
    readonly vaultId: string,
    readonly assistantId: string
  ) {}
  check(): boolean {
    return true
  }
  run(model: CacheModel): void {
    mobileSessionMetaCache.set({
      id: this.sessionId,
      vaultId: this.vaultId,
      assistantId: this.assistantId,
      modelId: 'model-base'
    })
    model.metaEntries.set(this.sessionId, {
      vaultId: this.vaultId,
      assistantId: this.assistantId,
      modelId: 'model-base'
    })
  }
  toString(): string {
    return `SetMeta(${this.sessionId}, ${this.vaultId}, ${this.assistantId})`
  }
}

class PatchMetaCommand implements fc.Command<CacheModel, unknown> {
  constructor(
    readonly sessionId: string,
    readonly vaultId: string,
    readonly modelId: string
  ) {}
  check(): boolean {
    return true
  }
  run(model: CacheModel): void {
    const existing = model.metaEntries.get(this.sessionId)
    const patched = mobileSessionMetaCache.patch(this.vaultId, this.sessionId, {
      modelId: this.modelId
    })
    if (existing && existing.vaultId === this.vaultId) {
      if (patched) {
        const current = mobileSessionMetaCache.get(this.vaultId, this.sessionId)
        expect(current?.assistantId).toBe(existing.assistantId)
        expect(current?.modelId).toBe(this.modelId)
      }
    } else {
      // 核心不变量（P0 #3）：未命中或跨小窝时 patch 绝不插入缺少 assistantId 的半残条目
      expect(patched).toBe(false)
      const after = mobileSessionMetaCache.get(this.vaultId, this.sessionId)
      expect(after).toBeUndefined()
    }
  }
  toString(): string {
    return `PatchMeta(${this.sessionId}, ${this.vaultId}, ${this.modelId})`
  }
}

class InvalidateFullSessionCommand implements fc.Command<CacheModel, unknown> {
  constructor(readonly sessionId: string) {}
  check(): boolean {
    return true
  }
  run(model: CacheModel): void {
    invalidateMobileSessionCache(this.sessionId)
    model.messageEntries.delete(this.sessionId)
    model.metaEntries.delete(this.sessionId)
    invalidatePrefetches(model, this.sessionId)
  }
  toString(): string {
    return `InvalidateFull(${this.sessionId})`
  }
}

describe('mobile-session-cache fast-check state machine', () => {
  it('upholds invalidation token, edit consistency, vault isolation, and meta patch invariants', () => {
    const sessionArb = fc.constantFrom(...SESSIONS)
    const vaultArb = fc.constantFrom(...VAULTS)
    const textArb = fc.string({ minLength: 1, maxLength: 24 })

    const commandArb = fc.commands(
      [
        fc.tuple(sessionArb, vaultArb, textArb).map(([s, v, c]) => new SetMessageCommand(s, v, c)),
        fc
          .tuple(sessionArb, vaultArb, textArb)
          .map(([s, v, c]) => new StartPrefetchCommand(s, v, c)),
        fc.nat({ max: 20 }).map((idx) => new ResolvePrefetchCommand(idx)),
        fc.tuple(sessionArb, vaultArb, textArb).map(([s, v, c]) => new EditMessageCommand(s, v, c)),
        sessionArb.map((s) => new InvalidateMessageCommand(s)),
        fc.option(sessionArb, { nil: null }).map((s) => new InvalidateOtherCommand(s)),
        fc.constant(new ClearAllCommand()),
        fc
          .tuple(sessionArb, vaultArb, fc.constantFrom('ast-1', 'ast-2'))
          .map(([s, v, a]) => new SetMetaCommand(s, v, a)),
        fc
          .tuple(sessionArb, vaultArb, fc.constantFrom('m-a', 'm-b'))
          .map(([s, v, m]) => new PatchMetaCommand(s, v, m)),
        sessionArb.map((s) => new InvalidateFullSessionCommand(s))
      ],
      { maxCommands: 45 }
    )

    fc.assert(
      fc.property(commandArb, (cmds) => {
        clearAllMobileSessionCaches()
        const model: CacheModel = {
          activeVaultId: 'vault-a',
          messageEntries: new Map(),
          metaEntries: new Map(),
          inFlightPrefetches: []
        }
        fc.modelRun(() => ({ model, real: {} }), cmds)
      }),
      { numRuns: 120 }
    )
  })
})
