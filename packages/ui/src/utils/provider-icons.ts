/**
 * 供应商图标（桌面端）：本地打包的 LobeHub static-svg，见 pnpm sync:provider-icons
 * 对齐 OpenCode：模型行使用所属供应商 icon，不做 model→品牌推断。
 */
import deepseekMono from '../assets/ai_provider_icon/deepseek.svg'
import {
  PROVIDER_ICON_IDS,
  PROVIDER_ICON_REGISTRY,
  type ProviderIconRegistryId
} from './provider-icon-registry.generated'

export { PROVIDER_ICON_IDS }

const MONOCHROME_ICON_OVERRIDES: Partial<Record<ProviderIconRegistryId, string>> = {
  deepseek: deepseekMono
}

function normalizeProviderIconId(providerId: string): ProviderIconRegistryId {
  return (
    providerId === 'openai-responses' || providerId === 'openai-chat' ? 'openai' : providerId
  ) as ProviderIconRegistryId
}

export function getProviderIcon(
  providerId: string,
  isDark: boolean,
  options?: { monochrome?: boolean }
): string | undefined {
  const id = normalizeProviderIconId(providerId)
  const pair = PROVIDER_ICON_REGISTRY[id]
  if (!pair) return undefined
  if (options?.monochrome) return MONOCHROME_ICON_OVERRIDES[id] ?? pair.dark
  return isDark ? pair.dark : pair.light
}

export function getProviderIconIds(): string[] {
  return [...PROVIDER_ICON_IDS]
}

export function hasProviderIcon(providerId: string): boolean {
  return normalizeProviderIconId(providerId) in PROVIDER_ICON_REGISTRY
}
