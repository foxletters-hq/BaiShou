import { beforeEach, describe, expect, it, vi } from 'vitest'
import { EmbeddingAdapter, EmbeddingService } from '@baishou/ai'
import { RAG_MIGRATION_STATUS } from '@baishou/shared'
import { queryMobileRagEntries } from '../mobile-rag-query.helpers'
import { clearMobileRagByKinds } from '../mobile-rag-memory-write.helpers'
import { runMobileSafeReembedAll } from '../mobile-rag-reembed.helpers'
import { mobileSearchGraphNodes } from '../mobile-graph-query'
import { GraphRepository } from '@baishou/database'
import type { MobileRagServiceDeps } from '../mobile-rag-core.helpers'

vi.mock('../mobile-pending-embed-fill', () => ({
  runMobileManualPendingEmbedFill: vi.fn().mockResolvedValue({
    graphUpdated: 0,
    graphFailed: 0,
    graphTotal: 0,
    skippedReason: 'nothing-to-embed'
  })
}))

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

function buildBaseDeps(overrides: Partial<MobileRagServiceDeps> = {}): MobileRagServiceDeps {
  const settingsStore: Record<string, unknown> = {
    rag_config: { ragEnabled: true, ragTopK: 20, ragSimilarityThreshold: 0.4 },
    global_models: {
      globalEmbeddingDimension: 4,
      globalEmbeddingProviderId: 'prov-new',
      globalEmbeddingModelId: 'embed-v2'
    },
    ai_providers: [
      {
        id: 'prov-new',
        type: 'openai',
        apiKey: 'test-key',
        baseUrl: '',
        models: [],
        enabledModels: [],
        defaultDialogueModel: '',
        defaultNamingModel: '',
        isEnabled: true,
        isSystem: false,
        sortOrder: 0
      }
    ]
  }
  return {
    settingsManager: {
      get: vi.fn(async (key: string) => settingsStore[key]),
      set: vi.fn(async (key: string, value: unknown) => {
        settingsStore[key] = value
      })
    },
    vaultScope: {
      resolveActiveVaultId: vi.fn().mockResolvedValue('vault-alpha'),
      resolveActiveVaultName: vi.fn().mockResolvedValue('AlphaVault'),
      resolveVaultIdByName: vi.fn().mockResolvedValue('vault-alpha'),
      listVaultEntries: vi.fn().mockResolvedValue([{ id: 'vault-alpha', name: 'AlphaVault' }])
    },
    diaryService: {
      listAll: vi.fn().mockResolvedValue([]),
      listForEmbedDetection: vi.fn().mockResolvedValue([]),
      findByIdsForEmbedding: vi.fn().mockResolvedValue(new Map())
    },
    hsRepo: {
      initVectorIndex: vi.fn().mockResolvedValue(undefined),
      deleteEmbeddingsBySource: vi.fn().mockResolvedValue(undefined),
      getCurrentEmbeddingMeta: vi.fn().mockResolvedValue({ modelId: 'embed-v1', dimension: 3 }),
      countHeterogeneousEmbeddings: vi.fn().mockResolvedValue(0),
      clearEmbeddings: vi.fn().mockResolvedValue(undefined),
      rebuildEmbedLedger: vi.fn().mockResolvedValue(undefined),
      createRollbackSnapshot: vi.fn().mockResolvedValue({
        modelId: 'embed-v1',
        dimension: 3,
        count: 1
      }),
      createMigrationBackup: vi.fn().mockResolvedValue([]),
      restoreFromRollbackSnapshot: vi.fn().mockResolvedValue(undefined),
      dropRollbackSnapshot: vi.fn().mockResolvedValue(undefined)
    },
    hybridSearchService: {} as MobileRagServiceDeps['hybridSearchService'],
    registry: {
      getOrUpdateProvider: vi.fn().mockReturnValue({
        getEmbeddingModel: vi.fn().mockReturnValue('mock-embed-model')
      })
    } as unknown as MobileRagServiceDeps['registry'],
    rawSqlClient: {
      execute: vi.fn().mockResolvedValue({ rows: [{ count: 0 }] })
    },
    ...overrides
  } as unknown as MobileRagServiceDeps
}

describe('mobile rag & graph parity fixes', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('paginates text keyword search with COUNT(*) total and vault_id isolation', async () => {
    const executedSqls: Array<{ sql: string; args?: unknown[] }> = []
    const execute = vi.fn(async (q: { sql: string; args?: unknown[] }) => {
      executedSqls.push(q)
      if (q.sql.includes('SELECT COUNT(*)') && q.sql.includes('LIKE ?')) {
        return { rows: [{ count: 5 }] }
      }
      if (q.sql.includes('LIMIT ? OFFSET ?')) {
        return {
          rows: [
            {
              embeddingId: 'emb-3',
              text: 'Project Atlas milestone three',
              modelId: 'embed-v2',
              createdAt: 3000,
              sourceType: 'chat',
              sourceId: 'msg-3',
              metadataJson: '{}'
            },
            {
              embeddingId: 'emb-4',
              text: 'Project Atlas milestone four',
              modelId: 'embed-v2',
              createdAt: 2000,
              sourceType: 'chat',
              sourceId: 'msg-4',
              metadataJson: '{}'
            }
          ]
        }
      }
      return { rows: [] }
    })

    const deps = buildBaseDeps({ rawSqlClient: { execute } as never })
    const result = await queryMobileRagEntries(deps, {
      keyword: 'Atlas',
      mode: 'text',
      withTotal: true,
      sourceKind: 'manual',
      limit: 2,
      offset: 2
    })

    expect(result.total).toBe(5)
    expect(result.entries).toHaveLength(2)
    expect(result.entries[0]?.embeddingId).toBe('emb-3')
    const pageSql = executedSqls.find((s) => s.sql.includes('LIMIT ? OFFSET ?'))
    expect(pageSql?.sql).toContain('vault_id = ?')
    expect(pageSql?.args).toContain('vault-alpha')
    expect(pageSql?.args?.slice(-2)).toEqual([2, 2])
  })

  it('re-embeds live graph_nodes during safe migration and rolls back graph snapshot on failure', async () => {
    const sqlLog: string[] = []
    const execute = vi.fn(async (q: { sql: string; args?: unknown[] }) => {
      sqlLog.push(q.sql)
      if (q.sql.includes('SELECT id, name, summary FROM graph_nodes')) {
        return {
          rows: [{ id: 'node-atlas', name: 'Project Atlas', summary: 'Core architecture topic' }]
        }
      }
      return { rows: [{ count: 1 }] }
    })
    const deps = buildBaseDeps({ rawSqlClient: { execute } as never })

    vi.spyOn(EmbeddingService.prototype, 'migrateEmbeddings').mockImplementation(
      async function* () {
        yield {
          completed: 2,
          total: 2,
          statusKey: RAG_MIGRATION_STATUS.complete
        }
      }
    )
    vi.spyOn(EmbeddingAdapter.prototype, 'embedQuery').mockResolvedValue([0.1, 0.2, 0.3, 0.4])
    vi.spyOn(EmbeddingAdapter.prototype, 'embedBatch').mockResolvedValue([[0.1, 0.2, 0.3, 0.4]])

    const totalUpdated = await runMobileSafeReembedAll(deps, async () => 4, undefined, {
      rollbackConfig: {
        globalEmbeddingProviderId: 'prov-old',
        globalEmbeddingModelId: 'embed-v1',
        globalEmbeddingDimension: 3
      }
    })

    expect(totalUpdated).toBe(3)
    expect(sqlLog.some((s) => s.includes('CREATE TABLE _graph_nodes_embed_rollback'))).toBe(true)
    expect(
      sqlLog.some((s) => s.includes('UPDATE graph_nodes SET embedding = ?, dimension = ?'))
    ).toBe(true)
    expect(sqlLog.some((s) => s.includes('DROP TABLE IF EXISTS _graph_nodes_embed_rollback'))).toBe(
      true
    )

    // Failure path: restores _graph_nodes_embed_rollback
    sqlLog.length = 0
    vi.spyOn(EmbeddingService.prototype, 'migrateEmbeddings').mockImplementation(
      async function* () {
        yield {
          completed: 0,
          total: 2,
          statusKey: RAG_MIGRATION_STATUS.dimensionCheckFailed,
          rollbackApplied: true
        }
      }
    )

    await expect(
      runMobileSafeReembedAll(deps, async () => 4, undefined, {
        rollbackConfig: {
          globalEmbeddingProviderId: 'prov-old',
          globalEmbeddingModelId: 'embed-v1',
          globalEmbeddingDimension: 3
        }
      })
    ).rejects.toThrow()
    expect(
      sqlLog.some((s) => s.includes('SELECT r.embedding FROM _graph_nodes_embed_rollback'))
    ).toBe(true)
  })

  it('scopes clearMobileRagByKinds SQL deletes to active vault_id and rebuilds ledger', async () => {
    const executed: Array<{ sql: string; args?: unknown[] }> = []
    const execute = vi.fn(async (q: { sql: string; args?: unknown[] }) => {
      executed.push(q)
      return { rows: [{ c: 3 }] }
    })
    const deps = buildBaseDeps({ rawSqlClient: { execute } as never })

    await clearMobileRagByKinds(deps, ['diary', 'manual'])

    const deletes = executed.filter((q) => q.sql.startsWith('DELETE FROM'))
    expect(deletes).toHaveLength(2)
    for (const del of deletes) {
      expect(del.sql).toContain('AND vault_id = ?')
      expect(del.args?.at(-1)).toBe('vault-alpha')
    }
    expect(
      (deps.hsRepo as unknown as { rebuildEmbedLedger: ReturnType<typeof vi.fn> })
        .rebuildEmbedLedger
    ).toHaveBeenCalledTimes(1)
  })

  it('passes nodeTypes filter through mobileSearchGraphNodes', async () => {
    const searchSpy = vi.spyOn(GraphRepository.prototype, 'searchNodesByName').mockResolvedValue([])

    await mobileSearchGraphNodes({} as never, 'vault-alpha', 'Atlas', {
      mode: 'text',
      limit: 50,
      nodeTypes: ['topic']
    })

    expect(searchSpy).toHaveBeenCalledWith('vault-alpha', 'Atlas', {
      limit: 50,
      nodeTypes: ['topic']
    })
  })
})
