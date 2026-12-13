import { logger } from '@baishou/shared'
import { searchDeepSeek } from './deepseek-search'
import { formatExaMcpUnavailableError, searchExaMcp } from './exa-mcp-search'
import { LocalBingProvider } from './local-bing-provider'
import { LocalGoogleProvider } from './local-google-provider'
import { DEFAULT_WEB_SEARCH_LIMITS, normalizeWebSearchEngine } from './web-search-config.util'
import { truncateSearchSnippet } from './web-content.util'
import { searchAnysearch, searchExa, searchTavily } from './web-search-remote-api'
import type { SearchDiagnostics, SearchEngineType, SearchResult } from './web-search.types'

export type { SearchDiagnostics, SearchEngineType, SearchResult } from './web-search.types'

/**
 * 搜索引擎分流网关及底层抓取器（无头实现）
 * 包含遗留引擎配置归一化与各引擎直连路由
 */
export class WebSearchService {
  private static readonly defaultMaxResults = DEFAULT_WEB_SEARCH_LIMITS.maxResults

  /**
   * 并行多查询防冗余清洗搜索 API
   */
  public static async multiSearch(params: {
    queries: string[]
    engine: SearchEngineType
    maxResultsPerQuery?: number
    totalMaxResults?: number
    apiKey?: string
    exaApiKey?: string
    anysearchApiKey?: string
    deepseekApiKey?: string
    webSearchResultFetcher?: (url: string) => Promise<string>
    fetchSearchPage?: (url: string) => Promise<string>
    plainSnippetLength?: number
    onDiagnostics?: (diag: SearchDiagnostics) => void
  }): Promise<SearchResult[]> {
    const {
      queries,
      engine,
      maxResultsPerQuery = DEFAULT_WEB_SEARCH_LIMITS.maxResults,
      totalMaxResults = maxResultsPerQuery,
      apiKey,
      exaApiKey,
      anysearchApiKey,
      deepseekApiKey,
      webSearchResultFetcher,
      fetchSearchPage,
      plainSnippetLength,
      onDiagnostics
    } = params

    if (queries.length === 0) return []
    if (queries.length === 1) {
      return this.search(
        queries[0]!,
        engine,
        totalMaxResults,
        apiKey,
        exaApiKey,
        anysearchApiKey,
        webSearchResultFetcher,
        fetchSearchPage,
        plainSnippetLength,
        onDiagnostics,
        deepseekApiKey
      )
    }

    const promises = queries.map((q) =>
      this.search(
        q,
        engine,
        maxResultsPerQuery,
        apiKey,
        exaApiKey,
        anysearchApiKey,
        webSearchResultFetcher,
        fetchSearchPage,
        plainSnippetLength,
        onDiagnostics,
        deepseekApiKey
      )
    )
    const allResultsRaw = await Promise.allSettled(promises)

    const seen = new Set<string>()
    const merged: SearchResult[] = []
    let fulfilledCount = 0
    let firstRejectedError: unknown = null

    for (const settled of allResultsRaw) {
      if (settled.status === 'fulfilled') {
        fulfilledCount += 1
        for (const r of settled.value) {
          if (!seen.has(r.url)) {
            seen.add(r.url)
            merged.push(r)
          }
        }
      } else if (firstRejectedError === null) {
        firstRejectedError = settled.reason
      }
    }

    if (fulfilledCount === 0 && firstRejectedError !== null) {
      throw firstRejectedError instanceof Error
        ? firstRejectedError
        : new Error(String(firstRejectedError))
    }

    return merged.slice(0, totalMaxResults)
  }

  public static async search(
    query: string,
    engine: SearchEngineType,
    maxResults: number = this.defaultMaxResults,
    apiKey?: string,
    exaApiKey?: string,
    anysearchApiKey?: string,
    webSearchResultFetcher?: (url: string) => Promise<string>,
    fetchSearchPage?: (url: string) => Promise<string>,
    plainSnippetLength?: number,
    onDiagnostics?: (diag: SearchDiagnostics) => void,
    deepseekApiKey?: string
  ): Promise<SearchResult[]> {
    const resolvedEngine = normalizeWebSearchEngine(engine) as SearchEngineType
    logger.info(
      `[WebSearchService] search engine=${resolvedEngine} query="${query}" maxResults=${maxResults}`
    )

    if (resolvedEngine === 'deepseek') {
      return searchDeepSeek(query, maxResults, deepseekApiKey, onDiagnostics, {
        maxSnippetLength: plainSnippetLength
      })
    }
    if (resolvedEngine === 'exa') {
      return searchExa(query, maxResults, exaApiKey, onDiagnostics)
    }
    if (resolvedEngine === 'exa-mcp') {
      return this.searchExaMcp(query, maxResults, plainSnippetLength, onDiagnostics)
    }
    if (resolvedEngine === 'anysearch') {
      return searchAnysearch(query, maxResults, anysearchApiKey, onDiagnostics)
    }
    if (resolvedEngine === 'local-bing') {
      return this.searchLocalBing(
        query,
        maxResults,
        webSearchResultFetcher,
        fetchSearchPage,
        plainSnippetLength,
        onDiagnostics
      )
    }
    if (resolvedEngine === 'local-google') {
      return this.searchLocalGoogle(
        query,
        maxResults,
        webSearchResultFetcher,
        fetchSearchPage,
        plainSnippetLength,
        onDiagnostics
      )
    }
    return searchTavily(query, maxResults, apiKey, onDiagnostics)
  }

  /**
   * Exa MCP 国内无需代理即可直连；超时或异常时不静默回退至 local-bing，
   * 直接抛出清晰友好的引导错误，提示用户稍后重试或切换其他搜索引擎。
   */
  private static async searchExaMcp(
    query: string,
    maxResults: number,
    plainSnippetLength?: number,
    onDiagnostics?: (diag: SearchDiagnostics) => void
  ): Promise<SearchResult[]> {
    try {
      return await searchExaMcp(query, maxResults, onDiagnostics, plainSnippetLength)
    } catch (exaErr: unknown) {
      const exaReason = exaErr instanceof Error ? exaErr.message : String(exaErr)
      logger.warn(`[WebSearchService] exa-mcp failed (${exaReason}) for query="${query}"`)
      onDiagnostics?.({
        engine: 'exa-mcp',
        query,
        error: exaReason,
        detail: 'exa-mcp unavailable'
      })
      throw formatExaMcpUnavailableError(exaReason)
    }
  }

  private static async searchLocalBing(
    query: string,
    maxResults: number,
    webSearchResultFetcher?: (url: string) => Promise<string>,
    fetchSearchPage?: (url: string) => Promise<string>,
    plainSnippetLength?: number,
    onDiagnostics?: (diag: SearchDiagnostics) => void
  ): Promise<SearchResult[]> {
    try {
      const provider = new LocalBingProvider(fetchSearchPage)
      const response = await provider.search(
        query,
        maxResults,
        webSearchResultFetcher,
        plainSnippetLength
      )

      const results = response.results.map((r) => ({
        title: r.title,
        url: r.url,
        snippet: truncateSearchSnippet(
          r.content,
          plainSnippetLength ?? DEFAULT_WEB_SEARCH_LIMITS.plainSnippetLength
        )
      }))

      onDiagnostics?.({
        engine: 'local-bing',
        query,
        parsedCount: results.length,
        detail: `parsed ${results.length} result(s)`
      })
      return results
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : String(e)
      logger.error('[WebSearchService] Local Bing search failed:', message)
      onDiagnostics?.({
        engine: 'local-bing',
        query,
        error: message
      })
      throw new Error(`Local Bing search failed: ${message}`)
    }
  }

  private static async searchLocalGoogle(
    query: string,
    maxResults: number,
    webSearchResultFetcher?: (url: string) => Promise<string>,
    fetchSearchPage?: (url: string) => Promise<string>,
    plainSnippetLength?: number,
    onDiagnostics?: (diag: SearchDiagnostics) => void
  ): Promise<SearchResult[]> {
    try {
      const provider = new LocalGoogleProvider(fetchSearchPage)
      const response = await provider.search(
        query,
        maxResults,
        webSearchResultFetcher,
        plainSnippetLength
      )

      const results = response.results.map((r) => ({
        title: r.title,
        url: r.url,
        snippet: truncateSearchSnippet(
          r.content,
          plainSnippetLength ?? DEFAULT_WEB_SEARCH_LIMITS.plainSnippetLength
        )
      }))

      onDiagnostics?.({
        engine: 'local-google',
        query,
        parsedCount: results.length,
        detail: `parsed ${results.length} result(s)`
      })
      return results
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : String(e)
      logger.error('[WebSearchService] Local Google search failed:', message)
      onDiagnostics?.({
        engine: 'local-google',
        query,
        error: message
      })
      throw new Error(`Local Google search failed: ${message}`)
    }
  }
}
