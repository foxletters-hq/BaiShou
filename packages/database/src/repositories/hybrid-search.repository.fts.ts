import { logger, type ISearchResult, type ISqlExecutor } from '@baishou/shared'
import { executeSqlWithPriority } from '../sql-executor.factory'
import { MEMORIES_FTS_CREATE_SQL } from '../schema/fts'
import {
  buildSafeFts5MatchExpr,
  cleanSegmentedSnippet,
  escapeLikePattern,
  segmentCJK,
  splitSearchTerms
} from '../utils/fts5-query.util'
import { normalizeEpochToMillis } from '../v5-fts-ms-migration'
import { HYBRID_SEARCH_TABLE } from './hybrid-search.repository.constants'
import {
  buildHybridWhereClause,
  resolveNormalizedSourceTypes,
  type HybridQueryFilter,
  type SqlBindValue
} from './hybrid-search.repository.vector-stream'

export const MEMORY_FTS_SOURCE_TYPES = new Set(['memory', 'manual'])

function isMissingTableError(err: unknown, tableName: string): boolean {
  const msg = err instanceof Error ? err.message : String(err)
  return new RegExp(`no such table:\\s*${tableName}\\b`, 'i').test(msg)
}

export async function syncMemoryFtsRow(
  db: ISqlExecutor,
  params: {
    id: string
    vaultId: string
    sourceType: string
    text: string
    createdAtMs: number
    createIfMissing?: boolean
  }
): Promise<void> {
  const id = params.id.trim()
  const vaultId = params.vaultId.trim()
  if (!id || !vaultId) return

  const write = async () => {
    await executeSqlWithPriority(
      db,
      {
        sql: `DELETE FROM memories_fts WHERE memory_id = ? AND vault_id = ?`,
        args: [id, vaultId]
      },
      'low'
    )
    if (!params.text.trim()) return
    await executeSqlWithPriority(
      db,
      {
        sql: `INSERT INTO memories_fts (memory_id, vault_id, source_type, created_at, raw_text, content)
              VALUES (?, ?, ?, ?, ?, ?)`,
        args: [
          id,
          vaultId,
          params.sourceType,
          Math.trunc(params.createdAtMs),
          params.text,
          segmentCJK(params.text)
        ]
      },
      'low'
    )
  }

  try {
    await write()
  } catch (err: unknown) {
    if (!isMissingTableError(err, 'memories_fts')) {
      const msg = err instanceof Error ? err.message : String(err)
      logger.warn('[VectorSearch] 同步 memories_fts 失败（非阻塞）:', msg)
      return
    }
    if (!params.createIfMissing) return
    try {
      await db.execute(MEMORIES_FTS_CREATE_SQL)
      await write()
    } catch (createErr: unknown) {
      const msg = createErr instanceof Error ? createErr.message : String(createErr)
      logger.warn('[VectorSearch] 创建并写入 memories_fts 失败（非阻塞）:', msg)
    }
  }
}

export async function deleteMemoryFtsBySource(db: ISqlExecutor, sourceId: string): Promise<void> {
  const id = sourceId.trim()
  if (!id) return
  try {
    await db.execute({
      sql: `DELETE FROM memories_fts WHERE memory_id = ?`,
      args: [id]
    })
  } catch (err: unknown) {
    if (!isMissingTableError(err, 'memories_fts')) {
      const msg = err instanceof Error ? err.message : String(err)
      logger.warn('[VectorSearch] 删除 memories_fts 行失败（非阻塞）:', msg)
    }
  }
}

export async function clearMemoryFts(db: ISqlExecutor): Promise<void> {
  try {
    await db.execute(`DELETE FROM memories_fts`)
  } catch (err: unknown) {
    if (!isMissingTableError(err, 'memories_fts')) {
      const msg = err instanceof Error ? err.message : String(err)
      logger.warn('[VectorSearch] 清空 memories_fts 失败（非阻塞）:', msg)
    }
  }
}

function escapeLikeContains(term: string): string {
  return `%${escapeLikePattern(term)}%`
}

function countMatchedTerms(text: string, terms: readonly string[]): number {
  if (!text || terms.length === 0) return 0
  const lower = text.toLowerCase()
  let hits = 0
  for (const term of terms) {
    if (lower.includes(term.toLowerCase())) hits += 1
  }
  return hits
}

interface RankedFtsItem {
  dedupeKey: string
  messageId: string
  sessionId: string
  chunkText: string
  createdAt: number
  sourceType?: string
  sourceId?: string
  termHits: number
  ftsBoost: number
  fromEmbedding: boolean
}

function shouldQueryMemoriesFts(allowedSourceTypes: string[] | null): boolean {
  if (allowedSourceTypes === null) return true
  return allowedSourceTypes.some((t) => MEMORY_FTS_SOURCE_TYPES.has(t))
}

function shouldQuerySummariesFts(allowedSourceTypes: string[] | null): boolean {
  if (allowedSourceTypes === null) return true
  return allowedSourceTypes.includes('summary')
}

async function queryMemoriesFtsRows(
  db: ISqlExecutor,
  matchExpr: string,
  vaultId: string,
  limit: number,
  allowedSourceTypes: string[] | null,
  filter?: HybridQueryFilter
): Promise<RankedFtsItem[]> {
  if (!matchExpr || !shouldQueryMemoriesFts(allowedSourceTypes)) return []
  const conditions = ['memories_fts MATCH ?', 'vault_id = ?']
  const args: SqlBindValue[] = [matchExpr, vaultId]

  if (allowedSourceTypes !== null) {
    const memTypes = allowedSourceTypes.filter((t) => MEMORY_FTS_SOURCE_TYPES.has(t))
    if (memTypes.length === 0) return []
    if (memTypes.length === 1) {
      conditions.push('source_type = ?')
      args.push(memTypes[0]!)
    } else {
      conditions.push(`source_type IN (${memTypes.map(() => '?').join(', ')})`)
      args.push(...memTypes)
    }
  }
  if (filter?.startMs != null && Number.isFinite(filter.startMs)) {
    conditions.push('CAST(created_at AS INTEGER) >= ?')
    args.push(Math.trunc(filter.startMs))
  }
  if (filter?.endMs != null && Number.isFinite(filter.endMs)) {
    conditions.push('CAST(created_at AS INTEGER) <= ?')
    args.push(Math.trunc(filter.endMs))
  }
  args.push(limit)

  try {
    const res = await db.execute({
      sql: `SELECT memory_id, source_type, created_at, raw_text,
                   bm25(memories_fts) AS rank_score,
                   snippet(memories_fts, 5, '', '', '...', 32) AS snip
            FROM memories_fts
            WHERE ${conditions.join(' AND ')}
            ORDER BY rank_score ASC, CAST(created_at AS INTEGER) DESC
            LIMIT ?`,
      args
    })
    return Array.from(res.rows).map((raw) => {
      const r = raw as Record<string, unknown>
      const memoryId = String(r.memory_id ?? '')
      const sourceType = String(r.source_type ?? 'memory') || 'memory'
      const rawText = typeof r.raw_text === 'string' && r.raw_text.trim() ? r.raw_text : ''
      const chunkText = rawText || cleanSegmentedSnippet(String(r.snip ?? ''))
      const createdAt = normalizeEpochToMillis(r.created_at as number | string | null, 0)
      const rankScore = Number(r.rank_score ?? 0)
      return {
        dedupeKey: `memory::${memoryId}`,
        messageId: memoryId,
        sessionId: 'memory',
        chunkText,
        createdAt,
        sourceType,
        sourceId: memoryId,
        termHits: 0,
        ftsBoost: Number.isFinite(rankScore) ? -rankScore : 0,
        fromEmbedding: false
      }
    })
  } catch (err: unknown) {
    if (isMissingTableError(err, 'memories_fts')) return []
    return []
  }
}

async function querySummariesFtsRows(
  db: ISqlExecutor,
  matchExpr: string,
  vaultId: string,
  limit: number,
  allowedSourceTypes: string[] | null,
  filter?: HybridQueryFilter
): Promise<RankedFtsItem[]> {
  if (!matchExpr || !shouldQuerySummariesFts(allowedSourceTypes)) return []
  const conditions = ['summaries_fts MATCH ?', 'summaries_fts.vault_id = ?']
  const args: SqlBindValue[] = [matchExpr, vaultId]

  if (filter?.startMs != null && Number.isFinite(filter.startMs)) {
    conditions.push(
      'COALESCE(NULLIF(CAST(summaries_fts.end_date AS INTEGER), 0), CAST(summaries_fts.start_date AS INTEGER)) >= ?'
    )
    args.push(Math.trunc(filter.startMs))
  }
  if (filter?.endMs != null && Number.isFinite(filter.endMs)) {
    conditions.push('CAST(summaries_fts.start_date AS INTEGER) <= ?')
    args.push(Math.trunc(filter.endMs))
  }
  args.push(limit)

  try {
    const res = await db.execute({
      sql: `SELECT summaries_fts.rowid AS summary_id,
                   summaries_fts.summary_type AS summary_type,
                   summaries_fts.start_date AS start_date,
                   s.content AS raw_content,
                   bm25(summaries_fts) AS rank_score,
                   snippet(summaries_fts, 4, '', '', '...', 48) AS snip
            FROM summaries_fts
            LEFT JOIN summaries s ON s.id = summaries_fts.rowid
            WHERE ${conditions.join(' AND ')}
            ORDER BY rank_score ASC, CAST(summaries_fts.start_date AS INTEGER) DESC
            LIMIT ?`,
      args
    })
    return Array.from(res.rows).map((raw) => {
      const r = raw as Record<string, unknown>
      const summaryId = String(r.summary_id ?? '')
      const summaryType = String(r.summary_type ?? 'summary')
      const cleaned = cleanSegmentedSnippet(String(r.snip ?? ''))
      const rawContent = typeof r.raw_content === 'string' ? r.raw_content : ''
      const chunkText = cleaned || rawContent.slice(0, 240)
      const createdAt = normalizeEpochToMillis(r.start_date as number | string | null, 0)
      const rankScore = Number(r.rank_score ?? 0)
      return {
        dedupeKey: `summary::${summaryId}`,
        messageId: `summary:${summaryId}`,
        sessionId: summaryType,
        chunkText,
        createdAt,
        sourceType: 'summary',
        sourceId: summaryId,
        termHits: 0,
        ftsBoost: Number.isFinite(rankScore) ? -rankScore : 0,
        fromEmbedding: false
      }
    })
  } catch (err: unknown) {
    if (isMissingTableError(err, 'summaries_fts')) return []
    return []
  }
}

async function queryEmbeddingLikeRows(
  db: ISqlExecutor,
  terms: readonly string[],
  limit: number,
  filter?: HybridQueryFilter
): Promise<RankedFtsItem[]> {
  if (terms.length === 0) return []
  const where = buildHybridWhereClause(filter)
  const termPatterns = terms.map(escapeLikeContains)
  const matchClause = `(${terms.map(() => "chunk_text LIKE ? ESCAPE '\\'").join(' OR ')})`
  const whereSql = where.sql ? `${where.sql} AND ${matchClause}` : ` WHERE ${matchClause}`

  const res =
    terms.length === 1
      ? await db.execute({
          sql: `SELECT embedding_id, source_id AS sourceId, group_id AS sessionId,
                       chunk_text AS chunkText, source_created_at AS createdAt,
                       source_type AS sourceType
                FROM ${HYBRID_SEARCH_TABLE}${whereSql}
                ORDER BY source_created_at DESC
                LIMIT ?`,
          args: [...where.args, ...termPatterns, limit]
        })
      : await db.execute({
          sql: `SELECT embedding_id, source_id AS sourceId, group_id AS sessionId,
                       chunk_text AS chunkText, source_created_at AS createdAt,
                       source_type AS sourceType,
                       (${terms.map(() => "(CASE WHEN chunk_text LIKE ? ESCAPE '\\' THEN 1 ELSE 0 END)").join(' + ')}) AS matchScore
                FROM ${HYBRID_SEARCH_TABLE}${whereSql}
                ORDER BY matchScore DESC, source_created_at DESC
                LIMIT ?`,
          args: [...termPatterns, ...where.args, ...termPatterns, limit]
        })

  return Array.from(res.rows).map((raw) => {
    const r = raw as Record<string, unknown>
    const embeddingId = String(r.embedding_id ?? '')
    const sourceType = r.sourceType != null ? String(r.sourceType) : undefined
    const sourceId = r.sourceId != null ? String(r.sourceId) : undefined
    const dedupeKey =
      sourceType && MEMORY_FTS_SOURCE_TYPES.has(sourceType) && sourceId
        ? `memory::${sourceId}`
        : `emb::${embeddingId}`
    const matchScore =
      r.matchScore != null
        ? Number(r.matchScore)
        : countMatchedTerms(String(r.chunkText ?? ''), terms)
    return {
      dedupeKey,
      messageId: embeddingId,
      sessionId: String(r.sessionId ?? ''),
      chunkText: String(r.chunkText ?? ''),
      createdAt: normalizeEpochToMillis(r.createdAt as number | string | null, 0),
      sourceType,
      sourceId,
      termHits: Number.isFinite(matchScore) ? matchScore : 1,
      ftsBoost: 0,
      fromEmbedding: true
    }
  })
}

export async function countUnifiedHybridFts(
  db: ISqlExecutor,
  keyword: string,
  filter?: HybridQueryFilter
): Promise<number> {
  const terms = splitSearchTerms(keyword)
  if (terms.length === 0) return 0
  const vaultId = filter?.vaultId?.trim()
  if (!vaultId) return 0

  const where = buildHybridWhereClause(filter)
  const termPatterns = terms.map(escapeLikeContains)
  const matchClause = `(${terms.map(() => "chunk_text LIKE ? ESCAPE '\\'").join(' OR ')})`
  const whereSql = where.sql ? `${where.sql} AND ${matchClause}` : ` WHERE ${matchClause}`

  const res = await db.execute({
    sql: `SELECT COUNT(*) AS count FROM ${HYBRID_SEARCH_TABLE}${whereSql}`,
    args: [...where.args, ...termPatterns]
  })
  const row = res.rows?.[0] as Record<string, unknown> | undefined
  return Number(row?.count ?? 0)
}

/**
 * 统一关键词召回：并行命中 `memories_fts`、`summaries_fts`（FTS5 `bm25()` + 安全词元匹配）
 * 与 `memory_embeddings`（日记等已嵌入内容 LIKE 兜底），严格按 `vaultId`/`sourceTypes`/时间窗过滤并去重融合。
 */
export async function queryUnifiedHybridFts(
  db: ISqlExecutor,
  keyword: string,
  limit: number,
  filter?: HybridQueryFilter,
  offset = 0
): Promise<ISearchResult[]> {
  if (limit <= 0) return []
  const vaultId = filter?.vaultId?.trim()
  if (!vaultId) return []

  const terms = splitSearchTerms(keyword)
  const matchExpr = buildSafeFts5MatchExpr(keyword, 'OR')
  if (terms.length === 0 && !matchExpr) return []

  const allowedSourceTypes = resolveNormalizedSourceTypes(filter)
  if (allowedSourceTypes !== null && allowedSourceTypes.length === 0) return []

  const safeOffset = Math.max(0, Math.trunc(offset))
  const fetchLimit = Math.max(1, limit + safeOffset)

  const [embRows, memRows, sumRows] = await Promise.all([
    queryEmbeddingLikeRows(db, terms, fetchLimit, filter),
    queryMemoriesFtsRows(db, matchExpr ?? '', vaultId, fetchLimit, allowedSourceTypes, filter),
    querySummariesFtsRows(db, matchExpr ?? '', vaultId, fetchLimit, allowedSourceTypes, filter)
  ])

  const merged = new Map<string, RankedFtsItem>()
  for (const item of embRows) {
    merged.set(item.dedupeKey, item)
  }
  for (const item of [...memRows, ...sumRows]) {
    item.termHits = Math.max(1, countMatchedTerms(item.chunkText, terms))
    const existing = merged.get(item.dedupeKey)
    if (!existing) {
      merged.set(item.dedupeKey, item)
    } else {
      // 同一长期记忆同时命中 memory_embeddings 与 memories_fts 时，保留 embedding_id 并合并相关性分
      existing.termHits = Math.max(existing.termHits, item.termHits)
      existing.ftsBoost = Math.max(existing.ftsBoost, item.ftsBoost)
    }
  }

  const ranked = Array.from(merged.values()).sort(
    (a, b) => b.termHits - a.termHits || b.ftsBoost - a.ftsBoost || b.createdAt - a.createdAt
  )

  return ranked.slice(safeOffset, safeOffset + limit).map((item, idx) => ({
    messageId: item.messageId,
    sessionId: item.sessionId,
    chunkText: item.chunkText,
    score: limit - idx,
    source: 'fts' as const,
    createdAt: item.createdAt,
    sourceType: item.sourceType,
    sourceId: item.sourceId
  }))
}
