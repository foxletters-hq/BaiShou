import type { WebSearchConfig } from '../types/settings.types'

/** Defaults aligned with `DEFAULT_WEB_SEARCH_CONFIG` in settings. */
export const DEFAULT_WEB_SEARCH_ENGINE = 'exa-mcp'
export const WEB_SEARCH_MAX_RESULTS_LIMIT = 30

const SUPPORTED_WEB_SEARCH_ENGINES = new Set([
  'exa-mcp',
  'deepseek',
  'tavily',
  'exa',
  'anysearch',
  'local-bing',
  'local-google'
])

export interface DeepSeekProviderLike {
  id?: string
  type?: string
  apiKey?: string
  isEnabled?: boolean
}

/**
 * 解析 DeepSeek 官方搜索 API Key：
 * 1. 优先使用网络搜索设置里单独填写的 deepseekApiKey；
 * 2. 若留空，则自动回退复用「供应商管理 → DeepSeek」中已保存的非空 API Key
 *    （优先已启用的 DeepSeek 供应商，其次任意已填密钥的 DeepSeek 供应商）。
 */
export function resolveDeepSeekSearchApiKey(
  webSearchConfig?: Partial<WebSearchConfig> | null,
  providers?: ReadonlyArray<DeepSeekProviderLike> | null
): string {
  const explicit = (webSearchConfig?.deepseekApiKey || '').trim()
  if (explicit) return explicit
  if (!Array.isArray(providers) || providers.length === 0) return ''

  const isDeepSeekProvider = (provider: DeepSeekProviderLike): boolean =>
    provider.id === 'deepseek' || provider.type === 'deepseek'

  const enabledProvider = providers.find(
    (provider) =>
      isDeepSeekProvider(provider) &&
      provider.isEnabled !== false &&
      Boolean((provider.apiKey || '').trim())
  )
  if (enabledProvider?.apiKey) return enabledProvider.apiKey.trim()

  const fallbackProvider = providers.find(
    (provider) => isDeepSeekProvider(provider) && Boolean((provider.apiKey || '').trim())
  )
  return fallbackProvider?.apiKey?.trim() || ''
}

/**
 * 归一化联网搜索引擎标识：空值、已下架引擎（如历史存量配置中的旧引擎）或未知标识一律平滑回退至默认免密钥的 'exa-mcp'。
 */
export function normalizeWebSearchEngine(rawEngine?: string | null): string {
  const trimmed = typeof rawEngine === 'string' ? rawEngine.trim() : ''
  if (!trimmed || !SUPPORTED_WEB_SEARCH_ENGINES.has(trimmed)) {
    return DEFAULT_WEB_SEARCH_ENGINE
  }
  return trimmed
}

/**
 * 归一化持久化 WebSearchConfig 对象中的引擎字段，防止历史废弃引擎在设置页或运行时悬空。
 */
export function normalizeWebSearchConfig<T extends { webSearchEngine?: string }>(config: T): T {
  return {
    ...config,
    webSearchEngine: normalizeWebSearchEngine(config.webSearchEngine)
  }
}

export const DEFAULT_WEB_SEARCH_LIMITS = {
  plainSnippetLength: 1000,
  ragMaxChunks: 12,
  ragChunksPerSource: 4,
  maxResults: 10
} as const

export type WebSearchLimits = {
  plainSnippetLength: number
  ragMaxChunks: number
  ragChunksPerSource: number
  maxResults: number
}

function readNumber(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value
  if (typeof value === 'string') {
    const parsed = Number.parseInt(value, 10)
    if (Number.isFinite(parsed) && parsed > 0) return parsed
  }
  return fallback
}

/** Resolve web search length limits from ToolContext.userConfig (snake_case keys). */
export function resolveWebSearchLimits(userConfig?: Record<string, unknown>): WebSearchLimits {
  return {
    plainSnippetLength: readNumber(
      userConfig?.web_search_plain_snippet_length,
      DEFAULT_WEB_SEARCH_LIMITS.plainSnippetLength
    ),
    ragMaxChunks: readNumber(
      userConfig?.web_search_rag_max_chunks,
      DEFAULT_WEB_SEARCH_LIMITS.ragMaxChunks
    ),
    ragChunksPerSource: readNumber(
      userConfig?.web_search_rag_chunks_per_source,
      DEFAULT_WEB_SEARCH_LIMITS.ragChunksPerSource
    ),
    maxResults: readNumber(userConfig?.web_search_max_results, DEFAULT_WEB_SEARCH_LIMITS.maxResults)
  }
}

/** Map persisted WebSearchConfig (camelCase) to userConfig snake_case fields. */
export function webSearchConfigToUserConfig(
  webSearchConfig?: Partial<WebSearchConfig> | null,
  options?: { providers?: ReadonlyArray<DeepSeekProviderLike> | null }
): Record<string, unknown> {
  return {
    web_search_engine: normalizeWebSearchEngine(webSearchConfig?.webSearchEngine),
    web_search_max_results:
      webSearchConfig?.webSearchMaxResults ?? DEFAULT_WEB_SEARCH_LIMITS.maxResults,
    web_search_rag_enabled: webSearchConfig?.webSearchRagEnabled ?? true,
    tavily_api_key: webSearchConfig?.tavilyApiKey || '',
    exa_api_key: webSearchConfig?.exaApiKey || '',
    anysearch_api_key: webSearchConfig?.anysearchApiKey || '',
    deepseek_api_key: resolveDeepSeekSearchApiKey(webSearchConfig, options?.providers),
    web_search_rag_max_chunks:
      webSearchConfig?.webSearchRagMaxChunks ?? DEFAULT_WEB_SEARCH_LIMITS.ragMaxChunks,
    web_search_rag_chunks_per_source:
      webSearchConfig?.webSearchRagChunksPerSource ?? DEFAULT_WEB_SEARCH_LIMITS.ragChunksPerSource,
    web_search_plain_snippet_length:
      webSearchConfig?.webSearchPlainSnippetLength ?? DEFAULT_WEB_SEARCH_LIMITS.plainSnippetLength
  }
}
