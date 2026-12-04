import { describe, expect, it } from 'vitest'
import {
  DEFAULT_WEB_SEARCH_ENGINE,
  DEFAULT_WEB_SEARCH_LIMITS,
  normalizeWebSearchConfig,
  normalizeWebSearchEngine,
  resolveDeepSeekSearchApiKey,
  resolveWebSearchLimits,
  webSearchConfigToUserConfig
} from '../web-search-config.util'

describe('web-search-config.util', () => {
  it('maps stored camelCase config to snake_case userConfig', () => {
    const userConfig = webSearchConfigToUserConfig({
      webSearchEngine: 'local-bing',
      webSearchMaxResults: 8,
      webSearchRagEnabled: false,
      tavilyApiKey: 'tvly-test',
      exaApiKey: 'exa-test',
      anysearchApiKey: 'as-test',
      deepseekApiKey: 'sk-deepseek-search-explicit',
      webSearchRagMaxChunks: 10,
      webSearchRagChunksPerSource: 3,
      webSearchPlainSnippetLength: 4500
    })

    expect(userConfig).toEqual({
      web_search_engine: 'local-bing',
      web_search_max_results: 8,
      web_search_rag_enabled: false,
      tavily_api_key: 'tvly-test',
      exa_api_key: 'exa-test',
      anysearch_api_key: 'as-test',
      deepseek_api_key: 'sk-deepseek-search-explicit',
      web_search_rag_max_chunks: 10,
      web_search_rag_chunks_per_source: 3,
      web_search_plain_snippet_length: 4500
    })
  })

  it('falls back to defaults when stored config is missing', () => {
    expect(DEFAULT_WEB_SEARCH_LIMITS.maxResults).toBe(10)
    expect(DEFAULT_WEB_SEARCH_LIMITS.plainSnippetLength).toBe(1000)
    expect(resolveWebSearchLimits(webSearchConfigToUserConfig(null))).toEqual({
      plainSnippetLength: 1000,
      ragMaxChunks: DEFAULT_WEB_SEARCH_LIMITS.ragMaxChunks,
      ragChunksPerSource: DEFAULT_WEB_SEARCH_LIMITS.ragChunksPerSource,
      maxResults: 10
    })
  })

  it('resolves limits from userConfig for Agent tools', () => {
    const limits = resolveWebSearchLimits(
      webSearchConfigToUserConfig({
        webSearchPlainSnippetLength: 6200,
        webSearchMaxResults: 6,
        webSearchRagMaxChunks: 15,
        webSearchRagChunksPerSource: 5
      })
    )

    expect(limits).toEqual({
      plainSnippetLength: 6200,
      ragMaxChunks: 15,
      ragChunksPerSource: 5,
      maxResults: 6
    })
  })

  it('smoothly normalizes retired or unknown search engines back to exa-mcp', () => {
    const retiredId = ['duck', 'duck', 'go'].join('')
    expect(DEFAULT_WEB_SEARCH_ENGINE).toBe('exa-mcp')
    expect(normalizeWebSearchEngine(retiredId)).toBe('exa-mcp')
    expect(normalizeWebSearchEngine('')).toBe('exa-mcp')
    expect(normalizeWebSearchEngine(undefined)).toBe('exa-mcp')
    expect(normalizeWebSearchEngine('unknown-engine')).toBe('exa-mcp')
    expect(normalizeWebSearchEngine('deepseek')).toBe('deepseek')
    expect(normalizeWebSearchEngine('tavily')).toBe('tavily')
    expect(normalizeWebSearchEngine('exa')).toBe('exa')
    expect(normalizeWebSearchEngine('anysearch')).toBe('anysearch')

    expect(webSearchConfigToUserConfig({ webSearchEngine: retiredId }).web_search_engine).toBe(
      'exa-mcp'
    )
    expect(normalizeWebSearchConfig({ webSearchEngine: retiredId, tavilyApiKey: '' })).toEqual({
      webSearchEngine: 'exa-mcp',
      tavilyApiKey: ''
    })
  })

  it('reuses DeepSeek provider API key when dedicated web search key is left blank', () => {
    const providers = [
      { id: 'openai', type: 'openai', apiKey: 'sk-openai-dummy', isEnabled: true },
      { id: 'deepseek-old', type: 'deepseek', apiKey: 'sk-ds-disabled', isEnabled: false },
      { id: 'deepseek', type: 'deepseek', apiKey: '  sk-ds-provider-active  ', isEnabled: true }
    ]

    expect(resolveDeepSeekSearchApiKey({ deepseekApiKey: '' }, providers)).toBe(
      'sk-ds-provider-active'
    )
    expect(
      webSearchConfigToUserConfig(
        { webSearchEngine: 'deepseek', deepseekApiKey: '   ' },
        { providers }
      ).deepseek_api_key
    ).toBe('sk-ds-provider-active')

    // 单独配置的搜索 Key 优先级高于供应商管理里的 Key
    expect(
      resolveDeepSeekSearchApiKey({ deepseekApiKey: ' sk-ds-search-override ' }, providers)
    ).toBe('sk-ds-search-override')

    // 若仅存在已禁用的 DeepSeek 供应商，也作为次选回退复用
    expect(
      resolveDeepSeekSearchApiKey({ deepseekApiKey: '' }, [
        { id: 'deepseek', type: 'deepseek', apiKey: 'sk-ds-disabled', isEnabled: false }
      ])
    ).toBe('sk-ds-disabled')

    // 未配置任何 DeepSeek Key 时返回空字符串
    expect(
      resolveDeepSeekSearchApiKey({ deepseekApiKey: '' }, [
        { id: 'openai', type: 'openai', apiKey: 'sk-openai-dummy', isEnabled: true }
      ])
    ).toBe('')
  })
})
