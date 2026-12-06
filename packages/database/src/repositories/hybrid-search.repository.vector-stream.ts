import type { ISqlExecutor, VectorSearchQueryFilter } from '@baishou/shared'
import { cosineScoreAgainstUnitQuery4x, insertTopKByDistance } from '../utils/vector-cosine.util'
import { HYBRID_SEARCH_TABLE } from './hybrid-search.repository.constants'
import { decodeEmbeddingColumn } from './hybrid-search.repository.vector-cache'

export type HybridVectorQueryFilter = VectorSearchQueryFilter & {
  /** 允许限定多个来源类型（如记忆去重仅查 ['memory', 'manual']） */
  sourceTypes?: string[]
  /** 限定嵌入模型 ID，避免同维异构模型混排 */
  modelId?: string
}

export type HybridQueryFilter = Pick<
  HybridVectorQueryFilter,
  'sourceType' | 'sourceTypes' | 'modelId' | 'startMs' | 'endMs' | 'vaultId'
> & {
  dimension?: number
}

export type SqlBindValue = string | number | null | Uint8Array | ArrayBuffer

export interface VectorTopKCandidate {
  embeddingId: string
  sessionId: string
  createdAt: number
  sourceType?: string
  sourceId?: string
  inlineChunkText?: string
  score: number
  dist: number
}

export const STREAM_VECTOR_BATCH_SIZE = 1000

/** 归并 `sourceType` 与 `sourceTypes`，返回规范化列表；若调用方显式传空数组或交集为空则返回空数组（fail-closed） */
export function resolveNormalizedSourceTypes(
  filter?: Pick<HybridQueryFilter, 'sourceType' | 'sourceTypes'>
): string[] | null {
  const single = filter?.sourceType?.trim() || undefined
  const hasMulti = filter?.sourceTypes !== undefined
  if (!hasMulti) {
    return single ? [single] : null
  }
  const normalizedMulti = Array.from(
    new Set((filter?.sourceTypes ?? []).map((item) => item.trim()).filter(Boolean))
  )
  if (!single) {
    return normalizedMulti
  }
  return normalizedMulti.includes(single) ? [single] : []
}

export function buildHybridWhereClause(
  filter?: HybridQueryFilter,
  columnPrefix = ''
): { sql: string; args: SqlBindValue[] } {
  const conditions: string[] = []
  const args: SqlBindValue[] = []

  const vaultId = filter?.vaultId?.trim()
  if (vaultId) {
    conditions.push(`${columnPrefix}vault_id = ?`)
    args.push(vaultId)
  } else {
    // 未传仓库 → fail-closed，避免漏传退化成跨仓库检索
    conditions.push('1 = 0')
  }

  if (filter?.dimension != null && filter.dimension > 0) {
    // 显式过滤维度，防止库内残留异构维度行触发 vec_distance_cosine 抛错而静默退化为全表 JS 扫描
    conditions.push(`${columnPrefix}dimension = ?`)
    args.push(filter.dimension)
  }

  const sourceTypes = resolveNormalizedSourceTypes(filter)
  if (sourceTypes !== null) {
    if (sourceTypes.length === 0) {
      conditions.push('1 = 0')
    } else if (sourceTypes.length === 1) {
      conditions.push(`${columnPrefix}source_type = ?`)
      args.push(sourceTypes[0]!)
    } else {
      conditions.push(`${columnPrefix}source_type IN (${sourceTypes.map(() => '?').join(', ')})`)
      args.push(...sourceTypes)
    }
  }

  const modelId = filter?.modelId?.trim()
  if (modelId) {
    conditions.push(`${columnPrefix}model_id = ?`)
    args.push(modelId)
  }

  if (filter?.startMs != null && Number.isFinite(filter.startMs)) {
    conditions.push(`${columnPrefix}source_created_at >= ?`)
    args.push(Math.trunc(filter.startMs))
  }
  if (filter?.endMs != null && Number.isFinite(filter.endMs)) {
    conditions.push(`${columnPrefix}source_created_at <= ?`)
    args.push(Math.trunc(filter.endMs))
  }

  if (conditions.length === 0) return { sql: '', args: [] }
  return { sql: ` WHERE ${conditions.join(' AND ')}`, args }
}

/**
 * 按 `rowid > lastRowid ORDER BY rowid ASC LIMIT batchSize` 分批流式计算 Top-K，
 * 用于向量行数超出内存矩阵上限（>8000 行）或连接不支持快照戳时的恒定内存兜底路径。
 */
export async function streamJsCosineTopK(params: {
  db: ISqlExecutor
  queryUnit: Float32Array
  queryValid: boolean
  dimension: number
  limit: number
  threshold?: number
  filter?: HybridQueryFilter
  winners: VectorTopKCandidate[]
  batchSize?: number
}): Promise<void> {
  const { db, queryUnit, queryValid, dimension, limit, threshold, filter, winners } = params
  const batchSize = Math.max(1, Math.floor(params.batchSize ?? STREAM_VECTOR_BATCH_SIZE))
  const where = buildHybridWhereClause(filter)
  let lastRowid = 0

  for (;;) {
    const cursorWhereSql = where.sql ? `${where.sql} AND rowid > ?` : ' WHERE rowid > ?'
    const res = await db.execute({
      sql: `SELECT rowid AS _rid, embedding_id, source_id AS sourceId, group_id AS sessionId,
              source_created_at AS createdAt, source_type AS sourceType,
              embedding
       FROM ${HYBRID_SEARCH_TABLE}${cursorWhereSql}
       ORDER BY rowid ASC
       LIMIT ?`,
      args: [...where.args, lastRowid, batchSize]
    })

    const rows = res.rows
    if (rows.length === 0) break

    let maxRowidInBatch = lastRowid
    for (const r of rows) {
      const rid = Number(
        (r as { _rid?: unknown; rowid?: unknown })._rid ?? (r as { rowid?: unknown }).rowid
      )
      if (Number.isInteger(rid) && rid > maxRowidInBatch) {
        maxRowidInBatch = rid
      }
      try {
        const embArr = decodeEmbeddingColumn(
          (r as { embedding?: unknown; embeddingHex?: unknown }).embedding ??
            (r as { embeddingHex?: unknown }).embeddingHex,
          dimension
        )
        if (!embArr) continue

        const score = queryValid ? cosineScoreAgainstUnitQuery4x(queryUnit, embArr, dimension) : 0
        if (threshold !== undefined && score < threshold) {
          continue
        }
        const dist = 1.0 - score
        if (winners.length >= limit && dist >= winners[limit - 1]!.dist) {
          continue
        }

        insertTopKByDistance(
          winners,
          {
            embeddingId: r.embedding_id as string,
            sessionId: r.sessionId as string,
            createdAt: r.createdAt as number,
            sourceType: r.sourceType as string | undefined,
            sourceId: r.sourceId != null ? String(r.sourceId) : undefined,
            inlineChunkText:
              typeof (r as { chunkText?: unknown }).chunkText === 'string'
                ? ((r as { chunkText?: string }).chunkText as string)
                : undefined,
            score,
            dist
          },
          limit
        )
      } catch {
        continue
      }
    }

    // 不满整批或 Mock 未返回递增 rowid 时停止，防止死循环
    if (rows.length < batchSize || maxRowidInBatch <= lastRowid) {
      break
    }
    lastRowid = maxRowidInBatch
  }
}
