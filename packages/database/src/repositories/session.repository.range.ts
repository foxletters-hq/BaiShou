import { and, asc, eq, gte, inArray, lte } from 'drizzle-orm'
import {
  sortAgentMessageParts,
  type AgentMessage,
  type AgentPart,
  type SessionColdShardMeta
} from '@baishou/shared'
import type { AppDatabase } from '../types'
import { agentMessagesTable } from '../schema/agent-messages'
import { agentPartsTable } from '../schema/agent-parts'

/** SQLite IN 子句安全分块大小，防止 5 万条消息会话触发 SQLITE_MAX_VARIABLE_NUMBER */
const SQLITE_IN_CHUNK_SIZE = 500

export interface SessionMessageOrderRangeOptions {
  /** 最小 orderIndex（含） */
  minOrderIndex?: number
  /** 最大 orderIndex（含） */
  maxOrderIndex?: number
}

interface ColdPrefixEpochTracker {
  globalEpoch: number
  bySession: Map<string, number>
  /** 当前 epoch 下记录过的最小被改动消息 orderIndex（用于判断流式尾部 replaceMessageParts 是否触及冷区） */
  minModifiedOrderBySession: Map<string, number>
  /** 当前 epoch 下已通过冷分片校验的冷区截断 maxOrderIndex */
  verifiedCutoffBySession: Map<string, number>
}

const coldPrefixEpochByClient = new WeakMap<object, ColdPrefixEpochTracker>()

function resolveDbIdentityKey(db: AppDatabase): object {
  const anyDb = db as unknown as {
    $client?: object
    session?: { client?: object }
  }
  return anyDb.$client ?? anyDb.session?.client ?? (db as unknown as object)
}

function getOrCreateEpochTracker(db: AppDatabase): ColdPrefixEpochTracker {
  const key = resolveDbIdentityKey(db)
  let tracker = coldPrefixEpochByClient.get(key)
  if (!tracker) {
    tracker = {
      globalEpoch: 0,
      bySession: new Map(),
      minModifiedOrderBySession: new Map(),
      verifiedCutoffBySession: new Map()
    }
    coldPrefixEpochByClient.set(key, tracker)
  }
  return tracker
}

/**
 * 当消息正文被编辑、删除、回滚或全量覆盖时递增冷分片校验代数，
 * 迫使下一次 flushSessionToDisk 走全量校验而不误用增量尾部快路径。
 */
export function bumpSessionColdPrefixEpoch(db: AppDatabase, sessionId?: string): void {
  const tracker = getOrCreateEpochTracker(db)
  if (sessionId) {
    tracker.bySession.set(sessionId, (tracker.bySession.get(sessionId) ?? 0) + 1)
    tracker.minModifiedOrderBySession.delete(sessionId)
    tracker.verifiedCutoffBySession.delete(sessionId)
    return
  }
  tracker.globalEpoch += 1
  tracker.minModifiedOrderBySession.clear()
  tracker.verifiedCutoffBySession.clear()
}

/**
 * 记录一次针对指定 orderIndex 的消息部分替换（例如流式回复热尾检查点写入）：
 * - 若已知冷区截断点且目标位于热尾（orderIndex > verifiedCutoff），不递增代数；
 * - 若尚未建立截断点，仅记录最小受影响 orderIndex，待 verifyColdShardsAgainstDb 比对判定。
 */
export function recordSessionMessageMutationOrderIndex(
  db: AppDatabase,
  sessionId: string,
  orderIndex?: number | null
): void {
  if (!sessionId) {
    bumpSessionColdPrefixEpoch(db)
    return
  }
  if (typeof orderIndex !== 'number' || !Number.isFinite(orderIndex)) {
    bumpSessionColdPrefixEpoch(db, sessionId)
    return
  }
  const tracker = getOrCreateEpochTracker(db)
  const verifiedCutoff = tracker.verifiedCutoffBySession.get(sessionId)
  if (verifiedCutoff !== undefined && orderIndex <= verifiedCutoff) {
    bumpSessionColdPrefixEpoch(db, sessionId)
    return
  }
  const prevMin = tracker.minModifiedOrderBySession.get(sessionId)
  if (prevMin === undefined || orderIndex < prevMin) {
    tracker.minModifiedOrderBySession.set(sessionId, orderIndex)
  }
}

export function getSessionColdPrefixEpoch(db: AppDatabase, sessionId: string): number {
  const tracker = getOrCreateEpochTracker(db)
  return tracker.globalEpoch + (tracker.bySession.get(sessionId) ?? 0)
}

export function compareOrderedMessages(
  a: { orderIndex: number; role: string; id: string },
  b: { orderIndex: number; role: string; id: string }
): number {
  if (a.orderIndex !== b.orderIndex) return a.orderIndex - b.orderIndex
  if (a.role === 'assistant' && b.role === 'user') return -1
  if (a.role === 'user' && b.role === 'assistant') return 1
  return 0
}

function buildOrderRangeWhere(sessionId: string, options?: SessionMessageOrderRangeOptions) {
  const clauses = [eq(agentMessagesTable.sessionId, sessionId)]
  if (options?.minOrderIndex != null && Number.isFinite(options.minOrderIndex)) {
    clauses.push(gte(agentMessagesTable.orderIndex, Math.floor(options.minOrderIndex)))
  }
  if (options?.maxOrderIndex != null && Number.isFinite(options.maxOrderIndex)) {
    clauses.push(lte(agentMessagesTable.orderIndex, Math.floor(options.maxOrderIndex)))
  }
  return clauses.length === 1 ? clauses[0]! : and(...clauses)
}

/**
 * 按 orderIndex 区间/下界精确读取会话消息（无 2000 条截断），并分块拉取、排序 parts。
 */
export async function getMessagesWithPartsByOrderRange(
  db: AppDatabase,
  sessionId: string,
  options?: SessionMessageOrderRangeOptions
) {
  const rawMessages = await db
    .select()
    .from(agentMessagesTable)
    .where(buildOrderRangeWhere(sessionId, options))
    .orderBy(asc(agentMessagesTable.orderIndex), asc(agentMessagesTable.createdAt))

  if (rawMessages.length === 0) return []

  rawMessages.sort(compareOrderedMessages)

  const messageIds = rawMessages.map((m) => m.id)
  const partsByMessageId = new Map<string, Array<typeof agentPartsTable.$inferSelect>>()

  for (let offset = 0; offset < messageIds.length; offset += SQLITE_IN_CHUNK_SIZE) {
    const chunkIds = messageIds.slice(offset, offset + SQLITE_IN_CHUNK_SIZE)
    const chunkParts = await db
      .select()
      .from(agentPartsTable)
      .where(inArray(agentPartsTable.messageId, chunkIds))
      .orderBy(asc(agentPartsTable.createdAt))

    for (const part of chunkParts) {
      const bucket = partsByMessageId.get(part.messageId)
      if (bucket) {
        bucket.push(part)
      } else {
        partsByMessageId.set(part.messageId, [part])
      }
    }
  }

  return rawMessages.map((msg) => {
    const bucket = partsByMessageId.get(msg.id)
    const orderedParts = bucket
      ? sortAgentMessageParts(
          bucket.map((p) => ({
            ...p,
            type: p.type as AgentPart['type']
          }))
        )
      : []
    return {
      ...msg,
      parts: orderedParts
    }
  })
}

/**
 * 按 orderIndex 区间/下界精确读取 AgentMessage 列表（无 2000 条截断）。
 */
export async function findAgentMessagesByOrderRange(
  db: AppDatabase,
  sessionId: string,
  options?: SessionMessageOrderRangeOptions
): Promise<AgentMessage[]> {
  const rows = await db
    .select()
    .from(agentMessagesTable)
    .where(buildOrderRangeWhere(sessionId, options))
    .orderBy(asc(agentMessagesTable.orderIndex), asc(agentMessagesTable.createdAt))

  rows.sort(compareOrderedMessages)

  return rows.map((row) => ({
    ...row,
    role: row.role as AgentMessage['role'],
    askId: row.askId ?? undefined,
    providerId: row.providerId ?? undefined,
    modelId: row.modelId ?? undefined,
    inputTokens: row.inputTokens ?? undefined,
    outputTokens: row.outputTokens ?? undefined,
    cacheReadInputTokens: row.cacheReadInputTokens ?? undefined,
    cacheWriteInputTokens: row.cacheWriteInputTokens ?? undefined,
    costMicros: row.costMicros ?? undefined,
    createdAt: row.createdAt
  }))
}

/**
 * 轻量校验已封存冷分片与 SQLite 冷区前缀消息头是否 100% 对齐（不加载 agent_parts 大 JSON）。
 */
export async function verifyColdShardsAgainstDb(
  db: AppDatabase,
  sessionId: string,
  shards: readonly SessionColdShardMeta[]
): Promise<boolean> {
  if (shards.length === 0) return true
  const sortedShards = [...shards].sort((a, b) => a.part - b.part)
  const lastShard = sortedShards[sortedShards.length - 1]!
  const expectedTotal = sortedShards.reduce((sum, s) => sum + s.messageCount, 0)

  const tracker = getOrCreateEpochTracker(db)
  const minModified = tracker.minModifiedOrderBySession.get(sessionId)
  if (minModified !== undefined && minModified <= lastShard.maxOrderIndex) {
    bumpSessionColdPrefixEpoch(db, sessionId)
    return false
  }

  const headers = await db
    .select({
      id: agentMessagesTable.id,
      orderIndex: agentMessagesTable.orderIndex,
      role: agentMessagesTable.role
    })
    .from(agentMessagesTable)
    .where(
      and(
        eq(agentMessagesTable.sessionId, sessionId),
        lte(agentMessagesTable.orderIndex, lastShard.maxOrderIndex)
      )
    )
    .orderBy(asc(agentMessagesTable.orderIndex), asc(agentMessagesTable.createdAt))

  if (headers.length !== expectedTotal) {
    return false
  }

  headers.sort(compareOrderedMessages)

  let cursor = 0
  for (let i = 0; i < sortedShards.length; i++) {
    const shard = sortedShards[i]!
    if (shard.part !== i + 1 || shard.messageCount <= 0) {
      return false
    }
    const slice = headers.slice(cursor, cursor + shard.messageCount)
    if (slice.length !== shard.messageCount) {
      return false
    }
    const first = slice[0]!
    const last = slice[slice.length - 1]!
    if (first.orderIndex !== shard.minOrderIndex || last.orderIndex !== shard.maxOrderIndex) {
      return false
    }
    if (shard.firstMessageId && first.id !== shard.firstMessageId) {
      return false
    }
    if (shard.lastMessageId && last.id !== shard.lastMessageId) {
      return false
    }
    cursor += shard.messageCount
  }

  if (cursor !== headers.length) {
    return false
  }
  tracker.verifiedCutoffBySession.set(sessionId, lastShard.maxOrderIndex)
  return true
}
