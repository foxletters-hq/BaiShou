/**
 * 供应商品牌图标（RN）：与桌面端共用 LobeHub 本地 SVG 资源（Metro 编译为组件）
 */
import type { ComponentType } from 'react'
import type { SvgProps } from 'react-native-svg'
import deepseekMono from '../assets/ai_provider_icon/deepseek.svg'
import {
  PROVIDER_ICON_IDS,
  PROVIDER_ICON_REGISTRY,
  type ProviderIconRegistryId
} from './provider-icon-registry.generated'

export type ProviderIconComponent = ComponentType<SvgProps>

export { PROVIDER_ICON_IDS }

const MONOCHROME_ICON_OVERRIDES: Partial<Record<ProviderIconRegistryId, ProviderIconComponent>> = {
  deepseek: deepseekMono as unknown as ProviderIconComponent
}

function normalizeProviderIconId(providerId: string): ProviderIconRegistryId {
  return (
    providerId === 'openai-responses' || providerId === 'openai-chat' ? 'openai' : providerId
  ) as ProviderIconRegistryId
}

export function getProviderIconComponent(
  providerId: string,
  isDark: boolean,
  options?: { monochrome?: boolean }
): ProviderIconComponent | undefined {
  const id = normalizeProviderIconId(providerId)
  const pair = PROVIDER_ICON_REGISTRY[id]
  if (!pair) return undefined
  if (options?.monochrome) {
    return MONOCHROME_ICON_OVERRIDES[id] ?? (pair.dark as ProviderIconComponent)
  }
  return (isDark ? pair.dark : pair.light) as ProviderIconComponent
}

export function hasProviderIcon(providerId: string): boolean {
  return normalizeProviderIconId(providerId) in PROVIDER_ICON_REGISTRY
}

/** 图标已随 JS 包编译，无需预加载 */
export function preloadAllProviderIcons(): void {}
