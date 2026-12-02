import { isRealLocalCalendarDate, normalizeGraphName, parseDateStr } from '@baishou/shared'
import type { GraphEdgeRow, GraphNodeRow } from '@baishou/database/shared'

/** Maximum cosine distance for GraphRAG semantic anchor fallback (similarity >= 0.58). */
export const GRAPH_VECTOR_ANCHOR_MAX_DISTANCE = 0.42

/** Guaranteed minimum anchors kept per query term in multi-entity GraphRAG queries. */
export const GRAPH_MULTI_ENTITY_ANCHOR_QUOTA = 2

export type TemporalQueryBounds = {
  includeHistorical: boolean
  asOfMs?: number
  asOfEndMs?: number
}

export function clampGraphRagLimit(limit?: number): number {
  if (!limit || !Number.isFinite(limit)) return 12
  return Math.min(20, Math.max(1, Math.floor(limit)))
}

export function resolveTemporalQueryBounds(opts: {
  includeHistorical?: boolean
  asOfDate?: string
}): TemporalQueryBounds {
  const rawDate = opts.asOfDate?.trim()
  if (rawDate && isRealLocalCalendarDate(rawDate)) {
    const start = parseDateStr(rawDate)
    const asOfMs = start.getTime()
    const asOfEndMs = new Date(
      start.getFullYear(),
      start.getMonth(),
      start.getDate(),
      23,
      59,
      59,
      999
    ).getTime()
    return { includeHistorical: true, asOfMs, asOfEndMs }
  }
  return { includeHistorical: opts.includeHistorical === true }
}

export function edgeMatchesAsOfBounds(
  edge: Pick<GraphEdgeRow, 'validFrom' | 'validTo'>,
  bounds: TemporalQueryBounds
): boolean {
  if (bounds.asOfMs == null || bounds.asOfEndMs == null) return true
  if (edge.validFrom != null && edge.validFrom > bounds.asOfEndMs) return false
  if (edge.validTo != null && edge.validTo < bounds.asOfMs) return false
  return true
}

export function createLazyQueryVector(
  embedQuery: ((text: string) => Promise<number[] | null>) | undefined,
  entity: string
): (() => Promise<number[] | null>) | undefined {
  if (!embedQuery) return undefined
  let inflight: Promise<number[] | null> | undefined
  return () => {
    if (!inflight) {
      inflight = embedQuery(entity).catch(() => null)
    }
    return inflight
  }
}

/** Split compound entity queries into search terms. */
export function splitEntityQuery(entity: string): string[] {
  const trimmed = entity.trim()
  if (!trimmed) return []
  const parts = trimmed
    .split(/\s*(?:和|与|跟|以及|and|,|，|、)\s*/i)
    .map((p) => p.trim())
    .filter((p) => p.length >= 1)
  if (parts.length >= 2) return parts.slice(0, 4)
  return [trimmed]
}

export function spaceSeparatedNamePair(entity: string): [string, string] | null {
  const parts = entity
    .trim()
    .split(/\s+/)
    .filter((part) => part.length >= 1)
  if (parts.length === 2) return [parts[0]!, parts[1]!]
  return null
}

export function nameMatchesQuery(node: GraphNodeRow, query: string): boolean {
  const key = normalizeGraphName(query)
  if (normalizeGraphName(node.name) === key) return true
  return (node.aliases ?? []).some((alias) => normalizeGraphName(alias) === key)
}

export function preferExactName(rows: GraphNodeRow[], query: string): GraphNodeRow[] {
  return [...rows].sort((a, b) => {
    const left = nameMatchesQuery(a, query) ? 0 : 1
    const right = nameMatchesQuery(b, query) ? 0 : 1
    return left - right
  })
}

export function rankAnchorsByExact(nodes: GraphNodeRow[], queries: string[]): GraphNodeRow[] {
  const exact: GraphNodeRow[] = []
  const rest: GraphNodeRow[] = []
  for (const node of nodes) {
    if (queries.some((query) => nameMatchesQuery(node, query))) exact.push(node)
    else rest.push(node)
  }
  return [...exact, ...rest]
}

/**
 * Guarantee each query part keeps up to `perPartQuota` distinct anchors at the front
 * (round-robin across parts) so one noisy/broad term cannot crowd out other entities.
 */
export function selectBalancedAnchors(
  groups: GraphNodeRow[][],
  queries: string[],
  perPartQuota = GRAPH_MULTI_ENTITY_ANCHOR_QUOTA
): GraphNodeRow[] {
  if (groups.length <= 1) {
    return rankAnchorsByExact(groups[0] ?? [], queries)
  }

  const orderedGroups = groups.map((rows, idx) => preferExactName(rows, queries[idx] ?? ''))
  const seen = new Set<string>()
  const balanced: GraphNodeRow[] = []

  for (let slot = 0; slot < perPartQuota; slot++) {
    for (const group of orderedGroups) {
      let picked = 0
      for (const node of group) {
        if (seen.has(node.id)) continue
        if (picked === 0) {
          seen.add(node.id)
          balanced.push(node)
          picked += 1
          break
        }
      }
    }
  }

  const tail: GraphNodeRow[] = []
  for (const group of orderedGroups) {
    for (const node of group) {
      if (seen.has(node.id)) continue
      seen.add(node.id)
      tail.push(node)
    }
  }

  return [...balanced, ...rankAnchorsByExact(tail, queries)]
}

/**
 * Build cross-group anchor pairs for multi-entity shortest-path lookup,
 * pairing each part's Top-2 anchors against the other parts' Top-2 anchors first.
 */
export function buildCrossGroupAnchorPairs(
  groups: GraphNodeRow[][],
  maxPairs = 8
): Array<[GraphNodeRow, GraphNodeRow]> {
  const nonEmpty = groups
    .map((group) => group.slice(0, GRAPH_MULTI_ENTITY_ANCHOR_QUOTA))
    .filter((group) => group.length > 0)
  if (nonEmpty.length < 2) return []

  const pairs: Array<[GraphNodeRow, GraphNodeRow]> = []
  const seenPairs = new Set<string>()
  const pushPair = (a: GraphNodeRow, b: GraphNodeRow) => {
    if (a.id === b.id) return
    const key = a.id < b.id ? `${a.id}\0${b.id}` : `${b.id}\0${a.id}`
    if (seenPairs.has(key)) return
    seenPairs.add(key)
    pairs.push([a, b])
  }

  // First pair every part's #1 anchor against other parts' #1 anchors
  for (let i = 0; i < nonEmpty.length && pairs.length < maxPairs; i++) {
    for (let j = i + 1; j < nonEmpty.length && pairs.length < maxPairs; j++) {
      pushPair(nonEmpty[i]![0]!, nonEmpty[j]![0]!)
    }
  }
  // Then include #2 anchors across groups as fallback candidates
  for (let i = 0; i < nonEmpty.length && pairs.length < maxPairs; i++) {
    for (let j = i + 1; j < nonEmpty.length && pairs.length < maxPairs; j++) {
      for (const a of nonEmpty[i]!) {
        for (const b of nonEmpty[j]!) {
          if (pairs.length >= maxPairs) break
          pushPair(a, b)
        }
      }
    }
  }

  return pairs
}
