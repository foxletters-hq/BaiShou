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
const AGGREGATE_DIFF_DELETE_CHUNK = 350

interface ExistingMessageDiffRow {
  id: string
  role: string
  is_summary: number | boolean | null
  order_index: number
  input_tokens: number | null
  output_tokens: number | null
  cache_read_input_tokens: number | null
  cache_write_input_tokens: number | null
  cost_micros: number | null
  provider_id: string | null
  model_id: string | null
  ask_id: string | null
  created_at: number
}

interface ExistingPartDiffRow {
  id: string
  message_id: string
  type: string
  data: unknown
  created_at: number
}

interface ExistingSnapshotDiffRow {
  summary_text: string
  covered_up_to_message_id: string
  tail_start_message_id: string | null
  message_count: number
  token_count: number | null
  created_at: number
}

function normalizeOptionalNum(value: unknown): number | null {
  if (value === null || value === undefined) return null
  const num = Number(value)
  return Number.isFinite(num) ? num : null
}

function normalizeOptionalStr(value: unknown): string | null {
  if (value === null || value === undefined) return null
  return String(value)
}

function serializePartDataForDiff(rawData: unknown): string {
  return typeof rawData === 'string' ? rawData : JSON.stringify(rawData ?? null)
}

function isMessageMetadataEqual(
  incomingArgs: unknown[],
  existing: ExistingMessageDiffRow
): boolean {
  return (
    String(incomingArgs[2]) === String(existing.role) &&
    Number(incomingArgs[3]) === (existing.is_summary ? 1 : 0) &&
    Number(incomingArgs[4]) === Number(existing.order_index) &&
    normalizeOptionalNum(incomingArgs[5]) === normalizeOptionalNum(existing.input_tokens) &&
    normalizeOptionalNum(incomingArgs[6]) === normalizeOptionalNum(existing.output_tokens) &&
    normalizeOptionalNum(incomingArgs[7]) ===
      normalizeOptionalNum(existing.cache_read_input_tokens) &&
    normalizeOptionalNum(incomingArgs[8]) ===
      normalizeOptionalNum(existing.cache_write_input_tokens) &&
    normalizeOptionalNum(incomingArgs[9]) === normalizeOptionalNum(existing.cost_micros) &&
    normalizeOptionalStr(incomingArgs[10]) === normalizeOptionalStr(existing.provider_id) &&
    normalizeOptionalStr(incomingArgs[11]) === normalizeOptionalStr(existing.model_id) &&
    normalizeOptionalStr(incomingArgs[12]) === normalizeOptionalStr(existing.ask_id) &&
    Number(incomingArgs[13]) === Number(existing.created_at)
  )
}

function areMessagePartsEqual(
  incomingParts: readonly Record<string, unknown>[],
  existingParts: readonly ExistingPartDiffRow[]
): boolean {
  if (incomingParts.length !== existingParts.length) return false
  if (incomingParts.length === 0) return true

  for (let i = 0; i < incomingParts.length; i++) {
    const p = incomingParts[i]!
    const ep = existingParts[i]!
    const partId = String(p.id ?? '')
    if (!partId || partId !== String(ep.id)) return false
    if (String(p.type) !== String(ep.type)) return false
    if (toUnixSec(p.createdAt ?? p.created_at) !== Number(ep.created_at)) return false
    if (serializePartDataForDiff(p.data) !== serializePartDataForDiff(ep.data)) return false
  }
  return true
}

/**
 * 增量差异比对：仅删改真正发生变更/删除/新增的消息与 parts，
 * 避免大型会话同步时对数千条未变动历史消息执行全删全插与 FTS5 全量重分词。
 */
async function computeIncrementalAggregateDiff(
  db: AppDatabase,
  sessionId: string,
  candidateMessages: readonly Record<string, unknown>[],
  cutoffOrderIndex: number | null
): Promise<{
  idsToDelete: string[]
  messagesToInsert: Record<string, unknown>[]
  minMutatedOrderIndex: number | null
} | null> {
  if (typeof (db as { all?: unknown }).all !== 'function') return null

  const existingMsgs = (
    cutoffOrderIndex !== null
      ? await db.all(sql`
          SELECT id, role, is_summary, order_index,
                 input_tokens, output_tokens, cache_read_input_tokens, cache_write_input_tokens,
                 cost_micros, provider_id, model_id, ask_id, created_at
          FROM agent_messages
          WHERE session_id = ${sessionId} AND order_index > ${cutoffOrderIndex}
        `)
      : await db.all(sql`
          SELECT id, role, is_summary, order_index,
                 input_tokens, output_tokens, cache_read_input_tokens, cache_write_input_tokens,
                 cost_micros, provider_id, model_id, ask_id, created_at
          FROM agent_messages
          WHERE session_id = ${sessionId}
        `)
  ) as ExistingMessageDiffRow[]

  if (existingMsgs.length === 0) return null

  const existingParts = (
    cutoffOrderIndex !== null
      ? await db.all(sql`
          SELECT p.id, p.message_id, p.type, p.data, p.created_at
          FROM agent_parts p
          INNER JOIN agent_messages m ON m.id = p.message_id
          WHERE m.session_id = ${sessionId} AND m.order_index > ${cutoffOrderIndex}
          ORDER BY p.rowid ASC
        `)
      : await db.all(sql`
          SELECT id, message_id, type, data, created_at
          FROM agent_parts
          WHERE session_id = ${sessionId}
          ORDER BY rowid ASC
        `)
  ) as ExistingPartDiffRow[]

  const existingMsgById = new Map<string, ExistingMessageDiffRow>()
  for (const row of existingMsgs) {
    existingMsgById.set(String(row.id), row)
  }

  const existingPartsByMsgId = new Map<string, ExistingPartDiffRow[]>()
  for (const row of existingParts) {
    const msgId = String(row.message_id)
    let bucket = existingPartsByMsgId.get(msgId)
    if (!bucket) {
      bucket = []
      existingPartsByMsgId.set(msgId, bucket)
    }
    bucket.push(row)
  }

  const idsToDelete: string[] = []
  const messagesToInsert: Record<string, unknown>[] = []
  const seenIncomingIds = new Set<string>()
  let minMutatedOrderIndex: number | null = null
  const trackMutatedOrder = (rawOrder: unknown) => {
    const order = Number(rawOrder)
    if (!Number.isFinite(order)) {
      minMutatedOrderIndex = Number.NEGATIVE_INFINITY
      return
    }
    if (minMutatedOrderIndex === null || order < minMutatedOrderIndex) {
      minMutatedOrderIndex = order
    }
  }

  for (const m of candidateMessages) {
    const msgId = String(m.id ?? '')
    if (!msgId || seenIncomingIds.has(msgId)) continue
    seenIncomingIds.add(msgId)

    const existing = existingMsgById.get(msgId)
    if (!existing) {
      messagesToInsert.push(m)
      trackMutatedOrder(m.orderIndex ?? m.order_index)
      continue
    }

    const incomingArgs = buildMessageInsertArgs(m, sessionId)
    const incomingParts = Array.isArray(m.parts) ? (m.parts as Record<string, unknown>[]) : []
    const prevParts = existingPartsByMsgId.get(msgId) ?? []
    if (
      isMessageMetadataEqual(incomingArgs, existing) &&
      areMessagePartsEqual(incomingParts, prevParts)
    ) {
      continue
    }

    idsToDelete.push(msgId)
    messagesToInsert.push(m)
    trackMutatedOrder(existing.order_index)
    trackMutatedOrder(m.orderIndex ?? m.order_index)
  }

  for (const [existingId, existingRow] of existingMsgById.entries()) {
    if (!seenIncomingIds.has(existingId)) {
      idsToDelete.push(existingId)
      trackMutatedOrder(existingRow.order_index)
    }
  }

  return { idsToDelete, messagesToInsert, minMutatedOrderIndex }
}

async function areCompressionSnapshotsUnchanged(
  db: AppDatabase,
  sessionId: string,
  snapshots: readonly PortableCompressionSnapshot[]
): Promise<boolean> {
  if (typeof (db as { all?: unknown }).all !== 'function') return false
  try {
    const rows = (await db.all(sql`
      SELECT summary_text, covered_up_to_message_id, tail_start_message_id,
             message_count, token_count, created_at
      FROM compression_snapshots
      WHERE session_id = ${sessionId}
      ORDER BY id ASC
    `)) as ExistingSnapshotDiffRow[]
    if (rows.length !== snapshots.length) return false
    for (let i = 0; i < snapshots.length; i++) {
      const snap = snapshots[i]!
      const row = rows[i]!
      if (
        String(row.summary_text) !== String(snap.summaryText) ||
        String(row.covered_up_to_message_id) !== String(snap.coveredUpToMessageId) ||
        normalizeOptionalStr(row.tail_start_message_id) !==
          normalizeOptionalStr(snap.tailStartMessageId) ||
        Number(row.message_count) !== Number(snap.messageCount) ||
        normalizeOptionalNum(row.token_count) !== normalizeOptionalNum(snap.tokenCount) ||
        Number(row.created_at) !== toUnixSec(snap.createdAt)
      ) {
        return false
      }
    }
    return true
  } catch {
    return false
  }
}

function appendTargetedMessageDeleteStatements(
  stmts: AggregateRawSqlStmt[],
  hasFts: boolean,
  sessionId: string,
  idsToDelete: readonly string[]
): void {
  for (let i = 0; i < idsToDelete.length; i += AGGREGATE_DIFF_DELETE_CHUNK) {
    const chunk = idsToDelete.slice(i, i + AGGREGATE_DIFF_DELETE_CHUNK)
    const placeholders = chunk.map(() => '?').join(',')
    if (hasFts) {
      stmts.push({
        sql: `DELETE FROM agent_messages_fts
              WHERE rowid IN (
                SELECT rowid FROM agent_parts
                WHERE session_id = ? AND message_id IN (${placeholders})
              )`,
        args: [sessionId, ...chunk]
      })
    }
    stmts.push({
      sql: `DELETE FROM agent_parts
            WHERE session_id = ? AND message_id IN (${placeholders})`,
      args: [sessionId, ...chunk]
    })
    stmts.push({
      sql: `DELETE FROM agent_messages
            WHERE session_id = ? AND id IN (${placeholders})`,
      args: [sessionId, ...chunk]
    })
  }
}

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

function buildMessageInsertArgs(
  message: Record<string, unknown>,
  fallbackSessionId?: string
): unknown[] {
  return [
    message.id,
    message.sessionId ?? message.session_id ?? fallbackSessionId ?? null,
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

/**
 * 校验本地 SQLite 是否已拥有完全一致的冷分片区间：
 * 1) 当本次聚合携带了完整冷区消息（`coldMessages.length > 0`）时，仅在所有冷分片均带有效 `md5`
 *    且与当前连接内已落盘校验过的签名完全一致（`prevSig === signature`）时，才直接跳过冷区扫描；
 *    冷启动首轮同步或缺少 `md5` 时回退到 `computeIncrementalAggregateDiff` 逐条精确比对（未改动冷消息仍零删零插、rowid 不变），
 *    杜绝冷区同长度改字、Emoji UTF-16/UTF-8 长度差或非 text part 原地修改被静默漏更；
 * 2) 当本次聚合仅携带热尾消息（`coldMessages.length === 0`）时，只要冷分片头校验通过即保留冷区。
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
  const allShardsHaveMd5 = sortedShards.every(
    (s) => typeof s.md5 === 'string' && s.md5.trim().length > 0
  )

  const sigMap = getColdShardSigMap(db)
  const prevSig = sigMap?.get(sessionId)

  const hasColdMessagesInPayload = messages.some((m) => {
    const order = Number(m.orderIndex ?? m.order_index ?? -1)
    return Number.isFinite(order) && order <= lastColdMaxOrderIndex
  })

  if (hasColdMessagesInPayload) {
    // 携带完整冷区消息时，只有同连接内已验证过完全相同的带 md5 冷分片集合，才直接免扫冷区；
    // 否则交由 computeIncrementalAggregateDiff 逐条字节级比对（未变更消息依然零删除零重写）。
    if (!allShardsHaveMd5 || !prevSig || prevSig !== signature) {
      return null
    }
  } else if (prevSig && prevSig !== signature) {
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
      args.push(...buildMessageInsertArgs(m, sessionId))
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

export type UpsertAggregateColdPrefixMutation =
  | { kind: 'bump' }
  | { kind: 'none' }
  | { kind: 'hot-tail'; minOrderIndex: number }

/** 构造会话聚合落库语句：支持冷区免重写（仅增量重写热尾区）与 v3 应用层 CJK FTS5 同步 */
export async function buildUpsertAggregateStatements(
  db: AppDatabase,
  aggregate: Record<string, unknown>
): Promise<{
  stmts: AggregateRawSqlStmt[]
  onCommitted?: () => void
  coldPrefixMutation: UpsertAggregateColdPrefixMutation
}> {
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
  let coldPrefixMutation: UpsertAggregateColdPrefixMutation = { kind: 'bump' }
  const lastColdMaxOrderIndex =
    coldShards.length > 0
      ? coldShards.reduce((max, s) => Math.max(max, s.maxOrderIndex), Number.NEGATIVE_INFINITY)
      : null

  if (missingColdShards.length > 0) {
    const keepCond = missingColdShards
      .map(() => '(order_index >= ? AND order_index <= ?)')
      .join(' OR ')
    const rangeArgs = missingColdShards.flatMap((s) => [s.minOrderIndex, s.maxOrderIndex])
    if (hasFts) {
      stmts.push({
        sql: `DELETE FROM agent_messages_fts
              WHERE rowid IN (
                SELECT rowid FROM agent_parts
                WHERE session_id = ?
                  AND message_id NOT IN (
                    SELECT id FROM agent_messages
                    WHERE session_id = ? AND (${keepCond})
                  )
              )`,
        args: [sessionId, sessionId, ...rangeArgs]
      })
    }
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
  } else {
    const cutoff = preservedCold !== null ? preservedCold.cutoffOrderIndex : null
    const candidateMessages =
      cutoff !== null
        ? rawMessages.filter((m) => {
            const order = Number(m.orderIndex ?? m.order_index ?? -1)
            return !Number.isFinite(order) || order > cutoff
          })
        : rawMessages

    let incrementalDiff: {
      idsToDelete: string[]
      messagesToInsert: Record<string, unknown>[]
      minMutatedOrderIndex: number | null
    } | null = null
    try {
      incrementalDiff = await computeIncrementalAggregateDiff(
        db,
        sessionId,
        candidateMessages,
        cutoff
      )
    } catch {
      incrementalDiff = null
    }

    if (incrementalDiff !== null) {
      messagesToInsert = incrementalDiff.messagesToInsert
      appendTargetedMessageDeleteStatements(stmts, hasFts, sessionId, incrementalDiff.idsToDelete)
      const coldBoundary =
        preservedCold !== null ? preservedCold.cutoffOrderIndex : lastColdMaxOrderIndex
      if (coldBoundary !== null && Number.isFinite(coldBoundary)) {
        if (incrementalDiff.minMutatedOrderIndex === null) {
          coldPrefixMutation = { kind: 'none' }
        } else if (
          Number.isFinite(incrementalDiff.minMutatedOrderIndex) &&
          incrementalDiff.minMutatedOrderIndex > coldBoundary
        ) {
          coldPrefixMutation = {
            kind: 'hot-tail',
            minOrderIndex: incrementalDiff.minMutatedOrderIndex
          }
        }
      }
    } else if (cutoff !== null) {
      messagesToInsert = candidateMessages
      coldPrefixMutation = { kind: 'hot-tail', minOrderIndex: cutoff + 1 }
      if (hasFts) {
        stmts.push({
          sql: `DELETE FROM agent_messages_fts
                WHERE rowid IN (
                  SELECT rowid FROM agent_parts
                  WHERE session_id = ?
                    AND message_id IN (
                      SELECT id FROM agent_messages
                      WHERE session_id = ? AND order_index > ?
                    )
                )`,
          args: [sessionId, sessionId, cutoff]
        })
      }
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
      if (hasFts) {
        stmts.push({
          sql: `DELETE FROM agent_messages_fts
                WHERE rowid IN (SELECT rowid FROM agent_parts WHERE session_id = ?)`,
          args: [sessionId]
        })
      }
      stmts.push({
        sql: 'DELETE FROM agent_parts WHERE session_id = ?',
        args: [sessionId]
      })
      stmts.push({
        sql: 'DELETE FROM agent_messages WHERE session_id = ?',
        args: [sessionId]
      })
    }
  }

  stmts.push(buildSessionUpsertStatement(session, preserveCreatedAt))
  appendMessageAndPartStatements(stmts, hasFts, sessionId, messagesToInsert)
  const snapshotsUnchanged =
    missingColdShards.length === 0 &&
    (await areCompressionSnapshotsUnchanged(db, sessionId, snapshots))
  if (!snapshotsUnchanged) {
    appendCompressionSnapshotStatements(stmts, sessionId, snapshots)
  }

  const allColdShardsHaveMd5 =
    coldShards.length > 0 &&
    coldShards.every((s) => typeof s.md5 === 'string' && s.md5.trim().length > 0)
  const nextSig =
    missingColdShards.length === 0 && allColdShardsHaveMd5
      ? (preservedCold?.signature ?? buildColdShardsSignature(coldShards))
      : null

  return {
    stmts,
    coldPrefixMutation,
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
