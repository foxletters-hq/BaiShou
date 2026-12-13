import { embeddingVectorToBytes, ISearchResult, logger } from '@baishou/shared'
import type { ISqlExecutor } from '@baishou/shared'
import { isMissingSqliteFunctionError } from '../utils/sqlite-function-error.util'
import {
  dotProduct4x,
  insertTopKByDistance,
  normalizeToUnitFloat32
} from '../utils/vector-cosine.util'
import {
  HYBRID_SEARCH_INDEX_NAME,
  HYBRID_SEARCH_TABLE,
  type HybridSearchRuntimeState
} from './hybrid-search.repository.constants'
import {
  decodeEmbeddingColumn,
  HybridVectorMatrixCache,
  MAX_CACHED_VECTOR_ROWS,
  VECTOR_FLAG_CORRUPT,
  VECTOR_FLAG_UNIT
} from './hybrid-search.repository.vector-cache'
import {
  buildHybridWhereClause,
  resolveNormalizedSourceTypes,
  STREAM_VECTOR_BATCH_SIZE,
  streamJsCosineTopK,
  type HybridQueryFilter,
  type HybridVectorQueryFilter,
  type SqlBindValue,
  type VectorTopKCandidate
} from './hybrid-search.repository.vector-stream'
import { countUnifiedHybridFts, queryUnifiedHybridFts } from './hybrid-search.repository.fts'

export type { HybridQueryFilter, HybridVectorQueryFilter }

export class HybridSearchVectorQuery {
  private readonly matrixCache: HybridVectorMatrixCache
  private readonly streamBatchSize: number

  constructor(
    private readonly db: ISqlExecutor,
    private readonly runtime: HybridSearchRuntimeState,
    options?: { maxCachedRows?: number; streamBatchSize?: number }
  ) {
    this.matrixCache = new HybridVectorMatrixCache(
      db,
      options?.maxCachedRows ?? MAX_CACHED_VECTOR_ROWS
    )
    this.streamBatchSize = options?.streamBatchSize ?? STREAM_VECTOR_BATCH_SIZE
  }

  /** 是否已确认 sqlite-vec / libsql 原生向量函数可用（不含 JS 降级）。 */
  supportsNativeVectorSearch(): boolean {
    return this.runtime.nativeVectorSupported === true
  }

  private buildJoinAndClause(
    filter?: HybridQueryFilter,
    columnPrefix = 'ae.'
  ): { sql: string; args: SqlBindValue[] } {
    const where = buildHybridWhereClause(filter, columnPrefix)
    if (!where.sql) return { sql: '', args: [] }
    return { sql: where.sql.replace(' WHERE ', ' AND '), args: where.args }
  }

  async countFTS(keyword: string, filter?: HybridQueryFilter): Promise<number> {
    return countUnifiedHybridFts(this.db, keyword, filter)
  }

  async queryFTS(
    keyword: string,
    limit: number,
    filter?: HybridQueryFilter,
    offset = 0
  ): Promise<ISearchResult[]> {
    return queryUnifiedHybridFts(this.db, keyword, limit, filter, offset)
  }

  async queryNativeVector(
    vector: number[],
    limit: number,
    filter?: HybridVectorQueryFilter
  ): Promise<ISearchResult[]> {
    if (vector.length === 0 || limit <= 0) return []
    const threshold = filter?.threshold
    const vectorBuffer = embeddingVectorToBytes(vector)
    const queryFilter: HybridQueryFilter = {
      sourceType: filter?.sourceType,
      sourceTypes: filter?.sourceTypes,
      modelId: filter?.modelId,
      startMs: filter?.startMs,
      endMs: filter?.endMs,
      vaultId: filter?.vaultId,
      dimension: vector.length
    }

    if (this.runtime.vecDistanceCosineAvailable !== false) {
      try {
        const results = await this.queryWithVecDistanceCosine(
          vectorBuffer,
          limit,
          threshold,
          queryFilter
        )
        this.runtime.vecDistanceCosineAvailable = true
        this.runtime.nativeVectorSupported = true
        return results
      } catch (e: unknown) {
        const message = e instanceof Error ? e.message : String(e)
        if (isMissingSqliteFunctionError(message)) {
          this.runtime.vecDistanceCosineAvailable = false
        }
        logger.warn(
          '[VectorSearch] vec_distance_cosine not available, falling back to high-fidelity JS Cosine:',
          message
        )
      }
    }

    if (this.runtime.vectorTopKAvailable !== false) {
      try {
        const vectorStr = `[${vector.join(',')}]`
        const results = await this.queryWithVectorTopK(vectorStr, limit, threshold, queryFilter)
        this.runtime.vectorTopKAvailable = true
        this.runtime.nativeVectorSupported = true
        return results
      } catch (e: unknown) {
        const message = e instanceof Error ? e.message : String(e)
        const lower = message.toLowerCase()
        if (
          isMissingSqliteFunctionError(message) ||
          lower.includes('no such column: vt.distance') ||
          lower.includes('no such table: vector_top_k') ||
          lower.includes('no such index') ||
          lower.includes('not a vector index')
        ) {
          this.runtime.vectorTopKAvailable = false
        }
        logger.warn(
          '[VectorSearch] vector_top_k not available, falling back to high-fidelity JS Cosine:',
          message
        )
      }
    }

    return this.queryWithJSCosine(vector, limit, threshold, queryFilter)
  }

  private mapNativeVectorRows(
    rows: ArrayLike<Record<string, unknown>>,
    threshold?: number
  ): ISearchResult[] {
    let results = Array.from(rows).map((r) => ({
      messageId: r.embedding_id as string,
      sessionId: r.sessionId as string,
      chunkText: r.chunkText as string,
      score: 1.0 - (typeof r.distance === 'number' ? r.distance : 0.0),
      source: 'vector' as const,
      createdAt: r.createdAt as number,
      sourceType: r.sourceType as string | undefined,
      sourceId: (r.source_id ?? r.sourceId) != null ? String(r.source_id ?? r.sourceId) : undefined
    }))
    if (threshold !== undefined) {
      results = results.filter((r) => r.score >= threshold)
    }
    return results
  }

  /**
   * 两阶段回表：子查询仅扫 `rowid + embedding` 取 Top-K，外层按主键 `rowid` 回表拿 `chunk_text`，
   * 避开全表大文本溢出页随机 I/O。
   */
  private async queryWithVecDistanceCosine(
    vectorBuffer: Uint8Array,
    limit: number,
    threshold?: number,
    filter?: HybridQueryFilter
  ): Promise<ISearchResult[]> {
    const where = buildHybridWhereClause(filter)
    const res = await this.db.execute({
      sql: `
        SELECT t.embedding_id, t.source_id, t.group_id AS sessionId, t.chunk_text AS chunkText,
               t.source_created_at AS createdAt, t.source_type AS sourceType,
               top.distance
        FROM (
          SELECT rowid AS _rid, vec_distance_cosine(embedding, ?) AS distance
          FROM ${HYBRID_SEARCH_TABLE}${where.sql}
          ORDER BY distance ASC
          LIMIT ?
        ) AS top
        JOIN ${HYBRID_SEARCH_TABLE} t ON t.rowid = top._rid
        ORDER BY top.distance ASC
      `,
      args: [vectorBuffer, ...where.args, limit]
    })
    return this.mapNativeVectorRows(res.rows, threshold)
  }

  private async queryWithVectorTopK(
    vectorStr: string,
    limit: number,
    threshold?: number,
    filter?: HybridQueryFilter
  ): Promise<ISearchResult[]> {
    const joinFilter = this.buildJoinAndClause(filter, 'ae.')
    const res = await this.db.execute({
      sql: `
        SELECT ae.embedding_id, ae.source_id AS sourceId, ae.group_id AS sessionId, ae.chunk_text AS chunkText,
               ae.source_created_at AS createdAt, ae.source_type AS sourceType, vt.distance
        FROM vector_top_k('${HYBRID_SEARCH_INDEX_NAME}', vector(?), ?) AS vt
        JOIN ${HYBRID_SEARCH_TABLE} ae ON ae.rowid = vt.id${joinFilter.sql}
      `,
      args: [vectorStr, limit, ...joinFilter.args]
    })
    return this.mapNativeVectorRows(res.rows, threshold)
  }

  private async queryWithJSCosine(
    queryVector: number[],
    limit: number,
    threshold?: number,
    filter?: HybridQueryFilter
  ): Promise<ISearchResult[]> {
    try {
      if (limit <= 0 || queryVector.length === 0) return []
      const vaultId = filter?.vaultId?.trim()
      if (!vaultId) return []

      const allowedSourceTypes = resolveNormalizedSourceTypes(filter)
      if (allowedSourceTypes !== null && allowedSourceTypes.length === 0) {
        return []
      }

      const dimension = queryVector.length
      const queryUnit = new Float32Array(dimension)
      const queryValid = normalizeToUnitFloat32(queryVector, queryUnit, 0, dimension)
      const winners: VectorTopKCandidate[] = []

      // 优先走表级版本戳强一致的预归一化连续 Float32Array 矩阵缓存（避免每次查询跨 SQLite 桥重拷数 MB BLOB）
      const matrix = await this.matrixCache.getOrBuild(vaultId, dimension)
      if (matrix) {
        const sourceTypeSet =
          allowedSourceTypes && allowedSourceTypes.length > 1 ? new Set(allowedSourceTypes) : null
        const singleSourceType =
          allowedSourceTypes && allowedSourceTypes.length === 1 ? allowedSourceTypes[0] : undefined
        const filterModelId = filter?.modelId?.trim() || undefined
        const filterStartMs = filter?.startMs
        const filterEndMs = filter?.endMs
        const hasRange = filterStartMs != null || filterEndMs != null

        for (let idx = 0; idx < matrix.count; idx += 1) {
          const rowSourceType = matrix.sourceTypes[idx]
          if (singleSourceType && rowSourceType !== singleSourceType) continue
          if (sourceTypeSet && (!rowSourceType || !sourceTypeSet.has(rowSourceType))) continue
          if (filterModelId && matrix.modelIds[idx] !== filterModelId) continue
          if (hasRange) {
            const msVal = matrix.sortMillis[idx]!
            if (filterStartMs != null && msVal < filterStartMs) continue
            if (filterEndMs != null && msVal > filterEndMs) continue
          }
          const flag = matrix.validFlags[idx]!
          if (flag === VECTOR_FLAG_CORRUPT) continue

          const score =
            queryValid && flag === VECTOR_FLAG_UNIT
              ? dotProduct4x(queryUnit, matrix.unitVectors, idx * dimension, dimension)
              : 0
          if (threshold !== undefined && score < threshold) continue
          const dist = 1.0 - score
          if (winners.length >= limit && dist >= winners[limit - 1]!.dist) continue

          insertTopKByDistance(
            winners,
            {
              embeddingId: matrix.embeddingIds[idx]!,
              sessionId: matrix.sessionIds[idx]!,
              createdAt: matrix.createdAts[idx]!,
              sourceType: rowSourceType,
              sourceId: matrix.sourceIds[idx],
              inlineChunkText: matrix.inlineChunkTexts[idx],
              score,
              dist
            },
            limit
          )
        }
      } else {
        await streamJsCosineTopK({
          db: this.db,
          queryUnit,
          queryValid,
          dimension,
          limit,
          threshold,
          filter,
          winners,
          batchSize: this.streamBatchSize
        })
      }

      if (winners.length === 0) return []

      // 第二阶段：仅对胜出的 Top-K（通常 5~20 条）通过唯一索引批量回填 chunk_text
      const needTextIds = winners
        .filter((w) => w.inlineChunkText === undefined)
        .map((w) => w.embeddingId)
      const textById = new Map<string, string>()

      if (needTextIds.length > 0) {
        const placeholders = needTextIds.map(() => '?').join(', ')
        const textRes = await this.db.execute({
          sql: `SELECT embedding_id, chunk_text AS chunkText
                FROM ${HYBRID_SEARCH_TABLE}
                WHERE embedding_id IN (${placeholders})`,
          args: needTextIds
        })
        for (const tr of textRes.rows) {
          textById.set(String(tr.embedding_id), String(tr.chunkText ?? ''))
        }
      }

      return winners.map((w) => ({
        messageId: w.embeddingId,
        sessionId: w.sessionId,
        chunkText: w.inlineChunkText ?? textById.get(w.embeddingId) ?? '',
        score: w.score,
        source: 'vector' as const,
        createdAt: w.createdAt,
        sourceType: w.sourceType,
        sourceId: w.sourceId
      }))
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e)
      logger.error('[VectorSearch] JS 余弦降级也失败了:', msg)
      return []
    }
  }

  async fetchAllEmbeddingsForDecoupledSearch(sessionGroupId?: string): Promise<
    {
      messageId: string
      sessionId: string
      chunkText: string
      embedding: number[]
      createdAt?: number
    }[]
  > {
    let sql = `SELECT embedding_id, group_id AS sessionId, chunk_text AS chunkText,
                      embedding, dimension,
                      source_created_at AS createdAt
               FROM ${HYBRID_SEARCH_TABLE}`
    const args: (string | number)[] = []
    if (sessionGroupId) {
      sql += ` WHERE group_id = ?`
      args.push(sessionGroupId)
    }

    const res = await this.db.execute({ sql, args })
    return Array.from(res.rows).map((r) => {
      let embeddingArr: number[] = []
      try {
        const rawEmb =
          (r as { embedding?: unknown; embeddingHex?: unknown }).embedding ??
          (r as { embeddingHex?: unknown }).embeddingHex
        const decoded = decodeEmbeddingColumn(rawEmb, Number(r.dimension ?? 0))
        if (decoded) embeddingArr = Array.from(decoded)
      } catch {
        // ignore malformed blob
      }
      return {
        messageId: r.embedding_id as string,
        sessionId: r.sessionId as string,
        chunkText: r.chunkText as string,
        embedding: embeddingArr,
        createdAt: r.createdAt as number
      }
    })
  }
}
