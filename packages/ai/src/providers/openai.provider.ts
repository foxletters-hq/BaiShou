import { createOpenAI } from '@ai-sdk/openai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { LanguageModel, EmbeddingModel } from 'ai'
import {
  AiProviderModel,
  ProviderType,
  isChatModelForConnectionTest,
  isOpenAiStyleReasoningModel,
  mergeZhipuKnownEmbeddingModels,
  normalizeModelId,
  normalizeRemoteModelIds,
  resolveProviderBaseUrl,
  sanitizeSurrogatesDeep
} from '@baishou/shared'
import { IAIProvider } from './provider.interface'
import { getRotatedApiKey } from './provider.utils'
import {
  assertAsciiApiKey,
  createSanitizedFetch,
  sanitizeApiKeyForHttp,
  sanitizeRequestHeaders,
  sanitizeRequestInit
} from './fetch-header.util'
import { normalizeOpenAiEmbeddingResponse } from './embedding-response-fetch.util'
import { extractApiErrorMessage, formatModelNotAvailableMessage } from './provider-api-error.util'
import { probeProviderConnection, wrapConnectionTestError } from './provider-connection-test.util'
import {
  shouldUseOpenAiCompatibleChatSdk,
  shouldUseOpenAiResponsesLanguageModel
} from './reasoning'
import {
  applyOpenAiThinkingBodyInject,
  consumeOpenAiThinkingInjectFromHeaders
} from './reasoning/openai-thinking-inject'
import { sanitizeOpenAiChatMessages } from '../agent/message-sequence-sanitizer'

const DEEPSEEK_THINK_OPEN = '<' + 'redacted_thinking>'
const DEEPSEEK_THINK_CLOSE = '<' + '/redacted_thinking>'
const DEEPSEEK_THINK_ALT_OPEN = '<' + 'think>'
const DEEPSEEK_THINK_ALT_CLOSE = '<' + '/think>'
const JSON_SURROGATE_HINT_RE = /\\u[dD][89a-fA-F][0-9a-fA-F]{2}|[\uD800-\uDFFF]/

function stripThinkBlocksByTags(
  content: string,
  open: string,
  close: string
): { stripped: string; firstReasoning: string } | null {
  const firstOpen = content.indexOf(open)
  if (firstOpen === -1) return null
  const firstClose = content.indexOf(close, firstOpen + open.length)
  if (firstClose === -1) return null

  const firstReasoning = content.slice(firstOpen + open.length, firstClose).trim()
  let out = ''
  let cursor = 0
  let openIdx = firstOpen
  let closeIdx = firstClose
  while (openIdx !== -1 && closeIdx !== -1) {
    out += content.slice(cursor, openIdx)
    cursor = closeIdx + close.length
    while (cursor < content.length) {
      const ch = content.charCodeAt(cursor)
      if (ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 12 || ch === 11 || ch === 160) {
        cursor += 1
      } else {
        break
      }
    }
    openIdx = content.indexOf(open, cursor)
    closeIdx = openIdx !== -1 ? content.indexOf(close, openIdx + open.length) : -1
  }
  out += content.slice(cursor)
  return { stripped: out.trim(), firstReasoning }
}

/** 将 assistant 正文中的思考块提取为 reasoning_content，并从 content 中移除；返回是否实际改动了字段 */
export function applyDeepSeekReasoningFields(msg: {
  role?: string
  content?: unknown
  reasoning_content?: string
  tool_calls?: unknown[]
}): boolean {
  if (msg.role !== 'assistant') {
    return false
  }

  let changed = false
  if (typeof msg.content === 'string' && msg.content.includes('<')) {
    const result =
      stripThinkBlocksByTags(msg.content, DEEPSEEK_THINK_OPEN, DEEPSEEK_THINK_CLOSE) ??
      stripThinkBlocksByTags(msg.content, DEEPSEEK_THINK_ALT_OPEN, DEEPSEEK_THINK_ALT_CLOSE)
    if (result) {
      if (msg.content !== result.stripped) {
        msg.content = result.stripped
        changed = true
      }
      if (result.firstReasoning && msg.reasoning_content == null) {
        msg.reasoning_content = result.firstReasoning
        changed = true
      }
    }
  }

  // DeepSeek：所有 assistant 消息都需回传 reasoning_content（可为空）
  if (msg.reasoning_content == null) {
    msg.reasoning_content = ''
    changed = true
  }

  if (msg.content === null || msg.content === undefined) {
    msg.content = ''
    changed = true
  }

  return changed
}

/**
 * Chat Completions 降级兜底：本函数仅在 `/v1/chat/completions` 请求上调用。
 * 若带 tools 且为 OpenAI 系推理模型，强制 reasoning_effort=none。
 */
export function applyChatCompletionsReasoningEffortForTools(body: {
  model?: unknown
  tools?: unknown
  reasoning_effort?: unknown
}): boolean {
  if (!Array.isArray(body.tools) || body.tools.length === 0) return false
  if (typeof body.model !== 'string' || !isOpenAiStyleReasoningModel(body.model)) return false
  if (body.reasoning_effort === 'none') return false
  body.reasoning_effort = 'none'
  return true
}

function isMiniMaxRequest(
  options: { baseURL?: string; providerType?: string },
  model?: unknown
): boolean {
  if (options.providerType?.toLowerCase() === 'minimax') return true
  if (options.baseURL?.toLowerCase().includes('minimax')) return true
  if (typeof model === 'string' && /minimax/i.test(model)) return true
  return false
}

/**
 * DeepSeek thinking 请求拦截 + Chat 路径 tools 降级 + MiniMax reasoning_split 注入。
 */
function createOpenAICompatFetchInterceptor(
  options: { baseURL?: string; providerType?: string },
  fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis)
) {
  const baseURL = options.baseURL
  const isDeepSeek = baseURL?.includes('deepseek')

  return async (url: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const { inject: headerInject, headers: strippedHeaders } =
      consumeOpenAiThinkingInjectFromHeaders(init?.headers)
    const safeInit = sanitizeRequestInit(init ? { ...init, headers: strippedHeaders } : init)

    const urlStr = typeof url === 'string' ? url : url.toString()
    if (
      urlStr.includes('/chat/completions') &&
      safeInit?.body &&
      typeof safeInit.body === 'string'
    ) {
      try {
        const rawBodyStr = safeInit.body
        const parsed = JSON.parse(rawBodyStr) as Record<string, unknown>
        // 严格 JSON 解析器（如 DeepSeek 的 serde_json）不接受孤立 UTF-16 代理项，
        // 仅在原始序列化文本确实包含代理项码元或 \uD800-\uDFFF 转义时遍历清理，零冗余深扫。
        const body = JSON_SURROGATE_HINT_RE.test(rawBodyStr)
          ? sanitizeSurrogatesDeep(parsed)
          : parsed
        let mutated = body !== parsed

        if (applyChatCompletionsReasoningEffortForTools(body)) {
          mutated = true
        }

        if (applyOpenAiThinkingBodyInject(body, headerInject)) {
          mutated = true
        }

        // MiniMax 官方 Chat Completions 协议：未显式传参时默认开启 reasoning_split，
        // 将思考过程分流至 delta.reasoning_content（对齐参考实现）
        if (isMiniMaxRequest(options, body.model) && body.reasoning_split === undefined) {
          body.reasoning_split = true
          mutated = true
        }

        if (body.messages && Array.isArray(body.messages)) {
          const sanitizedResult = sanitizeOpenAiChatMessages(body.messages)
          if (sanitizedResult.mutated) {
            body.messages = sanitizedResult.messages
            mutated = true
          }
        }

        if (isDeepSeek && body.messages && Array.isArray(body.messages)) {
          for (const msg of body.messages) {
            if (applyDeepSeekReasoningFields(msg)) {
              mutated = true
            }
          }
        }

        if (mutated) {
          safeInit.body = JSON.stringify(body)
        }
      } catch {
        // 解析失败则不干预
      }
    }

    const response = await fetchImpl(url, safeInit)
    return normalizeOpenAiEmbeddingResponse(url, response)
  }
}

function extractModelIdsFromResponse(data: any): string[] {
  if (!data || typeof data !== 'object') return []
  // OpenAI 兼容格式：{ data: [{ id: "..." }] }
  if (Array.isArray(data.data)) {
    return data.data.map((m: any) => (m?.id || m?.name || m?.model) as string).filter(Boolean)
  }
  // Ollama 原生格式：{ models: [{ name: "...", model: "..." }] }
  if (Array.isArray(data.models)) {
    return data.models.map((m: any) => (m?.name || m?.model || m?.id) as string).filter(Boolean)
  }
  return []
}

/**
 * 通用的兼容 OpenAI 标准 API 格式的 Provider
 */
export class OpenAIAdaptedProvider implements IAIProvider {
  public config: AiProviderModel
  constructor(config: AiProviderModel) {
    this.config = config
  }

  private resolvedBaseUrl(): string {
    return resolveProviderBaseUrl(this.config.id, this.config.type, this.config.baseUrl)
  }

  private _getFetch() {
    const baseURL = this.resolvedBaseUrl() || undefined
    const sanitizedFetch = createSanitizedFetch()
    return createOpenAICompatFetchInterceptor(
      { baseURL, providerType: this.config.type },
      sanitizedFetch
    )
  }

  private _isKeylessLocalProvider(): boolean {
    const pType = this.config.type?.toLowerCase() ?? ''
    const pId = this.config.id?.toLowerCase() ?? ''
    return pType === 'ollama' || pType === 'lmstudio' || pId === 'ollama' || pId === 'lmstudio'
  }

  private _getOfficialSdk() {
    const rotatedKey = sanitizeApiKeyForHttp(getRotatedApiKey(this.config) || this.config.apiKey)
    const baseURL = this.resolvedBaseUrl() || undefined
    return createOpenAI({
      apiKey: rotatedKey || (this._isKeylessLocalProvider() ? 'local-keyless' : ''),
      baseURL,
      fetch: this._getFetch()
    })
  }

  private _getCompatibleSdk() {
    const rotatedKey = sanitizeApiKeyForHttp(getRotatedApiKey(this.config) || this.config.apiKey)
    const baseURL = this.resolvedBaseUrl() || 'https://api.openai.com/v1'
    return createOpenAICompatible({
      name: 'openaiCompatible',
      apiKey: rotatedKey || undefined,
      baseURL,
      includeUsage: true,
      fetch: this._getFetch()
    })
  }

  getLanguageModel(modelId?: string): LanguageModel {
    const rawModel = modelId || this.config.defaultDialogueModel || 'gpt-4o'
    const targetModel = normalizeModelId(rawModel)
    const ctx = {
      modelId: targetModel,
      providerType: this.config.type,
      baseUrl: this.resolvedBaseUrl()
    }
    const isResponsesProvider = this.config.type?.toLowerCase() === ProviderType.OpenAIResponses
    // 显式指定 openai-responses 或官方 OpenAI 推理模型走 Responses；其余兼容网关 Chat 走 openai-compatible
    if (isResponsesProvider || shouldUseOpenAiResponsesLanguageModel(ctx)) {
      return this._getOfficialSdk().responses(targetModel) as unknown as LanguageModel
    }
    if (shouldUseOpenAiCompatibleChatSdk(ctx)) {
      return this._getCompatibleSdk().chatModel(targetModel) as unknown as LanguageModel
    }
    return this._getOfficialSdk().chat(targetModel) as unknown as LanguageModel
  }

  getEmbeddingModel(modelId?: string): EmbeddingModel {
    const rawModel = modelId || 'text-embedding-3-small'
    const targetModel = normalizeModelId(rawModel)
    if (
      shouldUseOpenAiCompatibleChatSdk({
        providerType: this.config.type,
        baseUrl: this.resolvedBaseUrl()
      })
    ) {
      return this._getCompatibleSdk().textEmbeddingModel(targetModel) as unknown as EmbeddingModel
    }
    return this._getOfficialSdk().textEmbeddingModel(targetModel) as unknown as EmbeddingModel
  }

  async fetchAvailableModels(): Promise<string[]> {
    const apiKey = sanitizeApiKeyForHttp(getRotatedApiKey(this.config) || this.config.apiKey)
    if (!apiKey && !this._isKeylessLocalProvider()) {
      return []
    }

    const base = this.resolvedBaseUrl()
    const endpoint = base ? base.replace(/\/$/, '') + '/models' : 'https://api.openai.com/v1/models'
    const headers = sanitizeRequestHeaders(apiKey ? { Authorization: `Bearer ${apiKey}` } : {})
    const sanitizedFetch = createSanitizedFetch()

    try {
      let response: Response | null = null
      let primaryError: Error | null = null

      try {
        const res = await sanitizedFetch(endpoint, apiKey ? { headers } : { headers })
        if (res.ok) {
          response = res
        } else {
          primaryError = new Error(`Failed to fetch models: ${res.status} ${res.statusText}`)
        }
      } catch (e: any) {
        primaryError = e instanceof Error ? e : new Error(String(e))
      }

      // 针对 Ollama：若标准 /v1/models 响应 404 或网络失败，尝试请求 Ollama 原生 /api/tags 接口
      if (
        (this.config.type?.toLowerCase() === 'ollama' ||
          this.config.id?.toLowerCase() === 'ollama') &&
        (!response || !response.ok)
      ) {
        try {
          const host = base.replace(/\/v1\/?$/i, '').replace(/\/+$/, '')
          const nativeEndpoint = `${host}/api/tags`
          if (nativeEndpoint !== endpoint) {
            const nativeRes = await sanitizedFetch(nativeEndpoint, { headers })
            if (nativeRes.ok) {
              response = nativeRes
              primaryError = null
            }
          }
        } catch {
          // 保留原 primaryError
        }
      }

      if (!response || !response.ok) {
        throw primaryError || new Error('Failed to fetch models')
      }

      const data = await response.json()
      let remoteIds = extractModelIdsFromResponse(data)
      if (remoteIds.length > 0) {
        remoteIds = normalizeRemoteModelIds(remoteIds)
        if (this.config.type.toLowerCase() === 'zhipu') {
          return mergeZhipuKnownEmbeddingModels(remoteIds)
        }
        return remoteIds
      }
      throw new Error(`Invalid response format from API. Expected data or models array.`)
    } catch (e: any) {
      console.error(`Fetch models error for ${this.config.name}:`, e)
      throw new Error(e.message || 'Unknown network error')
    }
  }

  private filterChatModels(modelIds: string[]): string[] {
    return modelIds.filter((id) => isChatModelForConnectionTest(id))
  }

  private async resolveTestModelId(testModelId?: string): Promise<string> {
    const selected = normalizeModelId(testModelId?.trim() || '')
    if (!selected) {
      throw new Error('No chat model selected for connection test.')
    }

    if (!isChatModelForConnectionTest(selected)) {
      throw new Error(
        `Model "${selected}" is not a chat model (embedding/rerank/TTS cannot be used for connection test). Pick a dialogue model in the test dialog.`
      )
    }

    let liveChatModels: string[] = []
    try {
      liveChatModels = this.filterChatModels(await this.fetchAvailableModels())
    } catch (e) {
      console.warn(`[OpenAIAdaptedProvider] Could not list models for ${this.config.id}:`, e)
    }

    if (liveChatModels.length > 0 && !liveChatModels.includes(selected)) {
      throw new Error(formatModelNotAvailableMessage(this.config.name, selected, liveChatModels))
    }

    return selected
  }

  async testConnection(testModelId?: string): Promise<void> {
    assertAsciiApiKey(getRotatedApiKey(this.config) || this.config.apiKey)

    const modelToTest = await this.resolveTestModelId(testModelId)

    try {
      await probeProviderConnection({
        model: this.getLanguageModel(modelToTest),
        modelId: modelToTest,
        providerType: this.config.type,
        baseUrl: this.resolvedBaseUrl()
      })
    } catch (e: unknown) {
      const detail = extractApiErrorMessage(e)
      const isModelError = /model does not exist|model not found|invalid model/i.test(detail)
      if (isModelError) {
        let suggestions: string[] = []
        try {
          suggestions = this.filterChatModels(await this.fetchAvailableModels())
        } catch {
          // ignore
        }
        throw new Error(
          formatModelNotAvailableMessage(this.config.name, modelToTest, suggestions) +
            (detail ? ` (${detail})` : '')
        )
      }
      throw wrapConnectionTestError(this.config.name, e)
    }
  }
}

// re-export for tests that referenced isOpenAiStyleReasoningModel via this module historically
export { isOpenAiStyleReasoningModel }
