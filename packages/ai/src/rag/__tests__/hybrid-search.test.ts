import { describe, it, expect } from 'vitest'
import { ISearchResult } from '../hybrid-search.types'
import { HybridSearchUtils } from '../hybrid-search'

describe('HybridSearchUtils (Pure Math)', () => {
  describe('cosineSimilarity', () => {
    it('should correctly calculate exact 1.0 for identical normalize vector', () => {
      const v1 = [0, 1, 0]
      const v2 = [0, 1, 0]
      const sim = HybridSearchUtils.cosineSimilarity(v1, v2)
      expect(sim).toBe(1.0)
    })

    it('should calculate accurate angular divergence', () => {
      const v1 = [1, 0]
      const v2 = [0, 1]
      const sim = HybridSearchUtils.cosineSimilarity(v1, v2)
      expect(sim).toBe(0.0)
    })

    it('should handle zero distance gracefully', () => {
      const sim = HybridSearchUtils.cosineSimilarity([0, 0], [1, 1])
      expect(sim).toBe(0.0)
    })
  })

  describe('vectorSearchMemoryFallback', () => {
    it('should sort embeddings by inner dot product and prune by threshold', () => {
      const query = [1, 0, 0]
      const db = [
        { messageId: '1', sessionId: 'A', chunkText: 'foo', embedding: [1, 0, 0] },
        { messageId: '2', sessionId: 'A', chunkText: 'bar', embedding: [0.5, 0.5, 0] },
        { messageId: '3', sessionId: 'B', chunkText: 'baz', embedding: [0, 1, 0] }
      ]

      const res = HybridSearchUtils.vectorSearchMemoryFallback(query, db, 2, 0.1)
      expect(res.length).toBe(2)
      expect(res[0]!.messageId).toBe('1')
      expect(res[0]!.score).toBe(1.0)
      expect(res[1]!.messageId).toBe('2')
      expect(res[1]!.score).toBeGreaterThan(0.5)
    })

    it('should cut off results under threshold', () => {
      const query = [1, 0]
      const db = [
        { messageId: '1', sessionId: 'A', chunkText: 'matched', embedding: [0.8, 0.2] },
        { messageId: '2', sessionId: 'A', chunkText: 'low', embedding: [0.1, 0.9] }
      ]
      const res = HybridSearchUtils.vectorSearchMemoryFallback(query, db, 10, 0.5)
      expect(res.length).toBe(1)
      expect(res[0]!.messageId).toBe('1')
    })
  })

  describe('mergeRRF (Standard 1-based Reciprocal Rank Fusion)', () => {
    it('should combine dual-track hits and rank hybrid overlap above single-track hits', () => {
      const fts: ISearchResult[] = [
        { messageId: 'F1', sessionId: 'A', chunkText: 'T1', score: 99.0, source: 'fts' },
        { messageId: 'B1', sessionId: 'A', chunkText: 'Both', score: 85.0, source: 'fts' }
      ]
      const vec: ISearchResult[] = [
        { messageId: 'B1', sessionId: 'A', chunkText: 'Both', score: 0.95, source: 'vector' },
        { messageId: 'V1', sessionId: 'A', chunkText: 'T2', score: 0.82, source: 'vector' }
      ]

      const merged = HybridSearchUtils.mergeRRF(fts, vec, 10)
      expect(merged.length).toBe(3)
      expect(merged[0]!.messageId).toBe('B1')
      expect(merged[0]!.source).toBe('hybrid')
      expect(merged[0]!.score).toBeCloseTo(0.95, 5)
    })

    it('should not crowd out top FTS exact keyword hits when vector track is full', () => {
      const fts: ISearchResult[] = [
        {
          embeddingId: 'emb-fts-1',
          messageId: 'd-fts',
          sessionId: 'diary',
          chunkText: '精准关键词命中片段',
          score: 100,
          source: 'fts',
          sourceType: 'diary',
          sourceId: 'v1#100'
        }
      ]
      // 模拟 60 条向量候选（均高于阈值），FTS #1 = 0.35/61 ≈ 0.005738 > Vector #54 = 0.65/114 ≈ 0.00570
      const vec: ISearchResult[] = Array.from({ length: 60 }, (_, idx) => ({
        embeddingId: `emb-vec-${idx}`,
        messageId: `d-vec-${idx}`,
        sessionId: 'diary',
        chunkText: `语义候选 ${idx}`,
        score: 0.9 - idx * 0.005,
        source: 'vector' as const,
        sourceType: 'diary',
        sourceId: `v1#${idx}`
      }))

      // 与旧算法（0.3/60 vs 0.6*0.7=0.42）不同，在平衡 RRF 下双路可真正同尺度竞争
      const mergedBalanced = HybridSearchUtils.mergeRRF(fts, vec, 10, 0.5, 0.5)
      expect(mergedBalanced.some((m) => m.embeddingId === 'emb-fts-1')).toBe(true)

      // 默认 0.35 / 0.65 下，低排名向量命中若叠加 FTS #1 必须反超纯向量高排名
      const vecWithHybrid: ISearchResult[] = [
        ...vec.slice(0, 10),
        {
          embeddingId: 'emb-fts-1',
          messageId: 'd-fts',
          sessionId: 'diary',
          chunkText: '精准关键词命中片段',
          score: 0.45,
          source: 'vector',
          sourceType: 'diary',
          sourceId: 'v1#100'
        }
      ]
      const mergedDefault = HybridSearchUtils.mergeRRF(fts, vecWithHybrid, 10)
      expect(mergedDefault[0]!.embeddingId).toBe('emb-fts-1')
      expect(mergedDefault[0]!.source).toBe('hybrid')
      expect(mergedDefault[0]!.score).toBeCloseTo(0.45, 5)
    })

    it('should isolate multiple chunks of the same diary using unique embeddingId', () => {
      const vec: ISearchResult[] = [
        {
          embeddingId: 'emb-chunk-0',
          messageId: 'v1#42',
          sessionId: 'diary',
          chunkText: '第一块：上午去医院体检',
          score: 0.91,
          source: 'vector',
          sourceType: 'diary',
          sourceId: 'v1#42'
        },
        {
          embeddingId: 'emb-chunk-1',
          messageId: 'v1#42',
          sessionId: 'diary',
          chunkText: '第二块：下午喝了危地马拉手冲',
          score: 0.84,
          source: 'vector',
          sourceType: 'diary',
          sourceId: 'v1#42'
        }
      ]
      const fts: ISearchResult[] = [
        {
          embeddingId: 'emb-chunk-1',
          messageId: 'v1#42',
          sessionId: 'diary',
          chunkText: '第二块：下午喝了危地马拉手冲',
          score: 10,
          source: 'fts',
          sourceType: 'diary',
          sourceId: 'v1#42'
        }
      ]

      const merged = HybridSearchUtils.mergeRRF(fts, vec, 10)
      expect(merged).toHaveLength(2)
      expect(merged[0]!.embeddingId).toBe('emb-chunk-1')
      expect(merged[0]!.source).toBe('hybrid')
      expect(merged[0]!.chunkText).toBe('第二块：下午喝了危地马拉手冲')
      expect(merged[1]!.embeddingId).toBe('emb-chunk-0')
      expect(merged[1]!.source).toBe('vector')
    })

    it('should keep max score and matching chunkText on fallback key collision', () => {
      const vec: ISearchResult[] = [
        {
          messageId: 'v1#7',
          sessionId: 'diary',
          chunkText: '高相关正文',
          score: 0.93,
          source: 'vector',
          sourceType: 'diary',
          sourceId: 'v1#7'
        },
        {
          messageId: 'v1#7',
          sessionId: 'diary',
          chunkText: '低相关正文',
          score: 0.48,
          source: 'vector',
          sourceType: 'diary',
          sourceId: 'v1#7'
        }
      ]

      const merged = HybridSearchUtils.mergeRRF([], vec, 10)
      expect(merged).toHaveLength(1)
      expect(merged[0]!.score).toBeCloseTo(0.93, 5)
      expect(merged[0]!.chunkText).toBe('高相关正文')
    })

    it('should preserve and merge sourceType and sourceId in merged results', () => {
      const fts: ISearchResult[] = [
        {
          messageId: 'M1',
          sessionId: 'A',
          chunkText: 'Text 1',
          score: 10,
          source: 'fts',
          sourceType: 'memory',
          sourceId: 'mem_123'
        }
      ]
      const vec: ISearchResult[] = [
        {
          messageId: 'M1',
          sessionId: 'A',
          chunkText: 'Text 1',
          score: 0.9,
          source: 'vector',
          sourceType: 'memory',
          sourceId: 'mem_123'
        },
        {
          messageId: 'M2',
          sessionId: 'A',
          chunkText: 'Text 2',
          score: 0.8,
          source: 'vector',
          sourceType: 'manual',
          sourceId: 'mem_456'
        }
      ]

      const merged = HybridSearchUtils.mergeRRF(fts, vec, 5)
      expect(merged.length).toBe(2)
      expect(merged[0]!.sourceType).toBe('memory')
      expect(merged[0]!.sourceId).toBe('mem_123')
      expect(merged[1]!.sourceType).toBe('manual')
      expect(merged[1]!.sourceId).toBe('mem_456')
    })
  })
})
