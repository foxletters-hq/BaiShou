import { describe, it, expect, vi } from 'vitest'
import { logger } from '@baishou/shared'
import { HybridSearchService } from '../hybrid-search.service'
import { IHybridSearchStorage, ISearchResult } from '../hybrid-search.types'

describe('HybridSearchService RRF Engine', () => {
  it('should correctly fuse and re-rank results using Reciprocal Rank Fusion formula', async () => {
    const mockStorage: IHybridSearchStorage = {
      supportsNativeVectorSearch: () => true,

      queryFTS: vi.fn().mockResolvedValue([
        // FTS 结果：d-3 是 FTS #1 (rank=0), d-1 是 FTS #2 (rank=1)
        {
          messageId: 'd-3',
          sessionId: 's1',
          chunkText: '山上的风很大',
          score: 50,
          source: 'fts'
        },
        {
          messageId: 'd-1',
          sessionId: 's1',
          chunkText: '今天非常开心去爬山',
          score: 10,
          source: 'fts'
        }
      ] as ISearchResult[]),

      queryNativeVector: vi.fn().mockResolvedValue([
        // Vector 结果：d-1 是 Vec #1, d-2 是 Vec #2, d-3 是 Vec #3
        {
          messageId: 'd-1',
          sessionId: 's1',
          chunkText: '今天非常开心去爬山',
          score: 0.9,
          source: 'vector'
        },
        {
          messageId: 'd-2',
          sessionId: 's1',
          chunkText: '开心吃大餐',
          score: 0.7,
          source: 'vector'
        },
        {
          messageId: 'd-3',
          sessionId: 's1',
          chunkText: '山上的风很大',
          score: 0.5,
          source: 'vector'
        }
      ] as ISearchResult[]),

      fetchAllEmbeddingsForDecoupledSearch: vi.fn().mockResolvedValue([])
    }

    const service = new HybridSearchService(mockStorage)

    const results = await service.search({
      queryText: '山',
      queryVector: [0.1, 0.2],
      topK: 20
    })

    // 标准 1-based RRF（ftsWeight=0.35, vectorWeight=0.65, K=60）：
    // d-1: FTS #2 (0.35/62) + Vec #1 (0.65/61) ≈ 0.01630 → #1 (hybrid)
    // d-3: FTS #1 (0.35/61) + Vec #3 (0.65/63) ≈ 0.01606 → #2 (hybrid，双路命中反超纯向量)
    // d-2: Vec #2 (0.65/62)                    ≈ 0.01048 → #3 (vector)
    expect(results.length).toBe(3)
    expect(results[0]?.messageId).toBe('d-1')
    expect(results[1]?.messageId).toBe('d-3')
    expect(results[2]?.messageId).toBe('d-2')

    expect(results[0]?.source).toBe('hybrid')
    expect(results[1]?.source).toBe('hybrid')
    expect(results[2]?.source).toBe('vector')

    // 保留原始余弦参考分展示
    expect(results[0]?.score).toBeCloseTo(0.9, 5)
    expect(results[1]?.score).toBeCloseTo(0.5, 5)

    // 混合模式过采样 candidateK = min(max(20*2, 30), 200) = 40
    expect(mockStorage.queryFTS).toHaveBeenCalledWith(
      '山',
      40,
      expect.objectContaining({
        startMs: undefined,
        endMs: undefined,
        vaultId: undefined
      })
    )
    expect(mockStorage.queryNativeVector).toHaveBeenCalledWith(
      [0.1, 0.2],
      40,
      expect.objectContaining({ threshold: undefined })
    )
  })

  it('should return only vector results when FTS query is empty', async () => {
    const mockStorage: IHybridSearchStorage = {
      supportsNativeVectorSearch: () => true,
      queryFTS: vi.fn().mockResolvedValue([]),
      queryNativeVector: vi.fn().mockResolvedValue([
        {
          messageId: 'd-1',
          sessionId: 's1',
          chunkText: '开心',
          score: 0.9,
          source: 'vector'
        }
      ] as ISearchResult[]),
      fetchAllEmbeddingsForDecoupledSearch: vi.fn().mockResolvedValue([])
    }

    const service = new HybridSearchService(mockStorage)

    const results = await service.search({
      queryText: '',
      queryVector: [0.1, 0.2],
      topK: 10
    })

    expect(results.length).toBe(1)
    expect(results[0]?.messageId).toBe('d-1')
    // 空 queryText 不应该调 FTS
    expect(mockStorage.queryFTS).not.toHaveBeenCalled()
  })

  it('should always route vector search through queryNativeVector (JS fallback inside)', async () => {
    const mockStorage: IHybridSearchStorage = {
      supportsNativeVectorSearch: () => false,
      queryFTS: vi.fn().mockResolvedValue([]),
      queryNativeVector: vi.fn().mockResolvedValue([
        {
          messageId: 'd-1',
          sessionId: 's1',
          chunkText: '一些文本',
          score: 0.88,
          source: 'vector'
        }
      ] as ISearchResult[]),
      fetchAllEmbeddingsForDecoupledSearch: vi.fn().mockResolvedValue([])
    }

    const service = new HybridSearchService(mockStorage)

    const results = await service.search({
      queryText: '',
      queryVector: [0.1, 0.2, 0.3],
      topK: 10
    })

    expect(mockStorage.queryNativeVector).toHaveBeenCalledWith([0.1, 0.2, 0.3], 10, {
      threshold: undefined
    })
    expect(mockStorage.fetchAllEmbeddingsForDecoupledSearch).not.toHaveBeenCalled()
    expect(results.length).toBe(1)
    expect(results[0]?.messageId).toBe('d-1')
  })

  it('should emit sanitized performance metrics without logging query plaintext or raw vectors', async () => {
    const infoSpy = vi.spyOn(logger, 'info').mockImplementation(() => {})
    const mockStorage: IHybridSearchStorage = {
      supportsNativeVectorSearch: () => true,
      queryFTS: vi.fn().mockResolvedValue([]),
      queryNativeVector: vi.fn().mockResolvedValue([
        {
          messageId: 'd-1',
          sessionId: 's1',
          chunkText: '隐私正文内容',
          score: 0.91,
          source: 'vector'
        }
      ] as ISearchResult[]),
      fetchAllEmbeddingsForDecoupledSearch: vi.fn().mockResolvedValue([])
    }

    const service = new HybridSearchService(mockStorage)
    const secretQuery = '高度敏感的私人搜索词'
    const queryVector = [0.123456, 0.654321, 0.111111, 0.222222]

    await service.search({
      queryText: secretQuery,
      queryVector,
      topK: 10,
      embedApiMs: 42
    })

    const metricCall = infoSpy.mock.calls.find(
      (call) => call[0] === '[HybridSearch] search metrics'
    )
    expect(metricCall).toBeDefined()
    const meta = metricCall?.[1] as Record<string, unknown>
    expect(meta).toEqual(
      expect.objectContaining({
        embedApiMs: 42,
        dimension: 4,
        resultCount: 1
      })
    )
    expect(typeof meta.vectorQueryMs).toBe('number')
    expect(typeof meta.ftsQueryMs).toBe('number')
    const serialized = JSON.stringify(metricCall)
    expect(serialized).not.toContain(secretQuery)
    expect(serialized).not.toContain('0.123456')
    infoSpy.mockRestore()
  })
})
