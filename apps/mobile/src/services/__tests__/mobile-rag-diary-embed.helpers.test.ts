import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EmbeddingAdapter } from '@baishou/ai'
import { hashEmbedSourceContent } from '@baishou/shared'
import {
  embedDiaryEntry,
  resetMobileDiaryReEmbedDebounceForTests,
  type MobileRagServiceDeps
} from '../mobile-rag-core.helpers'

function createDeps(overrides: Partial<MobileRagServiceDeps> = {}): MobileRagServiceDeps {
  return {
    settingsManager: {
      get: vi.fn(async (key: string) =>
        key === 'rag_config'
          ? { ragEnabled: true, ragTopK: 10, ragSimilarityThreshold: 0.42 }
          : undefined
      ),
      set: vi.fn(async () => undefined),
      patchGlobalModels: vi.fn(async () => ({}))
    },
    diaryService: {
      listAll: vi.fn().mockResolvedValue([]),
      listForEmbedDetection: vi.fn().mockResolvedValue([]),
      findByIdsForEmbedding: vi.fn().mockResolvedValue(new Map())
    },
    hsRepo: {
      initVectorIndex: vi.fn().mockResolvedValue(undefined),
      deleteEmbeddingsBySource: vi.fn().mockResolvedValue(undefined),
      recordEmbedFailure: vi.fn().mockResolvedValue(undefined)
    },
    hybridSearchService: {} as MobileRagServiceDeps['hybridSearchService'],
    registry: {} as MobileRagServiceDeps['registry'],
    rawSqlClient: {
      execute: vi.fn().mockResolvedValue({ rows: [] })
    },
    ...overrides
  } as unknown as MobileRagServiceDeps
}

describe('mobile-rag-diary-embed.helpers (P0-4)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetMobileDiaryReEmbedDebounceForTests()
  })

  afterEach(() => {
    resetMobileDiaryReEmbedDebounceForTests()
    vi.useRealTimers()
  })

  it('short-circuits before API when embed_ledger contentHash and modelId already match', async () => {
    const content = '未改动的正文'
    const deps = createDeps({
      rawSqlClient: {
        execute: vi.fn().mockResolvedValue({
          rows: [
            {
              status: 'embedded',
              contentHash: hashEmbedSourceContent(content),
              modelId: 'embed-model'
            }
          ]
        })
      }
    })
    const embedText = vi.fn().mockResolvedValue(undefined)
    const adapter = { embeddingModelId: 'embed-model', embedText } as unknown as EmbeddingAdapter

    await embedDiaryEntry(
      deps,
      {
        diaryId: 11,
        content,
        tags: ['复盘'],
        date: '2026-09-05',
        updatedAt: new Date(2026, 8, 5, 12, 0, 0)
      },
      { adapter, skipIndexPrep: true, skipRagEnabledCheck: true }
    )

    expect(embedText).not.toHaveBeenCalled()
    expect(deps.hsRepo.deleteEmbeddingsBySource).not.toHaveBeenCalled()
  })

  it('debounces and coalesces rapid realtime edits for the same diaryId', async () => {
    vi.useFakeTimers()
    const deps = createDeps()
    const embedText = vi.fn().mockResolvedValue(undefined)
    const adapter = { embeddingModelId: 'embed-model', embedText } as unknown as EmbeddingAdapter

    const p1 = embedDiaryEntry(
      deps,
      {
        diaryId: 88,
        content: '草稿一',
        tags: [],
        date: '2026-09-06',
        updatedAt: new Date(2026, 8, 6, 10, 0, 0)
      },
      { adapter, skipIndexPrep: true, skipRagEnabledCheck: true, debounceMs: 400 }
    )
    await vi.advanceTimersByTimeAsync(150)
    const p2 = embedDiaryEntry(
      deps,
      {
        diaryId: 88,
        content: '定稿二',
        tags: ['咖啡'],
        date: '2026-09-06',
        updatedAt: new Date(2026, 8, 6, 10, 1, 0)
      },
      { adapter, skipIndexPrep: true, skipRagEnabledCheck: true, debounceMs: 400 }
    )

    expect(embedText).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(400)
    await Promise.all([p1, p2])

    expect(embedText).toHaveBeenCalledTimes(1)
    expect(embedText).toHaveBeenCalledWith(
      expect.objectContaining({
        text: '定稿二',
        chunkPrefix: '[2026-09-06 | #咖啡]\n'
      })
    )
  })
})
