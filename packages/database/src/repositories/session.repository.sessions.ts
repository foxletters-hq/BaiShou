import { eq, desc, or, sql, and, inArray, isNull } from 'drizzle-orm'
import type { InferSelectModel } from 'drizzle-orm'
import { DEFAULT_LATTE_ASSISTANT_ID, SYSTEM_LATTE_ASSISTANT_ID } from '@baishou/shared'
import type { AppDatabase } from '../types'
import { agentSessionsTable } from '../schema/agent-sessions'
import { agentMessagesTable as messagesTbl } from '../schema/agent-messages'
import { agentPartsTable as partsTbl } from '../schema/agent-parts'
import { compressionSnapshotsTable } from '../schema/compression-snapshots'
import type { InsertSessionInput } from './session.repository.types'
import { usesSyncTransaction } from './session.repository.utils'
import {
  hasAgentMessagesFtsTable,
  syncAgentPartsFtsAsync,
  syncAgentPartsFtsSync
} from '../utils/agent-messages-fts.util'
import {
  enrichSessionsWithSnippetsDb,
  findSessionIdsMatchingMessageContentDb,
  normalizeSessionAssistantId,
  normalizeSessionRow,
  resolveInsertVaultId
} from './session.repository.sessions-search'

export type AgentSessionRow = Omit<
  InferSelectModel<typeof agentSessionsTable>,
  'mountedNotebookIds'
> & {
  snippet?: string
}

const SESSION_SQL_IN_CHUNK = 350

export class SessionCrudOps {
  constructor(private readonly db: AppDatabase) {}

  async upsertSession(input: InsertSessionInput): Promise<void> {
    const vaultId = resolveInsertVaultId(input.vaultId)
    const providerId = input.providerId || 'default'
    const modelId = input.modelId || 'default'
    const assistantId = normalizeSessionAssistantId(input.assistantId) ?? input.assistantId
    const now = new Date()

    await this.db
      .insert(agentSessionsTable)
      .values({
        id: input.id,
        title: input.title,
        vaultId,
        assistantId,
        systemPrompt: input.systemPrompt,
        providerId,
        modelId,
        createdAt: now,
        updatedAt: now
      })
      .onConflictDoUpdate({
        target: [agentSessionsTable.id],
        set: {
          title: input.title,
          vaultId,
          updatedAt: now,
          ...(assistantId ? { assistantId } : {}),
          ...(input.providerId ? { providerId } : {}),
          ...(input.modelId ? { modelId } : {})
        }
      })
  }

  async updateTokenUsage(
    id: string,
    inputTokens: number,
    outputTokens: number,
    costMicros: number = 0,
    cacheReadInputTokens: number = 0,
    cacheWriteInputTokens: number = 0
  ): Promise<void> {
    await this.db
      .update(agentSessionsTable)
      .set({
        totalInputTokens: sql`${agentSessionsTable.totalInputTokens} + ${inputTokens}`,
        totalOutputTokens: sql`${agentSessionsTable.totalOutputTokens} + ${outputTokens}`,
        totalCacheReadInputTokens: sql`${agentSessionsTable.totalCacheReadInputTokens} + ${cacheReadInputTokens}`,
        totalCacheWriteInputTokens: sql`${agentSessionsTable.totalCacheWriteInputTokens} + ${cacheWriteInputTokens}`,
        totalCostMicros: sql`${agentSessionsTable.totalCostMicros} + ${costMicros}`,
        updatedAt: new Date()
      })
      .where(eq(agentSessionsTable.id, id))
  }

  async findAllSessions(
    limit: number = 20,
    offset: number = 0,
    assistantId?: string,
    searchQuery?: string,
    vaultId?: string | string[] | null
  ): Promise<AgentSessionRow[]> {
    const rawIds = Array.isArray(vaultId) ? vaultId : vaultId ? [vaultId] : []
    const normalizedVaultIds = Array.from(
      new Set(
        rawIds
          .map((id) => (typeof id === 'string' && id.trim() ? resolveInsertVaultId(id.trim()) : ''))
          .filter(Boolean)
      )
    )
    if (normalizedVaultIds.length === 0) {
      console.warn('[SessionRepo] findAllSessions refused: vaultId is required (fail-closed)')
      return []
    }

    return this.querySessions({
      limit,
      offset,
      assistantId,
      searchQuery,
      vaultIds: normalizedVaultIds
    })
  }

  async findAllSessionsAcrossVaults(
    limit: number = 20,
    offset: number = 0,
    assistantId?: string,
    searchQuery?: string
  ): Promise<AgentSessionRow[]> {
    return this.querySessions({
      limit,
      offset,
      assistantId,
      searchQuery,
      vaultIds: null
    })
  }

  /**
   * 磁盘 Reconcile / 全扫专用轻量元数据查询：仅取 id / vaultId / updatedAt 三列，
   * 避免拉取 systemPrompt / instructionState 等大字段与逐行对象规范化拷贝。
   */
  async listSessionSyncMetadata(): Promise<
    Array<{ id: string; vaultId: string; updatedAt: Date }>
  > {
    return this.db
      .select({
        id: agentSessionsTable.id,
        vaultId: agentSessionsTable.vaultId,
        updatedAt: agentSessionsTable.updatedAt
      })
      .from(agentSessionsTable)
  }

  private async querySessions(params: {
    limit: number
    offset: number
    assistantId?: string
    searchQuery?: string
    vaultIds: string[] | null
  }): Promise<AgentSessionRow[]> {
    const { limit, offset, assistantId, searchQuery, vaultIds } = params
    let matchedSessionIds: string[] = []

    if (searchQuery && searchQuery.trim()) {
      matchedSessionIds = await findSessionIdsMatchingMessageContentDb(
        this.db,
        searchQuery,
        vaultIds,
        assistantId
      )
    }

    let q = this.db.select().from(agentSessionsTable)
    const conditions: any[] = []

    if (vaultIds && vaultIds.length > 0) {
      if (vaultIds.length === 1) {
        conditions.push(eq(agentSessionsTable.vaultId, vaultIds[0]!))
      } else {
        conditions.push(inArray(agentSessionsTable.vaultId, vaultIds))
      }
    }

    const normalizedAssistantId = assistantId?.trim()
    if (normalizedAssistantId) {
      if (
        normalizedAssistantId === SYSTEM_LATTE_ASSISTANT_ID ||
        normalizedAssistantId === DEFAULT_LATTE_ASSISTANT_ID
      ) {
        conditions.push(
          or(
            inArray(agentSessionsTable.assistantId, [
              SYSTEM_LATTE_ASSISTANT_ID,
              DEFAULT_LATTE_ASSISTANT_ID
            ]),
            isNull(agentSessionsTable.assistantId),
            eq(agentSessionsTable.assistantId, '')
          )
        )
      } else {
        conditions.push(eq(agentSessionsTable.assistantId, normalizedAssistantId))
      }
    }

    if (searchQuery && searchQuery.trim()) {
      const titlePattern = `%${searchQuery.replace(/[%_\\]/g, '\\$&')}%`
      const titleCond = sql`${agentSessionsTable.title} LIKE ${titlePattern} ESCAPE '\\'`

      if (matchedSessionIds.length > 0) {
        const idChunks: ReturnType<typeof inArray>[] = []
        for (let i = 0; i < matchedSessionIds.length; i += SESSION_SQL_IN_CHUNK) {
          idChunks.push(
            inArray(agentSessionsTable.id, matchedSessionIds.slice(i, i + SESSION_SQL_IN_CHUNK))
          )
        }
        conditions.push(or(titleCond, ...idChunks))
      } else {
        conditions.push(titleCond)
      }
    }

    if (conditions.length > 0) {
      q = (conditions.length === 1 ? q.where(conditions[0]!) : q.where(and(...conditions))) as any
    }

    let finalQuery: any = q.orderBy(
      desc(agentSessionsTable.isPinned),
      desc(agentSessionsTable.updatedAt),
      desc(agentSessionsTable.id)
    )

    if (limit > 0) {
      finalQuery = finalQuery.limit(limit).offset(offset)
    }

    const results: AgentSessionRow[] = (
      (await finalQuery) as InferSelectModel<typeof agentSessionsTable>[]
    ).map((row) => normalizeSessionRow(row))

    if (vaultIds !== null && results.length > 0 && (limit > 0 || results.length <= 200)) {
      await enrichSessionsWithSnippetsDb(this.db, results, searchQuery)
    }

    return results
  }

  async updateSessionVaultId(sessionId: string, vaultId: string): Promise<void> {
    const normalized = resolveInsertVaultId(vaultId)
    await this.db
      .update(agentSessionsTable)
      .set({ vaultId: normalized, updatedAt: new Date() })
      .where(eq(agentSessionsTable.id, sessionId))
  }

  async updateSessionTitle(sessionId: string, title: string): Promise<void> {
    await this.db
      .update(agentSessionsTable)
      .set({ title, updatedAt: new Date() })
      .where(eq(agentSessionsTable.id, sessionId))
  }

  async updateSessionDialogueModel(
    sessionId: string,
    providerId: string,
    modelId: string
  ): Promise<void> {
    await this.db
      .update(agentSessionsTable)
      .set({ providerId, modelId, updatedAt: new Date() })
      .where(eq(agentSessionsTable.id, sessionId))
  }

  async deleteSessions(ids: string[]): Promise<void> {
    const uniqueIds = [...new Set(ids.filter(Boolean))]
    if (uniqueIds.length === 0) return

    if (usesSyncTransaction(this.db)) {
      await (this.db as any).transaction((tx: any) => {
        for (let i = 0; i < uniqueIds.length; i += SESSION_SQL_IN_CHUNK) {
          const chunk = uniqueIds.slice(i, i + SESSION_SQL_IN_CHUNK)
          tx.delete(agentSessionsTable).where(inArray(agentSessionsTable.id, chunk)).run()
          tx.delete(messagesTbl).where(inArray(messagesTbl.sessionId, chunk)).run()
          tx.delete(partsTbl).where(inArray(partsTbl.sessionId, chunk)).run()
          tx.delete(compressionSnapshotsTable)
            .where(inArray(compressionSnapshotsTable.sessionId, chunk))
            .run()
        }
      })
      return
    }

    await this.db.transaction(async (tx) => {
      for (let i = 0; i < uniqueIds.length; i += SESSION_SQL_IN_CHUNK) {
        const chunk = uniqueIds.slice(i, i + SESSION_SQL_IN_CHUNK)
        await tx.delete(agentSessionsTable).where(inArray(agentSessionsTable.id, chunk))
        await tx.delete(messagesTbl).where(inArray(messagesTbl.sessionId, chunk))
        await tx.delete(partsTbl).where(inArray(partsTbl.sessionId, chunk))
        await tx
          .delete(compressionSnapshotsTable)
          .where(inArray(compressionSnapshotsTable.sessionId, chunk))
      }
    })
  }

  async getSessionById(sessionId: string): Promise<any> {
    const docs = await this.db
      .select()
      .from(agentSessionsTable)
      .where(eq(agentSessionsTable.id, sessionId))
      .limit(1)
    const row = docs[0]
    return row ? normalizeSessionRow(row) : null
  }

  async getSessionInstructionState(sessionId: string): Promise<string | null> {
    const docs = await this.db
      .select({ instructionState: agentSessionsTable.instructionState })
      .from(agentSessionsTable)
      .where(eq(agentSessionsTable.id, sessionId))
      .limit(1)
    const raw = docs[0]?.instructionState
    return typeof raw === 'string' && raw.trim() ? raw : null
  }

  async updateSessionInstructionState(sessionId: string, state: string | null): Promise<void> {
    await this.db
      .update(agentSessionsTable)
      .set({ instructionState: state, updatedAt: new Date() })
      .where(eq(agentSessionsTable.id, sessionId))
  }

  async togglePin(id: string, isPinned: boolean): Promise<void> {
    await this.db
      .update(agentSessionsTable)
      .set({ isPinned, updatedAt: new Date() })
      .where(eq(agentSessionsTable.id, id))
  }

  async updatePartsDataFallback(partIds: string[], fallbackData: unknown): Promise<void> {
    const uniqueIds = [...new Set(partIds.filter(Boolean))]
    if (uniqueIds.length === 0) return
    const hasFts = await hasAgentMessagesFtsTable(this.db)
    const typeById = new Map<string, string>()
    if (hasFts) {
      for (let i = 0; i < uniqueIds.length; i += SESSION_SQL_IN_CHUNK) {
        const chunk = uniqueIds.slice(i, i + SESSION_SQL_IN_CHUNK)
        const rows = await this.db
          .select({ id: partsTbl.id, type: partsTbl.type })
          .from(partsTbl)
          .where(inArray(partsTbl.id, chunk))
        for (const row of rows) typeById.set(row.id, row.type)
      }
    }
    for (let i = 0; i < uniqueIds.length; i += SESSION_SQL_IN_CHUNK) {
      const chunk = uniqueIds.slice(i, i + SESSION_SQL_IN_CHUNK)
      await this.db.update(partsTbl).set({ data: fallbackData }).where(inArray(partsTbl.id, chunk))
      if (hasFts) {
        const ftsParts = chunk
          .filter((id) => typeById.has(id))
          .map((id) => ({ id, type: typeById.get(id)!, data: fallbackData }))
        await syncAgentPartsFtsAsync(this.db, ftsParts, { deleteExistingIds: chunk })
      }
    }
  }

  async updatePartsDataById(updates: Array<{ id: string; data: unknown }>): Promise<void> {
    if (updates.length === 0) return
    const hasFts = await hasAgentMessagesFtsTable(this.db)
    const typeById = new Map<string, string>()
    if (hasFts) {
      const ids = [...new Set(updates.map((u) => u.id).filter(Boolean))]
      for (let i = 0; i < ids.length; i += SESSION_SQL_IN_CHUNK) {
        const chunk = ids.slice(i, i + SESSION_SQL_IN_CHUNK)
        const rows = await this.db
          .select({ id: partsTbl.id, type: partsTbl.type })
          .from(partsTbl)
          .where(inArray(partsTbl.id, chunk))
        for (const row of rows) typeById.set(row.id, row.type)
      }
    }
    const ftsParts = hasFts
      ? updates
          .filter((u) => typeById.has(u.id))
          .map((u) => ({ id: u.id, type: typeById.get(u.id)!, data: u.data }))
      : []
    const deleteIds = hasFts ? updates.map((u) => u.id) : []

    if (usesSyncTransaction(this.db)) {
      await (
        this.db as unknown as { transaction: (fn: (tx: unknown) => void) => Promise<void> }
      ).transaction((rawTx) => {
        const tx = rawTx as {
          update: AppDatabase['update']
          run: (query: ReturnType<typeof sql>) => void
        }
        for (const update of updates) {
          ;(
            tx
              .update(partsTbl)
              .set({ data: update.data })
              .where(eq(partsTbl.id, update.id)) as unknown as {
              run: () => void
            }
          ).run()
        }
        if (hasFts) {
          syncAgentPartsFtsSync(tx, ftsParts, { deleteExistingIds: deleteIds })
        }
      })
      return
    }

    await this.db.transaction(async (tx) => {
      for (const update of updates) {
        await tx.update(partsTbl).set({ data: update.data }).where(eq(partsTbl.id, update.id))
      }
      if (hasFts) {
        await syncAgentPartsFtsAsync(tx, ftsParts, { deleteExistingIds: deleteIds })
      }
    })
  }
}
