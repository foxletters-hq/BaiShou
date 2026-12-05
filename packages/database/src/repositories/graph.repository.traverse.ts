import { and, desc, eq, inArray, isNull, ne, notInArray, sql } from 'drizzle-orm'
import { isMissingSqliteFunctionError } from '../utils/sqlite-function-error.util'
import { graphEdgesTable, graphNodesTable } from '../schema/graph'
import type { AppDatabase } from '../types'
import {
  findPathsFromDb,
  findShortestPathDb,
  type GraphPathSearchOptions
} from './graph.repository.paths'
import {
  chunkIds,
  filterEligibleNodeIds,
  mapEdge,
  mapRawGraphEdge,
  selectCurrentGraphEdgesTouching,
  selectGraphNodesByIds,
  serializeVector,
  type GraphEdgeTouchOptions
} from './graph.repository.shared'
import type { GraphEdgeRow, GraphNodeRow, GraphPath } from './graph.repository.types'

type NeighborPruneFilterOpts = {
  modelId?: string
  maxDistance?: number
  approvedOnly?: boolean
  nodeTypes?: string[]
  excludeNodeTypes?: string[]
}

export class GraphTraverseOps {
  constructor(private readonly database: AppDatabase) {}

  async traverse(
    vaultId: string,
    centerId: string,
    depth: 1 | 2 | 3,
    opts?: GraphEdgeTouchOptions & {
      queryVector?: number[]
      resolveQueryVector?: () => Promise<number[] | null | undefined>
      maxNeighborsPerHop?: number
      modelId?: string
      maxDistance?: number
      nodeTypes?: string[]
      excludeNodeTypes?: string[]
    }
  ): Promise<{ nodes: GraphNodeRow[]; edges: GraphEdgeRow[] }> {
    const approvedOnly = opts?.approvedOnly === true
    const hops = Math.min(3, Math.max(1, Math.floor(depth))) as 1 | 2 | 3
    // Omit the cap to keep canvas expand complete; GraphRAG passes GRAPH_MAX_NEIGHBORS_PER_HOP.
    const maxNeighborsPerHop = opts?.maxNeighborsPerHop ?? Number.POSITIVE_INFINITY
    const hopNodeTypes = hops === 1 ? opts?.nodeTypes : undefined
    const excludeNodeTypes = opts?.excludeNodeTypes
    const needsCandidateFilter =
      approvedOnly || Boolean(hopNodeTypes?.length) || Boolean(excludeNodeTypes?.length)

    const nodeIds = new Set<string>([centerId])
    const neighborOrder: string[] = []
    const edgeIds = new Set<string>()
    const edgeRows: GraphEdgeRow[] = []
    let frontier = [centerId]
    let cachedQueryVector = opts?.queryVector
    let resolveQueryVectorTried = false
    let didPrune = false

    const ensureQueryVector = async (): Promise<number[] | undefined> => {
      if (cachedQueryVector?.length) return cachedQueryVector
      if (resolveQueryVectorTried) return cachedQueryVector
      resolveQueryVectorTried = true
      if (!opts?.resolveQueryVector) return cachedQueryVector
      const resolved = await opts.resolveQueryVector()
      if (resolved?.length) cachedQueryVector = resolved
      return cachedQueryVector
    }

    for (let d = 0; d < hops; d++) {
      if (frontier.length === 0) break
      const edges = await selectCurrentGraphEdgesTouching(this.database, vaultId, frontier, {
        approvedOnly,
        includeHistorical: opts?.includeHistorical,
        asOfMs: opts?.asOfMs,
        asOfEndMs: opts?.asOfEndMs
      })
      let candidateIds: string[] = []
      const seenCandidate = new Set<string>()
      for (const e of edges) {
        for (const id of [e.fromId, e.toId]) {
          if (id === centerId || nodeIds.has(id) || seenCandidate.has(id)) continue
          seenCandidate.add(id)
          candidateIds.push(id)
        }
      }

      let keepNew = seenCandidate
      if (candidateIds.length > 0 && needsCandidateFilter) {
        const eligible = await filterEligibleNodeIds(this.database, vaultId, candidateIds, {
          approvedOnly,
          nodeTypes: hopNodeTypes,
          excludeNodeTypes
        })
        candidateIds = candidateIds.filter((id) => eligible.has(id))
        keepNew = new Set(candidateIds)
      }

      if (candidateIds.length > maxNeighborsPerHop) {
        didPrune = true
        const queryVector = await ensureQueryVector()
        const kept = await this.selectPrunedNeighborIds(
          vaultId,
          candidateIds,
          maxNeighborsPerHop,
          queryVector,
          {
            modelId: opts?.modelId,
            maxDistance: opts?.maxDistance,
            approvedOnly,
            nodeTypes: hopNodeTypes,
            excludeNodeTypes
          }
        )
        keepNew = new Set(kept)
        neighborOrder.push(...kept)
      } else {
        neighborOrder.push(...candidateIds)
      }

      const next: string[] = []
      for (const e of edges) {
        const fromKept = e.fromId === centerId || nodeIds.has(e.fromId) || keepNew.has(e.fromId)
        const toKept = e.toId === centerId || nodeIds.has(e.toId) || keepNew.has(e.toId)
        if (!fromKept || !toKept) continue
        if (!edgeIds.has(e.id)) {
          edgeIds.add(e.id)
          edgeRows.push(e)
        }
        for (const id of [e.fromId, e.toId]) {
          if (!nodeIds.has(id)) {
            nodeIds.add(id)
            next.push(id)
          }
        }
      }
      frontier = next
    }
    let nodes = await selectGraphNodesByIds(this.database, vaultId, [...nodeIds])
    if (approvedOnly) {
      nodes = nodes.filter((n) => n.reviewStatus !== 'pending' && n.reviewStatus !== 'rejected')
    }
    if (didPrune) {
      const rank = new Map<string, number>()
      neighborOrder.forEach((id, i) => {
        if (!rank.has(id)) rank.set(id, i)
      })
      nodes.sort((a, b) => {
        if (a.id === centerId) return -1
        if (b.id === centerId) return 1
        return (
          (rank.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.id) ?? Number.MAX_SAFE_INTEGER)
        )
      })
    }
    return { nodes, edges: edgeRows }
  }

  /**
   * Rank candidate neighbor ids to `limit` without materializing embedding blobs in JS.
   * Vector compare stays inside SQLite; missing sqlite-vec falls back to mention_count.
   */
  private async selectPrunedNeighborIds(
    vaultId: string,
    candidateIds: string[],
    limit: number,
    queryVector?: number[],
    opts?: NeighborPruneFilterOpts
  ): Promise<string[]> {
    if (candidateIds.length === 0 || limit <= 0) return []
    if (queryVector?.length) {
      try {
        let ranked = await this.selectNeighborIdsByVector(
          vaultId,
          candidateIds,
          queryVector,
          limit,
          opts
        )
        if (ranked.length < limit && opts?.maxDistance == null) {
          const have = new Set(ranked)
          const rest = candidateIds.filter((id) => !have.has(id))
          ranked = ranked.concat(
            await this.selectNeighborIdsByMention(vaultId, rest, limit - ranked.length, opts)
          )
        }
        console.info(
          `[GraphRepository] traverse prune: vec_distance_cosine kept ${ranked.length}/${candidateIds.length}`
        )
        return ranked
      } catch (e) {
        if (!isMissingSqliteFunctionError(e)) throw e
        console.warn(
          `[GraphRepository] traverse prune: sqlite-vec unavailable, ranking by mention_count (${candidateIds.length} candidates)`
        )
      }
    } else {
      console.info(
        `[GraphRepository] traverse prune: mention_count kept ${Math.min(limit, candidateIds.length)}/${candidateIds.length}`
      )
    }
    return this.selectNeighborIdsByMention(vaultId, candidateIds, limit, opts)
  }

  private async selectNeighborIdsByVector(
    vaultId: string,
    candidateIds: string[],
    queryVector: number[],
    limit: number,
    opts?: NeighborPruneFilterOpts
  ): Promise<string[]> {
    const buf = serializeVector(queryVector)
    const maxDistance =
      opts?.maxDistance != null && Number.isFinite(opts.maxDistance) ? opts.maxDistance : undefined
    const merged: Array<{ id: string; distance: number }> = []
    for (const part of chunkIds(candidateIds)) {
      const conditions = [
        eq(graphNodesTable.vaultId, vaultId),
        isNull(graphNodesTable.deletedAt),
        inArray(graphNodesTable.id, part),
        sql`${graphNodesTable.embedding} is not null`,
        eq(graphNodesTable.dimension, queryVector.length)
      ]
      if (opts?.modelId) conditions.push(eq(graphNodesTable.modelId, opts.modelId))
      if (opts?.approvedOnly) {
        conditions.push(
          ne(graphNodesTable.reviewStatus, 'pending'),
          ne(graphNodesTable.reviewStatus, 'rejected')
        )
      }
      if (opts?.nodeTypes?.length) {
        conditions.push(inArray(graphNodesTable.nodeType, opts.nodeTypes))
      }
      if (opts?.excludeNodeTypes?.length) {
        conditions.push(notInArray(graphNodesTable.nodeType, opts.excludeNodeTypes))
      }
      const rows = await this.database
        .select({
          id: graphNodesTable.id,
          distance: sql<number>`vec_distance_cosine(${graphNodesTable.embedding}, ${buf})`.as(
            'distance'
          )
        })
        .from(graphNodesTable)
        .where(and(...conditions))
        .orderBy(sql`distance ASC`)
        .limit(limit)
      for (const row of rows) {
        const distance = Number(row.distance)
        if (maxDistance != null && distance > maxDistance) continue
        merged.push({ id: row.id, distance })
      }
    }
    merged.sort((a, b) => a.distance - b.distance)
    const seen = new Set<string>()
    const out: string[] = []
    for (const row of merged) {
      if (seen.has(row.id)) continue
      seen.add(row.id)
      out.push(row.id)
      if (out.length >= limit) break
    }
    return out
  }

  private async selectNeighborIdsByMention(
    vaultId: string,
    candidateIds: string[],
    limit: number,
    opts?: NeighborPruneFilterOpts
  ): Promise<string[]> {
    const merged: Array<{ id: string; mentionCount: number }> = []
    for (const part of chunkIds(candidateIds)) {
      const conditions = [
        eq(graphNodesTable.vaultId, vaultId),
        isNull(graphNodesTable.deletedAt),
        inArray(graphNodesTable.id, part)
      ]
      if (opts?.approvedOnly) {
        conditions.push(
          ne(graphNodesTable.reviewStatus, 'pending'),
          ne(graphNodesTable.reviewStatus, 'rejected')
        )
      }
      if (opts?.nodeTypes?.length) {
        conditions.push(inArray(graphNodesTable.nodeType, opts.nodeTypes))
      }
      if (opts?.excludeNodeTypes?.length) {
        conditions.push(notInArray(graphNodesTable.nodeType, opts.excludeNodeTypes))
      }
      const rows = await this.database
        .select({
          id: graphNodesTable.id,
          mentionCount: graphNodesTable.mentionCount
        })
        .from(graphNodesTable)
        .where(and(...conditions))
        .orderBy(desc(graphNodesTable.mentionCount))
        .limit(limit)
      merged.push(...rows)
    }
    merged.sort((a, b) => b.mentionCount - a.mentionCount)
    const seen = new Set<string>()
    const out: string[] = []
    for (const row of merged) {
      if (seen.has(row.id)) continue
      seen.add(row.id)
      out.push(row.id)
      if (out.length >= limit) break
    }
    return out
  }

  /**
   * Relation timeline for an entity: includes superseded (isCurrent=false) edges.
   * Queries the most recent `limit` evolutions (DESC) and reverses them in memory
   * into chronological ascending order so long-lived core entities never lose recent updates.
   */
  async listEntityTimeline(
    vaultId: string,
    nodeId: string,
    opts?: { approvedOnly?: boolean; limit?: number }
  ): Promise<{ nodes: GraphNodeRow[]; edges: GraphEdgeRow[] }> {
    const approvedOnly = opts?.approvedOnly !== false
    const limit = opts?.limit ?? 80
    const reviewFilter = approvedOnly
      ? and(
          ne(graphEdgesTable.reviewStatus, 'pending'),
          ne(graphEdgesTable.reviewStatus, 'rejected')
        )
      : undefined
    let edges: GraphEdgeRow[]
    if (typeof (this.database as { all?: unknown }).all === 'function') {
      const reviewCond = approvedOnly
        ? sql` AND review_status != 'pending' AND review_status != 'rejected'`
        : sql``
      const rawRows = (await this.database.all(sql`
        SELECT * FROM (
          SELECT id, vault_id, from_id, to_id, edge_type, props_json, valid_from, valid_to,
                 is_current, source_kind, source_ref, source_excerpt, source_content_hash,
                 confidence, origin, review_status, shard_month, created_at, updated_at, deleted_at
          FROM graph_edges
          WHERE vault_id = ${vaultId} AND deleted_at IS NULL AND from_id = ${nodeId}${reviewCond}
          UNION
          SELECT id, vault_id, from_id, to_id, edge_type, props_json, valid_from, valid_to,
                 is_current, source_kind, source_ref, source_excerpt, source_content_hash,
                 confidence, origin, review_status, shard_month, created_at, updated_at, deleted_at
          FROM graph_edges
          WHERE vault_id = ${vaultId} AND deleted_at IS NULL AND to_id = ${nodeId}${reviewCond}
        )
        ORDER BY coalesce(valid_from, created_at) DESC, id DESC
        LIMIT ${limit}
      `)) as Array<Record<string, unknown>>
      edges = rawRows.map(mapRawGraphEdge).reverse()
    } else {
      const orderExpr = sql`coalesce(${graphEdgesTable.validFrom}, ${graphEdgesTable.createdAt}) DESC`
      const [outRows, inRows] = await Promise.all([
        this.database
          .select()
          .from(graphEdgesTable)
          .where(
            and(
              eq(graphEdgesTable.fromId, nodeId),
              eq(graphEdgesTable.vaultId, vaultId),
              isNull(graphEdgesTable.deletedAt),
              reviewFilter
            )
          )
          .orderBy(orderExpr, desc(graphEdgesTable.id))
          .limit(limit),
        this.database
          .select()
          .from(graphEdgesTable)
          .where(
            and(
              eq(graphEdgesTable.toId, nodeId),
              eq(graphEdgesTable.vaultId, vaultId),
              isNull(graphEdgesTable.deletedAt),
              reviewFilter
            )
          )
          .orderBy(orderExpr, desc(graphEdgesTable.id))
          .limit(limit)
      ])
      const seenEdgeIds = new Set<string>()
      const mergedEdges: GraphEdgeRow[] = []
      for (const rows of [outRows, inRows]) {
        for (const row of rows) {
          if (seenEdgeIds.has(row.id)) continue
          seenEdgeIds.add(row.id)
          mergedEdges.push(mapEdge(row))
        }
      }
      mergedEdges.sort(
        (a, b) =>
          (b.validFrom ?? b.createdAt) - (a.validFrom ?? a.createdAt) ||
          (b.id < a.id ? -1 : b.id > a.id ? 1 : 0)
      )
      edges = mergedEdges.slice(0, limit).reverse()
    }
    const idSet = new Set<string>([nodeId])
    for (const e of edges) {
      idSet.add(e.fromId)
      idSet.add(e.toId)
    }
    let nodes = await selectGraphNodesByIds(this.database, vaultId, [...idSet])
    if (approvedOnly) {
      nodes = nodes.filter((n) => n.reviewStatus !== 'pending' && n.reviewStatus !== 'rejected')
    }
    return { nodes, edges }
  }

  async findShortestPath(
    vaultId: string,
    fromId: string,
    toId: string,
    opts?: GraphPathSearchOptions
  ): Promise<GraphPath | null> {
    return findShortestPathDb(this.database, vaultId, fromId, toId, opts)
  }

  async findPathsFrom(
    vaultId: string,
    fromId: string,
    opts?: GraphPathSearchOptions & { limit?: number }
  ): Promise<GraphPath[]> {
    return findPathsFromDb(this.database, vaultId, fromId, opts)
  }
}
