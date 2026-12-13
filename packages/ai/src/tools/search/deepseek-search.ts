import { assertSafePublicHttpUrl, logger, normalizeHttpUrl } from '@baishou/shared'
import { truncateSearchSnippet } from './web-content.util'
import { cleanApiKey, createFetchSignal } from './web-search-http.util'
import type { SearchDiagnostics, SearchResult } from './web-search.types'

const DEEPSEEK_SEARCH_ENDPOINT = 'https://api.deepseek.com/v1/tools/search'
const DEEPSEEK_FETCH_ENDPOINT = 'https://api.deepseek.com/v1/tools/fetch'
const DEEPSEEK_MAX_QUERY_CHARS = 128
const DEEPSEEK_MAX_RESULTS = 50
const DEEPSEEK_REQUEST_TIMEOUT_MS = 15_000

export interface DeepSeekSearchResultItem {
  title?: string | null
  url?: string
  snippet?: string
  summary?: string
  content?: string
  rerank_score?: number
  date?: string
  site_name?: string
}

export interface DeepSeekSearchResponse {
  results?: DeepSeekSearchResultItem[]
}

export interface DeepSeekFetchResponse {
  title?: string | null
  content?: string
}

export interface DeepSeekSearchOptions {
  needContent?: boolean
  maxSnippetLength?: number
}

function emitDiagnostics(
  query: string,
  onDiagnostics: ((diag: SearchDiagnostics) => void) | undefined,
  partial: Omit<SearchDiagnostics, 'engine' | 'query'>
): void {
  const diag: SearchDiagnostics = { engine: 'deepseek', query, ...partial }
  onDiagnostics?.(diag)
  logger.info('[WebSearchService] DeepSeek diagnostics:', JSON.stringify(diag))
}

/** DeepSeek Search API 限制 query 为 1~128 字符，按 Unicode 码点安全截断 */
export function truncateDeepSeekQuery(query: string): string {
  const trimmed = query.trim()
  if (!trimmed) return ''
  const chars = Array.from(trimmed)
  if (chars.length <= DEEPSEEK_MAX_QUERY_CHARS) return trimmed
  return chars.slice(0, DEEPSEEK_MAX_QUERY_CHARS).join('').trim()
}

export function clampDeepSeekCount(maxResults: number): number {
  const normalized = Number.isFinite(maxResults) ? Math.trunc(maxResults) : 10
  return Math.min(Math.max(normalized, 1), DEEPSEEK_MAX_RESULTS)
}

/** 优先组合 summary / snippet / content，附带来源站点与日期元信息 */
export function buildDeepSeekResultSnippet(
  item: DeepSeekSearchResultItem,
  maxSnippetLength?: number
): string {
  const summary = item.summary?.trim() || ''
  const snippet = item.snippet?.trim() || ''
  const content = item.content?.trim() || ''

  let body = summary || snippet || content
  if (summary && snippet && !summary.includes(snippet) && !snippet.includes(summary)) {
    body = `${summary}\n${snippet}`
  }

  const metaParts = [item.site_name?.trim(), item.date?.trim()].filter((v): v is string =>
    Boolean(v)
  )
  const combined =
    metaParts.length > 0 && body
      ? `[${metaParts.join(' · ')}] ${body}`
      : body || item.title?.trim() || ''

  if (maxSnippetLength && maxSnippetLength > 0) {
    return truncateSearchSnippet(combined, maxSnippetLength)
  }
  return combined
}

/**
 * 调用 DeepSeek 官方搜索接口 POST https://api.deepseek.com/v1/tools/search
 */
export async function searchDeepSeek(
  query: string,
  maxResults: number,
  apiKey?: string,
  onDiagnostics?: (diag: SearchDiagnostics) => void,
  options?: DeepSeekSearchOptions
): Promise<SearchResult[]> {
  const cleanKey = cleanApiKey(apiKey)
  const safeQuery = truncateDeepSeekQuery(query)
  const count = clampDeepSeekCount(maxResults)

  if (!cleanKey) {
    const message =
      'DeepSeek Search API key is missing. Configure it in Web Search settings or in AI Providers -> DeepSeek.'
    emitDiagnostics(query, onDiagnostics, { error: message })
    throw new Error(message)
  }

  if (!safeQuery) {
    const message = 'DeepSeek search query must not be empty.'
    emitDiagnostics(query, onDiagnostics, { error: message })
    throw new Error(message)
  }

  const body: { query: string; count: number; need_content?: boolean } = {
    query: safeQuery,
    count
  }
  if (typeof options?.needContent === 'boolean') {
    body.need_content = options.needContent
  }

  let resp: Response
  try {
    resp = await fetch(DEEPSEEK_SEARCH_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cleanKey}`
      },
      signal: createFetchSignal(DEEPSEEK_REQUEST_TIMEOUT_MS),
      body: JSON.stringify(body)
    })
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err)
    emitDiagnostics(safeQuery, onDiagnostics, { error: message })
    throw new Error(`DeepSeek search request failed: ${message}`)
  }

  if (!resp.ok) {
    const text = await resp.text()
    emitDiagnostics(safeQuery, onDiagnostics, {
      httpStatus: resp.status,
      error: text.slice(0, 200)
    })
    throw new Error(`DeepSeek search failed: ${resp.status} ${text}`)
  }

  const data = (await resp.json()) as DeepSeekSearchResponse
  const rawList = Array.isArray(data.results) ? data.results : []
  const results: SearchResult[] = []

  for (const item of rawList) {
    if (results.length >= count) break
    const url = item.url?.trim() || ''
    const title = item.title?.trim() || ''
    const snippet = buildDeepSeekResultSnippet(item, options?.maxSnippetLength)
    if (url && (title || snippet)) {
      results.push({
        title: title || url,
        url,
        snippet: snippet || title
      })
    }
  }

  emitDiagnostics(safeQuery, onDiagnostics, {
    httpStatus: resp.status,
    parsedCount: results.length,
    detail: `parsed ${results.length} result(s) from DeepSeek Search API`
  })

  return results
}

/**
 * 调用 DeepSeek 官方网页抓取辅助接口 POST https://api.deepseek.com/v1/tools/fetch
 * 用于启用 DeepSeek 搜索引擎且本地抓取被拦截或为空时的 Markdown 正文提取兜底。
 */
export async function fetchWithDeepSeek(
  url: string,
  apiKey?: string
): Promise<{ title: string; content: string; markdown: string }> {
  const cleanKey = cleanApiKey(apiKey)
  if (!cleanKey) {
    throw new Error('DeepSeek Fetch API key is missing.')
  }

  const normalizedUrl = normalizeHttpUrl(url ?? '')
  if (!normalizedUrl) {
    throw new Error('url is required')
  }
  assertSafePublicHttpUrl(normalizedUrl)

  const resp = await fetch(DEEPSEEK_FETCH_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cleanKey}`
    },
    signal: createFetchSignal(DEEPSEEK_REQUEST_TIMEOUT_MS),
    body: JSON.stringify({ url: normalizedUrl })
  })

  if (!resp.ok) {
    const text = await resp.text()
    throw new Error(`DeepSeek fetch failed: ${resp.status} ${text}`)
  }

  const data = (await resp.json()) as DeepSeekFetchResponse
  const title = data.title?.trim() || ''
  const content = data.content?.trim() || ''
  const markdown =
    content && title && !content.startsWith(`# ${title}`) ? `# ${title}\n\n${content}` : content

  return { title, content, markdown }
}
