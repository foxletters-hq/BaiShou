import { logger, limitExecute, truncateTextSafe } from '@baishou/shared'
import { fetchUrlAsMarkdown } from './url-to-markdown'
import { EMPTY_WEB_PAGE_MESSAGE, UNAVAILABLE_WEB_PAGE_MESSAGE } from './web-content.util'
import { DEFAULT_WEB_SEARCH_LIMITS, WEB_SEARCH_MAX_RESULTS_LIMIT } from './web-search-config.util'
import { createFetchSignal, getBrowserHeaders } from './web-search-http.util'

/** 与桌面端 SearchService 窗口池并发一致 */
const LOCAL_SEARCH_CONTENT_CONCURRENCY = 4
const LOCAL_HTTP_SEARCH_TIMEOUT_MS = 15_000

export { WEB_SEARCH_MAX_RESULTS_LIMIT as LOCAL_SEARCH_MAX_URL_RESULTS }

export interface SearchItem {
  title: string
  url: string
  /** 搜索结果页自带摘要，目标网页抓取失败或被拦截时作为高质量兜底 */
  snippet?: string
}

export interface SearchResult {
  title: string
  url: string
  content: string
}

export interface LocalSearchResponse {
  query: string
  results: SearchResult[]
}

interface ElectronIpcWindow {
  electron?: {
    ipcRenderer?: {
      invoke: (channel: string, ...args: unknown[]) => Promise<string>
    }
  }
}

function getElectronIpc(): NonNullable<
  NonNullable<ElectronIpcWindow['electron']>['ipcRenderer']
> | null {
  if (typeof window === 'undefined') return null
  const ipc = (window as unknown as ElectronIpcWindow).electron?.ipcRenderer
  return typeof ipc?.invoke === 'function' ? ipc : null
}

function isUsablePageContent(content?: string | null): content is string {
  const trimmed = content?.trim() || ''
  if (!trimmed) return false
  if (trimmed.startsWith('Failed to read URL')) return false
  if (trimmed === EMPTY_WEB_PAGE_MESSAGE || trimmed === UNAVAILABLE_WEB_PAGE_MESSAGE) return false
  return true
}

/**
 * 本地搜索提供者基类
 * 优先使用宿主注入的页面抓取器（Electron 隐藏窗口或移动端原生 fetch）；
 * 未注入或抓取异常时自动降级为纯 HTTP fetch，确保无代理与无头环境稳定可用。
 */
export abstract class LocalSearchProvider {
  protected providerId: string
  protected searchUrl: string
  private fetchSearchPageFn?: (url: string) => Promise<string>

  constructor(
    providerId: string,
    searchUrl: string,
    fetchSearchPageFn?: (url: string) => Promise<string>
  ) {
    this.providerId = providerId
    this.searchUrl = searchUrl
    this.fetchSearchPageFn = fetchSearchPageFn
  }

  /**
   * 执行搜索
   */
  public async search(
    query: string,
    maxResults: number = DEFAULT_WEB_SEARCH_LIMITS.maxResults,
    webSearchResultFetcher?: (url: string) => Promise<string>,
    plainSnippetLength?: number
  ): Promise<LocalSearchResponse> {
    try {
      if (!query.trim()) {
        throw new Error('搜索关键词不能为空')
      }

      // 构建搜索 URL（含结果数量参数）
      const searchUrl = this.buildSearchUrl(query, maxResults)
      logger.info(`[LocalSearchProvider] Searching (${this.providerId}): ${searchUrl}`)

      // 获取搜索页 HTML（宿主抓取器优先，失败或为空时回退纯 HTTP 抓取）
      const html = await this.fetchSearchPage(searchUrl)

      // 解析搜索结果
      const searchItems = this.parseSearchResults(html)
      logger.info(
        `[LocalSearchProvider] (${this.providerId}) Found ${searchItems.length} search results`
      )

      // 限制结果数量
      const limitedItems = searchItems.slice(0, maxResults)
      const snippetLimit = plainSnippetLength ?? DEFAULT_WEB_SEARCH_LIMITS.plainSnippetLength

      // 并行抓取各结果页（单页抓取失败或为空时平滑回退到搜索页自带摘要）
      const fetched = await limitExecute(
        limitedItems,
        LOCAL_SEARCH_CONTENT_CONCURRENCY,
        async (item) => {
          const fallbackSnippet = item.snippet?.trim() || ''
          try {
            const content = webSearchResultFetcher
              ? await webSearchResultFetcher(item.url)
              : await this.fetchPageContent(item.url)

            if (isUsablePageContent(content)) {
              return {
                title: item.title,
                url: item.url,
                content: this.truncateContent(content, snippetLimit)
              } satisfies SearchResult
            }

            if (fallbackSnippet) {
              return {
                title: item.title,
                url: item.url,
                content: this.truncateContent(fallbackSnippet, snippetLimit)
              } satisfies SearchResult
            }

            return null
          } catch {
            if (fallbackSnippet) {
              return {
                title: item.title,
                url: item.url,
                content: this.truncateContent(fallbackSnippet, snippetLimit)
              } satisfies SearchResult
            }
            return null
          }
        }
      )

      const results = fetched.filter((r): r is SearchResult => r !== null)

      return {
        query,
        results
      }
    } catch (error: unknown) {
      logger.error(
        `[LocalSearchProvider] Search failed (${this.providerId}):`,
        error instanceof Error ? error.message : String(error)
      )
      throw error
    }
  }

  /**
   * 构建搜索 URL
   */
  protected buildSearchUrl(query: string, _maxResults: number): string {
    return this.searchUrl.replace('%s', encodeURIComponent(query))
  }

  /**
   * 免浏览器纯 HTTP 抓取搜索页 HTML
   */
  protected async fetchSearchPageViaHttp(url: string): Promise<string> {
    const response = await fetch(url, {
      headers: getBrowserHeaders(),
      signal: createFetchSignal(LOCAL_HTTP_SEARCH_TIMEOUT_MS)
    })
    if (!response.ok) {
      throw new Error(`HTTP search page fetch failed: ${response.status} ${response.statusText}`)
    }
    return response.text()
  }

  /**
   * 获取搜索页面 HTML
   */
  protected async fetchSearchPage(url: string): Promise<string> {
    // 优先使用宿主注入函数（桌面端隐藏窗口 / 移动端 fetchSearchPageHtml）
    if (this.fetchSearchPageFn) {
      try {
        const html = await this.fetchSearchPageFn(url)
        if (html && html.trim().length > 0) {
          return html
        }
        logger.warn(
          `[LocalSearchProvider] (${this.providerId}) injected fetchSearchPage returned empty HTML, falling back to direct HTTP fetch`
        )
      } catch (err: unknown) {
        logger.warn(
          `[LocalSearchProvider] (${this.providerId}) injected fetchSearchPage failed, falling back to direct HTTP fetch:`,
          err instanceof Error ? err.message : String(err)
        )
      }
      return this.fetchSearchPageViaHttp(url)
    }

    // 渲染进程场景通过 Electron IPC 调用主进程 SearchService
    const ipc = getElectronIpc()
    if (ipc) {
      const uid = `search-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`
      try {
        const html = await ipc.invoke('search:open-url', uid, url)
        if (html && html.trim().length > 0) {
          return html
        }
      } finally {
        await ipc.invoke('search:close-window', uid)
      }
    }

    // 纯 HTTP 兜底（支持无 BrowserWindow / 移动端 / 无头环境直连抓取）
    return this.fetchSearchPageViaHttp(url)
  }

  /**
   * 获取页面内容
   */
  protected async fetchPageContent(url: string): Promise<string> {
    const ipc = getElectronIpc()
    if (ipc) {
      return ipc.invoke('search:fetch-content', url)
    }

    const fetched = await fetchUrlAsMarkdown(url, { timeoutMs: LOCAL_HTTP_SEARCH_TIMEOUT_MS })
    return fetched.markdown
  }

  /**
   * 解析搜索结果（子类实现）
   */
  protected abstract parseSearchResults(html: string): SearchItem[]

  /**
   * 截断内容
   */
  protected truncateContent(content: string, maxLength: number): string {
    if (content.length <= maxLength) {
      return content
    }
    return truncateTextSafe(content, maxLength, '... (truncated)')
  }
}
