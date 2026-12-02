import { and, eq, gte, inArray, isNull, lte, ne, notInArray, or, sql } from 'drizzle-orm'
import {
  GRAPH_SQL_IN_CHUNK,
  embeddingVectorToBytes,
  normalizeGraphName,
  propsHaveSimilarPending
} from '@baishou/shared'
import { graphEdgesTable, graphNodesTable } from '../schema/graph'
import type { AppDatabase } from '../types'
import type { GraphEdgeRow, GraphNodeRow } from './graph.repository.types'

function aIsString(x: unknown): x is string {
  return typeof x === 'string'
}

export function parseAliases(raw: string | null | undefined): string[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? parsed.filter((x): x is string => aIsString(x)) : []
  } catch {
    return []
  }
}

export function nodePropsHaveSimilarPending(propsJson: string | null | undefined): boolean {
  return propsHaveSimilarPending(propsJson)
}

export function nodePropsHaveSuspectReason(propsJson: string | null | undefined): boolean {
  try {
    const parsed = JSON.parse(propsJson || '{}') as { suspectReason?: unknown }
    return typeof parsed.suspectReason === 'string' && parsed.suspectReason.trim().length > 0
  } catch {
    return false
  }
}

/**
 * 手机 JS 运行时没有 Buffer，所以用 Uint8Array 视图；桌面端驱动同样接受。
 * 返回类型仍标成 Buffer，只是为了对上 drizzle 列类型。
 */
export function serializeVector(vector: number[]): Buffer {
  return embeddingVectorToBytes(vector) as unknown as Buffer
}

export function ms(date: Date | null | undefined): number | null {
  if (!date) return null
  return date.getTime()
}

export function chunkIds<T>(ids: T[], size = GRAPH_SQL_IN_CHUNK): T[][] {
  if (ids.length === 0) return []
  const out: T[][] = []
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size))
  return out
}

export const GRAPH_NODE_ROW_COLUMNS = {
  id: graphNodesTable.id,
  vaultId: graphNodesTable.vaultId,
  nodeType: graphNodesTable.nodeType,
  name: graphNodesTable.name,
  nameNormalized: graphNodesTable.nameNormalized,
  discriminator: graphNodesTable.discriminator,
  aliases: graphNodesTable.aliases,
  summary: graphNodesTable.summary,
  propsJson: graphNodesTable.propsJson,
  mentionCount: graphNodesTable.mentionCount,
  firstSeenAt: graphNodesTable.firstSeenAt,
  lastSeenAt: graphNodesTable.lastSeenAt,
  origin: graphNodesTable.origin,
  shardMonth: graphNodesTable.shardMonth,
  reviewStatus: graphNodesTable.reviewStatus,
  modelId: graphNodesTable.modelId,
  dimension: graphNodesTable.dimension,
  createdAt: graphNodesTable.createdAt,
  updatedAt: graphNodesTable.updatedAt,
  deletedAt: graphNodesTable.deletedAt
} as const

type GraphNodeMappedRow = Omit<typeof graphNodesTable.$inferSelect, 'embedding'>

export function mapNode(row: GraphNodeMappedRow): GraphNodeRow {
  return {
    id: row.id,
    vaultId: row.vaultId,
    nodeType: row.nodeType,
    name: row.name,
    nameNormalized: row.nameNormalized || normalizeGraphName(row.name),
    discriminator: row.discriminator ?? '',
    aliases: parseAliases(row.aliases),
    summary: row.summary,
    propsJson: row.propsJson,
    mentionCount: row.mentionCount,
    firstSeenAt: ms(row.firstSeenAt),
    lastSeenAt: ms(row.lastSeenAt),
    origin: row.origin,
    shardMonth: row.shardMonth,
    reviewStatus: row.reviewStatus,
    modelId: row.modelId,
    dimension: row.dimension,
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
    deletedAt: ms(row.deletedAt)
  }
}

export function mapEdge(row: typeof graphEdgesTable.$inferSelect): GraphEdgeRow {
  return {
    id: row.id,
    vaultId: row.vaultId,
    fromId: row.fromId,
    toId: row.toId,
    edgeType: row.edgeType,
    propsJson: row.propsJson,
    validFrom: ms(row.validFrom),
    validTo: ms(row.validTo),
    isCurrent: !!row.isCurrent,
    sourceKind: row.sourceKind,
    sourceRef: row.sourceRef,
    sourceExcerpt: row.sourceExcerpt,
    sourceContentHash: row.sourceContentHash,
    confidence: row.confidence,
    origin: row.origin,
    reviewStatus: row.reviewStatus,
    shardMonth: row.shardMonth,
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
    deletedAt: ms(row.deletedAt)
  }
}

/** 裸名（区分信息为空）必须排在最前，其余按区分信息字典序，查询结果才稳定。 */
export function compareDiscriminatorAsc(a: string, b: string): number {
  if (a === b) return 0
  if (a === '') return -1
  if (b === '') return 1
  return a < b ? -1 : 1
}

export function mergeAliases(existing: string[], extra: string[]): string[] {
  const set = new Set<string>()
  for (const a of [...existing, ...extra]) {
    const n = a.trim().replace(/\s+/g, ' ')
    if (n) set.add(n)
  }
  return [...set]
}

export function cosineDistance(a: Float32Array, b: Float32Array): number {
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!
    const y = b[i]!
    dot += x * y
    na += x * x
    nb += y * y
  }
  if (na === 0 || nb === 0) return 1
  const sim = dot / (Math.sqrt(na) * Math.sqrt(nb))
  return 1 - sim
}

export async function selectGraphNodesByIds(
  database: AppDatabase,
  vaultId: string,
  ids: string[]
): Promise<GraphNodeRow[]> {
  if (ids.length === 0) return []
  const out: GraphNodeRow[] = []
  for (const part of chunkIds(ids)) {
    const rows = await database
      .select(GRAPH_NODE_ROW_COLUMNS)
      .from(graphNodesTable)
      .where(
        and(
          eq(graphNodesTable.vaultId, vaultId),
          inArray(graphNodesTable.id, part),
          isNull(graphNodesTable.deletedAt)
        )
      )
    out.push(...rows.map(mapNode))
  }
  return out
}

function rawTimestampSecToMs(value: unknown): number | null {
  if (value == null) return null
  if (value instanceof Date) return value.getTime()
  const num = Number(value)
  return Number.isFinite(num) ? num * 1000 : null
}

/** 将裸 SQL UNION 查询返回的 graph_edges 行直接映射为 GraphEdgeRow（与 Drizzle timestamp 秒模式对齐） */
export function mapRawGraphEdge(row: Record<string, unknown>): GraphEdgeRow {
  return {
    id: String(row.id),
    vaultId: String(row.vault_id),
    fromId: String(row.from_id),
    toId: String(row.to_id),
    edgeType: String(row.edge_type),
    propsJson: String(row.props_json ?? '{}'),
    validFrom: rawTimestampSecToMs(row.valid_from),
    validTo: rawTimestampSecToMs(row.valid_to),
    isCurrent: Boolean(row.is_current),
    sourceKind: String(row.source_kind ?? 'diary'),
    sourceRef: row.source_ref == null ? null : String(row.source_ref),
    sourceExcerpt: String(row.source_excerpt ?? ''),
    sourceContentHash: row.source_content_hash == null ? null : String(row.source_content_hash),
    confidence: Number(row.confidence ?? 100),
    origin: String(row.origin ?? 'ai'),
    reviewStatus: String(row.review_status ?? 'approved'),
    shardMonth: String(row.shard_month ?? ''),
    createdAt: rawTimestampSecToMs(row.created_at) ?? 0,
    updatedAt: rawTimestampSecToMs(row.updated_at) ?? 0,
    deletedAt: rawTimestampSecToMs(row.deleted_at)
  }
}

export interface GraphEdgeTouchOptions {
  approvedOnly?: boolean
  /** When true, include superseded (is_current = 0) historical edges. */
  includeHistorical?: boolean
  /** Point-in-time start (ms); edges must have valid_to IS NULL OR valid_to >= asOfMs. */
  asOfMs?: number
  /** Point-in-time end (ms, defaults to asOfMs); edges must have valid_from IS NULL OR valid_from <= asOfEndMs. */
  asOfEndMs?: number
}

export async function filterEligibleNodeIds(
  database: AppDatabase,
  vaultId: string,
  ids: string[],
  opts?: {
    approvedOnly?: boolean
    nodeTypes?: string[]
    excludeNodeTypes?: string[]
  }
): Promise<Set<string>> {
  const allowed = new Set<string>()
  if (ids.length === 0) return allowed
  const approvedOnly = opts?.approvedOnly === true
  const nodeTypes = opts?.nodeTypes?.filter((t) => t.trim().length > 0) ?? []
  const excludeNodeTypes = opts?.excludeNodeTypes?.filter((t) => t.trim().length > 0) ?? []
  for (const part of chunkIds(ids)) {
    const conditions = [
      eq(graphNodesTable.vaultId, vaultId),
      isNull(graphNodesTable.deletedAt),
      inArray(graphNodesTable.id, part)
    ]
    if (approvedOnly) {
      conditions.push(
        ne(graphNodesTable.reviewStatus, 'pending'),
        ne(graphNodesTable.reviewStatus, 'rejected')
      )
    }
    if (nodeTypes.length > 0) {
      conditions.push(inArray(graphNodesTable.nodeType, nodeTypes))
    }
    if (excludeNodeTypes.length > 0) {
      conditions.push(notInArray(graphNodesTable.nodeType, excludeNodeTypes))
    }
    const rows = await database
      .select({ id: graphNodesTable.id })
      .from(graphNodesTable)
      .where(and(...conditions))
    for (const row of rows) allowed.add(row.id)
  }
  return allowed
}

export async function selectCurrentGraphEdgesTouching(
  database: AppDatabase,
  vaultId: string,
  frontier: string[],
  opts?: GraphEdgeTouchOptions
): Promise<GraphEdgeRow[]> {
  if (frontier.length === 0) return []
  const approvedOnly = opts?.approvedOnly === true
  const hasAsOf = opts?.asOfMs != null && Number.isFinite(opts.asOfMs)
  const includeHistorical = opts?.includeHistorical === true || hasAsOf
  const asOfStartSec = hasAsOf ? Math.floor(opts!.asOfMs! / 1000) : null
  const asOfEndSec = hasAsOf ? Math.floor((opts!.asOfEndMs ?? opts!.asOfMs!) / 1000) : null
  const out: GraphEdgeRow[] = []
  const seen = new Set<string>()
  const half = Math.max(50, Math.floor(GRAPH_SQL_IN_CHUNK / 2))

  if (typeof (database as { all?: unknown }).all === 'function') {
    const currentCond = includeHistorical ? sql`` : sql` AND is_current = 1`
    const reviewCond = approvedOnly
      ? sql` AND review_status != 'pending' AND review_status != 'rejected'`
      : sql``
    const asOfCond =
      asOfStartSec != null && asOfEndSec != null
        ? sql` AND (valid_from IS NULL OR valid_from <= ${asOfEndSec}) AND (valid_to IS NULL OR valid_to >= ${asOfStartSec})`
        : sql``
    for (const part of chunkIds(frontier, half)) {
      const idList = sql.join(
        part.map((id) => sql`${id}`),
        sql`, `
      )
      // 单条 UNION SQL 一次往返，两侧分支分别精确命中 graph_edges_vault_current_from / to 或 from_live / to_live 复合部分索引
      const rows = (await database.all(sql`
        SELECT id, vault_id, from_id, to_id, edge_type, props_json, valid_from, valid_to,
               is_current, source_kind, source_ref, source_excerpt, source_content_hash,
               confidence, origin, review_status, shard_month, created_at, updated_at, deleted_at
        FROM graph_edges
        WHERE vault_id = ${vaultId} AND deleted_at IS NULL${currentCond}
          AND from_id IN (${idList})${reviewCond}${asOfCond}
        UNION
        SELECT id, vault_id, from_id, to_id, edge_type, props_json, valid_from, valid_to,
               is_current, source_kind, source_ref, source_excerpt, source_content_hash,
               confidence, origin, review_status, shard_month, created_at, updated_at, deleted_at
        FROM graph_edges
        WHERE vault_id = ${vaultId} AND deleted_at IS NULL${currentCond}
          AND to_id IN (${idList})${reviewCond}${asOfCond}
      `)) as Array<Record<string, unknown>>

      for (const raw of rows) {
        const id = String(raw.id)
        if (seen.has(id)) continue
        seen.add(id)
        out.push(mapRawGraphEdge(raw))
      }
    }
    return out
  }

  const baseFilters = [eq(graphEdgesTable.vaultId, vaultId), isNull(graphEdgesTable.deletedAt)]
  if (!includeHistorical) {
    baseFilters.push(eq(graphEdgesTable.isCurrent, true))
  }
  if (asOfStartSec != null && asOfEndSec != null) {
    baseFilters.push(
      or(
        isNull(graphEdgesTable.validFrom),
        lte(graphEdgesTable.validFrom, new Date(asOfEndSec * 1000))
      )!,
      or(
        isNull(graphEdgesTable.validTo),
        gte(graphEdgesTable.validTo, new Date(asOfStartSec * 1000))
      )!
    )
  }

  for (const part of chunkIds(frontier, GRAPH_SQL_IN_CHUNK)) {
    const [outRows, inRows] = await Promise.all([
      database
        .select()
        .from(graphEdgesTable)
        .where(and(...baseFilters, inArray(graphEdgesTable.fromId, part))),
      database
        .select()
        .from(graphEdgesTable)
        .where(and(...baseFilters, inArray(graphEdgesTable.toId, part)))
    ])
    for (const rows of [outRows, inRows]) {
      for (const e of rows) {
        if (approvedOnly && (e.reviewStatus === 'pending' || e.reviewStatus === 'rejected')) {
          continue
        }
        if (seen.has(e.id)) continue
        seen.add(e.id)
        out.push(mapEdge(e))
      }
    }
  }
  return out
}

export const selectGraphEdgesTouching = selectCurrentGraphEdgesTouching
