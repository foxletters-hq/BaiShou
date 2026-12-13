import type { AIProviderConfig } from '@baishou/shared'

const LOCAL_ONLY_PROVIDER_IDS = new Set(['ollama', 'lmstudio'])

function isLoopbackBaseUrl(rawUrl?: string | null): boolean {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : ''
  if (!trimmed) return false
  try {
    const parsed = new URL(trimmed)
    const host = parsed.hostname.toLowerCase()
    return (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '[::1]' ||
      host === '0.0.0.0'
    )
  } catch {
    return /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(?::|\/|$)/i.test(trimmed)
  }
}

export interface OnlineProviderGateCandidate {
  id?: string | null
  type?: AIProviderConfig['type'] | string | null
  apiKey?: string | null
  baseUrl?: string | null
  isEnabled?: boolean | null
}

/**
 * 判定用户是否已配置至少一个在线 AI 服务商（如存在非空 API Key 或已启用的非本地回环服务商）。
 * 纯本地离线用户（未配置任何在线服务商或仅使用本地 Ollama / LM Studio）返回 false，启动时绝不静默请求 models.dev。
 */
export function hasConfiguredOnlineAiProvider(
  providers?: ReadonlyArray<OnlineProviderGateCandidate> | null
): boolean {
  if (!Array.isArray(providers) || providers.length === 0) return false

  return providers.some((provider) => {
    if (!provider || typeof provider !== 'object') return false
    const idLower = String(provider.id ?? '')
      .trim()
      .toLowerCase()
    const typeLower = String(provider.type ?? '')
      .trim()
      .toLowerCase()
    const baseUrl = typeof provider.baseUrl === 'string' ? provider.baseUrl.trim() : ''
    const hasApiKey = typeof provider.apiKey === 'string' && provider.apiKey.trim().length > 0
    const isLocalBuiltin =
      LOCAL_ONLY_PROVIDER_IDS.has(idLower) || LOCAL_ONLY_PROVIDER_IDS.has(typeLower)

    if (isLocalBuiltin && (!baseUrl || isLoopbackBaseUrl(baseUrl))) {
      return false
    }
    if (!hasApiKey && baseUrl && isLoopbackBaseUrl(baseUrl)) {
      return false
    }
    return hasApiKey || provider.isEnabled === true
  })
}

export type RemotePricingRefreshGate = () => boolean | Promise<boolean>
