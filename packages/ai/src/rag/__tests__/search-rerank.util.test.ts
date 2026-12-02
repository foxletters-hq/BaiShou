import { describe, expect, it } from 'vitest'
import { buildChar3Grams, jaccardSimilarity, rerankWithDiversity } from '../search-rerank.util'
import type { ISearchResult } from '../hybrid-search.types'

function makeResult(overrides: Partial<ISearchResult> & { chunkText: string }): ISearchResult {
  return {
    messageId: 'm1',
    sessionId: 'diary',
    score: 0.8,
    source: 'vector',
    sourceType: 'diary',
    sourceId: 'v1#1',
    ...overrides
  }
}

describe('search-rerank.util', () => {
  it('applies lightweight recency decay only when no explicit date filter is given', () => {
    const nowMs = Date.parse('2026-11-29T00:00:00Z')
    const oldItem = makeResult({
      embeddingId: 'e-old',
      sourceId: 'v1#old',
      chunkText: '去年冬天在公园散步',
      createdAt: Date.parse('2024-11-29T00:00:00Z')
    })
    const newItem = makeResult({
      embeddingId: 'e-new',
      sourceId: 'v1#new',
      chunkText: '昨天晚上和朋友聊天',
      createdAt: Date.parse('2026-11-28T00:00:00Z')
    })

    const noDateFilter = rerankWithDiversity(
      [
        { result: oldItem, rankScore: 0.9 },
        { result: newItem, rankScore: 0.9 }
      ],
      { limit: 2, hasDateFilter: false, nowMs }
    )
    expect(noDateFilter[0]?.embeddingId).toBe('e-new')

    const withDateFilter = rerankWithDiversity(
      [
        { result: oldItem, rankScore: 0.9 },
        { result: newItem, rankScore: 0.89 }
      ],
      { limit: 2, hasDateFilter: true, nowMs }
    )
    expect(withDateFilter[0]?.embeddingId).toBe('e-old')
  })

  it('caps results per (sourceType, sourceId) to at most 3 chunks', () => {
    const candidates = Array.from({ length: 5 }, (_, idx) => ({
      result: makeResult({
        embeddingId: `emb-${idx}`,
        sourceId: 'v1#42',
        chunkText: `第 ${idx} 块完全不同的主题内容_${idx}_${'甲乙丙丁戊'[idx]}`
      }),
      rankScore: 1 - idx * 0.05
    }))
    candidates.push({
      result: makeResult({
        embeddingId: 'emb-other',
        sourceId: 'v1#99',
        chunkText: '另一篇日记的独立内容'
      }),
      rankScore: 0.6
    })

    const picked = rerankWithDiversity(candidates, {
      limit: 5,
      hasDateFilter: true,
      maxPerSource: 3
    })
    expect(picked).toHaveLength(4)
    expect(picked.filter((r) => r.sourceId === 'v1#42')).toHaveLength(3)
    expect(picked.some((r) => r.sourceId === 'v1#99')).toBe(true)
  })

  it('uses 3-gram Jaccard greedy MMR to demote near-duplicate snippets', () => {
    const first = makeResult({
      embeddingId: 'e1',
      sourceId: 'v1#1',
      chunkText: '今天下午去图书馆看书并且整理了全年的项目计划清单'
    })
    const nearDup = makeResult({
      embeddingId: 'e2',
      sourceId: 'v1#2',
      chunkText: '今天下午去图书馆看书并且整理了全年的项目计划清单！'
    })
    const diverse = makeResult({
      embeddingId: 'e3',
      sourceId: 'v1#3',
      chunkText: '晚上骑山地车沿河边吹风，顺路买了冰美式咖啡'
    })

    expect(
      jaccardSimilarity(buildChar3Grams(first.chunkText), buildChar3Grams(nearDup.chunkText))
    ).toBeGreaterThan(0.8)

    const picked = rerankWithDiversity(
      [
        { result: first, rankScore: 1.0 },
        { result: nearDup, rankScore: 0.98 },
        { result: diverse, rankScore: 0.9 }
      ],
      { limit: 2, hasDateFilter: true, mmrLambda: 0.75 }
    )
    expect(picked.map((r) => r.embeddingId)).toEqual(['e1', 'e3'])
  })
})
