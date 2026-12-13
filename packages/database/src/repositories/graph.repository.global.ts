import { and, desc, eq, gte, inArray, isNull, lte, ne, sql } from 'drizzle-orm'
import {
  GRAPH_GLOBAL_MAX_NODES,
  GRAPH_PENDING_LIST_LIMIT,
  GRAPH_SQL_IN_CHUNK,
  graphViewQueryLimit,
  graphViewSqlLimit
} from '@baishou/shared'
import { graphEdgesTable, graphNodesTable, type GraphNodeType } from '../schema/graph'
import type { AppDatabase } from '../types'
import {
  chunkIds,
  GRAPH_NODE_ROW_COLUMNS,
  mapEdge,
  mapNode,
  selectGraphNodesByIds
} from './graph.repository.shared'
import type { GraphEdgeRow, GraphNodeRow } from './graph.repository.types'

export async function getGlobalGraphDb(
  database: AppDatabase,
  opts: {
    vaultId: string
    maxNodes?: number
    minMentionCount?: number
    nodeTypes?: Array<GraphNodeType | string>
    /** Inclusive YYYY-MM range; when set, graph includes edges and nodes in that window. */
    monthRange?: { startMonth: string; endMonth: string }
  }
): Promise<{ nodes: GraphNodeRow[]; edges: GraphEdgeRow[] }> {
  const maxNodes = opts.maxNodes ?? GRAPH_GLOBAL_MAX_NODES
  const queryLimit = graphViewQueryLimit(maxNodes)
  const minMention = opts.minMentionCount ?? 0
  const startMonth = opts.monthRange?.startMonth
  const endMonth = opts.monthRange?.endMonth
  const useMonthRange =
    typeof startMonth === 'string' &&
    /^\d{4}-\d{2}$/.test(startMonth) &&
    typeof endMonth === 'string' &&
    /^\d{4}-\d{2}$/.test(endMonth)

  if (useMonthRange) {
    const from = startMonth! <= endMonth! ? startMonth! : endMonth!
    const to = startMonth! <= endMonth! ? endMonth! : startMonth!
    const monthFilter = and(
      eq(graphEdgesTable.vaultId, opts.vaultId),
      eq(graphEdgesTable.isCurrent, true),
      isNull(graphEdgesTable.deletedAt),
      ne(graphEdgesTable.shardMonth, ''),
      gte(graphEdgesTable.shardMonth, from),
      lte(graphEdgesTable.shardMonth, to)
    )
    const fromRows = await database
      .select({
        id: graphEdgesTable.fromId,
        c: sql<number>`count(*)`.as('c')
      })
      .from(graphEdgesTable)
      .where(monthFilter)
      .groupBy(graphEdgesTable.fromId)
    const toRows = await database
      .select({
        id: graphEdgesTable.toId,
        c: sql<number>`count(*)`.as('c')
      })
      .from(graphEdgesTable)
      .where(monthFilter)
      .groupBy(graphEdgesTable.toId)
    const touch = new Map<string, number>()
    for (const row of fromRows) touch.set(row.id, (touch.get(row.id) ?? 0) + Number(row.c))
    for (const row of toRows) touch.set(row.id, (touch.get(row.id) ?? 0) + Number(row.c))
    const monthNodeRows = await database
      .select({
        id: graphNodesTable.id,
        reviewStatus: graphNodesTable.reviewStatus
      })
      .from(graphNodesTable)
      .where(
        and(
          eq(graphNodesTable.vaultId, opts.vaultId),
          isNull(graphNodesTable.deletedAt),
          ne(graphNodesTable.shardMonth, ''),
          gte(graphNodesTable.shardMonth, from),
          lte(graphNodesTable.shardMonth, to)
        )
      )
    for (const row of monthNodeRows) {
      if (!touch.has(row.id)) touch.set(row.id, 0)
    }
    const rankedEntries = [...touch.entries()].sort((a, b) => b[1] - a[1])
    const rankedIds = (
      queryLimit == null
        ? rankedEntries
        : rankedEntries.slice(
            0,
            opts.nodeTypes?.length || minMention > 0 ? queryLimit * 20 : queryLimit * 4
          )
    ).map(([id]) => id)
    if (rankedIds.length === 0) return { nodes: [], edges: [] }
    let nodes = await selectGraphNodesByIds(database, opts.vaultId, rankedIds)
    const order = new Map(rankedIds.map((id, i) => [id, i]))
    nodes.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
    if (minMention > 0) nodes = nodes.filter((n) => n.mentionCount >= minMention)
    if (opts.nodeTypes?.length) {
      const allow = new Set(opts.nodeTypes)
      nodes = nodes.filter((n) => allow.has(n.nodeType))
    }
    if (queryLimit != null) nodes = nodes.slice(0, queryLimit)
    const existingNodeIds = new Set(nodes.map((n) => n.id))
    const pendingMissingIds = monthNodeRows
      .filter((row) => row.reviewStatus === 'pending')
      .map((row) => row.id)
      .filter((id) => !existingNodeIds.has(id))
      .slice(0, GRAPH_PENDING_LIST_LIMIT)
    if (pendingMissingIds.length > 0) {
      let extra = await selectGraphNodesByIds(database, opts.vaultId, pendingMissingIds)
      extra = extra.filter((n) => n.reviewStatus === 'pending')
      if (minMention > 0) extra = extra.filter((n) => n.mentionCount >= minMention)
      if (opts.nodeTypes?.length) {
        const allow = new Set(opts.nodeTypes)
        extra = extra.filter((n) => allow.has(n.nodeType))
      }
      nodes = [...nodes, ...extra]
    }
    const idSet = new Set(nodes.map((n) => n.id))
    if (idSet.size === 0) return { nodes: [], edges: [] }
    const edges: GraphEdgeRow[] = []
    const idList = [...idSet]
    const half = Math.max(50, Math.floor(GRAPH_SQL_IN_CHUNK / 2))
    if (idList.length <= half) {
      for (const part of chunkIds(idList, half)) {
        const rows = await database
          .select()
          .from(graphEdgesTable)
          .where(
            and(
              monthFilter,
              inArray(graphEdgesTable.fromId, part),
              inArray(graphEdgesTable.toId, idList)
            )
          )
        for (const e of rows.map(mapEdge)) {
          if (idSet.has(e.fromId) && idSet.has(e.toId)) edges.push(e)
        }
      }
    } else {
      for (const part of chunkIds(idList, half)) {
        const rows = await database
          .select()
          .from(graphEdgesTable)
          .where(and(monthFilter, inArray(graphEdgesTable.fromId, part)))
        for (const e of rows.map(mapEdge)) {
          if (idSet.has(e.fromId) && idSet.has(e.toId)) edges.push(e)
        }
      }
    }
    return { nodes, edges }
  }

  const globalFilters = [
    eq(graphNodesTable.vaultId, opts.vaultId),
    isNull(graphNodesTable.deletedAt)
  ]
  if (minMention > 0) globalFilters.push(gte(graphNodesTable.mentionCount, minMention))
  if (opts.nodeTypes?.length) {
    globalFilters.push(inArray(graphNodesTable.nodeType, opts.nodeTypes as string[]))
  }
  const nodeQuery = database
    .select(GRAPH_NODE_ROW_COLUMNS)
    .from(graphNodesTable)
    .where(and(...globalFilters))
    .orderBy(desc(graphNodesTable.mentionCount))
  const nodes = (await nodeQuery.limit(graphViewSqlLimit(maxNodes))).map(mapNode)
  const idSet = new Set(nodes.map((n) => n.id))
  if (idSet.size === 0) return { nodes: [], edges: [] }

  const edges: GraphEdgeRow[] = []
  const half = Math.max(50, Math.floor(GRAPH_SQL_IN_CHUNK / 2))
  const idList = [...idSet]
  if (idList.length <= half) {
    for (const part of chunkIds(idList, half)) {
      const rows = await database
        .select()
        .from(graphEdgesTable)
        .where(
          and(
            eq(graphEdgesTable.vaultId, opts.vaultId),
            eq(graphEdgesTable.isCurrent, true),
            isNull(graphEdgesTable.deletedAt),
            inArray(graphEdgesTable.fromId, part),
            inArray(graphEdgesTable.toId, idList)
          )
        )
      for (const e of rows.map(mapEdge)) {
        if (idSet.has(e.fromId) && idSet.has(e.toId)) edges.push(e)
      }
    }
  } else {
    for (const part of chunkIds(idList, half)) {
      const rows = await database
        .select()
        .from(graphEdgesTable)
        .where(
          and(
            eq(graphEdgesTable.vaultId, opts.vaultId),
            eq(graphEdgesTable.isCurrent, true),
            isNull(graphEdgesTable.deletedAt),
            inArray(graphEdgesTable.fromId, part)
          )
        )
      for (const e of rows.map(mapEdge)) {
        if (idSet.has(e.fromId) && idSet.has(e.toId)) edges.push(e)
      }
    }
  }
  return { nodes, edges }
}
