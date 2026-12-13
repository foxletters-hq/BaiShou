import { describe, it, expect, vi, afterEach } from 'vitest'
import * as deepseekSearchModule from '../deepseek-search'
import * as exaMcpModule from '../exa-mcp-search'
import {
  WebSearchService,
  type SearchDiagnostics,
  type SearchEngineType
} from '../web-search.service'
import { WebSearchTool } from '../../web-search.tool'

const SAMPLE_BING_HTML = `
  <html>
    <body>
      <ol id="b_results">
        <li class="b_algo">
          <h2><a href="https://example.com/domestic-news">国内直连头条新闻</a></h2>
          <div class="b_caption"><p>免代理通过 Bing 国内版获取的摘要内容。</p></div>
        </li>
      </ol>
    </body>
  </html>
`

describe('WebSearchService', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('multiSearch', () => {
    it('caps merged multi-query results at totalMaxResults', async () => {
      const searchSpy = vi.spyOn(WebSearchService, 'search').mockImplementation(async (query) => [
        { title: `${query}-a`, url: `https://example.com/${query}-a`, snippet: 'a' },
        { title: `${query}-b`, url: `https://example.com/${query}-b`, snippet: 'b' }
      ])

      const results = await WebSearchService.multiSearch({
        queries: ['one', 'two'],
        engine: 'exa-mcp',
        maxResultsPerQuery: 2,
        totalMaxResults: 3
      })

      expect(searchSpy).toHaveBeenCalledTimes(2)
      expect(results).toHaveLength(3)
    })

    it('uses the same limit for single-query searches', async () => {
      const searchSpy = vi.spyOn(WebSearchService, 'search').mockResolvedValue([
        { title: 'a', url: 'https://example.com/a', snippet: 'a' },
        { title: 'b', url: 'https://example.com/b', snippet: 'b' },
        { title: 'c', url: 'https://example.com/c', snippet: 'c' }
      ])

      await WebSearchService.multiSearch({
        queries: ['hello'],
        engine: 'exa-mcp',
        maxResultsPerQuery: 2,
        totalMaxResults: 2
      })

      expect(searchSpy).toHaveBeenCalledWith(
        'hello',
        'exa-mcp',
        2,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined
      )
    })
  })

  describe('search engine selection and legacy fallback', () => {
    it('exposes exa-mcp, deepseek, local browser, tavily, exa, and anysearch engines', () => {
      const tool = new WebSearchTool()
      const engineParam = tool.configurableParams.find((p) => p.key === 'web_search_engine')
      expect(engineParam?.defaultValue).toBe('exa-mcp')

      const optionValues = (engineParam?.enumOptions ?? []).map((o) => o.value)
      expect(optionValues).toEqual([
        'exa-mcp',
        'deepseek',
        'local-bing',
        'local-google',
        'tavily',
        'exa',
        'anysearch'
      ])
    })

    it('smoothly falls back retired legacy engine config to exa-mcp at runtime', async () => {
      const exaMcpSpy = vi.spyOn(exaMcpModule, 'searchExaMcp').mockResolvedValue([
        {
          title: 'Exa MCP Result',
          url: 'https://example.com/exa-mcp',
          snippet: 'Clean semantic snippet'
        }
      ])

      const retiredLegacyEngine = ['duck', 'duck', 'go'].join('') as unknown as SearchEngineType
      const directResults = await WebSearchService.search('privacy guide', retiredLegacyEngine, 5)
      expect(exaMcpSpy).toHaveBeenCalledWith('privacy guide', 5, undefined, undefined)
      expect(directResults).toHaveLength(1)
      expect(directResults[0]?.title).toBe('Exa MCP Result')

      exaMcpSpy.mockClear()
      const tool = new WebSearchTool()
      const output = await tool.execute({ queries: ['local first architecture'] }, {
        userConfig: {
          web_search_engine: retiredLegacyEngine,
          web_search_rag_enabled: false
        }
      } as never)
      expect(exaMcpSpy).toHaveBeenCalledTimes(1)
      expect(output).toContain('via Exa MCP')
      expect(output).toContain('https://example.com/exa-mcp')
    })

    it('does NOT silently fall back from exa-mcp to local-bing and throws clear guidance when exa-mcp times out or fails', async () => {
      vi.spyOn(exaMcpModule, 'searchExaMcp').mockRejectedValue(
        new Error('The operation was aborted due to timeout')
      )

      const fetchSearchPage = vi.fn(async () => SAMPLE_BING_HTML)
      const webSearchResultFetcher = vi.fn(async () => '网页正文内容')
      const diagnostics: SearchDiagnostics[] = []

      await expect(
        WebSearchService.search(
          '今日科技新闻',
          'exa-mcp',
          5,
          undefined,
          undefined,
          undefined,
          webSearchResultFetcher,
          fetchSearchPage,
          500,
          (diag) => diagnostics.push(diag)
        )
      ).rejects.toThrow(exaMcpModule.EXA_MCP_UNAVAILABLE_GUIDANCE)

      expect(fetchSearchPage).not.toHaveBeenCalled()
      expect(webSearchResultFetcher).not.toHaveBeenCalled()
      expect(diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            engine: 'exa-mcp',
            detail: 'exa-mcp unavailable'
          })
        ])
      )
      expect(diagnostics.some((d) => d.engine === 'local-bing')).toBe(false)
    })

    it('returns clear Exa MCP guidance in WebSearchTool without falling back to local-bing or other engines', async () => {
      vi.spyOn(exaMcpModule, 'searchExaMcp').mockRejectedValue(new Error('fetch failed'))
      const dsSpy = vi.spyOn(deepseekSearchModule, 'searchDeepSeek')
      const fetchSpy = vi.spyOn(globalThis, 'fetch')

      const tool = new WebSearchTool()
      const output = await tool.execute({ queries: ['天气预报'] }, {
        userConfig: {
          web_search_engine: 'exa-mcp',
          deepseek_api_key: 'sk-deepseek-reused-key',
          web_search_rag_enabled: false
        }
      } as never)

      expect(fetchSpy).not.toHaveBeenCalled()
      expect(dsSpy).not.toHaveBeenCalled()
      expect(output).toContain('Web search failed:')
      expect(output).toContain(exaMcpModule.EXA_MCP_UNAVAILABLE_GUIDANCE)
      expect(output).toContain('设置 → 网络搜索')
      expect(output).not.toContain('via Bing Local')
    })

    it('still supports explicit local-bing engine via cn.bing.com parsing', async () => {
      const fetchSearchPage = vi.fn(async (url: string) => {
        expect(url).toContain('https://cn.bing.com/search?q=')
        return SAMPLE_BING_HTML
      })
      const webSearchResultFetcher = vi.fn(async () => '网页正文内容：今日国内科技新闻摘要。')

      const results = await WebSearchService.search(
        '今日科技新闻',
        'local-bing',
        5,
        undefined,
        undefined,
        undefined,
        webSearchResultFetcher,
        fetchSearchPage,
        500
      )

      expect(fetchSearchPage).toHaveBeenCalledTimes(1)
      expect(results).toHaveLength(1)
      expect(results[0]?.title).toBe('国内直连头条新闻')
      expect(results[0]?.url).toBe('https://example.com/domestic-news')
      expect(results[0]?.snippet).toContain('今日国内科技新闻摘要')
    })

    it('routes deepseek engine through searchDeepSeek and formats engine name in WebSearchTool', async () => {
      const dsSpy = vi.spyOn(deepseekSearchModule, 'searchDeepSeek').mockResolvedValue([
        {
          title: 'DeepSeek Official Doc',
          url: 'https://example.com/deepseek-api',
          snippet: '[DeepSeek · 2026-12-01] Official search endpoint summary'
        }
      ])

      const tool = new WebSearchTool()
      const output = await tool.execute({ queries: ['DeepSeek search api'] }, {
        userConfig: {
          web_search_engine: 'deepseek',
          deepseek_api_key: 'sk-deepseek-reused-key',
          web_search_rag_enabled: false
        }
      } as never)

      expect(dsSpy).toHaveBeenCalledWith(
        'DeepSeek search api',
        10,
        'sk-deepseek-reused-key',
        expect.any(Function),
        { maxSnippetLength: 1000 }
      )
      expect(output).toContain('via DeepSeek Search API')
      expect(output).toContain('https://example.com/deepseek-api')
    })
  })
})
