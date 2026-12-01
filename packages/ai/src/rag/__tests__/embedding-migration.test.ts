import { describe, it, expect, vi, beforeEach } from 'vitest'
import { continueMigration, migrateEmbeddings, normalizeBackupChunk } from '../embedding-migration'
import { reEmbedFromBackup } from '../embedding-migration-reembed'
import { MigrationControl } from '../migration-control'
import { RAG_MIGRATION_STATUS } from '@baishou/shared'

const { mockEmbed, mockEmbedMany } = vi.hoisted(() => ({
  mockEmbed: vi.fn(),
  mockEmbedMany: vi.fn()
}))

vi.mock('ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('ai')>()
  return {
    ...actual,
    embed: mockEmbed,
    embedMany: mockEmbedMany
  }
})

describe('normalizeBackupChunk', () => {
  it('reads camelCase fields returned by storage queries', () => {
    const chunk = normalizeBackupChunk({
      embedding_id: 'legacy-chunk-1',
      sourceType: 'diary',
      sourceId: 'd1',
      groupId: 'g1',
      chunkIndex: 0,
      chunkText: '昨天晚饭吃了一碗面条。',
      metadataJson: '{}',
      sourceCreatedAt: 123
    })

    expect(chunk.embeddingId).toBe('legacy-chunk-1')
    expect(chunk.chunkText).toBe('昨天晚饭吃了一碗面条。')
    expect(chunk.sourceType).toBe('diary')
    expect(chunk.chunkIndex).toBe(0)
  })

  it('falls back to snake_case fields when present', () => {
    const chunk = normalizeBackupChunk({
      embedding_id: 'legacy-chunk-2',
      source_type: 'diary',
      source_id: 'd2',
      group_id: 'g1',
      chunk_index: 1,
      chunk_text: '晚上去散步吹了会儿风。',
      metadata_json: '{"k":1}',
      source_created_at: 456
    })

    expect(chunk.embeddingId).toBe('legacy-chunk-2')
    expect(chunk.chunkText).toBe('晚上去散步吹了会儿风。')
    expect(chunk.metadataJson).toBe('{"k":1}')
    expect(chunk.sourceCreatedAt).toBe(456)
  })

  it('throws when chunk text is missing', () => {
    expect(() =>
      normalizeBackupChunk({
        embeddingId: 'missing-text',
        chunkText: '   '
      })
    ).toThrow(/missing id or text/i)
  })
})

describe('embedding migration chunk field regression', () => {
  it('would have sent empty input when only chunkText alias exists', () => {
    const row = {
      embedding_id: 'abc',
      chunkText: 'valid diary content'
    }

    const legacyAccess = (row as Record<string, unknown>).chunk_text
    expect(legacyAccess).toBeUndefined()

    const normalized = normalizeBackupChunk(row)
    expect(normalized.chunkText).toBe('valid diary content')
  })
})

describe('embedding migration ledger rebuild & batch embedMany', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('rebuilds embed ledger after verifyMigrationComplete on resume', async () => {
    const rebuildEmbedLedger = vi.fn().mockResolvedValue(undefined)
    const deps = {
      isConfigured: true,
      config: {
        getGlobalEmbeddingModelId: () => 'm1',
        getGlobalEmbeddingProviderId: () => 'p1',
        getProviderInstance: async () => ({ getEmbeddingModel: () => 'model' })
      },
      db: {
        hasMigrationBackupTable: async () => true,
        getUnmigratedCount: async () => 0,
        verifyMigrationComplete: async () => [true, true] as [boolean, boolean],
        dropMigrationBackup: async () => undefined,
        dropRollbackSnapshot: async () => undefined,
        rebuildEmbedLedger
      },
      retryEmbed: async (action: () => Promise<void>) => action(),
      lifecycle: {
        markCompleted: vi.fn(),
        markInterrupted: vi.fn(),
        markInProgress: vi.fn(),
        markIdle: vi.fn()
      }
    }
    const control = new MigrationControl()
    const events = []
    for await (const event of continueMigration(deps as never, { current: false }, control)) {
      events.push(event)
    }
    expect(rebuildEmbedLedger).toHaveBeenCalledTimes(1)
    expect(events.at(-1)?.statusKey).toBe(RAG_MIGRATION_STATUS.finished)
  })

  it('rebuilds embed ledger after abortMigration restores the snapshot', async () => {
    const rebuildEmbedLedger = vi.fn().mockResolvedValue(undefined)
    const control = new MigrationControl()
    const deps = {
      isConfigured: true,
      config: {
        getGlobalEmbeddingModelId: () => 'm1',
        getGlobalEmbeddingProviderId: () => 'p1',
        getProviderInstance: async () => ({ getEmbeddingModel: () => 'model' }),
        setGlobalEmbeddingDimension: async () => undefined
      },
      db: {
        createRollbackSnapshot: async () => {
          control.requestAbort()
          return 2
        },
        hasMigrationRollbackTable: async () => true,
        restoreRollbackSnapshot: async () => 2,
        hasMigrationBackupTable: async () => false,
        dropMigrationBackup: async () => undefined,
        dropRollbackSnapshot: async () => undefined,
        rebuildEmbedLedger
      },
      retryEmbed: async (action: () => Promise<void>) => action(),
      lifecycle: {
        markCompleted: vi.fn(),
        markInterrupted: vi.fn(),
        markInProgress: vi.fn(),
        markIdle: vi.fn()
      }
    }
    const events = []
    for await (const event of migrateEmbeddings(deps as never, { current: false }, control)) {
      events.push(event)
    }
    expect(rebuildEmbedLedger).toHaveBeenCalledTimes(1)
    expect(events.some((event) => event.aborted)).toBe(true)
  })

  it('re-embeds backup chunks in batches via embedMany and passes RETRIEVAL_DOCUMENT for Gemini', async () => {
    const pendingChunks = [
      {
        embeddingId: 'c1',
        sourceType: 'diary',
        sourceId: 'vlt_demo#1',
        groupId: 'diary',
        vaultId: 'vlt_demo',
        chunkIndex: 0,
        chunkText: '第一段备份文本',
        metadataJson: '{}',
        sourceCreatedAt: 1700000000000
      },
      {
        embeddingId: 'c2',
        sourceType: 'diary',
        sourceId: 'vlt_demo#2',
        groupId: 'diary',
        vaultId: 'vlt_demo',
        chunkIndex: 0,
        chunkText: '第二段备份文本',
        metadataJson: '{}',
        sourceCreatedAt: 1700000001000
      }
    ]
    let served = false
    const insertEmbedding = vi.fn().mockResolvedValue(undefined)
    const markBackupChunkMigrated = vi.fn().mockResolvedValue(undefined)

    mockEmbedMany.mockResolvedValue({
      embeddings: [
        [1, 0, 0],
        [0, 1, 0]
      ]
    })

    const deps = {
      isConfigured: true,
      config: {
        getGlobalEmbeddingModelId: () => 'gemini-embedding-001',
        getGlobalEmbeddingProviderId: () => 'gemini',
        getGlobalEmbeddingDimension: () => 3,
        setGlobalEmbeddingDimension: vi.fn(),
        getProviderInstance: vi.fn()
      },
      db: {
        hasMigrationBackupTable: vi.fn().mockResolvedValue(true),
        getUnmigratedBackupChunks: vi.fn(async () => {
          if (served) return []
          served = true
          return pendingChunks
        }),
        insertEmbedding,
        markBackupChunkMigrated,
        verifyMigrationComplete: vi.fn().mockResolvedValue([true, true]),
        dropMigrationBackup: vi.fn().mockResolvedValue(undefined),
        dropRollbackSnapshot: vi.fn().mockResolvedValue(undefined),
        rebuildEmbedLedger: vi.fn().mockResolvedValue(undefined)
      },
      retryEmbed: async (action: () => Promise<void>) => action(),
      lifecycle: {
        markCompleted: vi.fn(),
        markInterrupted: vi.fn(),
        markInProgress: vi.fn(),
        markIdle: vi.fn()
      }
    }

    const control = new MigrationControl()
    const events = []
    for await (const ev of reEmbedFromBackup(
      deps as never,
      'mock-model' as never,
      'gemini-embedding-001',
      2,
      control
    )) {
      events.push(ev)
    }

    expect(mockEmbedMany).toHaveBeenCalledTimes(1)
    expect(mockEmbedMany).toHaveBeenCalledWith({
      model: 'mock-model',
      values: ['第一段备份文本', '第二段备份文本'],
      providerOptions: {
        google: { taskType: 'RETRIEVAL_DOCUMENT' },
        vertex: { taskType: 'RETRIEVAL_DOCUMENT' }
      }
    })
    expect(mockEmbed).not.toHaveBeenCalled()
    expect(insertEmbedding).toHaveBeenCalledTimes(2)
    expect(markBackupChunkMigrated).toHaveBeenCalledTimes(2)
    expect(events.at(-1)?.statusKey).toBe(RAG_MIGRATION_STATUS.complete)
  })
})
