import { bytesToFloat32Array, hexToBytes, type ISqlExecutor } from '@baishou/shared'
import {
  normalizeToUnitFloat32,
  readSqliteSnapshotStamp,
  VECTOR_FLAG_CORRUPT,
  VECTOR_FLAG_UNIT,
  VECTOR_FLAG_ZERO
} from '../utils/vector-cosine.util'
import { EPOCH_SECONDS_THRESHOLD } from '../v5-fts-ms-migration'
import { resolveSqlExecutorRawClient } from '../sql-executor.factory'
import {
  createHybridSearchRuntimeState,
  HYBRID_SEARCH_TABLE,
  type HybridSearchRuntimeState
} from './hybrid-search.repository.constants'

export const MAX_CACHED_VECTOR_ROWS = 8000

export { VECTOR_FLAG_CORRUPT, VECTOR_FLAG_UNIT, VECTOR_FLAG_ZERO }

interface SharedHybridClientState {
  runtime: HybridSearchRuntimeState
  matrixCache: CachedVectorMatrix | null
  snapshotStampSupported: boolean | null
  verifiedSchemaVersionRef: { value: number | null }
}

const sharedHybridStateByClient = new WeakMap<object, SharedHybridClientState>()

export function getSharedHybridClientState(db: unknown): SharedHybridClientState {
  const key = resolveSqlExecutorRawClient(db)
  if (!key) {
    return {
      runtime: createHybridSearchRuntimeState(),
      matrixCache: null,
      snapshotStampSupported: null,
      verifiedSchemaVersionRef: { value: null }
    }
  }
  let state = sharedHybridStateByClient.get(key)
  if (!state) {
    state = {
      runtime: createHybridSearchRuntimeState(),
      matrixCache: null,
      snapshotStampSupported: null,
      verifiedSchemaVersionRef: { value: null }
    }
    sharedHybridStateByClient.set(key, state)
  }
  return state
}

export interface CachedVectorMatrix {
  vaultId: string
  dimension: number
  stamp: string
  count: number
  unitVectors: Float32Array
  validFlags: Uint8Array
  embeddingIds: string[]
  sessionIds: string[]
  createdAts: number[]
  sortMillis: Float64Array
  sourceTypes: Array<string | undefined>
  sourceIds: Array<string | undefined>
  modelIds: Array<string | undefined>
  inlineChunkTexts: Array<string | undefined>
}

/**
 * 直接从 SQLite 返回的 BLOB 列解码 Float32 向量，避免 `hex(embedding)` + `hexToBytes` 字符串与内存二次拷贝。
 */
export function decodeEmbeddingColumn(raw: unknown, dimension: number): Float32Array | null {
  if (!raw || dimension <= 0) return null
  if (raw instanceof Uint8Array) {
    if (raw.byteLength < dimension * 4) return null
    return bytesToFloat32Array(raw, dimension)
  }
  if (raw instanceof ArrayBuffer) {
    if (raw.byteLength < dimension * 4) return null
    return bytesToFloat32Array(new Uint8Array(raw), dimension)
  }
  if (ArrayBuffer.isView(raw)) {
    const view = raw as ArrayBufferView
    if (view.byteLength < dimension * 4) return null
    return bytesToFloat32Array(
      new Uint8Array(view.buffer, view.byteOffset, view.byteLength),
      dimension
    )
  }
  if (typeof raw === 'string' && raw.length >= dimension * 8) {
    const bytes = hexToBytes(raw)
    if (bytes.byteLength < dimension * 4) return null
    return bytesToFloat32Array(bytes, dimension)
  }
  return null
}

/**
 * 基于表级写版本触发器 + `PRAGMA schema_version`（自动降级至物理快照戳）的只读预归一化向量矩阵缓存。
 * 通过 WeakMap 挂靠底层物理连接，确保桌面/移动多入口每次 `new SqliteHybridSearchRepository` 均可跨实例命中热矩阵且随连接回收自动释放。
 */
export class HybridVectorMatrixCache {
  private readonly sharedState: SharedHybridClientState
  private readonly maxCachedRows: number

  constructor(
    private readonly db: ISqlExecutor,
    maxCachedRows: number = MAX_CACHED_VECTOR_ROWS
  ) {
    this.sharedState = getSharedHybridClientState(db)
    this.maxCachedRows = Math.max(0, Math.floor(maxCachedRows))
  }

  private async readSnapshotStamp(): Promise<string | null> {
    if (this.sharedState.snapshotStampSupported === false) return null
    const stamp = await readSqliteSnapshotStamp(
      async (sqlText) => {
        const res = await this.db.execute(sqlText)
        return Array.from(res.rows) as Array<Record<string, unknown>>
      },
      async (sqlText) => {
        await this.db.execute(sqlText)
      },
      {
        tableName: 'memory_embeddings',
        verifiedSchemaVersionRef: this.sharedState.verifiedSchemaVersionRef
      }
    )
    if (stamp === null) {
      this.sharedState.snapshotStampSupported = false
      this.sharedState.matrixCache = null
      return null
    }
    this.sharedState.snapshotStampSupported = true
    return stamp
  }

  /**
   * 仅用覆盖索引探针探测行数是否超过缓存上限（零 BLOB 跨桥拷贝），
   * 超过 `maxCachedRows` 时直接跳过整表矩阵构建，交由外层按 rowid 游标流式计算 Top-K，杜绝移动端 OOM。
   */
  private async exceedsCacheLimit(vaultId: string, dimension: number): Promise<boolean> {
    if (this.maxCachedRows <= 0) return true
    const probeRes = await this.db.execute({
      sql: `SELECT COUNT(*) AS cnt FROM (
        SELECT 1 FROM ${HYBRID_SEARCH_TABLE}
        WHERE vault_id = ? AND dimension = ?
        LIMIT ?
      )`,
      args: [vaultId, dimension, this.maxCachedRows + 1]
    })
    const row = probeRes.rows[0] as Record<string, unknown> | undefined
    if (!row || !('cnt' in row)) {
      return false
    }
    return Number(row.cnt ?? 0) > this.maxCachedRows
  }

  async getOrBuild(vaultId: string, dimension: number): Promise<CachedVectorMatrix | null> {
    const stamp = await this.readSnapshotStamp()
    if (!stamp) return null

    const cached = this.sharedState.matrixCache
    if (
      cached &&
      cached.vaultId === vaultId &&
      cached.dimension === dimension &&
      cached.stamp === stamp
    ) {
      return cached
    }

    if (await this.exceedsCacheLimit(vaultId, dimension)) {
      this.sharedState.matrixCache = null
      return null
    }

    const res = await this.db.execute({
      sql: `SELECT embedding_id, source_id AS sourceId, group_id AS sessionId,
              source_created_at AS createdAt, source_type AS sourceType,
              model_id AS modelId,
              COALESCE(source_created_at, created_at) AS sortMs,
              embedding
       FROM ${HYBRID_SEARCH_TABLE}
       WHERE vault_id = ? AND dimension = ?
       LIMIT ?`,
      args: [vaultId, dimension, this.maxCachedRows + 1]
    })
    const rows = res.rows
    if (rows.length > this.maxCachedRows) {
      this.sharedState.matrixCache = null
      return null
    }

    const count = rows.length
    const unitVectors = new Float32Array(count * dimension)
    const validFlags = new Uint8Array(count)
    const embeddingIds = new Array<string>(count)
    const sessionIds = new Array<string>(count)
    const createdAts = new Array<number>(count)
    const sortMillis = new Float64Array(count)
    const sourceTypes = new Array<string | undefined>(count)
    const sourceIds = new Array<string | undefined>(count)
    const modelIds = new Array<string | undefined>(count)
    const inlineChunkTexts = new Array<string | undefined>(count)

    for (let idx = 0; idx < count; idx += 1) {
      const r = rows[idx]!
      embeddingIds[idx] = r.embedding_id as string
      sessionIds[idx] = r.sessionId as string
      createdAts[idx] = r.createdAt as number
      const rawSortMs = Number(r.sortMs ?? 0)
      sortMillis[idx] =
        rawSortMs > 0 && rawSortMs < EPOCH_SECONDS_THRESHOLD ? rawSortMs * 1000 : rawSortMs
      sourceTypes[idx] = r.sourceType as string | undefined
      sourceIds[idx] = r.sourceId != null ? String(r.sourceId) : undefined
      modelIds[idx] = typeof r.modelId === 'string' ? r.modelId : undefined
      inlineChunkTexts[idx] =
        typeof (r as { chunkText?: unknown }).chunkText === 'string'
          ? ((r as { chunkText?: string }).chunkText as string)
          : undefined

      try {
        const embArr = decodeEmbeddingColumn(
          (r as { embedding?: unknown; embeddingHex?: unknown }).embedding ??
            (r as { embeddingHex?: unknown }).embeddingHex,
          dimension
        )
        if (!embArr) {
          validFlags[idx] = VECTOR_FLAG_CORRUPT
        } else if (normalizeToUnitFloat32(embArr, unitVectors, idx * dimension, dimension)) {
          validFlags[idx] = VECTOR_FLAG_UNIT
        } else {
          validFlags[idx] = VECTOR_FLAG_ZERO
        }
      } catch {
        validFlags[idx] = VECTOR_FLAG_CORRUPT
      }
    }

    const built: CachedVectorMatrix = {
      vaultId,
      dimension,
      stamp,
      count,
      unitVectors,
      validFlags,
      embeddingIds,
      sessionIds,
      createdAts,
      sortMillis,
      sourceTypes,
      sourceIds,
      modelIds,
      inlineChunkTexts
    }
    this.sharedState.matrixCache = built
    return built
  }
}
