import { describe, expect, it, vi } from 'vitest'
import type {
  AppDatabase,
  MessageRepository,
  SqliteHybridSearchRepository
} from '@baishou/database'
import { DatabaseAdapter } from '../adapters/database.adapter'

describe('DatabaseAdapter vector & FTS passthrough', () => {
  it('forwards embeddingId, sourceTypes, modelId and upsertMemoryFts to hybridRepo', async () => {
    const queryNativeVector = vi.fn().mockResolvedValue([
      {
        messageId: 'emb-chunk-1',
        sessionId: 'diary',
        chunkText: '[2026-09-01 | 散步]\n傍晚散步',
        score: 0.88,
        source: 'vector',
        createdAt: 1700000000000,
        sourceType: 'diary',
        sourceId: 'v1#42'
      }
    ])
    const queryFTS = vi.fn().mockResolvedValue([
      {
        messageId: 'emb-chunk-1',
        sessionId: 'diary',
        chunkText: '[2026-09-01 | 散步]\n傍晚散步',
        score: 10,
        source: 'fts',
        createdAt: 1700000000000,
        sourceType: 'diary',
        sourceId: 'v1#42'
      }
    ])
    const upsertMemoryFts = vi.fn().mockResolvedValue(undefined)

    const adapter = new DatabaseAdapter(
      {
        queryNativeVector,
        queryFTS,
        upsertMemoryFts,
        deleteEmbeddingsBySource: vi.fn(),
        getBySource: vi.fn()
      } as unknown as SqliteHybridSearchRepository,
      {} as MessageRepository,
      {} as AppDatabase,
      () => 'v1'
    )

    const vecRows = await adapter.searchSimilar([1, 0], 15, {
      vaultId: 'v1',
      sourceTypes: ['memory', 'manual'],
      modelId: 'gemini-embedding-001'
    })
    expect(queryNativeVector).toHaveBeenCalledWith([1, 0], 15, {
      startMs: undefined,
      endMs: undefined,
      vaultId: 'v1',
      sourceTypes: ['memory', 'manual'],
      modelId: 'gemini-embedding-001'
    })
    expect(vecRows[0]).toMatchObject({
      embeddingId: 'emb-chunk-1',
      sourceId: 'v1#42',
      sourceType: 'diary'
    })

    const ftsRows = await adapter.searchFts('散步', 15, {
      vaultId: 'v1',
      sourceTypes: ['diary'],
      modelId: 'gemini-embedding-001'
    })
    expect(queryFTS).toHaveBeenCalledWith('散步', 15, {
      startMs: undefined,
      endMs: undefined,
      vaultId: 'v1',
      sourceTypes: ['diary'],
      modelId: 'gemini-embedding-001'
    })
    expect(ftsRows[0]).toMatchObject({
      embeddingId: 'emb-chunk-1',
      messageId: 'v1#42',
      sourceId: 'v1#42'
    })

    await adapter.upsertMemoryFts({
      id: 'mem-1',
      vaultId: 'v1',
      sourceType: 'memory',
      text: 'Alice 喜欢抹茶',
      createdAt: 1700000000000
    })
    expect(upsertMemoryFts).toHaveBeenCalledWith({
      id: 'mem-1',
      vaultId: 'v1',
      sourceType: 'memory',
      text: 'Alice 喜欢抹茶',
      createdAt: 1700000000000
    })
  })
})
