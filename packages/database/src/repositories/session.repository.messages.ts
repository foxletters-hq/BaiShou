import { eq, ne, desc, and, gte, gt, inArray, sql } from 'drizzle-orm'
import type { AppDatabase } from '../types'
import { agentSessionsTable } from '../schema/agent-sessions'
import { agentMessagesTable as messagesTbl } from '../schema/agent-messages'
import { agentPartsTable as partsTbl } from '../schema/agent-parts'
import {
  hasAgentMessagesFtsTable,
  syncAgentPartsFtsAsync,
  syncAgentPartsFtsSync
} from '../utils/agent-messages-fts.util'
import {
  ensureAgentSessionIndexes,
  type InsertMessageInput,
  type InsertPartInput
} from './session.repository.types'
import { usesSyncTransaction } from './session.repository.utils'
import {
  clearCompactionMarkersFromOrderIndexDb,
  deleteMessageLibsqlBatch,
  deleteMessagesByIdsDb,
  getLibsqlBatchClient,
  insertMessageWithPartsLibsqlBatch,
  messageHasCompactionMarkerDb,
  resolveMessageCreatedAt,
  sortSessionPartsBucket,
  toPartInsertRows,
  updateMessageTextPartDb,
  upsertCompactionMarkerDb,
  type CompactionMarkerInput
} from './session.repository.messages-parts'

export type { CompactionMarkerInput }

const MESSAGE_SQL_IN_CHUNK = 350

export class SessionMessageOps {
  constructor(private readonly db: AppDatabase) {}

  async insertMessageWithParts(
    message: InsertMessageInput,
    parts: InsertPartInput[]
  ): Promise<void> {
    const messageCreatedAt = resolveMessageCreatedAt(message.createdAt)
    const hasFts = parts.length > 0 && (await hasAgentMessagesFtsTable(this.db))

    if (usesSyncTransaction(this.db)) {
      await (
        this.db as unknown as { transaction: (fn: (tx: unknown) => void) => Promise<void> }
      ).transaction((rawTx) => {
        const tx = rawTx as {
          update: AppDatabase['update']
          insert: AppDatabase['insert']
          run: (query: ReturnType<typeof sql>) => void
        }
        ;(
          tx
            .update(messagesTbl)
            .set({ orderIndex: sql`${messagesTbl.orderIndex} + 1` })
            .where(
              and(
                eq(messagesTbl.sessionId, message.sessionId),
                gte(messagesTbl.orderIndex, message.orderIndex),
                ne(messagesTbl.id, message.id)
              )
            ) as unknown as { run: () => void }
        ).run()
        ;(
          tx
            .insert(messagesTbl)
            .values({
              id: message.id,
              sessionId: message.sessionId,
              role: message.role,
              isSummary: message.isSummary ?? false,
              orderIndex: message.orderIndex,
              inputTokens: message.inputTokens,
              outputTokens: message.outputTokens,
              cacheReadInputTokens: message.cacheReadInputTokens,
              cacheWriteInputTokens: message.cacheWriteInputTokens,
              costMicros: message.costMicros,
              providerId: message.providerId,
              modelId: message.modelId,
              createdAt: messageCreatedAt
            })
            .onConflictDoNothing() as unknown as { run: () => void }
        ).run()

        if (parts.length > 0) {
          const rows = toPartInsertRows(parts, message.id, message.sessionId, messageCreatedAt)
          ;(tx.insert(partsTbl).values(rows) as unknown as { run: () => void }).run()
          if (hasFts) {
            syncAgentPartsFtsSync(tx, rows)
          }
        }

        ;(
          tx
            .update(agentSessionsTable)
            .set({ updatedAt: new Date() })
            .where(eq(agentSessionsTable.id, message.sessionId)) as unknown as { run: () => void }
        ).run()
      })
      return
    }

    const libsqlClient = getLibsqlBatchClient(this.db)
    if (libsqlClient) {
      await insertMessageWithPartsLibsqlBatch(
        libsqlClient,
        message,
        parts,
        messageCreatedAt,
        hasFts
      )
      return
    }

    await this.db.transaction(async (tx) => {
      await tx
        .update(messagesTbl)
        .set({ orderIndex: sql`${messagesTbl.orderIndex} + 1` })
        .where(
          and(
            eq(messagesTbl.sessionId, message.sessionId),
            gte(messagesTbl.orderIndex, message.orderIndex),
            ne(messagesTbl.id, message.id)
          )
        )

      await tx
        .insert(messagesTbl)
        .values({
          id: message.id,
          sessionId: message.sessionId,
          role: message.role,
          isSummary: message.isSummary ?? false,
          orderIndex: message.orderIndex,
          inputTokens: message.inputTokens,
          outputTokens: message.outputTokens,
          cacheReadInputTokens: message.cacheReadInputTokens,
          cacheWriteInputTokens: message.cacheWriteInputTokens,
          costMicros: message.costMicros,
          providerId: message.providerId,
          modelId: message.modelId,
          createdAt: messageCreatedAt
        })
        .onConflictDoNothing()

      if (parts.length > 0) {
        const rows = toPartInsertRows(parts, message.id, message.sessionId, messageCreatedAt)
        await tx.insert(partsTbl).values(rows)
        if (hasFts) {
          await syncAgentPartsFtsAsync(tx, rows)
        }
      }

      await tx
        .update(agentSessionsTable)
        .set({ updatedAt: new Date() })
        .where(eq(agentSessionsTable.id, message.sessionId))
    })
  }

  async replaceMessageParts(
    messageId: string,
    sessionId: string,
    parts: InsertPartInput[],
    billing?: {
      role?: 'user' | 'assistant' | 'system'
      orderIndex?: number
      inputTokens?: number
      outputTokens?: number
      cacheReadInputTokens?: number
      cacheWriteInputTokens?: number
      costMicros?: number
      providerId?: string
      modelId?: string
    }
  ): Promise<void> {
    const baseDate = new Date()
    const partRows = toPartInsertRows(parts, messageId, sessionId, baseDate)
    const hasFts = await hasAgentMessagesFtsTable(this.db)

    if (usesSyncTransaction(this.db)) {
      await (
        this.db as unknown as { transaction: (fn: (tx: unknown) => void) => Promise<void> }
      ).transaction((rawTx) => {
        const tx = rawTx as {
          insert: AppDatabase['insert']
          delete: AppDatabase['delete']
          update: AppDatabase['update']
          run: (query: ReturnType<typeof sql>) => void
        }
        if (typeof billing?.orderIndex === 'number') {
          ;(
            tx
              .insert(messagesTbl)
              .values({
                id: messageId,
                sessionId,
                role: billing.role ?? 'assistant',
                isSummary: false,
                orderIndex: billing.orderIndex,
                inputTokens: billing.inputTokens,
                outputTokens: billing.outputTokens,
                cacheReadInputTokens: billing.cacheReadInputTokens,
                cacheWriteInputTokens: billing.cacheWriteInputTokens,
                costMicros: billing.costMicros,
                providerId: billing.providerId,
                modelId: billing.modelId,
                createdAt: baseDate
              })
              .onConflictDoNothing() as unknown as { run: () => void }
          ).run()
        }
        if (hasFts) {
          tx.run(
            sql`DELETE FROM agent_messages_fts WHERE rowid IN (SELECT rowid FROM agent_parts WHERE message_id = ${messageId})`
          )
        }
        ;(
          tx.delete(partsTbl).where(eq(partsTbl.messageId, messageId)) as unknown as {
            run: () => void
          }
        ).run()
        if (partRows.length > 0) {
          ;(tx.insert(partsTbl).values(partRows) as unknown as { run: () => void }).run()
          if (hasFts) {
            syncAgentPartsFtsSync(tx, partRows)
          }
        }
        if (billing) {
          ;(
            tx
              .update(messagesTbl)
              .set({
                inputTokens: billing.inputTokens,
                outputTokens: billing.outputTokens,
                cacheReadInputTokens: billing.cacheReadInputTokens,
                cacheWriteInputTokens: billing.cacheWriteInputTokens,
                costMicros: billing.costMicros,
                providerId: billing.providerId,
                modelId: billing.modelId
              })
              .where(eq(messagesTbl.id, messageId)) as unknown as { run: () => void }
          ).run()
        }
        ;(
          tx
            .update(agentSessionsTable)
            .set({ updatedAt: new Date() })
            .where(eq(agentSessionsTable.id, sessionId)) as unknown as { run: () => void }
        ).run()
      })
      return
    }

    await this.db.transaction(async (tx) => {
      if (typeof billing?.orderIndex === 'number') {
        await tx
          .insert(messagesTbl)
          .values({
            id: messageId,
            sessionId,
            role: billing.role ?? 'assistant',
            isSummary: false,
            orderIndex: billing.orderIndex,
            inputTokens: billing.inputTokens,
            outputTokens: billing.outputTokens,
            cacheReadInputTokens: billing.cacheReadInputTokens,
            cacheWriteInputTokens: billing.cacheWriteInputTokens,
            costMicros: billing.costMicros,
            providerId: billing.providerId,
            modelId: billing.modelId,
            createdAt: baseDate
          })
          .onConflictDoNothing()
      }
      if (hasFts) {
        await tx.run(
          sql`DELETE FROM agent_messages_fts WHERE rowid IN (SELECT rowid FROM agent_parts WHERE message_id = ${messageId})`
        )
      }
      await tx.delete(partsTbl).where(eq(partsTbl.messageId, messageId))
      if (partRows.length > 0) {
        await tx.insert(partsTbl).values(partRows)
        if (hasFts) {
          await syncAgentPartsFtsAsync(tx, partRows)
        }
      }
      if (billing) {
        await tx
          .update(messagesTbl)
          .set({
            inputTokens: billing.inputTokens,
            outputTokens: billing.outputTokens,
            cacheReadInputTokens: billing.cacheReadInputTokens,
            cacheWriteInputTokens: billing.cacheWriteInputTokens,
            costMicros: billing.costMicros,
            providerId: billing.providerId,
            modelId: billing.modelId
          })
          .where(eq(messagesTbl.id, messageId))
      }
      await tx
        .update(agentSessionsTable)
        .set({ updatedAt: new Date() })
        .where(eq(agentSessionsTable.id, sessionId))
    })
  }

  async getMessagesBySession(sessionId: string, limit: number = 50, offset: number = 0) {
    await ensureAgentSessionIndexes(this.db)
    const rawMessages = await this.db
      .select()
      .from(messagesTbl)
      .where(eq(messagesTbl.sessionId, sessionId))
      .orderBy(desc(messagesTbl.orderIndex))
      .limit(limit)
      .offset(offset)

    rawMessages.reverse()
    rawMessages.sort((a, b) => {
      if (a.orderIndex !== b.orderIndex) return a.orderIndex - b.orderIndex
      if (a.role === 'assistant' && b.role === 'user') return -1
      if (a.role === 'user' && b.role === 'assistant') return 1
      return 0
    })

    if (rawMessages.length === 0) return []

    const messageIds = rawMessages.map((msg) => msg.id)
    const allParts: (typeof partsTbl.$inferSelect)[] = []
    for (let i = 0; i < messageIds.length; i += MESSAGE_SQL_IN_CHUNK) {
      const chunk = messageIds.slice(i, i + MESSAGE_SQL_IN_CHUNK)
      const rows = await this.db
        .select()
        .from(partsTbl)
        .where(and(eq(partsTbl.sessionId, sessionId), inArray(partsTbl.messageId, chunk)))
      allParts.push(...rows)
    }

    const partsByMessageId = new Map<string, typeof allParts>()
    for (const part of allParts) {
      const bucket = partsByMessageId.get(part.messageId)
      if (bucket) bucket.push(part)
      else partsByMessageId.set(part.messageId, [part])
    }

    for (const [, bucket] of partsByMessageId) {
      sortSessionPartsBucket(bucket)
    }

    return rawMessages.map((msg) => ({
      ...msg,
      parts: partsByMessageId.get(msg.id) ?? []
    }))
  }

  async deleteMessage(_sessionId: string, messageId: string): Promise<void> {
    if (usesSyncTransaction(this.db)) {
      await (
        this.db as unknown as { transaction: (fn: (tx: unknown) => void) => Promise<void> }
      ).transaction((rawTx) => {
        const tx = rawTx as { delete: AppDatabase['delete'] }
        ;(
          tx.delete(partsTbl).where(eq(partsTbl.messageId, messageId)) as unknown as {
            run: () => void
          }
        ).run()
        ;(
          tx.delete(messagesTbl).where(eq(messagesTbl.id, messageId)) as unknown as {
            run: () => void
          }
        ).run()
      })
      return
    }
    const libsqlClient = getLibsqlBatchClient(this.db)
    if (libsqlClient) {
      await deleteMessageLibsqlBatch(libsqlClient, messageId)
      return
    }

    await this.db.transaction(async (tx) => {
      await tx.delete(partsTbl).where(eq(partsTbl.messageId, messageId))
      await tx.delete(messagesTbl).where(eq(messagesTbl.id, messageId))
    })
  }

  async deleteMessageAndFollowing(sessionId: string, messageId: string): Promise<void> {
    const ids = await this.listMessageIdsFromMessageAndFollowing(sessionId, messageId)
    if (ids.length > 0) {
      await this.deleteMessagesByIds(ids)
    }
  }

  async listMessageIdsFromMessageAndFollowing(
    sessionId: string,
    messageId: string
  ): Promise<string[]> {
    const msg = await this.db
      .select()
      .from(messagesTbl)
      .where(eq(messagesTbl.id, messageId))
      .limit(1)
    if (!msg.length) return []

    const toDelete = await this.db
      .select({ id: messagesTbl.id })
      .from(messagesTbl)
      .where(
        and(eq(messagesTbl.sessionId, sessionId), gte(messagesTbl.orderIndex, msg[0]!.orderIndex))
      )
    return toDelete.map((m) => m.id)
  }

  async listMessageIdsAfterOrderIndex(sessionId: string, orderIndex: number): Promise<string[]> {
    const toDelete = await this.db
      .select({ id: messagesTbl.id })
      .from(messagesTbl)
      .where(and(eq(messagesTbl.sessionId, sessionId), gt(messagesTbl.orderIndex, orderIndex)))
    return toDelete.map((m) => m.id)
  }

  async getPartsByMessageIds(
    messageIds: string[]
  ): Promise<Array<{ id: string; messageId: string; type: string; data: unknown }>> {
    const uniqueIds = [...new Set(messageIds.filter(Boolean))]
    if (uniqueIds.length === 0) return []
    const out: Array<{ id: string; messageId: string; type: string; data: unknown }> = []
    for (let i = 0; i < uniqueIds.length; i += MESSAGE_SQL_IN_CHUNK) {
      const chunk = uniqueIds.slice(i, i + MESSAGE_SQL_IN_CHUNK)
      const rows = await this.db
        .select({
          id: partsTbl.id,
          messageId: partsTbl.messageId,
          type: partsTbl.type,
          data: partsTbl.data
        })
        .from(partsTbl)
        .where(inArray(partsTbl.messageId, chunk))
      for (const row of rows) {
        out.push({
          id: row.id,
          messageId: row.messageId,
          type: row.type,
          data: row.data
        })
      }
    }
    return out
  }

  async getMessageById(messageId: string): Promise<typeof messagesTbl.$inferSelect | null> {
    const rows = await this.db
      .select()
      .from(messagesTbl)
      .where(eq(messagesTbl.id, messageId))
      .limit(1)
    return rows.length > 0 ? (rows[0] ?? null) : null
  }

  async deleteMessagesAfter(sessionId: string, orderIndex: number): Promise<void> {
    const ids = await this.listMessageIdsAfterOrderIndex(sessionId, orderIndex)
    if (ids.length > 0) {
      await this.deleteMessagesByIds(ids)
    }
  }

  upsertCompactionMarker(
    sessionId: string,
    messageId: string,
    marker: CompactionMarkerInput
  ): Promise<void> {
    return upsertCompactionMarkerDb(this.db, sessionId, messageId, marker)
  }

  messageHasCompactionMarker(messageId: string): Promise<boolean> {
    return messageHasCompactionMarkerDb(this.db, messageId)
  }

  clearCompactionMarkersFromOrderIndex(sessionId: string, fromOrderIndex: number): Promise<void> {
    return clearCompactionMarkersFromOrderIndexDb(this.db, sessionId, fromOrderIndex)
  }

  updateMessageTextPart(messageId: string, newText: string): Promise<void> {
    return updateMessageTextPartDb(this.db, messageId, newText)
  }

  private deleteMessagesByIds(ids: string[]): Promise<void> {
    return deleteMessagesByIdsDb(this.db, ids, MESSAGE_SQL_IN_CHUNK)
  }
}
