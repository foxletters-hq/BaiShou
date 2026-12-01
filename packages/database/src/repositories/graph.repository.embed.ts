import { and, desc, eq, inArray, isNull, like, ne, or, sql } from 'drizzle-orm'
import { GRAPH_VECTOR_JS_FALLBACK_SCAN_LIMIT } from '@baishou/shared'
import { isMissingSqliteFunctionError } from '../utils/sqlite-function-error.util'
import {
  cosineScoreAgainstUnitQuery4x,
  dotProduct4x,
  insertTopKByDistance,
  normalizeToUnitFloat32,
  readSqliteSnapshotStamp,
  VECTOR_FLAG_CORRUPT,
  VECTOR_FLAG_UNIT,
  VECTOR_FLAG_ZERO
} from '../utils/vector-cosine.util'
import { graphNodesTable } from '../schema/graph'
import type { AppDatabase } from '../types'
import {
  decodeGraphEmbedding,
  getSharedGraphEmbedClientState,
  type CachedGraphNodeMatrix,
  type SharedGraphEmbedClientState
} from './graph.repository.embed-cache'
import {
  chunkIds,
  mapNode,
  selectGraphNodesByIds,
  serializeVector
} from './graph.repository.shared'
import type { GraphNodeRow } from './graph.repository.types'

export class GraphEmbedOps {
  private readonly sharedState: SharedGraphEmbedClientState

  constructor(private readonly database: AppDatabase) {
    this.sharedState = getSharedGraphEmbedClientState(database)
  }

  private async readSnapshotStamp(): Promise<string | null> {
    if (this.sharedState.snapshotStampSupported === false) return null
    const rawDb = this.database as { all?: unknown; run?: unknown }
    if (typeof rawDb.all !== 'function' || typeof rawDb.run !== 'function') {
      this.sharedState.snapshotStampSupported = false
      return null
    }
    const stamp = await readSqliteSnapshotStamp(
      async (sqlText) => {
        const rows = (await this.database.all(sql.raw(sqlText))) as Array<Record<string, unknown>>
        return rows
      },
      async (sqlText) => {
        await this.database.run(sql.raw(sqlText))
      },
      {
        tableName: 'graph_nodes',
        verifiedSchemaVersionRef: this.sharedState.verifiedSchemaVersionRef
      }
    )
    if (stamp === null) {
      this.sharedState.snapshotStampSupported = false
      this.sharedState.nodeVectorCache = null
      return null
    }
    this.sharedState.snapshotStampSupported = true
    return stamp
  }

  private async getOrBuildNodeVectorMatrix(
    vaultId: string,
    dimension: number
  ): Promise<CachedGraphNodeMatrix | null> {
    const stamp = await this.readSnapshotStamp()
    if (!stamp) return null

    const cached = this.sharedState.nodeVectorCache
    if (
      cached &&
      cached.vaultId === vaultId &&
      cached.dimension === dimension &&
      cached.stamp === stamp
    ) {
      return cached
    }

    const rows = await this.database
      .select({
        id: graphNodesTable.id,
        nodeType: graphNodesTable.nodeType,
        modelId: graphNodesTable.modelId,
        reviewStatus: graphNodesTable.reviewStatus,
        embedding: graphNodesTable.embedding,
        dimension: graphNodesTable.dimension
      })
      .from(graphNodesTable)
      .where(
        and(
          eq(graphNodesTable.vaultId, vaultId),
          isNull(graphNodesTable.deletedAt),
          sql`${graphNodesTable.embedding} is not null`,
          eq(graphNodesTable.dimension, dimension)
        )
      )
      .limit(GRAPH_VECTOR_JS_FALLBACK_SCAN_LIMIT)

    if (rows.length >= GRAPH_VECTOR_JS_FALLBACK_SCAN_LIMIT) {
      console.warn(
        `[GraphRepository] searchNodesByVector JS fallback scanned ${GRAPH_VECTOR_JS_FALLBACK_SCAN_LIMIT} rows`
      )
    }

    const count = rows.length
    const unitVectors = new Float32Array(count * dimension)
    const validFlags = new Uint8Array(count)
    const ids = new Array<string>(count)
    const nodeTypes = new Array<string>(count)
    const modelIds = new Array<string>(count)
    const reviewStatuses = new Array<string>(count)

    for (let idx = 0; idx < count; idx += 1) {
      const row = rows[idx]!
      ids[idx] = row.id
      nodeTypes[idx] = row.nodeType
      modelIds[idx] = row.modelId ?? ''
      reviewStatuses[idx] = row.reviewStatus ?? 'approved'
      const emb = decodeGraphEmbedding(row.embedding, dimension)
      if (!emb) {
        validFlags[idx] = VECTOR_FLAG_CORRUPT
      } else if (normalizeToUnitFloat32(emb, unitVectors, idx * dimension, dimension)) {
        validFlags[idx] = VECTOR_FLAG_UNIT
      } else {
        validFlags[idx] = VECTOR_FLAG_ZERO
      }
    }

    const built: CachedGraphNodeMatrix = {
      vaultId,
      dimension,
      stamp,
      count,
      unitVectors,
      validFlags,
      ids,
      nodeTypes,
      modelIds,
      reviewStatuses
    }
    this.sharedState.nodeVectorCache = built
    return built
  }

  async searchNodesByVector(
    vaultId: string,
    vector: number[],
    topK: number,
    opts?: { nodeType?: string; modelId?: string; maxDistance?: number; approvedOnly?: boolean }
  ): Promise<Array<GraphNodeRow & { distance: number }>> {
    if (vector.length === 0 || topK <= 0) return []
    const dimension = vector.length
    const buf = serializeVector(vector)
    const maxDistance =
      opts?.maxDistance != null && Number.isFinite(opts.maxDistance) ? opts.maxDistance : undefined
    const approvedOnly = opts?.approvedOnly === true

    if (this.sharedState.vecCosineSupported !== false) {
      try {
        const conditions = [
          eq(graphNodesTable.vaultId, vaultId),
          isNull(graphNodesTable.deletedAt),
          sql`${graphNodesTable.embedding} is not null`,
          eq(graphNodesTable.dimension, dimension)
        ]
        if (opts?.nodeType) conditions.push(eq(graphNodesTable.nodeType, opts.nodeType))
        if (opts?.modelId) conditions.push(eq(graphNodesTable.modelId, opts.modelId))
        if (approvedOnly) {
          conditions.push(
            ne(graphNodesTable.reviewStatus, 'pending'),
            ne(graphNodesTable.reviewStatus, 'rejected')
          )
        }

        const rows = await this.database
          .select({
            row: graphNodesTable,
            distance: sql<number>`vec_distance_cosine(${graphNodesTable.embedding}, ${buf})`.as(
              'distance'
            )
          })
          .from(graphNodesTable)
          .where(and(...conditions))
          .orderBy(sql`distance ASC`)
          .limit(topK)

        this.sharedState.vecCosineSupported = true
        const out: Array<GraphNodeRow & { distance: number }> = []
        for (const r of rows) {
          const distance = Number(r.distance)
          if (maxDistance != null && distance > maxDistance) continue
          out.push({ ...mapNode(r.row), distance })
        }
        return out
      } catch (e) {
        if (!isMissingSqliteFunctionError(e)) throw e
        this.sharedState.vecCosineSupported = false
      }
    }

    // JS fallback：预归一化查询向量 + 两阶段 Top-K（先轻量向量评分，仅对胜出 topK 回表拉完整节点）
    const queryUnit = new Float32Array(dimension)
    const queryValid = normalizeToUnitFloat32(vector, queryUnit, 0, dimension)
    const winners: Array<{ id: string; dist: number }> = []

    const matrix = await this.getOrBuildNodeVectorMatrix(vaultId, dimension)
    if (matrix) {
      const targetNodeType = opts?.nodeType
      const targetModelId = opts?.modelId
      for (let idx = 0; idx < matrix.count; idx += 1) {
        const flag = matrix.validFlags[idx]
        if (flag === VECTOR_FLAG_CORRUPT) continue
        if (targetNodeType && matrix.nodeTypes[idx] !== targetNodeType) continue
        if (targetModelId && matrix.modelIds[idx] !== targetModelId) continue
        if (
          approvedOnly &&
          (matrix.reviewStatuses[idx] === 'pending' || matrix.reviewStatuses[idx] === 'rejected')
        ) {
          continue
        }
        const dist =
          queryValid && flag === VECTOR_FLAG_UNIT
            ? 1 - dotProduct4x(queryUnit, matrix.unitVectors, idx * dimension, dimension)
            : 1
        if (maxDistance != null && dist > maxDistance) continue
        if (winners.length >= topK && dist >= winners[topK - 1]!.dist) continue
        insertTopKByDistance(winners, { id: matrix.ids[idx]!, dist }, topK)
      }
    } else {
      const filters = [
        eq(graphNodesTable.vaultId, vaultId),
        isNull(graphNodesTable.deletedAt),
        sql`${graphNodesTable.embedding} is not null`,
        eq(graphNodesTable.dimension, dimension),
        ...(opts?.nodeType ? [eq(graphNodesTable.nodeType, opts.nodeType)] : []),
        ...(opts?.modelId ? [eq(graphNodesTable.modelId, opts.modelId)] : []),
        ...(approvedOnly
          ? [
              ne(graphNodesTable.reviewStatus, 'pending'),
              ne(graphNodesTable.reviewStatus, 'rejected')
            ]
          : [])
      ]
      const rows = await this.database
        .select({
          id: graphNodesTable.id,
          embedding: graphNodesTable.embedding,
          dimension: graphNodesTable.dimension
        })
        .from(graphNodesTable)
        .where(and(...filters))
        .limit(GRAPH_VECTOR_JS_FALLBACK_SCAN_LIMIT)
      if (rows.length >= GRAPH_VECTOR_JS_FALLBACK_SCAN_LIMIT) {
        console.warn(
          `[GraphRepository] searchNodesByVector JS fallback scanned ${GRAPH_VECTOR_JS_FALLBACK_SCAN_LIMIT} rows`
        )
      }
      for (const row of rows) {
        if (!row.embedding || !row.dimension || row.dimension !== dimension) continue
        const emb = decodeGraphEmbedding(row.embedding, dimension)
        if (!emb) continue
        const dist = queryValid ? 1 - cosineScoreAgainstUnitQuery4x(queryUnit, emb, dimension) : 1
        if (maxDistance != null && dist > maxDistance) continue
        if (winners.length >= topK && dist >= winners[topK - 1]!.dist) continue
        insertTopKByDistance(winners, { id: row.id, dist }, topK)
      }
    }

    if (winners.length === 0) return []
    const fullNodes = await selectGraphNodesByIds(
      this.database,
      vaultId,
      winners.map((w) => w.id)
    )
    const nodeById = new Map(fullNodes.map((n) => [n.id, n]))
    const out: Array<GraphNodeRow & { distance: number }> = []
    for (const w of winners) {
      const node = nodeById.get(w.id)
      if (node) out.push({ ...node, distance: w.dist })
    }
    return out
  }

  async countUnembeddedLiveNodes(vaultId: string): Promise<number> {
    const rows = await this.database
      .select({ count: sql<number>`count(*)` })
      .from(graphNodesTable)
      .where(
        and(
          eq(graphNodesTable.vaultId, vaultId),
          isNull(graphNodesTable.deletedAt),
          sql`${graphNodesTable.embedding} is null`
        )
      )
    return Number(rows[0]?.count ?? 0)
  }

  async listEmbeddedLiveNodesPage(
    vaultId: string,
    options?: { keyword?: string; limit?: number; offset?: number }
  ): Promise<
    Array<{ id: string; name: string; summary: string; modelId: string; updatedAt: number }>
  > {
    const vid = vaultId.trim()
    if (!vid) return []
    const keyword = options?.keyword?.trim()
    const limit = Math.max(1, options?.limit ?? 10)
    const offset = Math.max(0, options?.offset ?? 0)
    const filters = [
      eq(graphNodesTable.vaultId, vid),
      isNull(graphNodesTable.deletedAt),
      sql`${graphNodesTable.embedding} is not null`
    ]
    if (keyword) {
      filters.push(
        or(
          like(graphNodesTable.name, `%${keyword}%`),
          like(graphNodesTable.summary, `%${keyword}%`)
        )!
      )
    }
    const rows = await this.database
      .select({
        id: graphNodesTable.id,
        name: graphNodesTable.name,
        summary: graphNodesTable.summary,
        modelId: graphNodesTable.modelId,
        updatedAt: graphNodesTable.updatedAt
      })
      .from(graphNodesTable)
      .where(and(...filters))
      .orderBy(desc(graphNodesTable.updatedAt), desc(graphNodesTable.id))
      .limit(limit)
      .offset(offset)
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      summary: row.summary ?? '',
      modelId: row.modelId ?? '',
      updatedAt: row.updatedAt instanceof Date ? row.updatedAt.getTime() : Number(row.updatedAt)
    }))
  }

  async countEmbeddedLiveNodes(vaultId: string, keyword?: string): Promise<number> {
    const vid = vaultId.trim()
    if (!vid) return 0
    const trimmed = keyword?.trim()
    const filters = [
      eq(graphNodesTable.vaultId, vid),
      isNull(graphNodesTable.deletedAt),
      sql`${graphNodesTable.embedding} is not null`
    ]
    if (trimmed) {
      filters.push(
        or(
          like(graphNodesTable.name, `%${trimmed}%`),
          like(graphNodesTable.summary, `%${trimmed}%`)
        )!
      )
    }
    const rows = await this.database
      .select({ count: sql<number>`count(*)` })
      .from(graphNodesTable)
      .where(and(...filters))
    return Number(rows[0]?.count ?? 0)
  }

  async clearNodeEmbedding(id: string, vaultId: string): Promise<void> {
    if (!id.trim() || !vaultId.trim()) return
    await this.database
      .update(graphNodesTable)
      .set({
        embedding: null,
        dimension: null,
        modelId: '',
        updatedAt: new Date()
      })
      .where(and(eq(graphNodesTable.id, id), eq(graphNodesTable.vaultId, vaultId)))
  }

  async listUnembeddedLiveNodes(
    vaultId: string
  ): Promise<Array<{ id: string; name: string; summary: string }>> {
    const rows = await this.database
      .select({
        id: graphNodesTable.id,
        name: graphNodesTable.name,
        summary: graphNodesTable.summary
      })
      .from(graphNodesTable)
      .where(
        and(
          eq(graphNodesTable.vaultId, vaultId),
          isNull(graphNodesTable.deletedAt),
          sql`${graphNodesTable.embedding} is null`
        )
      )
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      summary: row.summary ?? ''
    }))
  }

  async updateNodeEmbedding(
    id: string,
    vaultId: string,
    embedding: number[],
    modelId: string
  ): Promise<void> {
    if (!embedding.length) return
    await this.database
      .update(graphNodesTable)
      .set({
        embedding: serializeVector(embedding),
        dimension: embedding.length,
        modelId,
        updatedAt: new Date()
      })
      .where(and(eq(graphNodesTable.id, id), eq(graphNodesTable.vaultId, vaultId)))
  }

  async updateNodeEmbeddingsBatch(
    vaultId: string,
    modelId: string,
    items: Array<{ id: string; embedding: number[] }>
  ): Promise<void> {
    const valid = items.filter((item) => item.id && item.embedding?.length > 0)
    if (valid.length === 0) return
    const now = new Date()
    for (const part of chunkIds(valid, 40)) {
      if (part.length === 0) continue
      const embCases = part.map(
        (item) => sql`WHEN ${item.id} THEN ${serializeVector(item.embedding)}`
      )
      const dimCases = part.map((item) => sql`WHEN ${item.id} THEN ${item.embedding.length}`)
      const ids = part.map((item) => item.id)
      await this.database
        .update(graphNodesTable)
        .set({
          embedding: sql`CASE id ${sql.join(embCases, sql` `)} ELSE ${graphNodesTable.embedding} END`,
          dimension: sql`CASE id ${sql.join(dimCases, sql` `)} ELSE ${graphNodesTable.dimension} END`,
          modelId,
          updatedAt: now
        })
        .where(and(eq(graphNodesTable.vaultId, vaultId), inArray(graphNodesTable.id, ids)))
    }
  }
}
