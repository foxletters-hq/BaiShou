import { cosineSimilarity } from 'ai'
import { ToolEmbeddingService } from '../agent.tool'
import { truncateSearchSnippet } from './web-content.util'
import { DEFAULT_WEB_SEARCH_LIMITS } from './web-search-config.util'

type BatchEmbeddingCapable = ToolEmbeddingService & {
  embedBatch?: (texts: string[]) => Promise<Array<number[] | null>>
}

async function embedChunksBatched(
  embeddingService: ToolEmbeddingService,
  chunks: string[]
): Promise<Array<number[] | null>> {
  if (chunks.length === 0) return []
  const batchCapable = embeddingService as BatchEmbeddingCapable
  if (typeof batchCapable.embedBatch === 'function') {
    try {
      const vectors = await batchCapable.embedBatch(chunks)
      if (Array.isArray(vectors) && vectors.length === chunks.length) {
        return vectors
      }
    } catch {
      /* 批量异常时回退到单条 embedQuery，避免整批丢失 */
    }
  }

  const out: Array<number[] | null> = []
  for (const chunk of chunks) {
    try {
      out.push(await embeddingService.embedQuery(chunk))
    } catch {
      out.push(null)
    }
  }
  return out
}

export interface CompressInput {
  query: string
  results: Array<{ title: string; url: string; content: string }>
  embeddingService: ToolEmbeddingService
  totalMaxChunks?: number
  chunksPerSource?: number
  /** Max characters per result returned to the model (defaults to plain snippet setting). */
  maxSnippetLength?: number
}

export interface CompressedResult {
  title: string
  url: string
  content: string
  avgScore: number
}

export interface CompressOutput {
  results: CompressedResult[]
  /** False when query/chunk embedding failed — caller should fall back to plain truncated output. */
  embeddingSucceeded: boolean
}

export class SearchRagService {
  /**
   * 对网络搜索结果进行语义压缩：单次批量 embedMany 计算所有候选分块向量并按相关度排序返回 Top-K。
   */
  static async compress(input: CompressInput): Promise<CompressOutput> {
    const {
      query,
      results,
      embeddingService,
      totalMaxChunks = DEFAULT_WEB_SEARCH_LIMITS.ragMaxChunks,
      chunksPerSource = DEFAULT_WEB_SEARCH_LIMITS.ragChunksPerSource,
      maxSnippetLength = DEFAULT_WEB_SEARCH_LIMITS.plainSnippetLength
    } = input

    const truncate = (text: string) => truncateSearchSnippet(text, maxSnippetLength)

    if (!embeddingService.isConfigured || results.length === 0) {
      return { results: [], embeddingSucceeded: false }
    }

    try {
      const queryEmbedding = await embeddingService.embedQuery(query)
      if (!queryEmbedding) {
        return { results: [], embeddingSucceeded: false }
      }

      const perResultChunks: Array<{
        result: { title: string; url: string; content: string }
        chunks: string[]
        offset: number
      }> = []
      const flatChunks: string[] = []

      for (const result of results) {
        const text = result.content || ''
        if (!text.trim()) {
          perResultChunks.push({ result, chunks: [], offset: flatChunks.length })
          continue
        }
        const limitedChunks = this.splitIntoChunks(text, 600).slice(0, chunksPerSource)
        perResultChunks.push({ result, chunks: limitedChunks, offset: flatChunks.length })
        flatChunks.push(...limitedChunks)
      }

      const chunkEmbeddings = await embedChunksBatched(embeddingService, flatChunks)
      const scoredResults: CompressedResult[] = []

      for (const entry of perResultChunks) {
        const text = entry.result.content || ''
        if (entry.chunks.length === 0) {
          scoredResults.push({ ...entry.result, content: text, avgScore: 0 })
          continue
        }

        let totalScore = 0
        let scoredChunkCount = 0
        let bestChunk = ''
        let bestChunkScore = -1

        for (let i = 0; i < entry.chunks.length; i++) {
          const chunkEmb = chunkEmbeddings[entry.offset + i]
          if (!chunkEmb) continue
          const score = cosineSimilarity(queryEmbedding, chunkEmb)
          totalScore += score
          scoredChunkCount++
          if (score > bestChunkScore) {
            bestChunkScore = score
            bestChunk = entry.chunks[i]!
          }
        }

        const avgScore = scoredChunkCount > 0 ? totalScore / scoredChunkCount : 0
        const content =
          bestChunk.length > 0 ? truncate(bestChunk) : truncate(text.slice(0, maxSnippetLength))
        scoredResults.push({ ...entry.result, content, avgScore })
      }

      const ranked = scoredResults
        .filter((r) => r.avgScore > 0)
        .sort((a, b) => b.avgScore - a.avgScore)
        .slice(0, totalMaxChunks)

      if (ranked.length === 0) {
        return { results: [], embeddingSucceeded: false }
      }

      return { results: ranked, embeddingSucceeded: true }
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : String(e)
      console.warn('[SearchRagService] compress failed, falling back to plain output:', message)
      return { results: [], embeddingSucceeded: false }
    }
  }

  /**
   * 在提取超大型文档时，批量生成切片向量并直接返回与 query 最相关的 Top-K 内容。
   */
  static async extractRelevantChunks(
    embeddingService: ToolEmbeddingService,
    fullText: string,
    query: string,
    maxOutputTokens: number = 8000
  ): Promise<string> {
    if (fullText.length < 5000) {
      return fullText
    }

    try {
      if (!embeddingService.isConfigured) {
        return fullText.slice(0, maxOutputTokens)
      }

      let chunks = this.splitIntoChunks(fullText, 800)
      if (chunks.length === 0) return fullText.slice(0, maxOutputTokens)
      chunks = chunks.slice(0, 50)

      const queryEmbedding = await embeddingService.embedQuery(query)
      if (!queryEmbedding) return fullText.slice(0, maxOutputTokens)

      const chunkEmbeddings = await embedChunksBatched(embeddingService, chunks)

      const scoredChunks: Array<{ score: number; text: string }> = []
      for (let i = 0; i < chunkEmbeddings.length; i++) {
        const cev = chunkEmbeddings[i]
        if (!cev) continue
        const score = cosineSimilarity(queryEmbedding, cev)
        scoredChunks.push({ score, text: chunks[i]! })
      }

      scoredChunks.sort((a, b) => b.score - a.score)

      let resultText = ''
      for (const sc of scoredChunks) {
        if (resultText.length + sc.text.length > maxOutputTokens) break
        resultText += `[片段 (Relevance: ${sc.score.toFixed(2)})]\n${sc.text}\n\n`
      }

      return resultText.length > 0 ? resultText : fullText.slice(0, maxOutputTokens)
    } catch (e: unknown) {
      console.warn('[SearchRagService] Failed to dynamically construct in-memory RAG:', e)
      return fullText.slice(0, maxOutputTokens)
    }
  }

  private static splitIntoChunks(text: string, chunkSize: number = 800): string[] {
    const lines = text.split(/\n/)
    const chunks: string[] = []
    let currentChunk = ''

    for (const line of lines) {
      if (currentChunk.length + line.length > chunkSize) {
        if (currentChunk.trim().length > 0) chunks.push(currentChunk.trim())
        currentChunk = line + '\n'
      } else {
        currentChunk += line + '\n'
      }
    }
    if (currentChunk.trim().length > 0) {
      chunks.push(currentChunk.trim())
    }
    return chunks
  }
}
