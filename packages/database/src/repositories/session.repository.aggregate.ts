import { eq } from 'drizzle-orm'
import {
  resolveAggregateSnapshots,
  sortAgentMessageParts,
  type AgentPart,
  type PortableCompressionSnapshot
} from '@baishou/shared'
import { runWithSqliteBusyRetry } from '../sqlite-busy.util'
import type { AppDatabase } from '../types'
import { agentSessionsTable } from '../schema/agent-sessions'
import { agentMessagesTable as messagesTbl } from '../schema/agent-messages'
import { agentPartsTable as partsTbl } from '../schema/agent-parts'
import { compressionSnapshotsTable } from '../schema/compression-snapshots'
import {
  bumpSessionColdPrefixEpoch,
  getMessagesWithPartsByOrderRange,
  recordSessionMessageMutationOrderIndex
} from './session.repository.range'
import {
  buildAppendStreamingMessagesStatements,
  buildBeginStreamingAggregateStatements,
  buildFinishStreamingSnapshotsStatements,
  buildUpsertAggregateStatements,
  resolveSessionAssistantId,
  type AggregateRawSqlStmt,
  type UpsertAggregateColdPrefixMutation
} from './session.repository.aggregate-write'

export class SessionAggregateSync {
  private static writeLocked = false
  private static readonly writeWaiters: Array<() => void> = []

  constructor(private readonly db: AppDatabase) {}

  async getSessionAggregate(sessionId: string): Promise<Record<string, unknown> | null> {
    const sessionDoc = await this.db
      .select()
      .from(agentSessionsTable)
      .where(eq(agentSessionsTable.id, sessionId))
      .limit(1)
    if (!sessionDoc.length) return null
    const row = sessionDoc[0]
    if (!row) return null
    const { mountedNotebookIds: _ignored, ...sessionRest } = row
    const session = {
      ...sessionRest,
      assistantId: resolveSessionAssistantId(row) ?? row.assistantId
    }

    const messages = await this.db
      .select()
      .from(messagesTbl)
      .where(eq(messagesTbl.sessionId, sessionId))
    messages.sort((a, b) => {
      if (a.orderIndex !== b.orderIndex) return a.orderIndex - b.orderIndex
      if (a.role === 'assistant' && b.role === 'user') return -1
      if (a.role === 'user' && b.role === 'assistant') return 1
      return 0
    })

    const parts = await this.db.select().from(partsTbl).where(eq(partsTbl.sessionId, sessionId))
    const partsByMessageId = new Map<string, typeof parts>()
    for (const p of parts) {
      let bucket = partsByMessageId.get(p.messageId)
      if (!bucket) {
        bucket = []
        partsByMessageId.set(p.messageId, bucket)
      }
      bucket.push(p)
    }

    const enrichedMessages = messages.map((m) => {
      const rawBucket = partsByMessageId.get(m.id) ?? []
      if (rawBucket.length <= 1) {
        return {
          ...m,
          parts: rawBucket.map((p) => ({
            ...p,
            type: p.type as AgentPart['type']
          }))
        }
      }
      const orderedParts = sortAgentMessageParts(
        rawBucket.map((p) => ({
          ...p,
          type: p.type as AgentPart['type']
        }))
      )
      return {
        ...m,
        parts: orderedParts
      }
    })

    const snapshotRows = await this.db
      .select()
      .from(compressionSnapshotsTable)
      .where(eq(compressionSnapshotsTable.sessionId, sessionId))
    const snapshots = resolveAggregateSnapshots({
      snapshots: snapshotRows.map((snap) => ({
        coveredUpToMessageId: snap.coveredUpToMessageId,
        tailStartMessageId: snap.tailStartMessageId ?? null,
        summaryText: snap.summaryText,
        messageCount: snap.messageCount,
        tokenCount: snap.tokenCount ?? null,
        createdAt:
          snap.createdAt instanceof Date ? snap.createdAt.getTime() : Number(snap.createdAt)
      })),
      messages: enrichedMessages
    })

    return { session, messages: enrichedMessages, snapshots }
  }

  /**
   * 增量热区聚合查询：仅拉取 orderIndex >= minOrderIndex 的未封存尾部消息与 parts，
   * 避免单会话累积数万条消息时每次 flush 都扫描全表 agent_parts。
   */
  async getSessionAggregateFromOrderIndex(
    sessionId: string,
    minOrderIndex: number
  ): Promise<{
    session: Record<string, unknown>
    messages: Array<Record<string, unknown>>
    snapshots: ReturnType<typeof resolveAggregateSnapshots>
    tailCoversLatestSnapshot: boolean
  } | null> {
    const sessionDoc = await this.db
      .select()
      .from(agentSessionsTable)
      .where(eq(agentSessionsTable.id, sessionId))
      .limit(1)
    if (!sessionDoc.length) return null
    const row = sessionDoc[0]
    if (!row) return null
    const { mountedNotebookIds: _ignored, ...sessionRest } = row
    const session = {
      ...sessionRest,
      assistantId: resolveSessionAssistantId(row) ?? row.assistantId
    }

    const enrichedMessages = await getMessagesWithPartsByOrderRange(this.db, sessionId, {
      minOrderIndex
    })

    const snapshotRows = await this.db
      .select()
      .from(compressionSnapshotsTable)
      .where(eq(compressionSnapshotsTable.sessionId, sessionId))
    const snapshots = resolveAggregateSnapshots({
      snapshots: snapshotRows.map((snap) => ({
        coveredUpToMessageId: snap.coveredUpToMessageId,
        tailStartMessageId: snap.tailStartMessageId ?? null,
        summaryText: snap.summaryText,
        messageCount: snap.messageCount,
        tokenCount: snap.tokenCount ?? null,
        createdAt:
          snap.createdAt instanceof Date ? snap.createdAt.getTime() : Number(snap.createdAt)
      })),
      messages: enrichedMessages
    })

    let tailCoversLatestSnapshot = true
    if (snapshots.length > 0) {
      const latest = snapshots.reduce((acc, cur) => (cur.createdAt >= acc.createdAt ? cur : acc))
      if (latest.tailStartMessageId) {
        tailCoversLatestSnapshot = enrichedMessages.some((m) => m.id === latest.tailStartMessageId)
      }
    }

    return {
      session,
      messages: enrichedMessages,
      snapshots,
      tailCoversLatestSnapshot
    }
  }

  async upsertAggregate(
    aggregate: unknown,
    options?: { skipInnerBusyRetry?: boolean }
  ): Promise<void> {
    if (!aggregate || typeof aggregate !== 'object') return
    const payload = aggregate as Record<string, unknown>
    const runOnce = () =>
      this._runWithMutex(async () => {
        const coldPrefixMutation = await this._upsertAggregateInternal(payload)
        const sessionObj = payload.session as { id?: unknown } | undefined
        const sessionId = sessionObj?.id ? String(sessionObj.id) : ''
        if (coldPrefixMutation.kind === 'none') {
          return
        }
        if (coldPrefixMutation.kind === 'hot-tail' && sessionId) {
          recordSessionMessageMutationOrderIndex(
            this.db,
            sessionId,
            coldPrefixMutation.minOrderIndex
          )
          return
        }
        if (sessionId) {
          bumpSessionColdPrefixEpoch(this.db, sessionId)
        } else {
          bumpSessionColdPrefixEpoch(this.db)
        }
      })
    if (options?.skipInnerBusyRetry) {
      await runOnce()
      return
    }
    await runWithSqliteBusyRetry(runOnce)
  }

  private async _runWithMutex<T>(fn: () => Promise<T>): Promise<T> {
    if (!SessionAggregateSync.writeLocked) {
      SessionAggregateSync.writeLocked = true
    } else {
      await new Promise<void>((resolve) => {
        SessionAggregateSync.writeWaiters.push(resolve)
      })
    }
    try {
      return await fn()
    } finally {
      const next = SessionAggregateSync.writeWaiters.shift()
      if (next) next()
      else SessionAggregateSync.writeLocked = false
    }
  }

  async beginStreamingAggregateUpsert(
    session: Record<string, unknown>,
    options?: { preserveCreatedAt?: boolean; skipInnerBusyRetry?: boolean }
  ): Promise<void> {
    if (!session || typeof session !== 'object' || !session.id) return
    const runOnce = () =>
      this._runWithMutex(async () => {
        const stmts = buildBeginStreamingAggregateStatements(session, options)
        await this._executeStatements(stmts)
      })
    if (options?.skipInnerBusyRetry) {
      await runOnce()
      return
    }
    await runWithSqliteBusyRetry(runOnce)
  }

  async appendStreamingAggregateMessages(
    sessionId: string,
    messages: readonly Record<string, unknown>[],
    options?: { skipInnerBusyRetry?: boolean }
  ): Promise<void> {
    if (!sessionId || messages.length === 0) return
    const runOnce = () =>
      this._runWithMutex(async () => {
        const stmts = await buildAppendStreamingMessagesStatements(this.db, sessionId, messages)
        if (stmts.length > 0) {
          await this._executeStatements(stmts)
        }
      })
    if (options?.skipInnerBusyRetry) {
      await runOnce()
      return
    }
    await runWithSqliteBusyRetry(runOnce)
  }

  async finishStreamingAggregateUpsert(
    sessionId: string,
    snapshots: readonly PortableCompressionSnapshot[],
    options?: { skipInnerBusyRetry?: boolean }
  ): Promise<void> {
    if (!sessionId) return
    const runOnce = () =>
      this._runWithMutex(async () => {
        if (snapshots.length > 0) {
          const stmts = buildFinishStreamingSnapshotsStatements(sessionId, snapshots)
          await this._executeStatements(stmts)
        }
        bumpSessionColdPrefixEpoch(this.db, sessionId)
      })
    if (options?.skipInnerBusyRetry) {
      await runOnce()
      return
    }
    await runWithSqliteBusyRetry(runOnce)
  }

  private async _upsertAggregateInternal(
    aggregate: Record<string, unknown>
  ): Promise<UpsertAggregateColdPrefixMutation> {
    const { stmts, onCommitted, coldPrefixMutation } = await buildUpsertAggregateStatements(
      this.db,
      aggregate
    )
    await this._executeStatements(stmts)
    onCommitted?.()
    return coldPrefixMutation
  }

  private async _executeStatements(stmts: AggregateRawSqlStmt[]): Promise<void> {
    const dbRef = this.db as unknown as {
      $client?: RawAggregateClient
      session?: { client?: RawAggregateClient }
    }
    const rawClient = dbRef.$client || dbRef.session?.client

    if (rawClient && typeof rawClient.batch === 'function') {
      await rawClient.batch(stmts)
    } else if (rawClient && typeof rawClient.transaction === 'function') {
      const runTx = rawClient.transaction((statements: AggregateRawSqlStmt[]) => {
        const stmtCache = new Map<string, { run: (...args: unknown[]) => unknown }>()
        for (const stmt of statements) {
          let prepared = stmtCache.get(stmt.sql)
          if (!prepared) {
            prepared = rawClient.prepare!(stmt.sql)
            stmtCache.set(stmt.sql, prepared)
          }
          prepared.run(...(stmt.args || []))
        }
      })
      runTx(stmts)
    } else if (rawClient && typeof rawClient.withTransactionAsync === 'function') {
      await rawClient.withTransactionAsync(async () => {
        for (const stmt of stmts) {
          await rawClient.runAsync!(stmt.sql, stmt.args ?? [])
        }
      })
    } else if (rawClient && typeof rawClient.runAsync === 'function') {
      const canExecTx = typeof rawClient.execAsync === 'function'
      if (canExecTx) await rawClient.execAsync!('BEGIN IMMEDIATE')
      try {
        for (const stmt of stmts) {
          await rawClient.runAsync(stmt.sql, stmt.args ?? [])
        }
        if (canExecTx) await rawClient.execAsync!('COMMIT')
      } catch (err) {
        if (canExecTx) await rawClient.execAsync!('ROLLBACK').catch(() => undefined)
        throw err
      }
    } else if (rawClient && typeof rawClient.execAsync === 'function') {
      for (const stmt of stmts) {
        await rawClient.execAsync(stmt.sql, stmt.args ?? [])
      }
    }
  }
}

interface RawAggregateClient {
  batch?: (stmts: AggregateRawSqlStmt[]) => Promise<unknown>
  transaction?: (
    fn: (statements: AggregateRawSqlStmt[]) => void
  ) => (s: AggregateRawSqlStmt[]) => void
  prepare?: (sqlText: string) => { run: (...args: unknown[]) => unknown }
  withTransactionAsync?: (fn: () => Promise<void>) => Promise<void>
  runAsync?: (sqlText: string, args: unknown[]) => Promise<unknown>
  execAsync?: (sqlText: string, args?: unknown[]) => Promise<unknown>
}
