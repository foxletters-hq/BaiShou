import type React from 'react'
import type {
  GlobalModelsConfig as SharedGlobalModelsConfig,
  ModelReasoningSlot,
  ReasoningEffortSetting,
  VaultModelOverridePatch
} from '@baishou/shared'

export interface AIProviderConfigInfo {
  providerId: string
  name?: string
  type?: string
  enabled: boolean
  models?: string[]
  enabledModels?: string[]
}

export type OverridableDesktopModelSlot = 'dialogue' | 'graph' | 'naming' | 'summary'

export interface AIGlobalModelsViewProps {
  config: SharedGlobalModelsConfig
  availableProviders: Record<string, AIProviderConfigInfo>
  onChange: (config: SharedGlobalModelsConfig) => void | Promise<void>
  onEmbeddingMigrationRequest?: (context: {
    oldModel: string
    newModel: string
    rollbackConfig: {
      globalEmbeddingProviderId: string
      globalEmbeddingModelId: string
      globalEmbeddingDimension: number
    }
  }) => Promise<boolean>
  onManageProviders?: () => void
  /** 当前活跃小窝名称；传入且配合覆写回调时启用「全局默认 / 当前小窝覆写」切换 */
  activeVaultName?: string | null
  /** 全局基线模型配置（不叠加小窝覆写）；未传时回落使用 config */
  globalModelsBase?: SharedGlobalModelsConfig | null
  /** 当前活跃小窝的模型覆写补丁 */
  vaultModelOverride?: VaultModelOverridePatch | null
  onSetVaultSlotOverride?: (
    slot: OverridableDesktopModelSlot,
    providerId: string,
    modelId: string
  ) => void | Promise<void>
  onSetVaultReasoningEffort?: (
    slot: ModelReasoningSlot,
    effort: ReasoningEffortSetting
  ) => void | Promise<void>
  onClearVaultSlotOverride?: (slot: OverridableDesktopModelSlot) => void | Promise<void>
  onClearAllVaultOverrides?: () => void | Promise<void>
  /** 页面下方附加区块（如系统核心设定） */
  footer?: React.ReactNode
}

export type ModelSelectorKey = 'dialogue' | 'graph' | 'naming' | 'summary' | 'embedding'
export type ModelEditScope = 'global' | 'vault'

export function selectorReasoningSlot(key: ModelSelectorKey): ModelReasoningSlot | null {
  if (key === 'embedding') return null
  return key
}
