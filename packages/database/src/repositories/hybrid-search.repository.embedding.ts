import {
  embeddingVectorToBytes,
  extractDiaryDateFromEmbedInput,
  logger,
  parseDiaryEmbeddingSourceId
} from '@baishou/shared'
import type {
  ISqlExecutor,
  EmbedLedgerFailureParams,
  EmbedLedgerReconcileParams,
  EmbedLedgerRecordParams
} from '@baishou/shared'
import {
  EMBED_LEDGER_TABLE,
  HYBRID_SEARCH_INDEX_NAME,
  HYBRID_SEARCH_TABLE
} from './hybrid-search.repository.constants'
import { HybridSearchLedgerStore } from './hybrid-search.repository.ledger'
import { executeSqlWithPriority } from '../sql-executor.factory'
import {
  listEmbeddingChunksByTypeDb,
  listSourceIdsByTypeDb,
  normalizeManualToMemoryDb
} from './hybrid-search.repository.normalize'
import {
  clearMemoryFts,
  deleteMemoryFtsBySource,
  MEMORY_FTS_SOURCE_TYPES,
  syncMemoryFtsRow
} from './hybrid-search.repository.fts'
import { EPOCH_SECONDS_THRESHOLD, normalizeEpochToMillis } from '../v5-fts-ms-migration'

export { HybridSearchMigrationStore } from './hybrid-search.repository.migration'

export class HybridSearchEmbeddingStore {
  private readonly ledger: HybridSearchLedgerStore
  private readonly verifiedCleanDiaryVaults = new Set<string>()

  constructor(private readonly db: ISqlExecutor) {
    this.ledger = new HybridSearchLedgerStore(db)
  }

  private executeLow(query: Parameters<ISqlExecutor['execute']>[0]) {
    return executeSqlWithPriority(this.db, query, 'low')
  }

  /**
   * 仅同步长期记忆全文索引（`memories_fts`），供未配置 Embedding API 时由 `memory_store` 直接写入。
   */
  async upsertMemoryFts(params: {
    id: string
    vaultId: string
    sourceType?: string
    text: string
    createdAt?: number
  }): Promise<void> {
    const vaultId = params.vaultId.trim()
    const id = params.id.trim()
    if (!vaultId) {
      throw new Error('upsertMemoryFts: vaultId is required')
    }
    if (!id) {
      throw new Error('upsertMemoryFts: id is required')
    }
    const sourceType = params.sourceType?.trim() || 'memory'
    const createdAtMs = normalizeEpochToMillis(params.createdAt)
    await syncMemoryFtsRow(this.db, {
      id,
      vaultId,
      sourceType,
      text: params.text,
      createdAtMs,
      createIfMissing: true
    })
  }

  async initVectorIndex(dimension: number): Promise<void> {
    await this.initVectorTables(dimension, false)
  }

  async initVectorTables(dimension: number, _forceRebuild = false): Promise<void> {
    if (dimension <= 0) return

    try {
      await this.db.execute('SELECT vec_version()')
      logger.info(`[VectorSearch] sqlite-vec 已就绪（dim=${dimension}, metric=cosine）`)
      return
    } catch {
      // 非 sqlite-vec 环境，尝试 libsql 专有 ANN 索引
    }

    try {
      await this.db.execute(
        `CREATE INDEX IF NOT EXISTS ${HYBRID_SEARCH_INDEX_NAME} ON ${HYBRID_SEARCH_TABLE} (libsql_vector_idx(embedding, 'metric=cosine'))`
      )
      logger.info(`[VectorSearch] libsql ANN 索引已就绪（dim=${dimension}, metric=cosine）`)
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e)
      logger.warn('[VectorSearch] ANN 索引创建失败（将使用降级搜索）:', msg)
    }
  }

  async insertEmbedding(params: {
    id: string
    sourceType: string
    sourceId: string
    groupId: string
    vaultId: string
    chunkIndex: number
    chunkText: string
    metadataJson?: string
    embedding: number[]
    modelId: string
    sourceCreatedAt?: number
  }): Promise<void> {
    const vaultId = params.vaultId.trim()
    if (!vaultId) {
      throw new Error('insertEmbedding: vaultId is required')
    }
    const nowMs = Date.now()
    const sourceCreatedAtMs = normalizeEpochToMillis(params.sourceCreatedAt, nowMs)
    const vectorBuffer = embeddingVectorToBytes(params.embedding)
    await this.db.execute({
      sql: `
        INSERT INTO ${HYBRID_SEARCH_TABLE}
        (embedding_id, source_type, source_id, group_id, vault_id, chunk_index, chunk_text,
         metadata_json, embedding, dimension, model_id, created_at, source_created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(embedding_id) DO UPDATE SET
          chunk_text = excluded.chunk_text,
          embedding = excluded.embedding,
          dimension = excluded.dimension,
          model_id = excluded.model_id,
          metadata_json = excluded.metadata_json,
          vault_id = excluded.vault_id,
          group_id = excluded.group_id,
          source_created_at = excluded.source_created_at
      `,
      args: [
        params.id,
        params.sourceType,
        params.sourceId,
        params.groupId,
        vaultId,
        params.chunkIndex,
        params.chunkText,
        params.metadataJson || '{}',
        vectorBuffer,
        params.embedding.length,
        params.modelId,
        nowMs,
        sourceCreatedAtMs
      ]
    })
    if (MEMORY_FTS_SOURCE_TYPES.has(params.sourceType)) {
      await syncMemoryFtsRow(this.db, {
        id: params.sourceId,
        vaultId,
        sourceType: params.sourceType,
        text: params.chunkText,
        createdAtMs: sourceCreatedAtMs
      })
    }
  }

  async deleteEmbeddingsBySource(sourceType: string, sourceId: string): Promise<void> {
    await this.db.execute({
      sql: `DELETE FROM ${HYBRID_SEARCH_TABLE} WHERE source_type = ? AND (source_id = ? OR embedding_id = ?)`,
      args: [sourceType, sourceId, sourceId]
    })
    if (MEMORY_FTS_SOURCE_TYPES.has(sourceType)) {
      await deleteMemoryFtsBySource(this.db, sourceId)
    }
    try {
      await this.db.execute({
        sql: `DELETE FROM ${EMBED_LEDGER_TABLE} WHERE source_type = ? AND source_id = ?`,
        args: [sourceType, sourceId]
      })
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : String(e)
      logger.warn('[VectorSearch] 删除 embed_ledger 行失败（非阻塞）:', message)
    }
  }

  async replaceSourceEmbeddings(params: {
    vaultId: string
    sourceType: string
    sourceId: string
    groupId: string
    modelId: string
    dimension: number
    contentHash: string
    metadataJson?: string
    sourceCreatedAt?: number
    replaceExisting?: boolean
    recordLedger?: boolean
    chunks: Array<{
      id: string
      chunkIndex: number
      chunkText: string
      embedding: number[]
    }>
  }): Promise<void> {
    const vaultId = params.vaultId.trim()
    if (!vaultId) {
      throw new Error('replaceSourceEmbeddings: vaultId is required')
    }
    const metadataJson = params.metadataJson || '{}'
    if (params.replaceExisting) {
      if (params.sourceType === 'diary') {
        const parsedSource = parseDiaryEmbeddingSourceId(params.sourceId)
        const bareId = parsedSource?.diaryId?.trim() || ''
        const sourceIdCandidates =
          bareId && bareId !== params.sourceId ? [params.sourceId, bareId] : [params.sourceId]
        const inPlaceholders = sourceIdCandidates.map(() => '?').join(', ')

        await this.executeLow({
          sql: `DELETE FROM ${HYBRID_SEARCH_TABLE} WHERE vault_id = ? AND source_type = ? AND source_id IN (${inPlaceholders})`,
          args: [vaultId, params.sourceType, ...sourceIdCandidates]
        })
        await this.executeLow({
          sql: `DELETE FROM ${HYBRID_SEARCH_TABLE} WHERE embedding_id = ? AND vault_id = ? AND source_type = ?`,
          args: [params.sourceId, vaultId, params.sourceType]
        })

        if (!this.verifiedCleanDiaryVaults.has(vaultId)) {
          const diaryDate = extractDiaryDateFromEmbedInput({
            metadataJson,
            chunkText: params.chunks[0]?.chunkText
          })
          const legacyProbe = await this.executeLow({
            sql: `SELECT 1 FROM ${HYBRID_SEARCH_TABLE}
                  WHERE vault_id = ? AND source_type = 'diary'
                    AND source_id NOT LIKE '%#%'
                    AND source_id GLOB '*[^0-9]*'
                  LIMIT 1`,
            args: [vaultId]
          })
          if (legacyProbe.rows.length === 0) {
            this.verifiedCleanDiaryVaults.add(vaultId)
          } else if (diaryDate) {
            await this.executeLow({
              sql: `DELETE FROM ${HYBRID_SEARCH_TABLE}
                    WHERE vault_id = ? AND source_type = 'diary'
                      AND source_id NOT LIKE '%#%'
                      AND source_id GLOB '*[^0-9]*'
                      AND (json_extract(metadata_json, '$.date') = ? OR chunk_text LIKE ?)`,
              args: [vaultId, diaryDate, `[${diaryDate} 日记:]%`]
            })
          }
        }
      } else {
        await this.executeLow({
          sql: `DELETE FROM ${HYBRID_SEARCH_TABLE} WHERE source_type = ? AND source_id = ?`,
          args: [params.sourceType, params.sourceId]
        })
        await this.executeLow({
          sql: `DELETE FROM ${HYBRID_SEARCH_TABLE} WHERE embedding_id = ? AND source_type = ?`,
          args: [params.sourceId, params.sourceType]
        })
      }
    }
    const createdAtMs = Date.now()
    const sourceCreatedAtMs = normalizeEpochToMillis(params.sourceCreatedAt, createdAtMs)

    const BATCH_SIZE = 25
    for (let i = 0; i < params.chunks.length; i += BATCH_SIZE) {
      const slice = params.chunks.slice(i, i + BATCH_SIZE)
      const placeholders = slice.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ')
      const args: Array<string | number | Uint8Array> = []
      for (const chunk of slice) {
        args.push(
          chunk.id,
          params.sourceType,
          params.sourceId,
          params.groupId,
          vaultId,
          chunk.chunkIndex,
          chunk.chunkText,
          metadataJson,
          embeddingVectorToBytes(chunk.embedding),
          chunk.embedding.length,
          params.modelId,
          createdAtMs,
          sourceCreatedAtMs
        )
      }
      await this.executeLow({
        sql: `
          INSERT INTO ${HYBRID_SEARCH_TABLE}
          (embedding_id, source_type, source_id, group_id, vault_id, chunk_index, chunk_text,
           metadata_json, embedding, dimension, model_id, created_at, source_created_at)
          VALUES ${placeholders}
          ON CONFLICT(embedding_id) DO UPDATE SET
            chunk_text = excluded.chunk_text,
            embedding = excluded.embedding,
            dimension = excluded.dimension,
            model_id = excluded.model_id,
            metadata_json = excluded.metadata_json,
            vault_id = excluded.vault_id,
            group_id = excluded.group_id,
            source_created_at = excluded.source_created_at
        `,
        args
      })
    }

    if (MEMORY_FTS_SOURCE_TYPES.has(params.sourceType)) {
      const combinedText = params.chunks
        .slice()
        .sort((a, b) => a.chunkIndex - b.chunkIndex)
        .map((c) => c.chunkText)
        .filter((t) => t.length > 0)
        .join('\n')
      await syncMemoryFtsRow(this.db, {
        id: params.sourceId,
        vaultId,
        sourceType: params.sourceType,
        text: combinedText,
        createdAtMs: sourceCreatedAtMs
      })
    }

    if (params.recordLedger) {
      await this.ledger.recordEmbedded(
        {
          vaultId,
          sourceType: params.sourceType,
          sourceId: params.sourceId,
          contentHash: params.contentHash,
          chunkCount: params.chunks.length,
          modelId: params.modelId,
          dimension: params.dimension
        },
        'low'
      )
      if (params.replaceExisting && params.sourceType === 'diary') {
        try {
          await this.executeLow({
            sql: `
              DELETE FROM ${EMBED_LEDGER_TABLE}
              WHERE vault_id = ?
                AND source_type = 'diary'
                AND source_id != ?
                AND chunk_count > 0
                AND NOT EXISTS (
                  SELECT 1 FROM ${HYBRID_SEARCH_TABLE} m
                  WHERE m.vault_id = ${EMBED_LEDGER_TABLE}.vault_id
                    AND m.source_type = 'diary'
                    AND m.source_id = ${EMBED_LEDGER_TABLE}.source_id
                )
            `,
            args: [vaultId, params.sourceId]
          })
        } catch {
          /* ignore if embed_ledger table does not exist in test mock */
        }
      }
    }
  }

  listLedgerBySource(...args: Parameters<HybridSearchLedgerStore['listLedgerBySource']>) {
    return this.ledger.listLedgerBySource(...args)
  }

  recordEmbedded(params: EmbedLedgerRecordParams) {
    return this.ledger.recordEmbedded(params)
  }

  reconcileEmbedLedger(params?: EmbedLedgerReconcileParams) {
    return this.ledger.reconcileEmbedLedger(params)
  }

  rebuildEmbedLedger(params?: EmbedLedgerReconcileParams) {
    return this.ledger.rebuildEmbedLedger(params)
  }

  recordEmbedFailure(params: EmbedLedgerFailureParams) {
    return this.ledger.recordEmbedFailure(params)
  }

  async getBySource(
    sourceType: string,
    sourceId: string,
    options?: { vaultId?: string }
  ): Promise<{
    sourceType: string
    sourceId: string
    chunkText: string
    createdAt: number | null
  } | null> {
    const vaultId = options?.vaultId?.trim()
    if (!vaultId) return null
    const trimmedType = sourceType.trim()
    const trimmedId = sourceId.trim()
    if (!trimmedType || !trimmedId) return null

    const result = await this.db.execute({
      sql: `
        SELECT source_type, source_id, chunk_text, source_created_at
        FROM ${HYBRID_SEARCH_TABLE}
        WHERE source_type = ? AND (source_id = ? OR embedding_id = ?) AND vault_id = ?
        ORDER BY chunk_index ASC
        LIMIT 1
      `,
      args: [trimmedType, trimmedId, trimmedId, vaultId]
    })
    const row = result.rows[0] as Record<string, unknown> | undefined
    if (!row) return null

    const srcAt = row.source_created_at
    let createdAt: number | null = null
    if (typeof srcAt === 'number') {
      createdAt = srcAt >= EPOCH_SECONDS_THRESHOLD ? srcAt : srcAt * 1000
    }
    return {
      sourceType: String(row.source_type ?? trimmedType),
      sourceId: String(row.source_id ?? trimmedId),
      chunkText: String(row.chunk_text ?? ''),
      createdAt
    }
  }

  listSourceIdsByType(sourceType: string, options?: { groupId?: string; vaultId?: string }) {
    return listSourceIdsByTypeDb(this.db, sourceType, options)
  }

  listEmbeddingChunksByType(sourceType: string, options?: { vaultId?: string }) {
    return listEmbeddingChunksByTypeDb(this.db, sourceType, options)
  }

  normalizeManualToMemory(params: { vaultId: string; sourceIds?: string[] }) {
    return normalizeManualToMemoryDb(this.db, params)
  }

  async updateMetadataBySource(
    sourceType: string,
    sourceId: string,
    metadataJson: string
  ): Promise<void> {
    await this.db.execute({
      sql: `UPDATE ${HYBRID_SEARCH_TABLE} SET metadata_json = ? WHERE source_type = ? AND source_id = ?`,
      args: [metadataJson, sourceType, sourceId]
    })
  }

  async clearEmbeddings(): Promise<void> {
    await this.db.execute(`DELETE FROM ${HYBRID_SEARCH_TABLE}`)
    await clearMemoryFts(this.db)
    try {
      await this.db.execute(`DELETE FROM ${EMBED_LEDGER_TABLE}`)
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : String(e)
      logger.warn('[VectorSearch] 清空 embed_ledger 失败（非阻塞）:', message)
    }
  }

  async clearAndReinitEmbeddings(dimension: number): Promise<void> {
    await this.clearEmbeddings()
    await this.initVectorTables(dimension, false)
  }
}
