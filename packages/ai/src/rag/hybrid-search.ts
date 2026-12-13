import { ISearchResult } from './hybrid-search.types'

type SearchResultWithEmbeddingId = ISearchResult & { embeddingId?: string }

export interface ScoredMergedResult {
  result: SearchResultWithEmbeddingId
  /** 标准 RRF 融合总分（供下游重排使用，与展示用 rawVectorScore 分离） */
  rrfScore: number
}

/**
 * RAG 后期管道：提供全内存执行的检索重排（Rerank via RRF）以及应对本地库缺乏原生功能时的兜底 KNN。
 */
export class HybridSearchUtils {
  private static readonly RRF_K = 60
  public static readonly DEFAULT_FTS_WEIGHT = 0.35
  public static readonly DEFAULT_VECTOR_WEIGHT = 0.65

  /** 统一计算混合检索候选过采样数，提升 FTS 与 Vector 双路交集 */
  public static computeCandidateK(maxResults: number): number {
    return Math.min(Math.max(Math.trunc(maxResults) * 2, 30), 200)
  }

  /**
   * 融合双路结果并返回每条结果的 RRF 排序分，供多样性重排管线消费。
   * - `makeKey` 优先使用唯一 `embeddingId`，回退 `${sourceType}:${sourceId ?? messageId}:${sessionId}`；
   * - 双路统一采用 1-based 标准 RRF 倒数排名：`w / (rank + 60)`；
   * - 键冲突时取 `Math.max` 并同步保留高分切片的正文与元信息；
   * - `rawVectorScore` 单独保留供返回值 `score` 展示，绝不直接乘进排序总分。
   */
  public static mergeRRFScored(
    ftsResults: SearchResultWithEmbeddingId[],
    vectorResults: SearchResultWithEmbeddingId[],
    limit: number = 10,
    ftsWeight: number = HybridSearchUtils.DEFAULT_FTS_WEIGHT,
    vectorWeight: number = HybridSearchUtils.DEFAULT_VECTOR_WEIGHT
  ): ScoredMergedResult[] {
    const scoreMap = new Map<
      string,
      {
        result: SearchResultWithEmbeddingId
        ftsScore: number
        vectorScore: number
        rawVectorScore: number
      }
    >()

    const makeKey = (r: SearchResultWithEmbeddingId): string => {
      const embId = r.embeddingId?.trim()
      if (embId) return embId
      return `${r.sourceType ?? ''}:${r.sourceId ?? r.messageId}:${r.sessionId}`
    }

    // FTS 路：1-based 标准 RRF
    for (let i = 0; i < ftsResults.length; i++) {
      const r = ftsResults[i]!
      const key = makeKey(r)
      const rank = i + 1
      const rrfScore = ftsWeight / (rank + this.RRF_K)
      const existing = scoreMap.get(key)
      if (!existing) {
        scoreMap.set(key, {
          result: { ...r },
          ftsScore: rrfScore,
          vectorScore: 0,
          rawVectorScore: 0
        })
      } else {
        if (rrfScore > existing.ftsScore) {
          existing.ftsScore = rrfScore
          if (existing.vectorScore === 0 && r.chunkText) {
            existing.result.chunkText = r.chunkText
          }
        }
        if (!existing.result.embeddingId && r.embeddingId) {
          existing.result.embeddingId = r.embeddingId
        }
        if (!existing.result.sourceType && r.sourceType) {
          existing.result.sourceType = r.sourceType
        }
        if (!existing.result.sourceId && r.sourceId) {
          existing.result.sourceId = r.sourceId
        }
        if (existing.result.createdAt == null && r.createdAt != null) {
          existing.result.createdAt = r.createdAt
        }
      }
    }

    // Vector 路：1-based 标准 RRF（保留 rawVectorScore 仅用于展示）
    for (let i = 0; i < vectorResults.length; i++) {
      const r = vectorResults[i]!
      const key = makeKey(r)
      const rank = i + 1
      const rrfScore = vectorWeight / (rank + this.RRF_K)
      const existing = scoreMap.get(key)
      if (!existing) {
        scoreMap.set(key, {
          result: { ...r },
          ftsScore: 0,
          vectorScore: rrfScore,
          rawVectorScore: r.score
        })
      } else {
        const hadVector = existing.vectorScore > 0
        const nextVectorScore = Math.max(existing.vectorScore, rrfScore)
        const nextRawScore = hadVector ? Math.max(existing.rawVectorScore, r.score) : r.score
        const shouldAdoptChunk = !hadVector || r.score > existing.rawVectorScore

        existing.vectorScore = nextVectorScore
        existing.rawVectorScore = nextRawScore
        if (shouldAdoptChunk && r.chunkText) {
          existing.result.chunkText = r.chunkText
        }
        if (!existing.result.embeddingId && r.embeddingId) {
          existing.result.embeddingId = r.embeddingId
        }
        if (!existing.result.sourceType && r.sourceType) {
          existing.result.sourceType = r.sourceType
        }
        if (!existing.result.sourceId && r.sourceId) {
          existing.result.sourceId = r.sourceId
        }
        if (existing.result.createdAt == null && r.createdAt != null) {
          existing.result.createdAt = r.createdAt
        }
      }
    }

    const merged = Array.from(scoreMap.values())
    merged.sort((a, b) => {
      const aTotal = a.ftsScore + a.vectorScore
      const bTotal = b.ftsScore + b.vectorScore
      if (bTotal !== aTotal) return bTotal - aTotal
      if (b.rawVectorScore !== a.rawVectorScore) return b.rawVectorScore - a.rawVectorScore
      return String(a.result.embeddingId ?? a.result.messageId).localeCompare(
        String(b.result.embeddingId ?? b.result.messageId)
      )
    })

    return merged.slice(0, limit).map((m) => {
      const finalSource =
        m.ftsScore > 0 && m.vectorScore > 0 ? 'hybrid' : m.ftsScore > 0 ? 'fts' : 'vector'
      const totalRrf = m.ftsScore + m.vectorScore

      return {
        rrfScore: totalRrf,
        result: {
          ...(m.result.embeddingId ? { embeddingId: m.result.embeddingId } : {}),
          messageId: m.result.messageId,
          sessionId: m.result.sessionId,
          chunkText: m.result.chunkText,
          // 混合结果与纯向量结果均保留语义相似度原始参考分，纯 FTS 则使用 RRF 融合分
          score: m.rawVectorScore > 0 ? m.rawVectorScore : totalRrf,
          source: finalSource,
          createdAt: m.result.createdAt,
          sourceType: m.result.sourceType,
          sourceId: m.result.sourceId
        }
      }
    })
  }

  /**
   * 采用标准 RRF 算法合并排序双路（关键词+语义）结果集。
   */
  public static mergeRRF(
    ftsResults: SearchResultWithEmbeddingId[],
    vectorResults: SearchResultWithEmbeddingId[],
    limit: number = 10,
    ftsWeight: number = HybridSearchUtils.DEFAULT_FTS_WEIGHT,
    vectorWeight: number = HybridSearchUtils.DEFAULT_VECTOR_WEIGHT
  ): ISearchResult[] {
    return this.mergeRRFScored(ftsResults, vectorResults, limit, ftsWeight, vectorWeight).map(
      (entry) => entry.result
    )
  }

  /**
   * KNN 的基于 JS 的纯切片遍历（O(N) - O(N log N)）。用于无法依赖 Native 原生向量数据库处理的情形作为优雅降级。
   */
  public static vectorSearchMemoryFallback(
    queryEmbedding: number[],
    db: {
      messageId: string
      sessionId: string
      chunkText: string
      embedding: number[]
      createdAt?: number
      sourceType?: string
      sourceId?: string
    }[],
    topK: number = 10,
    threshold: number = 0.0
  ): ISearchResult[] {
    const scored: { row: (typeof db)[0]; score: number }[] = []

    for (const row of db) {
      if (row.embedding.length !== queryEmbedding.length) continue
      const sim = this.cosineSimilarity(queryEmbedding, row.embedding)
      if (sim >= threshold) {
        scored.push({ row, score: sim })
      }
    }

    scored.sort((a, b) => b.score - a.score)

    return scored.slice(0, topK).map((s) => ({
      messageId: s.row.messageId,
      sessionId: s.row.sessionId,
      chunkText: s.row.chunkText,
      score: s.score,
      source: 'vector',
      createdAt: s.row.createdAt,
      sourceType: s.row.sourceType,
      sourceId: s.row.sourceId
    }))
  }

  /** 余弦相似度原生实现 */
  public static cosineSimilarity(a: number[], b: number[]): number {
    let dot = 0
    let normA = 0
    let normB = 0
    const len = a.length
    for (let i = 0; i < len; i++) {
      const valA = a[i]!
      const valB = b[i]!
      dot += valA * valB
      normA += valA * valA
      normB += valB * valB
    }
    const denom = Math.sqrt(normA) * Math.sqrt(normB)
    if (denom === 0) return 0
    return dot / denom
  }
}
