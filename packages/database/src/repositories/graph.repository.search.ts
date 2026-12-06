import { and, desc, eq, inArray, isNull, ne, or, sql, type SQL } from 'drizzle-orm'
import { normalizeGraphName } from '@baishou/shared'
import { graphNodeAliasesTable, graphNodesTable, type GraphNodeType } from '../schema/graph'
import type { AppDatabase } from '../types'
import { GRAPH_NODE_ROW_COLUMNS, mapNode } from './graph.repository.shared'
import type { GraphNodeRow } from './graph.repository.types'

const PAREN_SUFFIX_RE = /\s*[（(][^）)]*[）)]\s*$/
const POSSESSIVE_PREFIX_RE =
  /^(?:我们家的|咱家的|我家的|我们的|我们|咱家|我家|咱们|俺家|俺们|俺的|我的|咱的|咱|我|俺)/
const FAMILIAR_PREFIX_RE = /^(?:老|小|大|阿)([\u4e00-\u9fff]{1,2})$/

export function escapeSqlLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&')
}

export function expandColloquialGraphQueries(rawQuery: string): {
  primary: string
  stripped: string[]
} {
  const primary = normalizeGraphName(rawQuery)
  if (!primary) return { primary: '', stripped: [] }

  const variants: string[] = []
  const seen = new Set<string>([primary])
  const addVariant = (candidate: string) => {
    const norm = normalizeGraphName(candidate)
    if (!norm || seen.has(norm)) return
    seen.add(norm)
    variants.push(norm)
  }

  const withoutParens = primary.replace(PAREN_SUFFIX_RE, '').trim()
  if (withoutParens && withoutParens !== primary) {
    addVariant(withoutParens)
  }

  const bases = [primary, ...(withoutParens && withoutParens !== primary ? [withoutParens] : [])]
  for (const base of bases) {
    const noPossessive = base.replace(POSSESSIVE_PREFIX_RE, '').trim()
    if (noPossessive && noPossessive !== base) {
      addVariant(noPossessive)
      const familiarAfterPossessive = FAMILIAR_PREFIX_RE.exec(noPossessive)?.[1]
      if (familiarAfterPossessive) addVariant(familiarAfterPossessive)
    }
    const familiar = FAMILIAR_PREFIX_RE.exec(base)?.[1]
    if (familiar) addVariant(familiar)
  }

  return { primary, stripped: variants.slice(0, 6) }
}

function buildColumnMatchClause(
  col: typeof graphNodesTable.nameNormalized | typeof graphNodeAliasesTable.aliasNormalized,
  primary: string,
  stripped: string[]
): SQL {
  const predicates: SQL[] = [
    eq(col, primary),
    sql`${col} LIKE ${`%${escapeSqlLike(primary)}%`} ESCAPE '\\'`
  ]
  if (primary.length >= 2) {
    predicates.push(sql`length(${col}) >= 2 AND instr(${primary}, ${col}) > 0`)
  }
  for (const variant of stripped) {
    predicates.push(eq(col, variant))
    predicates.push(sql`${col} LIKE ${`%${escapeSqlLike(variant)}%`} ESCAPE '\\'`)
    if (variant.length >= 2) {
      predicates.push(sql`length(${col}) >= 2 AND instr(${variant}, ${col}) > 0`)
    }
  }
  return or(...predicates)!
}

function buildColumnRankOrder(
  col: typeof graphNodesTable.nameNormalized | typeof graphNodeAliasesTable.aliasNormalized,
  primary: string,
  stripped: string[]
): SQL {
  const primaryPattern = `%${escapeSqlLike(primary)}%`
  const longStripped = stripped.filter((v) => v.length >= 2)
  const strippedExactCond = stripped.length > 0 ? inArray(col, stripped) : sql`0`
  const longStrippedLikeConds = longStripped.map(
    (v) => sql`${col} LIKE ${`%${escapeSqlLike(v)}%`} ESCAPE '\\'`
  )
  const reverseCond =
    primary.length >= 2 ? sql`(length(${col}) >= 2 AND instr(${primary}, ${col}) > 0)` : sql`0`
  const tier3Cond =
    longStrippedLikeConds.length > 0 ? or(reverseCond, ...longStrippedLikeConds)! : reverseCond

  return sql`CASE
    WHEN ${col} = ${primary} THEN 0
    WHEN ${strippedExactCond} THEN 1
    WHEN ${col} LIKE ${primaryPattern} ESCAPE '\\' THEN 2
    WHEN ${tier3Cond} THEN 3
    ELSE 4
  END`
}

function scoreNodeMatchTier(node: GraphNodeRow, primary: string, stripped: string[]): number {
  const candidates = [
    node.nameNormalized,
    ...node.aliases.map((a) => normalizeGraphName(a))
  ].filter((s) => s.length > 0)
  let best = 4
  for (const text of candidates) {
    if (text === primary) return 0
    if (stripped.includes(text)) {
      best = Math.min(best, 1)
      continue
    }
    if (text.includes(primary)) {
      best = Math.min(best, 2)
      continue
    }
    if (
      (primary.length >= 2 && text.length >= 2 && primary.includes(text)) ||
      stripped.some(
        (v) => v.length >= 2 && (text.includes(v) || (text.length >= 2 && v.includes(text)))
      )
    ) {
      best = Math.min(best, 3)
    }
  }
  return best
}

export async function searchGraphNodesByName(
  database: AppDatabase,
  vaultId: string,
  query: string,
  opts?: {
    nodeTypes?: Array<GraphNodeType | string>
    limit?: number
    approvedOnly?: boolean
  }
): Promise<GraphNodeRow[]> {
  const { primary, stripped } = expandColloquialGraphQueries(query)
  if (!primary) return []

  const limit = Math.max(1, opts?.limit ?? 20)
  const approvedOnly = opts?.approvedOnly !== false
  const nodeTypes = opts?.nodeTypes?.filter((t) => t.trim().length > 0) ?? []

  const nodeBaseFilters: SQL[] = [
    eq(graphNodesTable.vaultId, vaultId),
    isNull(graphNodesTable.deletedAt)
  ]
  if (approvedOnly) {
    nodeBaseFilters.push(
      ne(graphNodesTable.reviewStatus, 'pending'),
      ne(graphNodesTable.reviewStatus, 'rejected')
    )
  }
  if (nodeTypes.length > 0) {
    nodeBaseFilters.push(inArray(graphNodesTable.nodeType, nodeTypes))
  }

  const byName = await database
    .select(GRAPH_NODE_ROW_COLUMNS)
    .from(graphNodesTable)
    .where(
      and(
        ...nodeBaseFilters,
        buildColumnMatchClause(graphNodesTable.nameNormalized, primary, stripped)
      )
    )
    .orderBy(
      buildColumnRankOrder(graphNodesTable.nameNormalized, primary, stripped),
      desc(graphNodesTable.mentionCount)
    )
    .limit(limit)

  const aliasFetchLimit = Math.min(Math.max(limit * 3, 20), 200)
  const byAlias = await database
    .select(GRAPH_NODE_ROW_COLUMNS)
    .from(graphNodeAliasesTable)
    .innerJoin(
      graphNodesTable,
      and(
        eq(graphNodesTable.id, graphNodeAliasesTable.nodeId),
        eq(graphNodesTable.vaultId, graphNodeAliasesTable.vaultId)
      )
    )
    .where(
      and(
        eq(graphNodeAliasesTable.vaultId, vaultId),
        ...nodeBaseFilters,
        buildColumnMatchClause(graphNodeAliasesTable.aliasNormalized, primary, stripped)
      )
    )
    .orderBy(
      buildColumnRankOrder(graphNodeAliasesTable.aliasNormalized, primary, stripped),
      desc(graphNodesTable.mentionCount)
    )
    .limit(aliasFetchLimit)

  const seen = new Map<string, { node: GraphNodeRow; tier: number }>()
  for (const row of [...byName, ...byAlias]) {
    const node = mapNode(row)
    const tier = scoreNodeMatchTier(node, primary, stripped)
    const prev = seen.get(node.id)
    if (!prev || tier < prev.tier) {
      seen.set(node.id, { node, tier })
    }
  }

  return [...seen.values()]
    .sort((a, b) => a.tier - b.tier || b.node.mentionCount - a.node.mentionCount)
    .slice(0, limit)
    .map((entry) => entry.node)
}
