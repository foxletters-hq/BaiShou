import { eq, and, gte, inArray, sql } from 'drizzle-orm'
import { normalizePartData, sortAgentMessageParts } from '@baishou/shared'
import type { AppDatabase } from '../types'
import { agentMessagesTable as messagesTbl } from '../schema/agent-messages'
import { agentPartsTable as partsTbl } from '../schema/agent-parts'
import {
  buildAgentPartsFtsUpsertStatements,
  hasAgentMessagesFtsTable,
  syncAgentPartsFtsAsync,
  syncAgentPartsFtsSync
} from '../utils/agent-messages-fts.util'
import type { InsertMessageInput, InsertPartInput } from './session.repository.types'
import { generateSessionUUID, usesSyncTransaction } from './session.repository.utils'

export type LibsqlBatchClient = {
  batch: (
    stmts: Array<{ sql: string; args: unknown[] }>,
    mode?: 'write' | 'read' | 'deferred'
  ) => Promise<unknown>
  execute: (stmt: unknown) => Promise<unknown>
}

export function getLibsqlBatchClient(db: AppDatabase): LibsqlBatchClient | null {
  const client = (db as unknown as { $client?: Partial<LibsqlBatchClient> })?.$client
  if (client && typeof client.batch === 'function' && typeof client.execute === 'function') {
    return client as LibsqlBatchClient
  }
  return null
}

/**
 * 通过 @libsql/client 原生写事务批处理单次往返写入消息、parts 与 CJK 拆字 FTS5 索引：
 * 既保持单事务原子性，也避免 libsql tx.close() 销毁底层连接重置 PRAGMA（synchronous / busy_timeout）。
 */
export async function insertMessageWithPartsLibsqlBatch(
  client: LibsqlBatchClient,
  message: InsertMessageInput,
  parts: InsertPartInput[],
  messageCreatedAt: Date,
  hasFts = false
): Promise<void> {
  const baseSec = Math.floor(messageCreatedAt.getTime() / 1000)
  const nowSec = Math.floor(Date.now() / 1000)
  const stmts: Array<{ sql: string; args: unknown[] }> = [
    {
      sql: `UPDATE agent_messages SET order_index = order_index + 1 WHERE session_id = ? AND order_index >= ? AND id != ?`,
      args: [message.sessionId, message.orderIndex, message.id]
    },
    {
      sql: `INSERT OR IGNORE INTO agent_messages (
        id, session_id, role, is_summary, order_index,
        input_tokens, output_tokens, cache_read_input_tokens, cache_write_input_tokens,
        cost_micros, provider_id, model_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        message.id,
        message.sessionId,
        message.role,
        message.isSummary ? 1 : 0,
        message.orderIndex,
        message.inputTokens ?? null,
        message.outputTokens ?? null,
        message.cacheReadInputTokens ?? null,
        message.cacheWriteInputTokens ?? null,
        message.costMicros ?? null,
        message.providerId ?? null,
        message.modelId ?? null,
        baseSec
      ]
    }
  ]

  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i]!
    const serializedData =
      part.data === undefined || part.data === null ? null : JSON.stringify(part.data)
    stmts.push({
      sql: `INSERT INTO agent_parts (id, message_id, session_id, type, data, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
      args: [part.id, message.id, message.sessionId, part.type, serializedData, baseSec + i]
    })
  }

  if (hasFts && parts.length > 0) {
    stmts.push(...buildAgentPartsFtsUpsertStatements(parts))
  }

  stmts.push({
    sql: `UPDATE agent_sessions SET updated_at = ? WHERE id = ?`,
    args: [nowSec, message.sessionId]
  })

  await client.batch(stmts, 'write')
}

export async function deleteMessageLibsqlBatch(
  client: LibsqlBatchClient,
  messageId: string
): Promise<void> {
  await client.batch(
    [
      { sql: 'DELETE FROM agent_parts WHERE message_id = ?', args: [messageId] },
      { sql: 'DELETE FROM agent_messages WHERE id = ?', args: [messageId] }
    ],
    'write'
  )
}

export async function deleteMessagesByIdsLibsqlBatch(
  client: LibsqlBatchClient,
  uniqueIds: string[],
  chunkSize: number
): Promise<void> {
  const stmts: Array<{ sql: string; args: unknown[] }> = []
  for (let i = 0; i < uniqueIds.length; i += chunkSize) {
    const chunk = uniqueIds.slice(i, i + chunkSize)
    const placeholders = chunk.map(() => '?').join(', ')
    stmts.push({
      sql: `DELETE FROM agent_parts WHERE message_id IN (${placeholders})`,
      args: chunk
    })
    stmts.push({
      sql: `DELETE FROM agent_messages WHERE id IN (${placeholders})`,
      args: chunk
    })
  }
  if (stmts.length > 0) {
    await client.batch(stmts, 'write')
  }
}

export interface CompactionMarkerInput {
  snapshotId?: number
  compressedAt: number
  coveredUpToMessageId?: string
  streamTranscript?: string
  streamReasoning?: string
  phase?: 'auto' | 'manual'
  status?: 'failed' | 'completed'
}

export type AgentPartRowType = (typeof partsTbl.$inferInsert)['type']

export function resolveMessageCreatedAt(raw: Date | number | string | undefined): Date {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) return raw
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return new Date(raw < 1e12 ? raw * 1000 : raw)
  }
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = new Date(raw)
    if (!Number.isNaN(parsed.getTime())) return parsed
  }
  return new Date()
}

export function toPartInsertRows(
  parts: InsertPartInput[],
  messageId: string,
  sessionId: string,
  baseDate: Date = new Date()
): Array<{
  id: string
  messageId: string
  sessionId: string
  type: AgentPartRowType
  data: InsertPartInput['data']
  createdAt: Date
}> {
  const baseSec = Math.floor(baseDate.getTime() / 1000)
  return parts.map((p, index) => ({
    id: p.id,
    messageId,
    sessionId,
    type: p.type as AgentPartRowType,
    data: p.data,
    createdAt: new Date((baseSec + index) * 1000)
  }))
}

export function sortSessionPartsBucket<T extends { id: string; data: unknown; createdAt: unknown }>(
  bucket: T[]
): void {
  if (bucket.length <= 1) return
  const readPartSeq = (data: unknown): number => {
    const obj =
      typeof data === 'string'
        ? (() => {
            try {
              return JSON.parse(data) as { seq?: unknown }
            } catch {
              return null
            }
          })()
        : (data as { seq?: unknown } | null)
    const seq = Number(obj?.seq)
    return Number.isFinite(seq) ? seq : Number.NaN
  }

  const decorated = bucket.map((part) => ({
    part,
    seq: readPartSeq(part.data),
    time: part.createdAt instanceof Date ? part.createdAt.getTime() : Number(part.createdAt || 0)
  }))
  decorated.sort((a, b) => {
    const hasSeqA = Number.isFinite(a.seq)
    const hasSeqB = Number.isFinite(b.seq)
    if (hasSeqA && hasSeqB && a.seq !== b.seq) return a.seq - b.seq
    if (hasSeqA !== hasSeqB) return hasSeqA ? -1 : 1
    if (a.time !== b.time) return a.time - b.time
    return String(a.part.id).localeCompare(String(b.part.id))
  })
  for (let i = 0; i < decorated.length; i += 1) {
    bucket[i] = decorated[i]!.part
  }
}

export async function deleteMessagesByIdsDb(
  db: AppDatabase,
  ids: string[],
  chunkSize: number = 350
): Promise<void> {
  const uniqueIds = [...new Set(ids.filter(Boolean))]
  if (uniqueIds.length === 0) return

  if (usesSyncTransaction(db)) {
    await (
      db as unknown as { transaction: (fn: (tx: unknown) => void) => Promise<void> }
    ).transaction((rawTx) => {
      const tx = rawTx as { delete: AppDatabase['delete'] }
      for (let i = 0; i < uniqueIds.length; i += chunkSize) {
        const chunk = uniqueIds.slice(i, i + chunkSize)
        ;(
          tx.delete(partsTbl).where(inArray(partsTbl.messageId, chunk)) as unknown as {
            run: () => void
          }
        ).run()
        ;(
          tx.delete(messagesTbl).where(inArray(messagesTbl.id, chunk)) as unknown as {
            run: () => void
          }
        ).run()
      }
    })
    return
  }

  const libsqlClient = getLibsqlBatchClient(db)
  if (libsqlClient) {
    await deleteMessagesByIdsLibsqlBatch(libsqlClient, uniqueIds, chunkSize)
    return
  }

  await db.transaction(async (tx) => {
    for (let i = 0; i < uniqueIds.length; i += chunkSize) {
      const chunk = uniqueIds.slice(i, i + chunkSize)
      await tx.delete(partsTbl).where(inArray(partsTbl.messageId, chunk))
      await tx.delete(messagesTbl).where(inArray(messagesTbl.id, chunk))
    }
  })
}

export async function upsertCompactionMarkerDb(
  db: AppDatabase,
  sessionId: string,
  messageId: string,
  marker: CompactionMarkerInput
): Promise<void> {
  const existing = await db
    .select()
    .from(partsTbl)
    .where(and(eq(partsTbl.messageId, messageId), eq(partsTbl.type, 'compaction')))

  const data = { ...marker }

  if (existing.length > 0) {
    await db.update(partsTbl).set({ data }).where(eq(partsTbl.id, existing[0]!.id))
    return
  }

  await db.insert(partsTbl).values({
    id: generateSessionUUID(),
    messageId,
    sessionId,
    type: 'compaction',
    data,
    createdAt: new Date()
  })
}

export async function messageHasCompactionMarkerDb(
  db: AppDatabase,
  messageId: string
): Promise<boolean> {
  const existing = await db
    .select({ id: partsTbl.id })
    .from(partsTbl)
    .where(and(eq(partsTbl.messageId, messageId), eq(partsTbl.type, 'compaction')))
    .limit(1)
  return existing.length > 0
}

export async function clearCompactionMarkersFromOrderIndexDb(
  db: AppDatabase,
  sessionId: string,
  fromOrderIndex: number
): Promise<void> {
  const targetMessages = await db
    .select({ id: messagesTbl.id })
    .from(messagesTbl)
    .where(and(eq(messagesTbl.sessionId, sessionId), gte(messagesTbl.orderIndex, fromOrderIndex)))
  const messageIds = targetMessages.map((m) => m.id)
  if (messageIds.length === 0) return

  const CHUNK_SIZE = 350
  for (let i = 0; i < messageIds.length; i += CHUNK_SIZE) {
    const chunk = messageIds.slice(i, i + CHUNK_SIZE)
    await db
      .delete(partsTbl)
      .where(and(inArray(partsTbl.messageId, chunk), eq(partsTbl.type, 'compaction')))
  }
}

function isVisibleEditableTextPart(data: Record<string, unknown>): boolean {
  if (Boolean(data.isReasoning)) return false
  if (typeof data.streamStatus === 'string' && data.streamStatus.trim().length > 0) return false
  return true
}

function buildEditedTextPartData(
  existing: Record<string, unknown>,
  newText: string
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...existing, text: newText }
  delete next.displayText
  delete next.content
  delete next.isReasoning
  return next
}

export async function updateMessageTextPartDb(
  db: AppDatabase,
  messageId: string,
  newText: string
): Promise<void> {
  const hasFts = await hasAgentMessagesFtsTable(db)
  const rows = await db
    .select({ id: partsTbl.id, data: partsTbl.data, createdAt: partsTbl.createdAt })
    .from(partsTbl)
    .where(and(eq(partsTbl.messageId, messageId), eq(partsTbl.type, 'text')))

  const visibleRows: Array<{
    id: string
    type: 'text'
    data: Record<string, unknown>
    createdAt: Date | null
  }> = []
  for (const row of rows) {
    const data = normalizePartData(row.data)
    if (isVisibleEditableTextPart(data)) {
      visibleRows.push({ id: row.id, type: 'text', data, createdAt: row.createdAt })
    }
  }

  if (visibleRows.length > 0) {
    const ordered = sortAgentMessageParts(visibleRows)
    const target = ordered[ordered.length - 1]!
    const extraIds = ordered.slice(0, -1).map((r) => r.id)
    const nextData = buildEditedTextPartData(target.data, newText)
    const deleteExistingIds = [target.id, ...extraIds]

    if (usesSyncTransaction(db) && (hasFts || extraIds.length > 0)) {
      await (
        db as unknown as { transaction: (fn: (tx: unknown) => void) => Promise<void> }
      ).transaction((rawTx) => {
        const tx = rawTx as {
          update: AppDatabase['update']
          delete: AppDatabase['delete']
          run: (query: ReturnType<typeof sql>) => void
        }
        ;(
          tx
            .update(partsTbl)
            .set({ data: nextData })
            .where(eq(partsTbl.id, target.id)) as unknown as {
            run: () => void
          }
        ).run()
        if (extraIds.length > 0) {
          ;(
            tx.delete(partsTbl).where(inArray(partsTbl.id, extraIds)) as unknown as {
              run: () => void
            }
          ).run()
        }
        if (hasFts) {
          syncAgentPartsFtsSync(tx, [{ id: target.id, type: 'text', data: nextData }], {
            deleteExistingIds
          })
        }
      })
      return
    }
    if (typeof db.transaction === 'function' && (hasFts || extraIds.length > 0)) {
      await db.transaction(async (tx) => {
        await tx.update(partsTbl).set({ data: nextData }).where(eq(partsTbl.id, target.id))
        if (extraIds.length > 0) {
          await tx.delete(partsTbl).where(inArray(partsTbl.id, extraIds))
        }
        if (hasFts) {
          await syncAgentPartsFtsAsync(tx, [{ id: target.id, type: 'text', data: nextData }], {
            deleteExistingIds
          })
        }
      })
      return
    }
    await db.update(partsTbl).set({ data: nextData }).where(eq(partsTbl.id, target.id))
    if (extraIds.length > 0) {
      await db.delete(partsTbl).where(inArray(partsTbl.id, extraIds))
    }
    if (hasFts) {
      await syncAgentPartsFtsAsync(db, [{ id: target.id, type: 'text', data: nextData }], {
        deleteExistingIds
      })
    }
    return
  }

  const nextData = { text: newText }

  const parent = await db
    .select({ sessionId: messagesTbl.sessionId })
    .from(messagesTbl)
    .where(eq(messagesTbl.id, messageId))
    .limit(1)
  if (parent.length === 0) return

  const newPartId = generateSessionUUID()
  const insertRow = {
    id: newPartId,
    messageId,
    sessionId: parent[0]!.sessionId,
    type: 'text' as const,
    data: nextData,
    createdAt: new Date()
  }

  if (hasFts && usesSyncTransaction(db)) {
    await (
      db as unknown as { transaction: (fn: (tx: unknown) => void) => Promise<void> }
    ).transaction((rawTx) => {
      const tx = rawTx as {
        insert: AppDatabase['insert']
        run: (query: ReturnType<typeof sql>) => void
      }
      ;(tx.insert(partsTbl).values(insertRow) as unknown as { run: () => void }).run()
      syncAgentPartsFtsSync(tx, [{ id: newPartId, type: 'text', data: nextData }])
    })
    return
  }
  if (hasFts && typeof db.transaction === 'function') {
    await db.transaction(async (tx) => {
      await tx.insert(partsTbl).values(insertRow)
      await syncAgentPartsFtsAsync(tx, [{ id: newPartId, type: 'text', data: nextData }])
    })
    return
  }
  await db.insert(partsTbl).values(insertRow)
  if (hasFts) {
    await syncAgentPartsFtsAsync(db, [{ id: newPartId, type: 'text', data: nextData }])
  }
}
