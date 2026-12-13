import type { AppDatabase } from '../types'
import {
  filterEligibleNodeIds,
  selectCurrentGraphEdgesTouching,
  type GraphEdgeTouchOptions
} from './graph.repository.shared'
import type { GraphEdgeRow, GraphPath } from './graph.repository.types'

type PathPrev = {
  prevId: string
  edge: GraphEdgeRow
  direction: 'forward' | 'reverse'
} | null

type PathNodeState = {
  hops: number
  prev: PathPrev
  minConfidence: number
  latestEdgeTime: number
}

export interface GraphPathSearchOptions extends GraphEdgeTouchOptions {
  maxHops?: 2 | 3
  hubDegreeThreshold?: number
  /** Defaults to `['entry']` to skip noisy diary-entry anchor hubs during path BFS. */
  excludeNodeTypes?: string[]
}

function reconstructPath(visited: Map<string, PathNodeState>, destId: string): GraphPath {
  const nodeIds: string[] = []
  const edges: GraphEdgeRow[] = []
  const edgeDirections: Array<'forward' | 'reverse'> = []
  let cursor: string | null = destId
  while (cursor) {
    nodeIds.push(cursor)
    const state = visited.get(cursor)
    if (!state?.prev) break
    edges.push(state.prev.edge)
    edgeDirections.push(state.prev.direction)
    cursor = state.prev.prevId
  }
  nodeIds.reverse()
  edges.reverse()
  edgeDirections.reverse()
  return { nodeIds, edges, edgeDirections }
}

/**
 * Shortest path (BFS) between two nodes, max 2–3 hops.
 * Expands via frontier SQL queries (no full-edge load) and skips unapproved/excluded intermediate nodes.
 */
export async function findShortestPathDb(
  database: AppDatabase,
  vaultId: string,
  fromId: string,
  toId: string,
  opts?: GraphPathSearchOptions
): Promise<GraphPath | null> {
  if (fromId === toId) {
    return { nodeIds: [fromId], edges: [] }
  }
  const maxHops = opts?.maxHops ?? 3
  const approvedOnly = opts?.approvedOnly !== false
  const hubDegreeThreshold = opts?.hubDegreeThreshold ?? 40
  const excludeNodeTypes = opts?.excludeNodeTypes ?? ['entry']

  const visited = new Map<string, PathNodeState>()
  visited.set(fromId, {
    hops: 0,
    prev: null,
    minConfidence: Number.POSITIVE_INFINITY,
    latestEdgeTime: 0
  })
  let frontier = [fromId]
  const degree = new Map<string, number>()

  for (let hops = 0; hops < maxHops && frontier.length > 0; hops++) {
    if (visited.has(toId) && (visited.get(toId)?.hops ?? 0) <= hops) break
    const expandable = frontier.filter((id) => {
      if (id === toId) return false
      const isHub = id !== fromId && id !== toId && (degree.get(id) ?? 0) > hubDegreeThreshold
      return !isHub
    })
    if (expandable.length === 0) break
    const expandSet = new Set(expandable)
    const edges = await selectCurrentGraphEdgesTouching(database, vaultId, expandable, {
      approvedOnly,
      includeHistorical: opts?.includeHistorical,
      asOfMs: opts?.asOfMs,
      asOfEndMs: opts?.asOfEndMs
    })

    const pendingCandidates = new Map<
      string,
      { cur: string; edge: GraphEdgeRow; direction: 'forward' | 'reverse' }
    >()
    for (const edge of edges) {
      degree.set(edge.fromId, (degree.get(edge.fromId) ?? 0) + 1)
      degree.set(edge.toId, (degree.get(edge.toId) ?? 0) + 1)
      const endpoints = edge.fromId === edge.toId ? [edge.fromId] : [edge.fromId, edge.toId]
      for (const cur of endpoints) {
        if (!expandSet.has(cur)) continue
        const neighbor = edge.fromId === cur ? edge.toId : edge.fromId
        if (visited.has(neighbor) || pendingCandidates.has(neighbor)) continue
        const direction: 'forward' | 'reverse' =
          edge.fromId === cur && edge.toId === neighbor ? 'forward' : 'reverse'
        pendingCandidates.set(neighbor, { cur, edge, direction })
      }
    }

    const candidateIds = [...pendingCandidates.keys()]
    const idsToCheck = candidateIds.filter((id) => id !== toId)
    const eligible =
      idsToCheck.length > 0 && (approvedOnly || excludeNodeTypes.length > 0)
        ? await filterEligibleNodeIds(database, vaultId, idsToCheck, {
            approvedOnly,
            excludeNodeTypes
          })
        : new Set(idsToCheck)

    const next: string[] = []
    for (const [neighbor, step] of pendingCandidates) {
      if (neighbor !== toId && !eligible.has(neighbor)) continue
      const curState = visited.get(step.cur)!
      const edgeTime = step.edge.validFrom ?? step.edge.createdAt
      visited.set(neighbor, {
        hops: curState.hops + 1,
        prev: { prevId: step.cur, edge: step.edge, direction: step.direction },
        minConfidence: Math.min(curState.minConfidence, step.edge.confidence),
        latestEdgeTime: Math.max(curState.latestEdgeTime, edgeTime)
      })
      next.push(neighbor)
    }
    frontier = next
  }

  if (!visited.has(toId)) return null
  return reconstructPath(visited, toId)
}

/**
 * Find shortest paths from `fromId` to up to `limit` nearby nodes within maxHops.
 * Stops expanding further hops once `limit * 2` eligible destinations are collected in the current hop,
 * and skips noisy `entry` / unapproved intermediate nodes by default.
 */
export async function findPathsFromDb(
  database: AppDatabase,
  vaultId: string,
  fromId: string,
  opts?: GraphPathSearchOptions & { limit?: number }
): Promise<GraphPath[]> {
  const maxHops = opts?.maxHops ?? 3
  const limit = Math.max(1, opts?.limit ?? 12)
  const candidateCap = Math.max(limit * 2, limit)
  const approvedOnly = opts?.approvedOnly !== false
  const hubDegreeThreshold = opts?.hubDegreeThreshold ?? 40
  const excludeNodeTypes = opts?.excludeNodeTypes ?? ['entry']

  const visited = new Map<string, PathNodeState>()
  visited.set(fromId, {
    hops: 0,
    prev: null,
    minConfidence: Number.POSITIVE_INFINITY,
    latestEdgeTime: 0
  })
  let frontier = [fromId]
  const destinations: string[] = []
  const degree = new Map<string, number>()

  for (let hops = 0; hops < maxHops && frontier.length > 0; hops++) {
    const expandable = frontier.filter((id) => {
      const isHub = id !== fromId && (degree.get(id) ?? 0) > hubDegreeThreshold
      return !isHub
    })
    if (expandable.length === 0) break
    const expandSet = new Set(expandable)
    const edges = await selectCurrentGraphEdgesTouching(database, vaultId, expandable, {
      approvedOnly,
      includeHistorical: opts?.includeHistorical,
      asOfMs: opts?.asOfMs,
      asOfEndMs: opts?.asOfEndMs
    })

    const pendingCandidates = new Map<
      string,
      { cur: string; edge: GraphEdgeRow; direction: 'forward' | 'reverse' }
    >()
    for (const edge of edges) {
      degree.set(edge.fromId, (degree.get(edge.fromId) ?? 0) + 1)
      degree.set(edge.toId, (degree.get(edge.toId) ?? 0) + 1)
      const endpoints = edge.fromId === edge.toId ? [edge.fromId] : [edge.fromId, edge.toId]
      for (const cur of endpoints) {
        if (!expandSet.has(cur)) continue
        const neighbor = edge.fromId === cur ? edge.toId : edge.fromId
        if (visited.has(neighbor) || pendingCandidates.has(neighbor)) continue
        const direction: 'forward' | 'reverse' =
          edge.fromId === cur && edge.toId === neighbor ? 'forward' : 'reverse'
        pendingCandidates.set(neighbor, { cur, edge, direction })
      }
    }

    const candidateIds = [...pendingCandidates.keys()]
    const eligible =
      candidateIds.length > 0 && (approvedOnly || excludeNodeTypes.length > 0)
        ? await filterEligibleNodeIds(database, vaultId, candidateIds, {
            approvedOnly,
            excludeNodeTypes
          })
        : new Set(candidateIds)

    const next: string[] = []
    for (const [neighbor, step] of pendingCandidates) {
      if (!eligible.has(neighbor)) continue
      const curState = visited.get(step.cur)!
      const edgeTime = step.edge.validFrom ?? step.edge.createdAt
      visited.set(neighbor, {
        hops: curState.hops + 1,
        prev: { prevId: step.cur, edge: step.edge, direction: step.direction },
        minConfidence: Math.min(curState.minConfidence, step.edge.confidence),
        latestEdgeTime: Math.max(curState.latestEdgeTime, edgeTime)
      })
      next.push(neighbor)
      destinations.push(neighbor)
    }

    if (destinations.length >= candidateCap) break
    frontier = next
  }

  destinations.sort((a, b) => {
    const sa = visited.get(a)!
    const sb = visited.get(b)!
    return (
      sa.hops - sb.hops ||
      sb.minConfidence - sa.minConfidence ||
      sb.latestEdgeTime - sa.latestEdgeTime
    )
  })

  const paths: GraphPath[] = []
  for (const dest of destinations) {
    if (paths.length >= limit) break
    paths.push(reconstructPath(visited, dest))
  }
  return paths
}
