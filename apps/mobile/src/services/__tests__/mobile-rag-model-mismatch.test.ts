import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMobileRagService } from '../mobile-rag-service-impl.helpers'
import type { MobileRagServiceDeps } from '../mobile-rag-core.helpers'
import { notifyMobilePendingEmbedCountsChanged } from '../mobile-pending-embed-counts'

vi.mock('../mobile-pending-embed-counts', () => ({
  getOrganizePendingSnapshot: vi.fn().mockResolvedValue({
    diaries: 0,
    memories: 0,
    graphNodes: 0,
    total: 0,
    graphExtract: 0,
    graphDisambiguate: 0
  }),
  clearMobileOrganizePendingSnapshot: vi.fn(),
  invalidateMobilePendingEmbedCountsCache: vi.fn(),
  notifyMobilePendingEmbedCountsChanged: vi.fn()
}))

interface MockGraphNode {
  id: string
  deleted_at: number | null
  embedding: Uint8Array | null
  dimension: number | null
  model_id: string
}

function createGraphNodesRawClient(initialRows: MockGraphNode[]) {
  const rows = initialRows.map((row) => ({ ...row }))
  const executedSqls: Array<{ sql: string; args: unknown[] }> = []

  const execute = vi.fn(async (q: { sql: string; args?: unknown[] }) => {
    const sql = q.sql.replace(/\s+/g, ' ').trim()
    const args = q.args ?? []
    executedSqls.push({ sql, args })

    if (
      sql.startsWith('SELECT 1 as hit FROM graph_nodes') &&
      sql.includes("TRIM(COALESCE(model_id, '')) = ''")
    ) {
      const hit = rows.find(
        (r) => r.deleted_at === null && r.embedding !== null && (r.model_id ?? '').trim() === ''
      )
      return { rows: hit ? [{ hit: 1 }] : [] }
    }

    if (sql.startsWith('UPDATE graph_nodes SET model_id = ?')) {
      const [modelId, dim] = args as [string, number]
      for (const r of rows) {
        if (
          r.deleted_at === null &&
          r.embedding !== null &&
          (r.model_id ?? '').trim() === '' &&
          r.dimension === dim
        ) {
          r.model_id = modelId
        }
      }
      return { rows: [] }
    }

    if (
      sql.startsWith("UPDATE graph_nodes SET embedding = NULL, dimension = NULL, model_id = ''")
    ) {
      for (const r of rows) {
        if (r.deleted_at === null && r.embedding !== null && (r.model_id ?? '').trim() === '') {
          r.embedding = null
          r.dimension = null
          r.model_id = ''
        }
      }
      return { rows: [] }
    }

    if (sql.startsWith('SELECT 1 as hit FROM graph_nodes') && sql.includes('TRIM(model_id) != ?')) {
      const [currentModelId, dimGuard, dimTarget] = args as [string, number, number]
      const hit = rows.find(
        (r) =>
          r.deleted_at === null &&
          r.embedding !== null &&
          ((r.model_id ?? '').trim() !== currentModelId ||
            (dimGuard > 0 && r.dimension !== null && r.dimension !== dimTarget))
      )
      return { rows: hit ? [{ hit: 1 }] : [] }
    }

    return { rows: [] }
  })

  return { rawClient: { execute }, rows, executedSqls }
}

function createDeps(options: {
  globalModels: Record<string, unknown>
  meta: { modelId: string; dimension: number; count: number } | null
  heterogeneousMemoryCount?: number
  rawClient: { execute: ReturnType<typeof vi.fn> }
}): MobileRagServiceDeps {
  return {
    settingsManager: {
      get: vi.fn(async (key: string) => (key === 'global_models' ? options.globalModels : {}))
    },
    diaryService: {},
    hsRepo: {
      getCurrentEmbeddingMeta: vi.fn().mockResolvedValue(options.meta),
      countHeterogeneousEmbeddings: vi.fn().mockResolvedValue(options.heterogeneousMemoryCount ?? 0)
    },
    hybridSearchService: {},
    registry: {},
    rawSqlClient: options.rawClient
  } as unknown as MobileRagServiceDeps
}

describe('mobile hasModelMismatch legacy graph_nodes self-heal', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('repairs legacy blank model_id graph_nodes with matching dimension and clears dim-mismatched blank ones without false mismatch banner', async () => {
    const { rawClient, rows } = createGraphNodesRawClient([
      {
        id: 'legacy-same-dim',
        deleted_at: null,
        embedding: new Uint8Array([1, 2, 3, 4]),
        dimension: 1024,
        model_id: ''
      },
      {
        id: 'legacy-wrong-dim',
        deleted_at: null,
        embedding: new Uint8Array([5, 6]),
        dimension: 512,
        model_id: '   '
      },
      {
        id: 'healthy-node',
        deleted_at: null,
        embedding: new Uint8Array([7, 8, 9, 10]),
        dimension: 1024,
        model_id: 'BAAI/bge-m3'
      }
    ])
    const service = createMobileRagService(
      createDeps({
        globalModels: {
          globalEmbeddingModelId: 'BAAI/bge-m3',
          globalEmbeddingDimension: 1024
        },
        meta: { modelId: 'BAAI/bge-m3', dimension: 1024, count: 22083 },
        rawClient
      })
    )

    const mismatch = await service.hasModelMismatch()

    expect(mismatch).toBe(false)
    expect(rows.find((r) => r.id === 'legacy-same-dim')?.model_id).toBe('BAAI/bge-m3')
    expect(rows.find((r) => r.id === 'legacy-same-dim')?.embedding).not.toBeNull()
    expect(rows.find((r) => r.id === 'legacy-wrong-dim')?.embedding).toBeNull()
    expect(rows.find((r) => r.id === 'legacy-wrong-dim')?.dimension).toBeNull()
    expect(rows.find((r) => r.id === 'legacy-wrong-dim')?.model_id).toBe('')
    expect(notifyMobilePendingEmbedCountsChanged).toHaveBeenCalledTimes(1)
  })

  it('falls back to memory_embeddings dimension when globalEmbeddingDimension is 0', async () => {
    const { rawClient, rows } = createGraphNodesRawClient([
      {
        id: 'legacy-node',
        deleted_at: null,
        embedding: new Uint8Array([1, 2, 3, 4]),
        dimension: 1024,
        model_id: ''
      }
    ])
    const service = createMobileRagService(
      createDeps({
        globalModels: {
          globalEmbeddingModelId: ' BAAI/bge-m3 ',
          globalEmbeddingDimension: 0
        },
        meta: { modelId: 'BAAI/bge-m3', dimension: 1024, count: 100 },
        rawClient
      })
    )

    expect(await service.hasModelMismatch()).toBe(false)
    expect(rows[0]?.model_id).toBe('BAAI/bge-m3')
    expect(rows[0]?.embedding).not.toBeNull()
  })

  it('still reports true when graph_nodes truly contain vectors from a different model', async () => {
    const { rawClient, executedSqls } = createGraphNodesRawClient([
      {
        id: 'old-model-node',
        deleted_at: null,
        embedding: new Uint8Array([1, 2, 3, 4]),
        dimension: 1024,
        model_id: 'text-embedding-3-small'
      }
    ])
    const service = createMobileRagService(
      createDeps({
        globalModels: {
          globalEmbeddingModelId: 'BAAI/bge-m3',
          globalEmbeddingDimension: 1024
        },
        meta: { modelId: 'BAAI/bge-m3', dimension: 1024, count: 100 },
        rawClient
      })
    )

    expect(await service.hasModelMismatch()).toBe(true)
    expect(executedSqls.some((q) => q.sql.startsWith('UPDATE'))).toBe(false)
    expect(notifyMobilePendingEmbedCountsChanged).not.toHaveBeenCalled()
  })

  it('skips UPDATE queries when no blank model_id rows exist', async () => {
    const { rawClient, executedSqls } = createGraphNodesRawClient([
      {
        id: 'ok-node',
        deleted_at: null,
        embedding: new Uint8Array([1, 2, 3, 4]),
        dimension: 1024,
        model_id: 'BAAI/bge-m3'
      }
    ])
    const service = createMobileRagService(
      createDeps({
        globalModels: {
          globalEmbeddingModelId: 'BAAI/bge-m3',
          globalEmbeddingDimension: 1024
        },
        meta: { modelId: 'BAAI/bge-m3', dimension: 1024, count: 100 },
        rawClient
      })
    )

    expect(await service.hasModelMismatch()).toBe(false)
    expect(executedSqls.some((q) => q.sql.startsWith('UPDATE'))).toBe(false)
  })
})
