import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildDeepSeekResultSnippet,
  clampDeepSeekCount,
  fetchWithDeepSeek,
  searchDeepSeek,
  truncateDeepSeekQuery
} from '../deepseek-search'
import { UrlReadTool } from '../../url-read.tool'
import { EMPTY_WEB_PAGE_MESSAGE, UNAVAILABLE_WEB_PAGE_MESSAGE } from '../web-content.util'
import type { SearchDiagnostics } from '../web-search.types'

describe('deepseek-search', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('truncates query to at most 128 unicode code points and clamps count to 1..50', () => {
    const longQuery = '中'.repeat(150)
    expect(Array.from(truncateDeepSeekQuery(longQuery))).toHaveLength(128)
    expect(truncateDeepSeekQuery('   ')).toBe('')

    expect(clampDeepSeekCount(0)).toBe(1)
    expect(clampDeepSeekCount(-5)).toBe(1)
    expect(clampDeepSeekCount(80)).toBe(50)
    expect(clampDeepSeekCount(12.8)).toBe(12)
  })

  it('builds rich snippets prioritizing summary, snippet, content and metadata', () => {
    expect(
      buildDeepSeekResultSnippet({
        title: 'Title',
        summary: 'Concise AI summary.',
        snippet: 'Raw search excerpt.',
        site_name: 'Example Daily',
        date: '2026-12-01'
      })
    ).toBe('[Example Daily · 2026-12-01] Concise AI summary.\nRaw search excerpt.')

    expect(
      buildDeepSeekResultSnippet({
        title: 'Title',
        summary: 'Same summary text',
        snippet: 'Same summary text'
      })
    ).toBe('Same summary text')

    expect(
      buildDeepSeekResultSnippet({
        title: 'Title',
        content: 'Full fallback content'
      })
    ).toBe('Full fallback content')
  })

  it('calls POST https://api.deepseek.com/v1/tools/search and parses results with diagnostics', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        results: [
          {
            title: 'DeepSeek Search Result',
            url: 'https://example.com/ds-news',
            snippet: 'Latest official details',
            summary: 'High quality summary',
            site_name: 'Example News',
            date: '2026-12-01'
          },
          {
            title: 'Content Only Item',
            url: 'https://example.com/ds-doc',
            snippet: '',
            content: 'Detailed markdown body'
          }
        ]
      })
    } as unknown as Response)

    const diagnostics: SearchDiagnostics[] = []
    const overlongQuery = 'A'.repeat(140)
    const results = await searchDeepSeek(
      overlongQuery,
      60,
      ' sk-deepseek-test-key ',
      (diag) => diagnostics.push(diag),
      { needContent: false }
    )

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [endpoint, init] = fetchMock.mock.calls[0]!
    expect(endpoint).toBe('https://api.deepseek.com/v1/tools/search')
    expect(init?.method).toBe('POST')
    expect((init?.headers as Record<string, string>)['Authorization']).toBe(
      'Bearer sk-deepseek-test-key'
    )
    const parsedBody = JSON.parse(String(init?.body)) as {
      query: string
      count: number
      need_content: boolean
    }
    expect(parsedBody.query).toHaveLength(128)
    expect(parsedBody.count).toBe(50)
    expect(parsedBody.need_content).toBe(false)

    expect(results).toHaveLength(2)
    expect(results[0]).toEqual({
      title: 'DeepSeek Search Result',
      url: 'https://example.com/ds-news',
      snippet: '[Example News · 2026-12-01] High quality summary\nLatest official details'
    })
    expect(results[1]).toEqual({
      title: 'Content Only Item',
      url: 'https://example.com/ds-doc',
      snippet: 'Detailed markdown body'
    })
    expect(diagnostics).toEqual([
      expect.objectContaining({
        engine: 'deepseek',
        httpStatus: 200,
        parsedCount: 2
      })
    ])
  })

  it('throws clear error when DeepSeek API key is missing or API returns HTTP error', async () => {
    await expect(searchDeepSeek('test query', 5, '')).rejects.toThrow(/DeepSeek Search API key/i)

    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: false,
      status: 401,
      text: async () => 'Unauthorized'
    } as unknown as Response)

    await expect(searchDeepSeek('test query', 5, 'sk-invalid')).rejects.toThrow(
      /DeepSeek search failed: 401/
    )
  })

  it('fetches markdown via POST https://api.deepseek.com/v1/tools/fetch and blocks private SSRF URLs', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        title: 'Blocked Site Article',
        content: 'Clean extracted markdown content.'
      })
    } as unknown as Response)

    const fetched = await fetchWithDeepSeek('https://example.com/article', 'sk-ds-key')
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.deepseek.com/v1/tools/fetch',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ url: 'https://example.com/article' })
      })
    )
    expect(fetched.markdown).toBe('# Blocked Site Article\n\nClean extracted markdown content.')

    await expect(fetchWithDeepSeek('http://127.0.0.1/internal', 'sk-ds-key')).rejects.toThrow(
      /private|local/i
    )
  })

  it('falls back to DeepSeek Fetch API in UrlReadTool when primary fetch fails or returns empty', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        title: 'Protected Page',
        content: 'Recovered content from DeepSeek Fetch API.'
      })
    } as unknown as Response)

    const tool = new UrlReadTool()

    // 场景 1：本地抓取器被目标站拦截返回不可用占位文本
    const out1 = await tool.execute({ url: 'https://example.com/protected' }, {
      webSearchResultFetcher: async () => UNAVAILABLE_WEB_PAGE_MESSAGE,
      userConfig: {
        web_search_engine: 'deepseek',
        deepseek_api_key: 'sk-ds-reuse-key',
        web_search_rag_enabled: false
      }
    } as never)
    expect(out1).toContain('# Protected Page')
    expect(out1).toContain('Recovered content from DeepSeek Fetch API.')
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // 场景 2：本地抓取器抛出异常
    const out2 = await tool.execute({ url: 'https://example.com/blocked' }, {
      webSearchResultFetcher: async () => {
        throw new Error('403 Forbidden')
      },
      userConfig: {
        web_search_engine: 'deepseek',
        deepseek_api_key: 'sk-ds-reuse-key',
        web_search_rag_enabled: false
      }
    } as never)
    expect(out2).toContain('Recovered content from DeepSeek Fetch API.')
    expect(fetchMock).toHaveBeenCalledTimes(2)

    // 场景 3：非 deepseek 引擎不触发 DeepSeek Fetch 兜底
    const out3 = await tool.execute({ url: 'https://example.com/empty' }, {
      webSearchResultFetcher: async () => EMPTY_WEB_PAGE_MESSAGE,
      userConfig: {
        web_search_engine: 'exa-mcp',
        deepseek_api_key: 'sk-ds-reuse-key',
        web_search_rag_enabled: false
      }
    } as never)
    expect(out3).toBe(EMPTY_WEB_PAGE_MESSAGE)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
