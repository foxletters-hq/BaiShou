/**
 * Default OpenAI-compatible base URLs for built-in providers (id === type for system providers).
 */
export const PROVIDER_DEFAULT_BASE_URLS: Record<string, string> = {
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  anthropic: 'https://api.anthropic.com',
  openai: 'https://api.openai.com/v1',
  'openai-responses': 'https://api.openai.com/v1',
  'openai-chat': 'https://api.openai.com/v1',
  grok: 'https://api.x.ai/v1',
  deepseek: 'https://api.deepseek.com',
  siliconflow: 'https://api.siliconflow.cn/v1',
  kimi: 'https://api.moonshot.cn/v1',
  xiaomimimo: 'https://api.xiaomimimo.com/v1',
  minimax: 'https://api.minimaxi.com/v1',
  zhipu: 'https://open.bigmodel.cn/api/paas/v4',
  dashscope: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  doubao: 'https://ark.cn-beijing.volces.com/api/v3',
  lmstudio: 'http://localhost:1234/v1',
  ollama: 'http://localhost:11434/v1',
  openrouter: 'https://openrouter.ai/api/v1',
  mistral: 'https://api.mistral.ai/v1',
  stepfun: 'https://api.stepfun.com/v1',
  hunyuan: 'https://api.hunyuan.cloud.tencent.com/v1',
  vertexai: 'https://aiplatform.googleapis.com/v1',
  vercel: 'https://ai-gateway.vercel.sh/v1/ai',
  opencodego: 'https://opencode.ai/zen/go/v1',
  custom: 'https://api.openai.com/v1'
}

/**
 * 针对需要固定 API 命名空间的供应商（如 Ollama / LM Studio 等本地兼容服务）
 * 在用户仅填写了 host:port 根地址时自动规范化补齐 /v1。
 */
export function normalizeProviderBaseUrl(
  providerId: string,
  providerType?: string,
  rawUrl?: string | null
): string {
  let url = (rawUrl ?? '').trim()
  if (!url) return ''

  url = url.replace(/\/+$/, '')

  const type = (providerType || providerId || '').trim().toLowerCase()
  if (type === 'ollama' || type === 'lmstudio') {
    try {
      const candidate = /^https?:\/\//i.test(url) ? url : `http://${url}`
      const parsed = new URL(candidate)
      if (parsed.pathname === '/' || parsed.pathname === '') {
        parsed.pathname = '/v1'
        return parsed.toString().replace(/\/+$/, '')
      }
    } catch {
      if (!url.endsWith('/v1')) {
        return `${url}/v1`
      }
    }
  }

  return url
}

export function resolveProviderBaseUrl(
  providerId: string,
  providerType?: string,
  baseUrl?: string | null
): string {
  const trimmed = (baseUrl ?? '').trim()
  if (trimmed) {
    return normalizeProviderBaseUrl(providerId, providerType, trimmed)
  }

  const typeKey = (providerType || '').trim().toLowerCase()
  if (typeKey && PROVIDER_DEFAULT_BASE_URLS[typeKey]) {
    return PROVIDER_DEFAULT_BASE_URLS[typeKey]
  }

  const idKey = providerId.trim().toLowerCase()
  return PROVIDER_DEFAULT_BASE_URLS[idKey] ?? ''
}

export function isOfficialOpenAiUrl(baseUrl?: string | null): boolean {
  const trimmed = (baseUrl ?? '').trim().toLowerCase()
  if (!trimmed) return true
  return trimmed.includes('api.openai.com')
}

/**
 * 判断 OpenAI 家族供应商当前是否启用 /v1/responses 协议：
 * - openai-responses：用户显式开启
 * - openai-chat：用户显式关闭（含官方地址强制退回 /v1/chat/completions）
 * - openai（默认）：官方 api.openai.com 默认开启，第三方中转地址默认关闭
 */
export function isOpenAiResponsesEnabledForProvider(
  providerType?: string | null,
  baseUrl?: string | null
): boolean {
  const type = (providerType ?? '').trim().toLowerCase()
  if (type === 'openai-responses') return true
  if (type === 'openai-chat') return false
  return isOfficialOpenAiUrl(baseUrl)
}
