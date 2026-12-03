import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import { GRAPH_SQL_IN_CHUNK } from '@baishou/shared'
import { graphEdgesTable, graphNodeAliasesTable, graphNodesTable } from '../schema/graph'
import type { AppDatabase } from '../types'
import { chunkIds } from './graph.repository.shared'

export async function supersedeEdgeDb(
  database: AppDatabase,
  edgeId: string,
  validTo: number
): Promise<void> {
  await database
    .update(graphEdgesTable)
    .set({
      isCurrent: false,
      validTo: new Date(validTo),
      updatedAt: new Date()
    })
    .where(eq(graphEdgesTable.id, edgeId))
}

export async function supersedeEdgesBySourceRefDb(
  database: AppDatabase,
  vaultId: string,
  sourceRef: string,
  opts?: { keepUserOrigin?: boolean; exceptIds?: ReadonlySet<string> }
): Promise<void> {
  const now = Date.now()
  const rows = await database
    .select({ id: graphEdgesTable.id, origin: graphEdgesTable.origin })
    .from(graphEdgesTable)
    .where(
      and(
        eq(graphEdgesTable.vaultId, vaultId),
        eq(graphEdgesTable.sourceRef, sourceRef),
        eq(graphEdgesTable.isCurrent, true),
        isNull(graphEdgesTable.deletedAt)
      )
    )
  const targetIds: string[] = []
  for (const row of rows) {
    if (opts?.keepUserOrigin && row.origin === 'user') continue
    if (opts?.exceptIds?.has(row.id)) continue
    targetIds.push(row.id)
  }
  if (targetIds.length === 0) return
  const validToDate = new Date(now)
  const updatedDate = new Date()
  for (const part of chunkIds(targetIds, GRAPH_SQL_IN_CHUNK)) {
    if (part.length === 0) continue
    await database
      .update(graphEdgesTable)
      .set({
        isCurrent: false,
        validTo: validToDate,
        updatedAt: updatedDate
      })
      .where(inArray(graphEdgesTable.id, part))
  }
}

export async function softDeleteNodeDb(
  database: AppDatabase,
  id: string,
  opts?: { cascadeEdges?: boolean }
): Promise<void> {
  if (opts?.cascadeEdges !== false) {
    await database
      .delete(graphEdgesTable)
      .where(or(eq(graphEdgesTable.fromId, id), eq(graphEdgesTable.toId, id)))
  }
  await database.delete(graphNodeAliasesTable).where(eq(graphNodeAliasesTable.nodeId, id))
  await database.delete(graphNodesTable).where(eq(graphNodesTable.id, id))
}

export async function softDeleteNodesBatchDb(
  database: AppDatabase,
  ids: string[],
  opts?: { cascadeEdges?: boolean }
): Promise<void> {
  const uniqueIds = [...new Set(ids.filter(Boolean))]
  if (uniqueIds.length === 0) return
  if (opts?.cascadeEdges !== false) {
    const half = Math.max(50, Math.floor(GRAPH_SQL_IN_CHUNK / 2))
    for (const part of chunkIds(uniqueIds, half)) {
      if (part.length === 0) continue
      await database
        .delete(graphEdgesTable)
        .where(or(inArray(graphEdgesTable.fromId, part), inArray(graphEdgesTable.toId, part)))
    }
  }
  for (const part of chunkIds(uniqueIds, GRAPH_SQL_IN_CHUNK)) {
    if (part.length === 0) continue
    await database.delete(graphNodeAliasesTable).where(inArray(graphNodeAliasesTable.nodeId, part))
    await database.delete(graphNodesTable).where(inArray(graphNodesTable.id, part))
  }
}

export async function remapEdgeEndpointsDb(
  database: AppDatabase,
  vaultId: string,
  fromId: string,
  toId: string
): Promise<void> {
  if (!fromId || !toId || fromId === toId) return
  const now = new Date()
  await database
    .update(graphEdgesTable)
    .set({ fromId: toId, updatedAt: now })
    .where(
      and(
        eq(graphEdgesTable.vaultId, vaultId),
        eq(graphEdgesTable.fromId, fromId),
        isNull(graphEdgesTable.deletedAt)
      )
    )
  await database
    .update(graphEdgesTable)
    .set({ toId: toId, updatedAt: now })
    .where(
      and(
        eq(graphEdgesTable.vaultId, vaultId),
        eq(graphEdgesTable.toId, fromId),
        isNull(graphEdgesTable.deletedAt)
      )
    )
}

export async function softDeleteEdgeDb(database: AppDatabase, id: string): Promise<void> {
  await database.delete(graphEdgesTable).where(eq(graphEdgesTable.id, id))
}

export async function softDeleteEdgesBatchDb(database: AppDatabase, ids: string[]): Promise<void> {
  const uniqueIds = [...new Set(ids.filter(Boolean))]
  if (uniqueIds.length === 0) return
  for (const part of chunkIds(uniqueIds, GRAPH_SQL_IN_CHUNK)) {
    if (part.length === 0) continue
    await database.delete(graphEdgesTable).where(inArray(graphEdgesTable.id, part))
  }
}

export async function recountMentionsDb(
  database: AppDatabase,
  vaultId: string,
  nodeIds?: string[]
): Promise<void> {
  const ids =
    nodeIds && nodeIds.length > 0
      ? nodeIds
      : (
          await database
            .select({ id: graphNodesTable.id })
            .from(graphNodesTable)
            .where(and(eq(graphNodesTable.vaultId, vaultId), isNull(graphNodesTable.deletedAt)))
        ).map((r) => r.id)

  const counts = new Map<string, number>()
  for (const id of ids) counts.set(id, 0)

  const half = Math.max(50, Math.floor(GRAPH_SQL_IN_CHUNK / 2))
  for (const part of chunkIds(ids, half)) {
    const rows = await database
      .select({ fromId: graphEdgesTable.fromId, toId: graphEdgesTable.toId })
      .from(graphEdgesTable)
      .where(
        and(
          eq(graphEdgesTable.vaultId, vaultId),
          eq(graphEdgesTable.isCurrent, true),
          isNull(graphEdgesTable.deletedAt),
          or(inArray(graphEdgesTable.fromId, part), inArray(graphEdgesTable.toId, part))
        )
      )
    for (const e of rows) {
      if (counts.has(e.fromId)) counts.set(e.fromId, (counts.get(e.fromId) ?? 0) + 1)
      if (counts.has(e.toId)) counts.set(e.toId, (counts.get(e.toId) ?? 0) + 1)
    }
  }

  const now = new Date()
  const entries = [...counts.entries()]
  for (const part of chunkIds(entries, 80)) {
    if (part.length === 0) continue
    const cases = part.map(([id, count]) => sql`WHEN ${id} THEN ${count}`)
    const partIds = part.map(([id]) => id)
    await database
      .update(graphNodesTable)
      .set({
        mentionCount: sql`CASE id ${sql.join(cases, sql` `)} ELSE ${graphNodesTable.mentionCount} END`,
        updatedAt: now
      })
      .where(inArray(graphNodesTable.id, partIds))
  }
}

export async function deleteAllForVaultDb(database: AppDatabase, vaultId: string): Promise<void> {
  const id = vaultId.trim()
  if (!id) throw new Error('deleteAllForVault: vaultId is required')
  await database.delete(graphNodeAliasesTable).where(eq(graphNodeAliasesTable.vaultId, id))
  await database.delete(graphEdgesTable).where(eq(graphEdgesTable.vaultId, id))
  await database.delete(graphNodesTable).where(eq(graphNodesTable.vaultId, id))
}
