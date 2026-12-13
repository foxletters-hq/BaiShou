import { GRAPH_MAX_NEIGHBORS_PER_HOP, type GraphRecallMode } from '@baishou/shared'
import type { GraphEdgeRow, GraphNodeRow, GraphPath, GraphQuery } from '@baishou/database/shared'
import {
  buildCrossGroupAnchorPairs,
  clampGraphRagLimit,
  createLazyQueryVector,
  edgeMatchesAsOfBounds,
  GRAPH_VECTOR_ANCHOR_MAX_DISTANCE,
  preferExactName,
  resolveTemporalQueryBounds,
  selectBalancedAnchors,
  spaceSeparatedNamePair,
  splitEntityQuery,
  type TemporalQueryBounds
} from './graph-rag.helpers'

export { spaceSeparatedNamePair, splitEntityQuery }

export interface GraphRagPath {
  nodeIds: string[]
  nodeNames: string[]
  edges: GraphEdgeRow[]
  /** Parallel to edges — undirected BFS may walk an edge reverse of storage. */
  edgeDirections?: Array<'forward' | 'reverse'>
}

export interface GraphRagResult {
  anchors: GraphNodeRow[]
  subgraph: GraphEdgeRow[]
  timeline?: GraphEdgeRow[]
  nodes: GraphNodeRow[]
  /** Shortest relation paths (network mode). */
  paths?: GraphRagPath[]
}

export interface RecallRelationsOptions {
  vaultId: string
  entity: string
  mode: GraphRecallMode
  depth?: 1 | 2 | 3
  nodeType?: string
  limit?: number
  embedQuery?: (text: string) => Promise<number[] | null>
  /** Active embedding model id for vector search isolation. */
  embedModelId?: string
  /** Include historical superseded edges (isCurrent = false) in network/neighbors mode. */
  includeHistorical?: boolean
  /** Optional YYYY-MM-DD point-in-time date for historical recall. */
  asOfDate?: string
}

/**
 * GraphRAG: name/vector anchor → path (network) or timeline by validFrom.
 * Defaults to approved-only edges/nodes so pending review never reaches the Agent.
 */
export class GraphRagService {
  constructor(private readonly repo: GraphQuery) {}

  async recallRelations(opts: RecallRelationsOptions): Promise<GraphRagResult> {
    const entity = opts.entity.trim()
    if (!entity) {
      return { anchors: [], subgraph: [], nodes: [], paths: [] }
    }

    const limit = clampGraphRagLimit(opts.limit)
    const nodeType = opts.nodeType?.trim().toLowerCase() || undefined
    const embedModelId = opts.embedModelId?.trim() || undefined
    const temporal = resolveTemporalQueryBounds(opts)
    const resolveQueryVector = createLazyQueryVector(opts.embedQuery, entity)

    if (opts.mode === 'search') {
      return this.searchEntities(
        opts.vaultId,
        entity,
        nodeType,
        limit,
        resolveQueryVector,
        embedModelId
      )
    }

    const { anchors, anchorGroups } = await this.resolveAnchorsWithGroups(
      opts.vaultId,
      entity,
      resolveQueryVector,
      opts.embedQuery,
      nodeType,
      embedModelId
    )
    if (anchors.length === 0) {
      return { anchors: [], subgraph: [], nodes: [], paths: [] }
    }

    if (opts.mode === 'neighbors') {
      return this.listNeighbors(
        opts.vaultId,
        anchors,
        opts.depth ?? 1,
        nodeType,
        limit,
        resolveQueryVector,
        embedModelId,
        temporal
      )
    }

    if (opts.mode === 'timeline') {
      const center = anchors[0]!
      const timelineOpts =
        opts.limit != null ? { approvedOnly: true, limit } : { approvedOnly: true }
      const view = await this.repo.listEntityTimeline(opts.vaultId, center.id, timelineOpts)
      const filteredEdges = view.edges.filter((e) => edgeMatchesAsOfBounds(e, temporal))
      return {
        anchors: this.filterApprovedNodes(anchors),
        subgraph: filteredEdges.filter((e) => e.isCurrent),
        timeline: filteredEdges,
        nodes: view.nodes,
        paths: []
      }
    }

    const approvedAnchors = this.filterApprovedNodes(anchors)
    if (approvedAnchors.length === 0) {
      return { anchors: [], subgraph: [], nodes: [], paths: [] }
    }
    const approvedGroups = anchorGroups
      .map((group) => this.filterApprovedNodes(group))
      .filter((group) => group.length > 0)
    // Path depth capped at 2–3 hops (doc G-D11); never open beyond 3.
    const pathDepth: 2 | 3 = opts.depth === 2 ? 2 : 3
    const excludeNodeTypes = nodeType === 'entry' ? [] : ['entry']
    const temporalPathOpts = {
      maxHops: pathDepth,
      approvedOnly: true,
      excludeNodeTypes,
      ...(temporal.includeHistorical ? { includeHistorical: true } : {}),
      ...(temporal.asOfMs != null && temporal.asOfEndMs != null
        ? { asOfMs: temporal.asOfMs, asOfEndMs: temporal.asOfEndMs }
        : {})
    }

    const rawPaths: GraphPath[] = []
    const nodeMap = new Map<string, GraphNodeRow>()

    for (const a of approvedAnchors) {
      nodeMap.set(a.id, a)
    }

    if (approvedGroups.length >= 2) {
      const pairs = buildCrossGroupAnchorPairs(approvedGroups, 8)
      for (const [left, right] of pairs) {
        const found = await this.repo.findShortestPath(
          opts.vaultId,
          left.id,
          right.id,
          temporalPathOpts
        )
        if (found) rawPaths.push(found)
        if (rawPaths.length >= Math.min(limit, 6)) break
      }
    } else if (approvedAnchors.length >= 2) {
      const primary = approvedAnchors[0]!
      for (const other of approvedAnchors.slice(1, 5)) {
        const found = await this.repo.findShortestPath(
          opts.vaultId,
          primary.id,
          other.id,
          temporalPathOpts
        )
        if (found) rawPaths.push(found)
      }
      if (rawPaths.length === 0 && approvedAnchors.length >= 3) {
        for (let i = 1; i < Math.min(approvedAnchors.length, 4); i++) {
          for (let j = i + 1; j < Math.min(approvedAnchors.length, 5); j++) {
            const found = await this.repo.findShortestPath(
              opts.vaultId,
              approvedAnchors[i]!.id,
              approvedAnchors[j]!.id,
              temporalPathOpts
            )
            if (found) rawPaths.push(found)
            if (rawPaths.length >= 6) break
          }
          if (rawPaths.length >= 6) break
        }
      }
    } else {
      const center = approvedAnchors[0]!
      const foundPaths = await this.repo.findPathsFrom(opts.vaultId, center.id, {
        ...temporalPathOpts,
        limit
      })
      for (const found of foundPaths) rawPaths.push(found)
    }

    const paths = await this.hydratePathsBatch(opts.vaultId, rawPaths.slice(0, limit), nodeMap)
    const edgeMap = new Map<string, GraphEdgeRow>()
    for (const path of paths) {
      for (const e of path.edges) edgeMap.set(e.id, e)
    }

    return {
      anchors: approvedAnchors,
      subgraph: [...edgeMap.values()],
      nodes: [...nodeMap.values()],
      paths
    }
  }

  private async searchEntities(
    vaultId: string,
    entity: string,
    nodeType: string | undefined,
    limit: number,
    resolveQueryVector?: () => Promise<number[] | null>,
    embedModelId?: string
  ): Promise<GraphRagResult> {
    const { parts, prefetchedHits } = await this.resolveQueryParts(vaultId, entity, nodeType, limit)
    const groups: GraphNodeRow[][] = []
    for (const part of parts) {
      const rawRows =
        prefetchedHits?.get(part) ??
        this.filterApprovedNodes(
          await this.repo.searchNodesByName(vaultId, part, {
            nodeTypes: nodeType ? [nodeType] : undefined,
            limit
          })
        )
      groups.push(preferExactName(rawRows, part))
    }
    let nodes = selectBalancedAnchors(groups, parts).slice(0, limit)
    if (nodes.length === 0 && resolveQueryVector) {
      nodes = await this.searchByVectorWithThreshold(
        vaultId,
        resolveQueryVector,
        Math.min(limit, 5),
        nodeType,
        embedModelId
      )
    }
    return { anchors: nodes, subgraph: [], nodes, paths: [] }
  }

  private async listNeighbors(
    vaultId: string,
    anchors: GraphNodeRow[],
    depth: 1 | 2 | 3,
    nodeType: string | undefined,
    limit: number,
    resolveQueryVector?: () => Promise<number[] | null>,
    embedModelId?: string,
    temporal?: TemporalQueryBounds
  ): Promise<GraphRagResult> {
    const hops: 1 | 2 | 3 = depth === 2 || depth === 3 ? depth : 1
    const center = anchors[0]!
    const excludeNodeTypes = nodeType === 'entry' ? undefined : ['entry']
    const view = await this.repo.traverse(vaultId, center.id, hops, {
      approvedOnly: true,
      resolveQueryVector,
      maxNeighborsPerHop: GRAPH_MAX_NEIGHBORS_PER_HOP,
      ...(embedModelId ? { modelId: embedModelId } : {}),
      ...(excludeNodeTypes ? { excludeNodeTypes } : {}),
      ...(nodeType && hops === 1 ? { nodeTypes: [nodeType] } : {}),
      ...(temporal?.includeHistorical ? { includeHistorical: true } : {}),
      ...(temporal?.asOfMs != null && temporal.asOfEndMs != null
        ? { asOfMs: temporal.asOfMs, asOfEndMs: temporal.asOfEndMs }
        : {})
    })
    let nodes = this.filterApprovedNodes(view.nodes)
    if (nodeType !== 'entry') {
      nodes = nodes.filter((n) => n.id === center.id || n.nodeType !== 'entry')
    }
    if (nodeType) {
      nodes = nodes.filter((n) => n.id === center.id || n.nodeType === nodeType)
    }
    const limited: GraphNodeRow[] = []
    const keep = new Set<string>()
    const centerNode = nodes.find((n) => n.id === center.id)
    if (centerNode) {
      limited.push(centerNode)
      keep.add(centerNode.id)
    }
    for (const n of nodes) {
      if (keep.has(n.id)) continue
      if (limited.length >= limit + 1) break
      limited.push(n)
      keep.add(n.id)
    }
    const edges = view.edges.filter((e) => keep.has(e.fromId) && keep.has(e.toId))
    return {
      anchors: [center],
      subgraph: edges,
      nodes: limited,
      paths: []
    }
  }

  private async hydratePathsBatch(
    vaultId: string,
    paths: GraphPath[],
    nodeMap: Map<string, GraphNodeRow>
  ): Promise<GraphRagPath[]> {
    if (paths.length === 0) return []
    const missingSet = new Set<string>()
    for (const p of paths) {
      for (const id of p.nodeIds) {
        if (!nodeMap.has(id)) missingSet.add(id)
      }
    }
    const missing = [...missingSet]
    if (missing.length > 0) {
      const getNodesByIds = (
        this.repo as { getNodesByIds?: (vId: string, ids: string[]) => Promise<GraphNodeRow[]> }
      ).getNodesByIds
      if (typeof getNodesByIds === 'function') {
        const nodes = await getNodesByIds.call(this.repo, vaultId, missing)
        for (const node of nodes) {
          if (node.reviewStatus !== 'pending' && node.reviewStatus !== 'rejected') {
            nodeMap.set(node.id, node)
          }
        }
      } else {
        for (const id of missing) {
          const node = await this.repo.getNodeById(id, vaultId)
          if (node && node.reviewStatus !== 'pending' && node.reviewStatus !== 'rejected') {
            nodeMap.set(node.id, node)
          }
        }
      }
    }
    // 剔除任何包含未审核/已删除/缺失中间节点的路径，严禁将 8 位裸 UUID 泄漏进对话 Prompt
    const hydrated: GraphRagPath[] = []
    for (const path of paths) {
      if (!path.nodeIds.every((id) => Boolean(nodeMap.get(id)?.name))) {
        continue
      }
      hydrated.push({
        nodeIds: path.nodeIds,
        nodeNames: path.nodeIds.map((id) => nodeMap.get(id)!.name),
        edges: path.edges,
        edgeDirections: path.edgeDirections
      })
    }
    return hydrated
  }

  private filterApprovedNodes(nodes: GraphNodeRow[]): GraphNodeRow[] {
    return nodes.filter((n) => n.reviewStatus !== 'pending' && n.reviewStatus !== 'rejected')
  }

  private async resolveQueryParts(
    vaultId: string,
    entity: string,
    nodeType: string | undefined,
    searchLimit = 8
  ): Promise<{ parts: string[]; prefetchedHits?: Map<string, GraphNodeRow[]> }> {
    const conjunction = splitEntityQuery(entity)
    if (conjunction.length >= 2) return { parts: conjunction }
    const pair = spaceSeparatedNamePair(entity)
    if (!pair) return { parts: [entity.trim()] }
    const [left, right] = pair
    const [leftRaw, rightRaw] = await Promise.all([
      this.repo.searchNodesByName(vaultId, left, {
        limit: searchLimit,
        nodeTypes: nodeType ? [nodeType] : undefined
      }),
      this.repo.searchNodesByName(vaultId, right, {
        limit: searchLimit,
        nodeTypes: nodeType ? [nodeType] : undefined
      })
    ])
    const leftHits = this.filterApprovedNodes(leftRaw)
    const rightHits = this.filterApprovedNodes(rightRaw)
    if (leftHits.length > 0 && rightHits.length > 0) {
      const prefetchedHits = new Map<string, GraphNodeRow[]>()
      prefetchedHits.set(left, leftHits)
      prefetchedHits.set(right, rightHits)
      return { parts: pair, prefetchedHits }
    }
    return { parts: [entity.trim()] }
  }

  private async searchByVectorWithThreshold(
    vaultId: string,
    resolveVector: () => Promise<number[] | null>,
    topK: number,
    nodeType?: string,
    embedModelId?: string
  ): Promise<GraphNodeRow[]> {
    try {
      const vector = await resolveVector()
      if (!vector?.length) return []
      const hits = await this.repo.searchNodesByVector(vaultId, vector, topK, {
        ...(nodeType ? { nodeType } : {}),
        ...(embedModelId ? { modelId: embedModelId } : {}),
        maxDistance: GRAPH_VECTOR_ANCHOR_MAX_DISTANCE,
        approvedOnly: true
      })
      return hits
        .filter(
          (h) => !Number.isFinite(h.distance) || h.distance <= GRAPH_VECTOR_ANCHOR_MAX_DISTANCE
        )
        .map(({ distance: _d, ...row }) => row)
        .filter((n) => n.reviewStatus !== 'pending' && n.reviewStatus !== 'rejected')
        .filter((n) => !nodeType || n.nodeType === nodeType)
    } catch {
      return []
    }
  }

  private async resolveAnchorsWithGroups(
    vaultId: string,
    entity: string,
    resolveQueryVector: (() => Promise<number[] | null>) | undefined,
    embedQuery: ((text: string) => Promise<number[] | null>) | undefined,
    nodeType?: string,
    embedModelId?: string
  ): Promise<{ anchors: GraphNodeRow[]; anchorGroups: GraphNodeRow[][] }> {
    const { parts, prefetchedHits } = await this.resolveQueryParts(vaultId, entity, nodeType, 8)
    const anchorGroups: GraphNodeRow[][] = []

    for (const part of parts) {
      const rawHits =
        prefetchedHits?.get(part) ??
        this.filterApprovedNodes(
          await this.repo.searchNodesByName(vaultId, part, {
            limit: 8,
            nodeTypes: nodeType ? [nodeType] : undefined
          })
        )
      let byName = preferExactName(rawHits, part)
      if (byName.length === 0 && parts.length >= 2 && embedQuery) {
        byName = await this.searchByVectorWithThreshold(
          vaultId,
          () => embedQuery(part).catch(() => null),
          2,
          nodeType,
          embedModelId
        )
      }
      anchorGroups.push(byName)
    }

    const balanced = selectBalancedAnchors(anchorGroups, parts)
    if (balanced.length > 0) {
      return { anchors: balanced, anchorGroups }
    }

    if (resolveQueryVector) {
      const semanticHits = await this.searchByVectorWithThreshold(
        vaultId,
        resolveQueryVector,
        5,
        nodeType,
        embedModelId
      )
      return { anchors: semanticHits, anchorGroups: semanticHits.length > 0 ? [semanticHits] : [] }
    }
    return { anchors: [], anchorGroups: [] }
  }
}
