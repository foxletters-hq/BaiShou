import { z } from 'zod'
import { logger } from '@baishou/shared'
import { AgentTool, ToolContext, ToolConfigParam } from './agent.tool'
import {
  WebSearchService,
  SearchEngineType,
  SearchResult,
  type SearchDiagnostics
} from './search/web-search.service'
import { SearchRagService } from './search/search-rag.service'
import {
  resolveWebSearchLimits,
  DEFAULT_WEB_SEARCH_LIMITS,
  normalizeWebSearchEngine
} from './search/web-search-config.util'
import { truncateSearchSnippet } from './search/web-content.util'

const webSearchParams = z.object({
  queries: z
    .array(z.string())
    .min(1)
    .max(3)
    .describe('1 to 3 search queries covering different angles or keywords for the topic.')
})

export class WebSearchTool extends AgentTool<typeof webSearchParams> {
  readonly name = 'web_search'

  readonly description =
    'Search the public internet for current information, news, and real-time data. ' +
    'Do NOT use this to search personal diary entries (use diary_search instead). ' +
    'Provide 1–3 queries with complementary keywords when broader coverage is needed, and use url_read to inspect specific returned URLs.'

  readonly parameters = webSearchParams

  get icon(): string {
    return 'travel_explore'
  }

  get showInSettings(): boolean {
    return false // 由于设置页有统一的网络管理区
  }

  // 暴露给 Gamma 层的工具用户参数配置，这些参数将在 ToolContext 的 userConfig 中回传！
  get configurableParams(): ToolConfigParam[] {
    return [
      {
        key: 'web_search_engine',
        label: 'Search Engine',
        type: 'enum',
        defaultValue: 'exa-mcp',
        enumOptions: [
          { label: 'Exa MCP (Free / No Key Required)', value: 'exa-mcp' },
          { label: 'DeepSeek Search API', value: 'deepseek' },
          { label: 'Bing (Local Browser)', value: 'local-bing' },
          { label: 'Google (Local Browser)', value: 'local-google' },
          { label: 'Tavily (Requires API Key)', value: 'tavily' },
          { label: 'Exa (Requires API Key)', value: 'exa' },
          { label: 'AnySearch (Requires API Key)', value: 'anysearch' }
        ]
      },
      {
        key: 'deepseek_api_key',
        label: 'DeepSeek Search API Key',
        type: 'string',
        defaultValue: '',
        isSecret: true,
        placeholder: 'Leave empty to reuse DeepSeek provider key'
      },
      {
        key: 'tavily_api_key',
        label: 'Tavily API Key',
        type: 'string',
        defaultValue: '',
        isSecret: true,
        placeholder: 'tvly-xxxx...'
      },
      {
        key: 'exa_api_key',
        label: 'Exa API Key',
        type: 'string',
        defaultValue: '',
        isSecret: true,
        placeholder: 'exa-xxxx...'
      },
      {
        key: 'anysearch_api_key',
        label: 'AnySearch API Key',
        type: 'string',
        defaultValue: '',
        isSecret: true,
        placeholder: 'as-xxxx...'
      },
      {
        key: 'web_search_max_results',
        label: 'Max Results Per Query',
        type: 'number',
        defaultValue: DEFAULT_WEB_SEARCH_LIMITS.maxResults
      },
      {
        key: 'web_search_rag_enabled',
        label: 'Enable RAG Compression (Require Embedding Model)',
        type: 'boolean',
        defaultValue: true
      }
    ]
  }

  async execute(args: z.infer<typeof webSearchParams>, context: ToolContext): Promise<string> {
    const queries = args.queries.map((q) => q.trim()).filter(Boolean)
    if (queries.length === 0) return 'Error: At least one search query is required.'

    const engineStr = normalizeWebSearchEngine(
      context.userConfig?.['web_search_engine'] as string | undefined
    ) as SearchEngineType
    const limits = resolveWebSearchLimits(context.userConfig)
    const maxResults = limits.maxResults
    const ragEnabled =
      (context.userConfig?.['web_search_rag_enabled'] as boolean | undefined) !== false
    const tavilyKey = context.userConfig?.['tavily_api_key'] as string | undefined
    const exaKey = context.userConfig?.['exa_api_key'] as string | undefined
    const anysearchKey = context.userConfig?.['anysearch_api_key'] as string | undefined
    const deepseekKey = context.userConfig?.['deepseek_api_key'] as string | undefined
    const diagnostics: SearchDiagnostics[] = []
    const onDiagnostics = (diag: SearchDiagnostics) => {
      diagnostics.push(diag)
    }

    try {
      // 1. 无头获取引擎数据（主引擎失败时按已配置密钥与免密钥引擎顺序优雅降级）
      let actualEngine = engineStr
      let results: SearchResult[] = []

      const runSearch = (engine: SearchEngineType) =>
        WebSearchService.multiSearch({
          queries,
          engine,
          maxResultsPerQuery: maxResults,
          totalMaxResults: maxResults,
          apiKey: tavilyKey,
          exaApiKey: exaKey,
          anysearchApiKey: anysearchKey,
          deepseekApiKey: deepseekKey,
          webSearchResultFetcher: context.webSearchResultFetcher,
          fetchSearchPage: context.fetchSearchPage,
          plainSnippetLength: limits.plainSnippetLength,
          onDiagnostics
        })

      try {
        results = await runSearch(actualEngine)
      } catch (primaryErr: unknown) {
        logger.warn(
          `[WebSearchTool] Primary engine ${actualEngine} failed, trying fallback. Error:`,
          primaryErr instanceof Error ? primaryErr.message : String(primaryErr)
        )
        // 本地搜索引擎与 Exa MCP 失败时不隐式回退到其他引擎，避免静默切换或误触发其他计费引擎
        if (actualEngine.startsWith('local-') || actualEngine === 'exa-mcp') {
          throw primaryErr
        }
        const fallbacks = this.getFallbackEngines(
          actualEngine,
          tavilyKey,
          exaKey,
          anysearchKey,
          deepseekKey
        )
        let lastErr: unknown = primaryErr
        for (const fb of fallbacks) {
          try {
            actualEngine = fb
            results = await runSearch(fb)
            lastErr = null
            break
          } catch (e: unknown) {
            lastErr = e
          }
        }
        if (lastErr) throw lastErr
      }

      const lastSuccessfulDiag = [...diagnostics]
        .reverse()
        .find((d) => typeof d.parsedCount === 'number' && d.parsedCount > 0 && !d.error)
      if (lastSuccessfulDiag) {
        actualEngine = lastSuccessfulDiag.engine
      }

      if (results.length === 0) {
        return (
          `No search results found for: ${queries.join(', ')}\n\n` +
          this.formatDiagnostics(actualEngine, diagnostics)
        )
      }

      // 2. RAG 切分降维 （可选启用且具有可用服务）
      if (ragEnabled && context.embeddingService?.isConfigured) {
        const { results: compressed, embeddingSucceeded } = await SearchRagService.compress({
          query: queries[0]!,
          results: results.map((r) => ({
            title: r.title,
            url: r.url,
            content: r.snippet
          })),
          embeddingService: context.embeddingService,
          totalMaxChunks: limits.ragMaxChunks,
          chunksPerSource: limits.ragChunksPerSource,
          maxSnippetLength: limits.plainSnippetLength
        })

        if (embeddingSucceeded && compressed.length > 0) {
          return this.formatRagResults(queries, results.length, compressed)
        }
      }

      // 3. Fallback 到朴素无 RAG 格式化输出
      return this.formatPlainResults(queries, results, actualEngine, limits.plainSnippetLength)
    } catch (e: unknown) {
      return `Web search failed: ${e instanceof Error ? e.message : String(e)}`
    }
  }

  private getFallbackEngines(
    primary: SearchEngineType,
    tavilyKey?: string,
    exaKey?: string,
    anysearchKey?: string,
    deepseekKey?: string
  ): SearchEngineType[] {
    const hasKey = (key?: string) => Boolean((key || '').replace(/\s/g, '').trim())
    const candidates: SearchEngineType[] = []
    if (primary !== 'deepseek' && hasKey(deepseekKey)) candidates.push('deepseek')
    if (primary !== 'anysearch' && hasKey(anysearchKey)) candidates.push('anysearch')
    if (primary !== 'exa-mcp' && !primary.startsWith('local-')) candidates.push('exa-mcp')
    if (primary !== 'exa' && hasKey(exaKey)) candidates.push('exa')
    if (primary !== 'tavily' && hasKey(tavilyKey)) candidates.push('tavily')
    return candidates
  }

  private formatDiagnostics(engine: string, diagnostics: SearchDiagnostics[]): string {
    if (diagnostics.length === 0) {
      return `[Diagnostics] engine=${engine}, no detailed trace captured.`
    }
    const lines = diagnostics.map((d) => {
      const parts = [
        `engine=${d.engine}`,
        d.httpStatus !== undefined ? `http=${d.httpStatus}` : null,
        d.htmlBytes !== undefined ? `htmlBytes=${d.htmlBytes}` : null,
        d.parsedCount !== undefined ? `parsed=${d.parsedCount}` : null,
        d.error ? `error=${d.error}` : null,
        d.detail ? `detail=${d.detail}` : null
      ].filter(Boolean)
      return `- query="${d.query}": ${parts.join(', ')}`
    })
    return `[Diagnostics] lastEngine=${engine}\n${lines.join('\n')}`
  }

  private formatRagResults(
    queries: string[],
    totalResultCount: number,
    compressed: Array<{ title: string; url: string; content: string; avgScore: number }>
  ): string {
    const buf: string[] = [
      `Search queries: ${queries.map((q) => `"${q}"`).join(', ')}`,
      `Found ${totalResultCount} results, RAG-compressed to ${compressed.length} relevant sources:\n`
    ]
    compressed.forEach((r, i) => {
      buf.push(`[${i + 1}] [${r.title}](${r.url})`)
      buf.push(`Relevance: ${(r.avgScore * 100).toFixed(1)}%`)
      buf.push(r.content)
      buf.push('')
    })
    buf.push(
      'These results have been semantically filtered for relevance. Use [number](url) to cite sources.'
    )
    return buf.join('\n')
  }

  private formatPlainResults(
    queries: string[],
    results: SearchResult[],
    engine: string,
    plainSnippetLength: number
  ): string {
    const engineNames: Record<string, string> = {
      tavily: 'Tavily API',
      exa: 'Exa API',
      'exa-mcp': 'Exa MCP',
      deepseek: 'DeepSeek Search API',
      anysearch: 'AnySearch API',
      'local-bing': 'Bing Local',
      'local-google': 'Google Local'
    }
    const engineName = engineNames[engine] || engine
    const buf: string[] = [
      `Search queries: ${queries.map((q) => `"${q}"`).join(', ')}`,
      `Found ${results.length} results (via ${engineName}):\n`
    ]
    results.forEach((r, i) => {
      buf.push(`[${i + 1}] [${r.title}](${r.url})`)
      buf.push(truncateSearchSnippet(r.snippet, plainSnippetLength) + '\n')
    })
    buf.push(
      'Use [number](url) format to cite specific sources in your response. Use url_read for more details on specific pages.'
    )
    return buf.join('\n')
  }
}
