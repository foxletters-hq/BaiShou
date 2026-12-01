import { describe, it, expect, vi, afterEach } from 'vitest'
import * as exaMcpModule from '../exa-mcp-search'
import { WebSearchService, type SearchEngineType } from '../web-search.service'
import { WebSearchTool } from '../../web-search.tool'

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
        undefined
      )
    })
  })

  describe('search engine selection and legacy fallback', () => {
    it('keeps exa-mcp, tavily, exa, anysearch, and local browser engines without retired HTML crawler', () => {
      const tool = new WebSearchTool()
      const engineParam = tool.configurableParams.find((p) => p.key === 'web_search_engine')
      expect(engineParam?.defaultValue).toBe('exa-mcp')

      const optionValues = (engineParam?.enumOptions ?? []).map((o) => o.value)
      expect(optionValues).toEqual([
        'exa-mcp',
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
  })
})
