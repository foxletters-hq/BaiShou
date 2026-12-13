/**
 * VectorSearchTool — 向量语义搜索工具
 *
 * 支持纯向量搜索、FTS5+向量混合搜索（标准 RRF + 自适应控噪 + MMR 多样性重排），
 * 以及未配置嵌入模型时的纯本地 FTS5 自动降级搜索（memories_fts + summaries_fts + journals_fts）。
 */

import { z } from 'zod'
import { AgentTool } from './agent.tool'
import type { ToolContext, ToolEmbeddingService, VectorSearchTimeFilter } from './agent.tool'
import {
  clampRagTopK,
  formatAiApiCallError,
  formatStoredTimestamp,
  logger,
  parseDateStr
} from '@baishou/shared'
import { HybridSearchUtils } from '../rag/hybrid-search'
import type { ISearchResult } from '../rag/hybrid-search.types'
import { rerankWithDiversity, type RerankCandidate } from '../rag/search-rerank.util'
import {
  formatVectorSearchDateRangeLabel,
  resolveVectorSearchDateRange
} from './vector-search-date-filter.util'
import {
  VECTOR_SEARCH_DEFAULT_MIN_SCORE,
  VECTOR_SEARCH_DEFAULT_TOP_K,
  VECTOR_SEARCH_USER_CONFIG_THRESHOLD_KEY,
  VECTOR_SEARCH_USER_CONFIG_TOP_K_KEY
} from './vector-search.constants'

const ADAPTIVE_RELATIVE_SCORE_GAP = 0.18
const MAX_CHUNKS_PER_SOURCE = 3
const MMR_LAMBDA = 0.75

type SearchResultWithEmbeddingId = ISearchResult & { embeddingId?: string }
type EmbeddingServiceWithModelId = ToolEmbeddingService & { embeddingModelId?: string }
type VectorFilterWithModel = VectorSearchTimeFilter & { modelId?: string }
type DiaryFtsOptions = {
  startDate?: string
  endDate?: string
  operator?: 'OR' | 'AND'
  sortBy?: 'relevance' | 'date'
}
type DiarySearcherWithOptions = NonNullable<ToolContext['diarySearcher']> & {
  searchFTS(
    query: string,
    limit?: number,
    options?: DiaryFtsOptions
  ): Promise<Array<{ date: string; contentSnippet: string; tags: string; rankScore: number }>>
}

function resolveResultTimestamp(chunkText: string, createdAt?: number): string | undefined {
  const fromStored = formatStoredTimestamp(createdAt)
  if (fromStored) return fromStored

  const diaryMatch = chunkText.match(/\[(\d{4}-\d{2}-\d{2})(?:\s|\||\])/)
  if (diaryMatch?.[1]) {
    return `${diaryMatch[1]} (日记日期)`
  }

  return undefined
}

function formatSearchResultsOutput(
  pipeline: string[],
  results: ISearchResult[],
  emptyHint: string
): string {
  if (results.length === 0) {
    return `${pipeline.join('\n')}\n${emptyHint}`
  }

  const lines: string[] = []
  lines.push('═══ 搜索流水线 ═══')
  lines.push(...pipeline)
  lines.push('═══════════════')
  lines.push('')
  lines.push(`找到 ${results.length} 条相关记忆：\n`)

  for (let i = 0; i < results.length; i++) {
    const r = results[i]!
    const sourceLabel = r.source === 'hybrid' ? '混合' : r.source === 'fts' ? 'FTS' : '向量'
    lines.push(`--- 结果 ${i + 1} [${sourceLabel}] ---`)
    const sourceType = r.sourceType?.trim() || 'unknown'
    lines.push(`类型: ${sourceType}`)
    const rawEntityId = (r.sourceId || r.messageId || '').trim()
    const isMemory =
      sourceType === 'memory' ||
      sourceType === 'manual' ||
      (sourceType === 'unknown' && rawEntityId.startsWith('mem_'))
    const entityId = isMemory ? rawEntityId.replace(/_chunk_\d+$/, '') : rawEntityId
    if (entityId) {
      lines.push(isMemory ? `memory_id: ${entityId}` : `id: ${entityId}`)
    }
    const timeLabel = resolveResultTimestamp(r.chunkText, r.createdAt)
    if (timeLabel) {
      lines.push(`时间: ${timeLabel}`)
    }
    lines.push(`内容: ${r.chunkText}`)
    if (r.source === 'fts') {
      lines.push('匹配方式: 关键词')
    } else {
      lines.push(`相似度: ${r.score.toFixed(4)}`)
    }
    lines.push('')
  }

  return lines.join('\n')
}

const vectorSearchParams = z.object({
  query: z.string().describe('要搜索的语义查询，描述你想找的内容的含义'),
  mode: z
    .enum(['vector', 'hybrid'])
    .optional()
    .describe('搜索模式: vector=纯语义搜索, hybrid=语义+关键词混合搜索（推荐）'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(200)
    .optional()
    .describe('可选。返回结果数量上限，留空则使用白守设置中的 Top-K 上限'),
  start_date: z
    .string()
    .optional()
    .describe('可选。仅搜索此日期及之后的内容（YYYY-MM-DD，本地日历日）。'),
  end_date: z
    .string()
    .optional()
    .describe('可选。仅搜索此日期及之前的内容（YYYY-MM-DD，本地日历日）。'),
  min_score: z
    .number()
    .optional()
    .describe('可选。最低相似度阈值(0-1)，留空则自动使用白守设置中的相似度阈值')
})

export class VectorSearchTool extends AgentTool<typeof vectorSearchParams> {
  readonly name = 'vector_search'

  readonly description =
    'Semantic and hybrid (vector + keyword) search over personal diary entries, conversation history, and stored memories. ' +
    'Use this for meaning/concept/synonym recall across diaries and memories, or when the current context (including any rolling summary) does not cover past discussions, decisions, or preferences. ' +
    'Optionally pass start_date and/or end_date (YYYY-MM-DD, local calendar day) to filter by time period. ' +
    'Returns relevant snippets with scores; memory hits include memory_id for exact deletion via memory_delete.'

  readonly parameters = vectorSearchParams

  get category(): string {
    return 'memory'
  }

  private async executeOfflineFtsFallback(
    args: z.infer<typeof vectorSearchParams>,
    context: ToolContext,
    maxResults: number,
    timeFilter: VectorSearchTimeFilter | undefined,
    rangeLabel: string | null
  ): Promise<string> {
    const canSearchVectorFts = typeof context.vectorStore?.searchFts === 'function'
    const canSearchDiaryFts = typeof context.diarySearcher?.searchFTS === 'function'
    if (!canSearchVectorFts && !canSearchDiaryFts) {
      return '嵌入模型未配置，且本地全文检索服务未就绪，无法执行搜索。请在设置中配置嵌入模型。'
    }

    const candidateK = HybridSearchUtils.computeCandidateK(maxResults)
    const vaultId = context.vaultId
    const [storeFtsRows, diaryFtsRows] = await Promise.all([
      canSearchVectorFts
        ? context.vectorStore!.searchFts!(args.query, candidateK, { ...timeFilter, vaultId }).catch(
            () => []
          )
        : Promise.resolve([]),
      canSearchDiaryFts
        ? (context.diarySearcher as DiarySearcherWithOptions)
            .searchFTS(args.query, candidateK, {
              startDate: args.start_date?.trim() || undefined,
              endDate: args.end_date?.trim() || undefined,
              operator: 'OR',
              sortBy: 'relevance'
            })
            .catch(() => [])
        : Promise.resolve([])
    ])

    const seen = new Set<string>()
    const merged: SearchResultWithEmbeddingId[] = []

    for (const r of storeFtsRows) {
      const embId = (r as { embeddingId?: string }).embeddingId
      const key = embId || `${r.sourceType ?? ''}:${r.sourceId ?? r.messageId}:${r.sessionId}`
      if (seen.has(key)) continue
      seen.add(key)
      merged.push({
        ...(embId ? { embeddingId: embId } : {}),
        messageId: r.messageId,
        sessionId: r.sessionId,
        chunkText: r.snippet,
        score: 0,
        source: 'fts',
        createdAt: r.createdAt,
        sourceType: r.sourceType,
        sourceId: r.sourceId ?? r.messageId
      })
    }

    for (const d of diaryFtsRows) {
      const dateKey = d.date.trim()
      const key = `diary:${dateKey}`
      if (seen.has(key)) continue
      seen.add(key)
      let createdAt: number | undefined
      try {
        createdAt = parseDateStr(dateKey).getTime()
      } catch {
        createdAt = undefined
      }
      const tagSuffix = d.tags?.trim() ? ` | #${d.tags.trim()}` : ''
      merged.push({
        embeddingId: `diary_fts_${dateKey}`,
        messageId: dateKey,
        sessionId: 'diary',
        chunkText: `[${dateKey}${tagSuffix}]\n${d.contentSnippet}`,
        score: 0,
        source: 'fts',
        createdAt,
        sourceType: 'diary',
        sourceId: dateKey
      })
    }

    const pipeline: string[] = [
      'ℹ️ 当前未配置嵌入模型，已自动降级为本地 FTS5 全文检索（记忆 / 总结 / 日记）',
      `⚙️ 参数: topK=${maxResults}, 模式=fts-fallback`
    ]
    if (rangeLabel) {
      pipeline.push(`📅 时间范围: ${rangeLabel}`)
    }
    pipeline.push(
      `📝 本地全文命中: 记忆与总结 ${storeFtsRows.length} 条, 日记 ${diaryFtsRows.length} 条`
    )

    const ranked = rerankWithDiversity(
      merged.map((item, idx) => ({
        result: item,
        rankScore: 1 / (idx + 1)
      })),
      {
        limit: maxResults,
        hasDateFilter: timeFilter !== undefined,
        maxPerSource: MAX_CHUNKS_PER_SOURCE,
        mmrLambda: MMR_LAMBDA
      }
    )

    const rangeHint = rangeLabel ? `（时间范围: ${rangeLabel}）` : ''
    return formatSearchResultsOutput(
      pipeline,
      ranked,
      `未在本地全文索引中找到与“${args.query}”相关的记忆或日记${rangeHint}。`
    )
  }

  async execute(args: z.infer<typeof vectorSearchParams>, context: ToolContext): Promise<string> {
    if (args.query.trim().length === 0) {
      return '请提供搜索查询内容。'
    }

    const dateRange = resolveVectorSearchDateRange(args.start_date, args.end_date)
    if ('error' in dateRange) {
      return dateRange.error
    }

    const timeFilter: VectorSearchTimeFilter | undefined =
      dateRange.startMs != null || dateRange.endMs != null
        ? { startMs: dateRange.startMs, endMs: dateRange.endMs }
        : undefined
    const rangeLabel = formatVectorSearchDateRangeLabel(args.start_date, args.end_date)

    const configuredTopK = clampRagTopK(
      context.userConfig?.[VECTOR_SEARCH_USER_CONFIG_TOP_K_KEY],
      VECTOR_SEARCH_DEFAULT_TOP_K
    )
    const maxResults =
      args.limit !== undefined ? clampRagTopK(args.limit, configuredTopK) : configuredTopK

    const embeddingService = context.embeddingService
    const vectorStore = context.vectorStore

    // P2-2：未配置嵌入模型时自动降级到本地 FTS5 全文检索（memories_fts + summaries_fts + journals_fts）
    if (!embeddingService || !embeddingService.isConfigured) {
      return this.executeOfflineFtsFallback(args, context, maxResults, timeFilter, rangeLabel)
    }

    if (!vectorStore) {
      return '嵌入服务或向量数据库未配置，无法执行语义搜索。'
    }

    const mode = args.mode ?? 'hybrid'
    const minScore =
      args.min_score ??
      (context.userConfig?.[VECTOR_SEARCH_USER_CONFIG_THRESHOLD_KEY] as number | undefined) ??
      VECTOR_SEARCH_DEFAULT_MIN_SCORE
    const candidateK = HybridSearchUtils.computeCandidateK(maxResults)

    try {
      const vaultId = context.vaultId
      const embeddingModelId = (
        embeddingService as EmbeddingServiceWithModelId
      ).embeddingModelId?.trim()
      const queryFilter: VectorFilterWithModel = {
        ...timeFilter,
        vaultId,
        ...(embeddingModelId ? { modelId: embeddingModelId } : {})
      }

      const canRunHybridFts = mode === 'hybrid' && typeof vectorStore.searchFts === 'function'
      let embedApiMs = 0
      let ftsQueryMs = 0
      const [queryEmbedding, ftsRawPrefetched] = await Promise.all([
        (async () => {
          const startedAt = Date.now()
          const vec = await embeddingService.embedQuery(args.query)
          embedApiMs = Date.now() - startedAt
          return vec
        })(),
        canRunHybridFts
          ? (async () => {
              const startedAt = Date.now()
              const rows = await vectorStore.searchFts!(args.query, candidateK, queryFilter)
              ftsQueryMs = Date.now() - startedAt
              return rows
            })()
          : Promise.resolve(null)
      ])
      if (!queryEmbedding) {
        return '查询嵌入失败：未得到向量。请检查嵌入模型服务是否可用。'
      }

      const pipeline: string[] = []
      pipeline.push(`⚙️ 参数: topK=${maxResults}, 阈值=${minScore.toFixed(2)}, 模式=${mode}`)
      if (rangeLabel) {
        pipeline.push(`📅 时间范围: ${rangeLabel}`)
      }

      const vectorStartedAt = Date.now()
      const vectorRaw = await vectorStore.searchSimilar(queryEmbedding, candidateK, queryFilter)
      const vectorQueryMs = Date.now() - vectorStartedAt
      const vectorResults: SearchResultWithEmbeddingId[] = vectorRaw.map((r) => {
        const embId = (r as { embeddingId?: string }).embeddingId
        return {
          ...(embId ? { embeddingId: embId } : {}),
          messageId: r.sourceId,
          sessionId: r.groupId,
          chunkText: r.chunkText,
          score: 1.0 - r.distance,
          source: 'vector' as const,
          createdAt: r.createdAt,
          sourceType: r.sourceType,
          sourceId: r.sourceId
        }
      })

      const bestVecScore = vectorResults.length > 0 ? vectorResults[0]!.score.toFixed(4) : '-'
      pipeline.push(`🔍 向量语义搜索: ${vectorResults.length} 条命中 (最佳 ${bestVecScore})`)

      // 未显式指定 min_score 时启用相对高分自适应截断，筛掉高基线模型的长尾水词
      const adaptiveCutoff =
        args.min_score === undefined && vectorResults.length > 0
          ? Math.max(minScore, vectorResults[0]!.score - ADAPTIVE_RELATIVE_SCORE_GAP)
          : minScore
      const effectiveMinScore = Math.max(0, adaptiveCutoff)

      const vectorCandidates =
        effectiveMinScore > 0
          ? vectorResults.filter((r) => r.score >= effectiveMinScore)
          : vectorResults
      if (effectiveMinScore > 0) {
        const adaptiveSuffix =
          args.min_score === undefined && effectiveMinScore > minScore ? ', 相对自适应' : ''
        pipeline.push(
          `✂️ 向量相似度过滤 (≥${effectiveMinScore.toFixed(2)}${adaptiveSuffix}): ${vectorResults.length} → ${vectorCandidates.length} 条`
        )
      }

      let rerankPool: RerankCandidate[]
      if (canRunHybridFts) {
        const ftsRaw = ftsRawPrefetched ?? []
        pipeline.push(`📝 FTS关键词搜索: ${ftsRaw.length} 条命中`)

        const ftsResults: SearchResultWithEmbeddingId[] = ftsRaw.map((r) => {
          const embId = (r as { embeddingId?: string }).embeddingId
          return {
            ...(embId ? { embeddingId: embId } : {}),
            messageId: r.messageId,
            sessionId: r.sessionId,
            chunkText: r.snippet,
            score: 0,
            source: 'fts' as const,
            createdAt: r.createdAt,
            sourceType: r.sourceType,
            sourceId: r.sourceId ?? r.messageId
          }
        })

        const merged = HybridSearchUtils.mergeRRFScored(ftsResults, vectorCandidates, candidateK)
        rerankPool = merged.map((entry) => ({
          result: entry.result,
          rankScore: entry.rrfScore
        }))
        pipeline.push(`🔀 RRF融合排序: ${rerankPool.length} 条候选`)
      } else {
        rerankPool = vectorCandidates.map((item) => ({
          result: item,
          rankScore: item.score
        }))
      }

      const results = rerankWithDiversity(rerankPool, {
        limit: maxResults,
        hasDateFilter: timeFilter !== undefined,
        maxPerSource: MAX_CHUNKS_PER_SOURCE,
        mmrLambda: MMR_LAMBDA
      })

      // 脱敏性能日志：仅记录分段耗时、向量维度与命中数，严禁输出 query 明文或原始浮点数组
      logger.info('[VectorSearchTool] search metrics', {
        mode,
        embedApiMs,
        vectorQueryMs,
        ftsQueryMs,
        dimension: queryEmbedding.length,
        resultCount: results.length
      })

      const rangeHint = rangeLabel ? `（时间范围: ${rangeLabel}）` : ''
      return formatSearchResultsOutput(
        pipeline,
        results,
        `没有找到语义相关的历史消息${rangeHint}（阈值=${effectiveMinScore.toFixed(2)}）。`
      )
    } catch (e) {
      return `语义搜索失败: ${formatAiApiCallError(e)}`
    }
  }
}
