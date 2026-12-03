import { sql } from 'drizzle-orm'
import {
  DEFAULT_LATTE_ASSISTANT_ID,
  SYSTEM_LATTE_ASSISTANT_ID,
  deriveLegacyVaultId,
  isVaultId,
  normalizeSessionColdShards,
  resolveAggregateSnapshots,
  type PortableCompressionSnapshot,
  type SessionColdShardMeta
} from '@baishou/shared'
import { resolveSqlExecutorRawClient } from '../sql-executor.factory'
import type { AppDatabase } from '../types'
import {
  buildAgentPartsFtsUpsertStatements,
  hasAgentMessagesFtsTable,
  type AgentPartFtsInput
} from '../utils/agent-messages-fts.util'
import { verifyColdShardsAgainstDb } from './session.repository.range'

export interface AggregateRawSqlStmt {
  sql: string
  args?: unknown[]
}

export const AGGREGATE_MSG_MAX_ROWS_PER_BATCH = 200
export const AGGREGATE_PART_MAX_ROWS_PER_BATCH = 200
/** 单条 agent_parts 批量 INSERT 累计 data 字符上限（约 1.5MB），避免内联 Base64 大图撑爆 JNI/SQLite */
export const AGGREGATE_PART_MAX_CHARS_PER_BATCH = 1_500_000

const coldShardSigByClient = new WeakMap<object, Map<string, string>>()

function getColdShardSigMap(db: AppDatabase): Map<string, string> | null {
  const key = resolveSqlExecutorRawClient(db)
  if (!key) return null
  let map = coldShardSigByClient.get(key)
  if (!map) {
    map = new Map()
    coldShardSigByClient.set(key, map)
  }
  return map
}

function buildColdShardsSignature(shards: readonly SessionColdShardMeta[]): string {
  return [...shards]
    .sort((a, b) => a.part - b.part)
    .map(
      (s) =>
        `${s.part}:${s.minOrderIndex}:${s.maxOrderIndex}:${s.messageCount}:${s.firstMessageId ?? ''}:${s.lastMessageId ?? ''}:${s.md5 ?? ''}`
    )
    .join('|')
}

export function resolveSessionAssistantId(session: {
  assistantId?: string | null
  assistant_id?: string | null
}): string {
  const raw = String(session.assistantId ?? session.assistant_id ?? '').trim()
  if (!raw || raw === DEFAULT_LATTE_ASSISTANT_ID) return SYSTEM_LATTE_ASSISTANT_ID
  return raw
}

export function resolveSessionVaultId(session: {
  vaultId?: string | null
  vaultName?: string | null
  vault_id?: string | null
  vault_name?: string | null
}): string {
  const rawId = String(session.vaultId ?? session.vault_id ?? '').trim()
  const vaultName = String(session.vaultName ?? session.vault_name ?? '').trim()

  if (rawId && isVaultId(rawId)) {
    return rawId
  }
  if (!vaultName || vaultName === 'default') {
    return deriveLegacyVaultId('Personal')
  }
  return deriveLegacyVaultId(vaultName)
}

function toSafeDate(ts: unknown): Date {
  if (ts instanceof Date) return Number.isNaN(ts.getTime()) ? new Date() : ts
  const n = Number(ts)
  if (!Number.isNaN(n)) {
    return new Date(n < 1e12 ? n * 1000 : n)
  }
  const d = new Date(String(ts ?? ''))
  return Number.isNaN(d.getTime()) ? new Date() : d
}

function toUnixSec(ts: unknown): number {
  return Math.floor(toSafeDate(ts).getTime() / 1000)
}

function resolveMessageField<T>(
  message: Record<string, unknown>,
  camel: string,
  snake: string
): T | null {
  const value = message[camel] ?? message[snake]
  return value === undefined ? null : (value as T)
}

function buildMessageInsertArgs(message: Record<string, unknown>): unknown[] {
  return [
    message.id,
    message.sessionId ?? message.session_id,
    message.role,
    (message.isSummary ?? message.is_summary) ? 1 : 0,
    message.orderIndex ?? message.order_index,
    resolveMessageField<number>(message, 'inputTokens', 'input_tokens'),
    resolveMessageField<number>(message, 'outputTokens', 'output_tokens'),
    resolveMessageField<number>(message, 'cacheReadInputTokens', 'cache_read_input_tokens'),
    resolveMessageField<number>(message, 'cacheWriteInputTokens', 'cache_write_input_tokens'),
    resolveMessageField<number>(message, 'costMicros', 'cost_micros'),
    resolveMessageField<string>(message, 'providerId', 'provider_id'),
    resolveMessageField<string>(message, 'modelId', 'model_id'),
    resolveMessageField<string>(message, 'askId', 'ask_id'),
    toUnixSec(message.createdAt ?? message.created_at)
  ]
}

function extractPartTextLength(rawData: unknown): number {
  if (!rawData) return 0
  if (typeof rawData === 'string') {
    try {
      const parsed = JSON.parse(rawData) as { text?: unknown } | null
      return typeof parsed?.text === 'string' ? parsed.text.length : 0
    } catch {
      return 0
    }
  }
  if (typeof rawData === 'object') {
    const text = (rawData as { text?: unknown }).text
    return typeof text === 'string' ? text.length : 0
  }
  return 0
}

/**
 * 校验本地 SQLite 是否已拥有完全一致的冷分片区间：
 * 1) 校验冷分片头（messageCount / minOrderIndex / maxOrderIndex / firstMessageId / lastMessageId）；
 * 2) 若本次聚合包含冷区消息，同时核对冷区 part 数量与正文字符总长（拦截跨重启的原地文本修改）；
 * 3) 若连接内记录过旧冷分片 md5 且本次 md5 发生变更，立即回退全量覆盖。
 * 通过后返回 `lastColdMaxOrderIndex`，仅增量重写热尾区 `order_index > lastColdMaxOrderIndex`。
 */
async function resolvePreservedColdCutoffOrderIndex(
  db: AppDatabase,
  sessionId: string,
  coldShards: readonly SessionColdShardMeta[],
  messages: readonly Record<string, unknown>[]
): Promise<{ cutoffOrderIndex: number; signature: string } | null> {
  if (coldShards.length === 0) return null
  if (typeof (db as { select?: unknown }).select !== 'function') return null
  if (typeof (db as { all?: unknown }).all !== 'function') return null

  const sortedShards = [...coldShards].sort((a, b) => a.part - b.part)
  const lastColdMaxOrderIndex = sortedShards[sortedShards.length - 1]!.maxOrderIndex
  const signature = buildColdShardsSignature(sortedShards)

  // 若进程内记录过同一分片序号的不同 md5，说明冷区发生了编辑/重封，必须全量重写
  const sigMap = getColdShardSigMap(db)
  const prevSig = sigMap?.get(sessionId)
  if (prevSig && prevSig !== signature) {
    const prevParts = new Map(
      prevSig.split('|').map((item) => {
        const parts = item.split(':')
        return [parts[0]!, item]
      })
    )
    for (const shard of sortedShards) {
      const key = String(shard.part)
      const prevEntry = prevParts.get(key)
      const nextEntry = `${shard.part}:${shard.minOrderIndex}:${shard.maxOrderIndex}:${shard.messageCount}:${shard.firstMessageId ?? ''}:${shard.lastMessageId ?? ''}:${shard.md5 ?? ''}`
      if (prevEntry && prevEntry !== nextEntry) {
        return null
      }
    }
  }

  const headersMatch = await verifyColdShardsAgainstDb(db, sessionId, sortedShards)
  if (!headersMatch) return null

  const coldMessages = messages.filter((m) => {
    const order = Number(m.orderIndex ?? m.order_index ?? -1)
    return Number.isFinite(order) && order <= lastColdMaxOrderIndex
  })
  if (coldMessages.length > 0) {
    let expectedPartCount = 0
    let expectedTextChars = 0
    for (const m of coldMessages) {
      const parts = Array.isArray(m.parts)
        ? (m.parts as Array<{ type?: string; data?: unknown }>)
        : []
      expectedPartCount += parts.length
      for (const p of parts) {
        if (p.type === 'text') {
          expectedTextChars += extractPartTextLength(p.data)
        }
      }
    }
    const dbStats = (await db.all(sql`
      SELECT
        COUNT(*) AS partCount,
        COALESCE(SUM(CASE WHEN p.type = 'text' THEN LENGTH(COALESCE(json_extract(p.data, '$.text'), '')) ELSE 0 END), 0) AS textChars
      FROM agent_parts p
      INNER JOIN agent_messages m ON m.id = p.message_id
      WHERE m.session_id = ${sessionId}
        AND m.order_index <= ${lastColdMaxOrderIndex}
    `)) as Array<{ partCount?: number; textChars?: number }>

    const actualPartCount = Number(dbStats[0]?.partCount ?? -1)
    const actualTextChars = Number(dbStats[0]?.textChars ?? -1)
    if (actualPartCount !== expectedPartCount || actualTextChars !== expectedTextChars) {
      return null
    }
  }

  return { cutoffOrderIndex: lastColdMaxOrderIndex, signature }
}

function buildSessionUpsertStatement(
  session: Record<string, unknown>,
  preserveCreatedAt: boolean
): AggregateRawSqlStmt {
  const sessionId = String(session.id)
  const sessionRowArgs = [
    sessionId,
    session.title ?? null,
    resolveSessionVaultId(session as Parameters<typeof resolveSessionVaultId>[0]),
    resolveSessionAssistantId(session as Parameters<typeof resolveSessionAssistantId>[0]),
    (session.isPinned ?? session.is_pinned) ? 1 : 0,
    session.systemPrompt ?? session.system_prompt ?? null,
    '',
    session.providerId ?? session.provider_id ?? null,
    session.modelId ?? session.model_id ?? null,
    session.totalInputTokens ?? session.total_input_tokens ?? 0,
    session.totalOutputTokens ?? session.total_output_tokens ?? 0,
    session.totalCacheReadInputTokens ?? session.total_cache_read_input_tokens ?? 0,
    session.totalCacheWriteInputTokens ?? session.total_cache_write_input_tokens ?? 0,
    session.totalCostMicros ?? session.total_cost_micros ?? 0,
    toUnixSec(session.createdAt ?? session.created_at),
    toUnixSec(session.updatedAt ?? session.updated_at)
  ]

  return {
    sql: `INSERT INTO agent_sessions
            (id, title, vault_id, assistant_id, is_pinned, system_prompt,
             mounted_notebook_ids, provider_id, model_id, total_input_tokens, total_output_tokens,
             total_cache_read_input_tokens, total_cache_write_input_tokens,
             total_cost_micros, created_at, updated_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT(id) DO UPDATE SET
              title = excluded.title,
              vault_id = excluded.vault_id,
              assistant_id = excluded.assistant_id,
              is_pinned = excluded.is_pinned,
              system_prompt = excluded.system_prompt,
              mounted_notebook_ids = excluded.mounted_notebook_ids,
              provider_id = excluded.provider_id,
              model_id = excluded.model_id,
              total_input_tokens = excluded.total_input_tokens,
              total_output_tokens = excluded.total_output_tokens,
              total_cache_read_input_tokens = excluded.total_cache_read_input_tokens,
              total_cache_write_input_tokens = excluded.total_cache_write_input_tokens,
              total_cost_micros = excluded.total_cost_micros,
              ${preserveCreatedAt ? '' : 'created_at = excluded.created_at,'}
              updated_at = excluded.updated_at`,
    args: sessionRowArgs
  }
}

function* iterFtsPartInputs(
  messages: readonly Record<string, unknown>[]
): Generator<AgentPartFtsInput> {
  for (const m of messages) {
    const parts = Array.isArray(m.parts) ? (m.parts as Record<string, unknown>[]) : []
    for (const p of parts) {
      yield {
        id: String(p.id),
        type: String(p.type),
        data: p.data
      }
    }
  }
}

function appendMessageAndPartStatements(
  stmts: AggregateRawSqlStmt[],
  hasFts: boolean,
  sessionId: string,
  messagesToInsert: readonly Record<string, unknown>[]
): void {
  if (messagesToInsert.length === 0) return

  // 1) 所有 agent_messages 必须先于 agent_parts 插入，保证外键有效
  for (let i = 0; i < messagesToInsert.length; i += AGGREGATE_MSG_MAX_ROWS_PER_BATCH) {
    const slice = messagesToInsert.slice(i, i + AGGREGATE_MSG_MAX_ROWS_PER_BATCH)
    const placeholders = slice.map(() => '(?,?,?,?,?,?,?,?,?,?,?,?,?,?)').join(',')
    const args: unknown[] = []
    for (const m of slice) {
      args.push(...buildMessageInsertArgs(m))
    }
    stmts.push({
      sql: `INSERT OR IGNORE INTO agent_messages
                (id, session_id, role, is_summary, order_index,
                 input_tokens, output_tokens, cache_read_input_tokens, cache_write_input_tokens,
                 cost_micros, provider_id, model_id, ask_id, created_at)
                VALUES ${placeholders}`,
      args
    })
  }

  // 2) 流式按条数 + 估算字节双上限切批写入 agent_parts（不攒全量 allParts 数组；单条超大 part 独立成句）
  let partBatchRows = 0
  let partBatchChars = 0
  let partBatchArgs: unknown[] = []
  const flushPartBatch = () => {
    if (partBatchRows === 0) return
    const placeholders = Array.from({ length: partBatchRows }, () => '(?,?,?,?,?,?)').join(',')
    stmts.push({
      sql: `INSERT OR IGNORE INTO agent_parts
                (id, message_id, session_id, type, data, created_at)
                VALUES ${placeholders}`,
      args: partBatchArgs
    })
    partBatchRows = 0
    partBatchChars = 0
    partBatchArgs = []
  }

  for (const m of messagesToInsert) {
    const parts = Array.isArray(m.parts) ? (m.parts as Record<string, unknown>[]) : []
    for (const p of parts) {
      const dataStr = typeof p.data === 'string' ? p.data : JSON.stringify(p.data ?? null)
      const partLen = dataStr.length
      if (
        partBatchRows > 0 &&
        (partBatchRows >= AGGREGATE_PART_MAX_ROWS_PER_BATCH ||
          partBatchChars + partLen > AGGREGATE_PART_MAX_CHARS_PER_BATCH)
      ) {
        flushPartBatch()
      }

      partBatchArgs.push(
        String(p.id),
        p.messageId ?? p.message_id ?? m.id,
        p.sessionId ?? p.session_id ?? sessionId,
        String(p.type),
        dataStr,
        toUnixSec(p.createdAt ?? p.created_at)
      )
      partBatchRows += 1
      partBatchChars += partLen

      if (
        partBatchRows >= AGGREGATE_PART_MAX_ROWS_PER_BATCH ||
        partBatchChars >= AGGREGATE_PART_MAX_CHARS_PER_BATCH
      ) {
        flushPartBatch()
      }
    }
  }
  flushPartBatch()

  // 3) 流式生成按条数 + 字符上限受控的 FTS5 写入语句（避免一次性把全会话分词正文攒进数组）
  if (hasFts) {
    stmts.push(...buildAgentPartsFtsUpsertStatements(iterFtsPartInputs(messagesToInsert)))
  }
}

function appendCompressionSnapshotStatements(
  stmts: AggregateRawSqlStmt[],
  sessionId: string,
  snapshots: readonly PortableCompressionSnapshot[]
): void {
  stmts.push({
    sql: 'DELETE FROM compression_snapshots WHERE session_id = ?',
    args: [sessionId]
  })
  const SNAP_BATCH = 80
  for (let i = 0; i < snapshots.length; i += SNAP_BATCH) {
    const slice = snapshots.slice(i, i + SNAP_BATCH)
    const placeholders = slice.map(() => '(?,?,?,?,?,?,?)').join(',')
    const args = slice.flatMap((snap) => [
      sessionId,
      snap.summaryText,
      snap.coveredUpToMessageId,
      snap.tailStartMessageId,
      snap.messageCount,
      snap.tokenCount,
      toUnixSec(snap.createdAt)
    ])
    stmts.push({
      sql: `INSERT INTO compression_snapshots
              (session_id, summary_text, covered_up_to_message_id, tail_start_message_id,
               message_count, token_count, created_at)
              VALUES ${placeholders}`,
      args
    })
  }
}

/** 流式分批入库第 1 步：清理旧消息/parts/快照并写入会话头 */
export function buildBeginStreamingAggregateStatements(
  session: Record<string, unknown>,
  options?: { preserveCreatedAt?: boolean }
): AggregateRawSqlStmt[] {
  const sessionId = String(session.id)
  return [
    { sql: 'DELETE FROM agent_parts WHERE session_id = ?', args: [sessionId] },
    { sql: 'DELETE FROM agent_messages WHERE session_id = ?', args: [sessionId] },
    { sql: 'DELETE FROM compression_snapshots WHERE session_id = ?', args: [sessionId] },
    buildSessionUpsertStatement(session, Boolean(options?.preserveCreatedAt))
  ]
}

/** 流式分批入库第 2 步：追加插入一批消息及其 parts 与 FTS5 索引 */
export async function buildAppendStreamingMessagesStatements(
  db: AppDatabase,
  sessionId: string,
  messages: readonly Record<string, unknown>[]
): Promise<AggregateRawSqlStmt[]> {
  if (messages.length === 0) return []
  const hasFts = await hasAgentMessagesFtsTable(db)
  const stmts: AggregateRawSqlStmt[] = []
  appendMessageAndPartStatements(stmts, hasFts, sessionId, messages)
  return stmts
}

/** 流式分批入库第 3 步：重建压缩快照 */
export function buildFinishStreamingSnapshotsStatements(
  sessionId: string,
  snapshots: readonly PortableCompressionSnapshot[]
): AggregateRawSqlStmt[] {
  const stmts: AggregateRawSqlStmt[] = []
  appendCompressionSnapshotStatements(stmts, sessionId, snapshots)
  return stmts
}

/** 构造会话聚合落库语句：支持冷区免重写（仅增量重写热尾区）与 v3 应用层 CJK FTS5 同步 */
export async function buildUpsertAggregateStatements(
  db: AppDatabase,
  aggregate: Record<string, unknown>
): Promise<{ stmts: AggregateRawSqlStmt[]; onCommitted?: () => void }> {
  const session = aggregate.session as Record<string, unknown>
  const sessionId = String(session.id)
  const rawMessages = Array.isArray(aggregate.messages)
    ? (aggregate.messages as Record<string, unknown>[])
    : []
  const snapshots = resolveAggregateSnapshots(
    aggregate as Parameters<typeof resolveAggregateSnapshots>[0]
  )
  const stmts: AggregateRawSqlStmt[] = []
  const missingColdShards = normalizeSessionColdShards(aggregate.missingColdShards)
  const coldShards = normalizeSessionColdShards(aggregate.coldShards)
  const hasFts = await hasAgentMessagesFtsTable(db)

  let preservedCold: { cutoffOrderIndex: number; signature: string } | null = null
  if (missingColdShards.length === 0 && coldShards.length > 0) {
    try {
      preservedCold = await resolvePreservedColdCutoffOrderIndex(
        db,
        sessionId,
        coldShards,
        rawMessages
      )
    } catch {
      preservedCold = null
    }
  }

  let messagesToInsert = rawMessages
  const preserveCreatedAt = missingColdShards.length > 0 || preservedCold !== null

  if (missingColdShards.length > 0) {
    const keepCond = missingColdShards
      .map(() => '(order_index >= ? AND order_index <= ?)')
      .join(' OR ')
    const rangeArgs = missingColdShards.flatMap((s) => [s.minOrderIndex, s.maxOrderIndex])
    stmts.push({
      sql: `DELETE FROM agent_parts
            WHERE session_id = ?
              AND message_id NOT IN (
                SELECT id FROM agent_messages
                WHERE session_id = ? AND (${keepCond})
              )`,
      args: [sessionId, sessionId, ...rangeArgs]
    })
    stmts.push({
      sql: `DELETE FROM agent_messages
            WHERE session_id = ?
              AND NOT (${keepCond})`,
      args: [sessionId, ...rangeArgs]
    })
  } else if (preservedCold !== null) {
    const cutoff = preservedCold.cutoffOrderIndex
    messagesToInsert = rawMessages.filter((m) => {
      const order = Number(m.orderIndex ?? m.order_index ?? -1)
      return !Number.isFinite(order) || order > cutoff
    })
    stmts.push({
      sql: `DELETE FROM agent_parts
            WHERE session_id = ?
              AND message_id IN (
                SELECT id FROM agent_messages
                WHERE session_id = ? AND order_index > ?
              )`,
      args: [sessionId, sessionId, cutoff]
    })
    stmts.push({
      sql: `DELETE FROM agent_messages
            WHERE session_id = ? AND order_index > ?`,
      args: [sessionId, cutoff]
    })
  } else {
    stmts.push({
      sql: 'DELETE FROM agent_parts WHERE session_id = ?',
      args: [sessionId]
    })
    stmts.push({
      sql: 'DELETE FROM agent_messages WHERE session_id = ?',
      args: [sessionId]
    })
  }

  stmts.push(buildSessionUpsertStatement(session, preserveCreatedAt))
  appendMessageAndPartStatements(stmts, hasFts, sessionId, messagesToInsert)
  appendCompressionSnapshotStatements(stmts, sessionId, snapshots)

  const nextSig =
    missingColdShards.length === 0 && coldShards.length > 0
      ? (preservedCold?.signature ?? buildColdShardsSignature(coldShards))
      : null

  return {
    stmts,
    onCommitted: () => {
      const sigMap = getColdShardSigMap(db)
      if (!sigMap) return
      if (nextSig) {
        sigMap.set(sessionId, nextSig)
      } else {
        sigMap.delete(sessionId)
      }
    }
  }
}
