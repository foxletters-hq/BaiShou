import type { AIProviderConfig } from '../types/settings.types'
import { isTtsProviderId } from '../tts/tts-defaults'
import { isEmbeddingModel, isTtsModel } from './embedding.utils'
import { isVisionModel } from './model-capabilities'

export interface ModelSwitcherProvider {
  id: string
  name: string
  type?: string
  enabledModels?: string[]
  models?: string[]
}

export type ModelSwitcherFilterMode = 'dialogue' | 'embedding' | 'tts' | 'vision'

/**
 * 用户显式配置的启用模型列表。
 * `enabledModels: []` 表示全部关闭；仅当字段缺失时回退 `models`（兼容旧数据）。
 */
export function resolveEnabledModelPool(
  config: Pick<AIProviderConfig, 'enabledModels' | 'models'>
): string[] {
  if (config.enabledModels !== undefined) {
    return config.enabledModels
  }
  return config.models ?? []
}

/**
 * 判断指定 `(providerId, modelId)` 在当前 `providers` 列表中是否仍处于可用状态：
 * - `providers` 尚未加载（为空/未传）时返回 `true`，避免冷启动阶段误清空当前选择；
 * - 对应供应商必须存在、非 TTS 供应商且 `isEnabled` 为 true；
 * - 若供应商显式配置了 `enabledModels`，则模型必须仍在其中；否则若配置了 `models`，需在其中；
 * - 排除 Embedding / TTS 模型。
 */
export function isDialogueModelAvailableInProviders(
  providers: readonly AIProviderConfig[] | null | undefined,
  providerId: string | null | undefined,
  modelId: string | null | undefined
): boolean {
  if (!Array.isArray(providers) || providers.length === 0) return true
  const pid = providerId?.trim()
  const mid = modelId?.trim()
  if (!pid || !mid) return false
  if (isEmbeddingModel(mid) || isTtsModel(mid)) return false

  const provider = providers.find((p) => p.id === pid)
  if (!provider || !provider.isEnabled || isTtsProviderId(provider.id)) return false

  if (Array.isArray(provider.enabledModels)) {
    return provider.enabledModels.includes(mid)
  }
  if (Array.isArray(provider.models) && provider.models.length > 0) {
    return provider.models.includes(mid)
  }
  return true
}

/**
 * 过滤可用于模型选择弹窗的供应商与模型列表。
 * 仅保留已启用的供应商，且模型须在用户启用的 enabledModels 中。
 * `vision` 只保留具备识图能力的对话模型。
 */
export function filterProvidersForModelSwitcher(
  providers: AIProviderConfig[],
  mode: ModelSwitcherFilterMode = 'dialogue'
): ModelSwitcherProvider[] {
  return providers
    .filter((p) => Boolean(p.isEnabled) && (mode === 'tts' || !isTtsProviderId(p.id)))
    .map((p) => {
      const pool = resolveEnabledModelPool(p)
      const filtered = pool.filter((modelId) => {
        const isEmbed = isEmbeddingModel(modelId)
        const isTts = isTtsModel(modelId)
        if (mode === 'embedding') return isEmbed
        if (mode === 'tts') return isTts
        if (isEmbed || isTts) return false
        if (mode === 'vision') return isVisionModel(modelId, p.type || p.id)
        return true
      })
      return {
        id: p.id,
        name: p.name || p.id,
        type: p.type,
        enabledModels: filtered,
        models: filtered
      }
    })
    .filter((p) => (p.enabledModels?.length ?? 0) > 0)
}

/**
 * 解析用户手动输入的模型名称字符串（支持逗号、换行分隔，自动去除首尾空白与重复项）
 */
export function parseCustomModelNames(input?: string | null): string[] {
  if (!input) return []
  const list = input
    .split(/[\n,，]+/)
    .map((m) => m.trim())
    .filter((m) => m.length > 0)
  return Array.from(new Set(list))
}
