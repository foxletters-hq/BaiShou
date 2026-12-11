import { and, desc, eq, inArray, isNull, like, ne, or, sql } from 'drizzle-orm'
import {
  GRAPH_SQL_IN_CHUNK,
  entityAlignKey,
  normalizeGraphName,
  uniqueNonEmptyIds
} from '@baishou/shared'
import {
  graphEdgesTable,
  graphNodeAliasesTable,
  graphNodesTable,
  type GraphNodeType
} from '../schema/graph'
import type { AppDatabase } from '../types'
import { getGlobalGraphDb } from './graph.repository.global'
import { searchGraphNodesByName } from './graph.repository.search'
import {
  chunkIds,
  compareDiscriminatorAsc,
  GRAPH_NODE_ROW_COLUMNS,
  mapEdge,
  mapNode,
  mapRawGraphEdge,
  selectGraphNodesByIds
} from './graph.repository.shared'
import type { GraphEdgeRow, GraphNodeRow } from './graph.repository.types'

export class GraphQueryOps {
  constructor(private readonly database: AppDatabase) {}

  async findNodesByNameOrAlias(
    vaultId: string,
    name: string,
    type?: GraphNodeType | string
  ): Promise<GraphNodeRow[]> {
    const normalized = normalizeGraphName(name)
    if (!normalized) return []
    const typed = type?.trim()

    const nameConditions = [
      eq(graphNodesTable.vaultId, vaultId),
      eq(graphNodesTable.nameNormalized, normalized),
      isNull(graphNodesTable.deletedAt)
    ]
    if (typed) nameConditions.push(eq(graphNodesTable.nodeType, typed))

    const byName = await this.database
      .select(GRAPH_NODE_ROW_COLUMNS)
      .from(graphNodesTable)
      .where(and(...nameConditions))

    const seen = new Map<string, GraphNodeRow>()
    for (const row of byName) seen.set(row.id, mapNode(row))

    const aliasHits = await this.database
      .select({ nodeId: graphNodeAliasesTable.nodeId })
      .from(graphNodeAliasesTable)
      .where(
        and(
          eq(graphNodeAliasesTable.vaultId, vaultId),
          eq(graphNodeAliasesTable.aliasNormalized, normalized)
        )
      )
    const missingAliasIds = aliasHits.map((hit) => hit.nodeId).filter((nodeId) => !seen.has(nodeId))
    if (missingAliasIds.length > 0) {
      const aliasNodes = await this.getNodesByIds(vaultId, missingAliasIds)
      for (const node of aliasNodes) {
        if (typed && node.nodeType !== typed) continue
        seen.set(node.id, node)
      }
    }

    return [...seen.values()].sort((a, b) =>
      compareDiscriminatorAsc(a.discriminator, b.discriminator)
    )
  }

  async findNodesByNamesOrAliasesBatch(
    vaultId: string,
    queries: ReadonlyArray<{ name: string; type?: GraphNodeType | string }>
  ): Promise<Map<string, GraphNodeRow[]>> {
    const out = new Map<string, GraphNodeRow[]>()
    const normalizedSet = new Set<string>()
    for (const q of queries) {
      const normalized = normalizeGraphName(q.name)
      if (normalized) normalizedSet.add(normalized)
    }
    if (normalizedSet.size === 0) return out

    const normalizedNames = [...normalizedSet]
    const nodesById = new Map<string, GraphNodeRow>()
    const byNameNorm = new Map<string, GraphNodeRow[]>()

    for (const part of chunkIds(normalizedNames, GRAPH_SQL_IN_CHUNK)) {
      const rows = await this.database
        .select(GRAPH_NODE_ROW_COLUMNS)
        .from(graphNodesTable)
        .where(
          and(
            eq(graphNodesTable.vaultId, vaultId),
            inArray(graphNodesTable.nameNormalized, part),
            isNull(graphNodesTable.deletedAt)
          )
        )
      for (const row of rows) {
        const mapped = mapNode(row)
        nodesById.set(mapped.id, mapped)
        const list = byNameNorm.get(mapped.nameNormalized)
        if (list) list.push(mapped)
        else byNameNorm.set(mapped.nameNormalized, [mapped])
      }
    }

    const aliasNodeIdsByNorm = new Map<string, string[]>()
    const missingAliasNodeIds: string[] = []
    for (const part of chunkIds(normalizedNames, GRAPH_SQL_IN_CHUNK)) {
      const aliasHits = await this.database
        .select({
          nodeId: graphNodeAliasesTable.nodeId,
          aliasNormalized: graphNodeAliasesTable.aliasNormalized
        })
        .from(graphNodeAliasesTable)
        .where(
          and(
            eq(graphNodeAliasesTable.vaultId, vaultId),
            inArray(graphNodeAliasesTable.aliasNormalized, part)
          )
        )
      for (const hit of aliasHits) {
        const list = aliasNodeIdsByNorm.get(hit.aliasNormalized)
        if (list) list.push(hit.nodeId)
        else aliasNodeIdsByNorm.set(hit.aliasNormalized, [hit.nodeId])
        if (!nodesById.has(hit.nodeId)) {
          missingAliasNodeIds.push(hit.nodeId)
        }
      }
    }

    const uniqueMissingIds = uniqueNonEmptyIds(missingAliasNodeIds)
    if (uniqueMissingIds.length > 0) {
      const aliasNodes = await this.getNodesByIds(vaultId, uniqueMissingIds)
      for (const node of aliasNodes) {
        nodesById.set(node.id, node)
      }
    }

    for (const q of queries) {
      const normalized = normalizeGraphName(q.name)
      if (!normalized) continue
      const key = entityAlignKey(q.type ?? '', q.name)
      if (out.has(key)) continue
      const typed = q.type?.trim()
      const seen = new Map<string, GraphNodeRow>()

      for (const node of byNameNorm.get(normalized) ?? []) {
        if (typed && node.nodeType !== typed) continue
        seen.set(node.id, node)
      }
      for (const nodeId of aliasNodeIdsByNorm.get(normalized) ?? []) {
        if (seen.has(nodeId)) continue
        const node = nodesById.get(nodeId)
        if (!node) continue
        if (typed && node.nodeType !== typed) continue
        seen.set(node.id, node)
      }

      out.set(
        key,
        [...seen.values()].sort((a, b) => compareDiscriminatorAsc(a.discriminator, b.discriminator))
      )
    }

    return out
  }

  async findNodeByNameOrAlias(
    vaultId: string,
    name: string,
    type?: GraphNodeType | string
  ): Promise<GraphNodeRow | null> {
    const nodes = await this.findNodesByNameOrAlias(vaultId, name, type)
    const typed = type?.trim()
    if (typed) return nodes[0] ?? null
    // 未指定类型时跨类型多命中仍闭口，避免把「苹果人」和「苹果主题」合成一条
    const types = new Set(nodes.map((row) => row.nodeType))
    if (types.size !== 1) return null
    return nodes[0] ?? null
  }

  async searchNodesByName(
    vaultId: string,
    query: string,
    opts?: { nodeTypes?: Array<GraphNodeType | string>; limit?: number; approvedOnly?: boolean }
  ): Promise<GraphNodeRow[]> {
    return searchGraphNodesByName(this.database, vaultId, query, opts)
  }

  async getGlobalGraph(opts: {
    vaultId: string
    maxNodes?: number
    minMentionCount?: number
    nodeTypes?: Array<GraphNodeType | string>
    /** Inclusive YYYY-MM range; when set, graph includes edges and nodes in that window. */
    monthRange?: { startMonth: string; endMonth: string }
  }): Promise<{ nodes: GraphNodeRow[]; edges: GraphEdgeRow[] }> {
    return getGlobalGraphDb(this.database, opts)
  }

  async getNodesByIds(vaultId: string, ids: string[]): Promise<GraphNodeRow[]> {
    const unique = uniqueNonEmptyIds(ids)
    if (unique.length === 0) return []
    return selectGraphNodesByIds(this.database, vaultId, unique)
  }

  async getNodeById(id: string, vaultId?: string): Promise<GraphNodeRow | null> {
    const conditions = [eq(graphNodesTable.id, id), isNull(graphNodesTable.deletedAt)]
    if (vaultId) conditions.push(eq(graphNodesTable.vaultId, vaultId))
    const rows = await this.database
      .select(GRAPH_NODE_ROW_COLUMNS)
      .from(graphNodesTable)
      .where(and(...conditions))
      .limit(1)
    return rows[0] ? mapNode(rows[0]) : null
  }

  async getEdgeById(id: string, vaultId?: string): Promise<GraphEdgeRow | null> {
    const conditions = [eq(graphEdgesTable.id, id), isNull(graphEdgesTable.deletedAt)]
    if (vaultId) conditions.push(eq(graphEdgesTable.vaultId, vaultId))
    const rows = await this.database
      .select()
      .from(graphEdgesTable)
      .where(and(...conditions))
      .limit(1)
    return rows[0] ? mapEdge(rows[0]) : null
  }

  async listEdgesTouching(vaultId: string, nodeId: string): Promise<GraphEdgeRow[]> {
    // 单条 UNION SQL 一次往返，两侧分支分别精确命中 graph_edges_vault_from_live / to_live 复合部分索引
    if (typeof (this.database as { all?: unknown }).all === 'function') {
      const rows = (await this.database.all(sql`
        SELECT id, vault_id, from_id, to_id, edge_type, props_json, valid_from, valid_to,
               is_current, source_kind, source_ref, source_excerpt, source_content_hash,
               confidence, origin, review_status, shard_month, created_at, updated_at, deleted_at
        FROM graph_edges
        WHERE vault_id = ${vaultId} AND deleted_at IS NULL AND from_id = ${nodeId}
        UNION
        SELECT id, vault_id, from_id, to_id, edge_type, props_json, valid_from, valid_to,
               is_current, source_kind, source_ref, source_excerpt, source_content_hash,
               confidence, origin, review_status, shard_month, created_at, updated_at, deleted_at
        FROM graph_edges
        WHERE vault_id = ${vaultId} AND deleted_at IS NULL AND to_id = ${nodeId}
      `)) as Array<Record<string, unknown>>
      return rows.map(mapRawGraphEdge)
    }
    const rows = await this.database
      .select()
      .from(graphEdgesTable)
      .where(
        and(
          eq(graphEdgesTable.vaultId, vaultId),
          isNull(graphEdgesTable.deletedAt),
          or(eq(graphEdgesTable.fromId, nodeId), eq(graphEdgesTable.toId, nodeId))
        )
      )
    return rows.map(mapEdge)
  }

  async listNodeIds(vaultId: string): Promise<string[]> {
    const rows = await this.database
      .select({ id: graphNodesTable.id })
      .from(graphNodesTable)
      .where(and(eq(graphNodesTable.vaultId, vaultId), isNull(graphNodesTable.deletedAt)))
    return rows.map((r) => r.id)
  }

  async listEdgeIds(vaultId: string): Promise<string[]> {
    const rows = await this.database
      .select({ id: graphEdgesTable.id })
      .from(graphEdgesTable)
      .where(and(eq(graphEdgesTable.vaultId, vaultId), isNull(graphEdgesTable.deletedAt)))
    return rows.map((r) => r.id)
  }

  async hasAnyLiveNodeOrEdge(vaultId: string): Promise<boolean> {
    const nodeRows = await this.database
      .select({ id: graphNodesTable.id })
      .from(graphNodesTable)
      .where(and(eq(graphNodesTable.vaultId, vaultId), isNull(graphNodesTable.deletedAt)))
      .limit(1)
    if (nodeRows.length > 0) return true
    const edgeRows = await this.database
      .select({ id: graphEdgesTable.id })
      .from(graphEdgesTable)
      .where(and(eq(graphEdgesTable.vaultId, vaultId), isNull(graphEdgesTable.deletedAt)))
      .limit(1)
    return edgeRows.length > 0
  }

  async listLiveNodeRefs(vaultId: string): Promise<Array<{ id: string; shardMonth: string }>> {
    const rows = await this.database
      .select({ id: graphNodesTable.id, shardMonth: graphNodesTable.shardMonth })
      .from(graphNodesTable)
      .where(and(eq(graphNodesTable.vaultId, vaultId), isNull(graphNodesTable.deletedAt)))
    return rows.map((r) => ({ id: r.id, shardMonth: r.shardMonth ?? '' }))
  }

  async listLiveEdgeRefs(vaultId: string): Promise<Array<{ id: string; shardMonth: string }>> {
    const rows = await this.database
      .select({ id: graphEdgesTable.id, shardMonth: graphEdgesTable.shardMonth })
      .from(graphEdgesTable)
      .where(and(eq(graphEdgesTable.vaultId, vaultId), isNull(graphEdgesTable.deletedAt)))
    return rows.map((r) => ({ id: r.id, shardMonth: r.shardMonth ?? '' }))
  }

  private liveNodeFilters(vaultId: string, keyword?: string) {
    const vid = vaultId.trim()
    const filters = [
      eq(graphNodesTable.vaultId, vid),
      isNull(graphNodesTable.deletedAt),
      ne(graphNodesTable.reviewStatus, 'rejected')
    ]
    const q = keyword?.trim()
    if (q) {
      const pattern = `%${q}%`
      filters.push(
        or(
          like(graphNodesTable.name, pattern),
          like(graphNodesTable.summary, pattern),
          like(graphNodesTable.discriminator, pattern),
          like(graphNodesTable.nodeType, pattern)
        )!
      )
    }
    return { vid, filters }
  }

  async listLiveNodesPage(
    vaultId: string,
    options?: { keyword?: string; limit?: number; offset?: number }
  ): Promise<GraphNodeRow[]> {
    const { vid, filters } = this.liveNodeFilters(vaultId, options?.keyword)
    if (!vid) return []
    const limit = Math.max(1, options?.limit ?? 20)
    const offset = Math.max(0, options?.offset ?? 0)
    const rows = await this.database
      .select(GRAPH_NODE_ROW_COLUMNS)
      .from(graphNodesTable)
      .where(and(...filters))
      .orderBy(
        sql`case when ${graphNodesTable.reviewStatus} = 'pending' then 0 else 1 end`,
        desc(graphNodesTable.mentionCount),
        graphNodesTable.name,
        graphNodesTable.id
      )
      .limit(limit)
      .offset(offset)
    return rows.map(mapNode)
  }

  async countLiveNodes(vaultId: string, keyword?: string): Promise<number> {
    const { vid, filters } = this.liveNodeFilters(vaultId, keyword)
    if (!vid) return 0
    const rows = await this.database
      .select({ count: sql<number>`count(*)` })
      .from(graphNodesTable)
      .where(and(...filters))
    return Number(rows[0]?.count ?? 0)
  }

  async countLiveCurrentEdges(vaultId: string): Promise<number> {
    const vid = vaultId.trim()
    if (!vid) return 0
    const rows = await this.database
      .select({ count: sql<number>`count(*)` })
      .from(graphEdgesTable)
      .where(
        and(
          eq(graphEdgesTable.vaultId, vid),
          isNull(graphEdgesTable.deletedAt),
          eq(graphEdgesTable.isCurrent, true),
          ne(graphEdgesTable.reviewStatus, 'rejected')
        )
      )
    return Number(rows[0]?.count ?? 0)
  }
}
