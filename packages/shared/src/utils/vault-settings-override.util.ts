import type {
  AgentBehaviorConfig,
  DiaryTemplateConfig,
  GlobalModelsConfig,
  RagConfig,
  SummaryConfig,
  ToolManagementConfig,
  TtsSettings,
  WebSearchConfig
} from '../types/settings.types'
import {
  setReasoningEffortForSlot,
  type ModelReasoningSlot,
  type ReasoningEffortBySlot
} from './reasoning-effort-slot'
import { REASONING_EFFORTS, type ReasoningEffortSetting } from './reasoning-effort'

/** SQLite / 磁盘域文件使用的统一小窝覆写键名 */
export const VAULT_SETTINGS_OVERRIDES_KEY = 'vault_overrides' as const

/** 根目录 `.baishou/settings/` 下的统一小窝覆写文件名 */
export const VAULT_SETTINGS_OVERRIDES_FILENAME = 'vault_overrides.json' as const

/** 按小窝隔离的对话背景配置键（仅本机 SQLite 存储，与不参与同步的 `Attachments/backgrounds/` 对齐） */
export const VAULT_CHAT_BACKGROUNDS_KEY = 'vault_chat_backgrounds' as const

export interface VaultChatBackgroundConfig {
  /** 当前小窝对话背景相对键（如 `backgrounds/bg_xxx.webp`）；`null` 表示本小窝显式关闭背景 */
  chatBackgroundPath: string | null
  chatBackgroundBlur?: number
  chatBackgroundOverlayOpacity?: number
}

export type VaultChatBackgroundsMap = Record<string, VaultChatBackgroundConfig>

/** 允许在 `.baishou/settings/vault_overrides.json` 中按小窝覆写的模型槽位（严禁包含 Embedding） */
export const VAULT_OVERRIDABLE_MODEL_SLOTS = [
  'dialogue',
  'graph',
  'naming',
  'summary',
  'tts'
] as const

export type VaultOverridableModelSlot = (typeof VAULT_OVERRIDABLE_MODEL_SLOTS)[number]

/** 允许按小窝覆写的系统设置键白名单 */
export const VAULT_OVERRIDABLE_SETTINGS_KEYS = new Set([
  'global_models',
  'summary_config',
  'diary_template_config',
  'agent_behavior',
  'tool_management_config',
  'rag_config',
  'web_search_config'
] as const)

export type VaultOverridableSettingsKey =
  | 'global_models'
  | 'summary_config'
  | 'diary_template_config'
  | 'agent_behavior'
  | 'tool_management_config'
  | 'rag_config'
  | 'web_search_config'

/** 单个小窝对 `global_models` 的覆写补丁（显式排除 Embedding 与 TTS 密钥配置） */
export interface VaultModelOverridePatch {
  globalDialogueProviderId?: string
  globalDialogueModelId?: string
  globalGraphProviderId?: string
  globalGraphModelId?: string
  globalNamingProviderId?: string
  globalNamingModelId?: string
  globalSummaryProviderId?: string
  globalSummaryModelId?: string
  monthlySummarySource?: 'weeklies' | 'diaries'
  globalTtsProviderId?: string
  globalTtsModelId?: string
  globalTtsSettings?: TtsSettings
  reasoningEffortBySlot?: ReasoningEffortBySlot
}

/** 单个小窝的统一覆写条目（未定义字段自动回落全局默认） */
export interface VaultSettingsOverrideEntry {
  global_models?: VaultModelOverridePatch
  summary_config?: Partial<SummaryConfig>
  diary_template_config?: Partial<DiaryTemplateConfig>
  agent_behavior?: Partial<AgentBehaviorConfig>
  tool_management_config?: Partial<ToolManagementConfig>
  rag_config?: Partial<RagConfig>
  web_search_config?: Partial<WebSearchConfig>
  updatedAt?: string
}

/** 统一文件 `.baishou/settings/vault_overrides.json` 的内容结构（按稳定 vaultId 索引） */
export type VaultSettingsOverridesMap = Record<string, VaultSettingsOverrideEntry>

export const SLOT_KEY_PAIRS: Record<
  VaultOverridableModelSlot,
  { providerKey: keyof VaultModelOverridePatch; modelKey: keyof VaultModelOverridePatch }
> = {
  dialogue: { providerKey: 'globalDialogueProviderId', modelKey: 'globalDialogueModelId' },
  graph: { providerKey: 'globalGraphProviderId', modelKey: 'globalGraphModelId' },
  naming: { providerKey: 'globalNamingProviderId', modelKey: 'globalNamingModelId' },
  summary: { providerKey: 'globalSummaryProviderId', modelKey: 'globalSummaryModelId' },
  tts: { providerKey: 'globalTtsProviderId', modelKey: 'globalTtsModelId' }
}

const VALID_REASONING_SLOTS: ReadonlySet<string> = new Set<ModelReasoningSlot>([
  'dialogue',
  'graph',
  'naming',
  'summary'
])

export function isVaultOverridableSettingsKey(key: string): key is VaultOverridableSettingsKey {
  return (VAULT_OVERRIDABLE_SETTINGS_KEYS as ReadonlySet<string>).has(key)
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

const VALID_REASONING_EFFORTS: ReadonlySet<string> = new Set<ReasoningEffortSetting>([
  'auto',
  ...REASONING_EFFORTS
])

function isValidReasoningEffortSetting(value: unknown): value is ReasoningEffortSetting {
  return typeof value === 'string' && VALID_REASONING_EFFORTS.has(value)
}

function sanitizeReasoningEffortBySlot(raw: unknown): ReasoningEffortBySlot | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const out: ReasoningEffortBySlot = {}
  for (const [slot, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!VALID_REASONING_SLOTS.has(slot)) continue
    if (isValidReasoningEffortSetting(value)) {
      out[slot as ModelReasoningSlot] = value
    }
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/**
 * 清洗小窝模型覆写补丁：
 * - 强制剥离 Embedding 向量模型字段（globalEmbedding*）与 TTS 密钥表（globalTtsProviderConfigs）
 * - 每个模型槽位必须 providerId + modelId 成对有效才保留
 * - 没有任何有效覆写字段时返回 `undefined`
 */
export function sanitizeVaultModelOverridePatch(raw: unknown): VaultModelOverridePatch | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const obj = raw as Record<string, unknown>
  const out: VaultModelOverridePatch = {}

  for (const slot of VAULT_OVERRIDABLE_MODEL_SLOTS) {
    const { providerKey, modelKey } = SLOT_KEY_PAIRS[slot]
    const providerId = asNonEmptyString(obj[providerKey])
    const modelId = asNonEmptyString(obj[modelKey])
    if (providerId && modelId) {
      ;(out as Record<string, unknown>)[providerKey] = providerId
      ;(out as Record<string, unknown>)[modelKey] = modelId
    }
  }

  if (obj.monthlySummarySource === 'weeklies' || obj.monthlySummarySource === 'diaries') {
    out.monthlySummarySource = obj.monthlySummarySource
  }

  if (
    obj.globalTtsSettings &&
    typeof obj.globalTtsSettings === 'object' &&
    !Array.isArray(obj.globalTtsSettings)
  ) {
    const ttsSettings = obj.globalTtsSettings as Record<string, unknown>
    if (Object.keys(ttsSettings).length > 0) {
      out.globalTtsSettings = { ...(ttsSettings as unknown as TtsSettings) }
    }
  }

  const reasoning = sanitizeReasoningEffortBySlot(obj.reasoningEffortBySlot)
  if (reasoning) {
    out.reasoningEffortBySlot = reasoning
  }

  return Object.keys(out).length > 0 ? out : undefined
}

function sanitizePlainObjectPatch(raw: unknown): Record<string, unknown> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v !== undefined) out[k] = v
  }
  return Object.keys(out).length > 0 ? out : undefined
}

export function sanitizeVaultSettingsOverrideEntry(
  raw: unknown
): VaultSettingsOverrideEntry | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const obj = raw as Record<string, unknown>
  const out: VaultSettingsOverrideEntry = {}

  const globalModels = sanitizeVaultModelOverridePatch(obj.global_models)
  if (globalModels) out.global_models = globalModels

  const otherKeys: Array<Exclude<VaultOverridableSettingsKey, 'global_models'>> = [
    'summary_config',
    'diary_template_config',
    'agent_behavior',
    'tool_management_config',
    'rag_config',
    'web_search_config'
  ]
  for (const key of otherKeys) {
    const cleaned = sanitizePlainObjectPatch(obj[key])
    if (cleaned) {
      ;(out as Record<string, unknown>)[key] = cleaned
    }
  }

  if (Object.keys(out).length === 0) return undefined

  const updatedAt = asNonEmptyString(obj.updatedAt)
  if (updatedAt) out.updatedAt = updatedAt
  return out
}

export function sanitizeVaultSettingsOverridesMap(raw: unknown): VaultSettingsOverridesMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: VaultSettingsOverridesMap = {}
  for (const [vaultId, entry] of Object.entries(raw as Record<string, unknown>)) {
    const key = vaultId.trim()
    if (!key) continue
    const cleaned = sanitizeVaultSettingsOverrideEntry(entry)
    if (cleaned) {
      out[key] = cleaned
    }
  }
  return out
}

function createBaseGlobalModels(
  globalModels: Partial<GlobalModelsConfig> | null | undefined
): GlobalModelsConfig {
  return {
    globalDialogueProviderId: globalModels?.globalDialogueProviderId ?? '',
    globalDialogueModelId: globalModels?.globalDialogueModelId ?? '',
    globalGraphProviderId: globalModels?.globalGraphProviderId ?? '',
    globalGraphModelId: globalModels?.globalGraphModelId ?? '',
    globalNamingProviderId: globalModels?.globalNamingProviderId ?? '',
    globalNamingModelId: globalModels?.globalNamingModelId ?? '',
    globalSummaryProviderId: globalModels?.globalSummaryProviderId ?? '',
    globalSummaryModelId: globalModels?.globalSummaryModelId ?? '',
    globalEmbeddingProviderId: globalModels?.globalEmbeddingProviderId ?? '',
    globalEmbeddingModelId: globalModels?.globalEmbeddingModelId ?? '',
    ...(globalModels?.globalEmbeddingDimension !== undefined
      ? { globalEmbeddingDimension: globalModels.globalEmbeddingDimension }
      : {}),
    globalTtsProviderId: globalModels?.globalTtsProviderId ?? '',
    globalTtsModelId: globalModels?.globalTtsModelId ?? '',
    ...(globalModels?.globalTtsSettings !== undefined
      ? { globalTtsSettings: globalModels.globalTtsSettings }
      : {}),
    ...(globalModels?.globalTtsProviderConfigs !== undefined
      ? { globalTtsProviderConfigs: globalModels.globalTtsProviderConfigs }
      : {}),
    monthlySummarySource: globalModels?.monthlySummarySource ?? 'weeklies',
    ...(globalModels?.reasoningEffortBySlot !== undefined
      ? { reasoningEffortBySlot: { ...globalModels.reasoningEffortBySlot } }
      : {})
  }
}

/**
 * 解析当前小窝实际生效的模型配置：
 * - 未覆写槽位回落全局默认
 * - `globalEmbedding*` 与 `globalTtsProviderConfigs` 永远锁定来自全局默认，不受小窝覆写影响
 */
export function resolveEffectiveGlobalModels(
  globalModels: Partial<GlobalModelsConfig> | null | undefined,
  vaultOverride?: VaultModelOverridePatch | null
): GlobalModelsConfig {
  const base = createBaseGlobalModels(globalModels)
  const cleanOverride = sanitizeVaultModelOverridePatch(vaultOverride)
  if (!cleanOverride) return base

  const merged: GlobalModelsConfig = { ...base }

  for (const slot of VAULT_OVERRIDABLE_MODEL_SLOTS) {
    const { providerKey, modelKey } = SLOT_KEY_PAIRS[slot]
    const pId = cleanOverride[providerKey] as string | undefined
    const mId = cleanOverride[modelKey] as string | undefined
    if (pId && mId) {
      ;(merged as unknown as Record<string, unknown>)[providerKey] = pId
      ;(merged as unknown as Record<string, unknown>)[modelKey] = mId
    }
  }

  if (cleanOverride.monthlySummarySource) {
    merged.monthlySummarySource = cleanOverride.monthlySummarySource
  }
  if (cleanOverride.globalTtsSettings) {
    merged.globalTtsSettings = {
      ...(base.globalTtsSettings ?? {}),
      ...cleanOverride.globalTtsSettings
    }
  }
  if (cleanOverride.reasoningEffortBySlot) {
    merged.reasoningEffortBySlot = {
      ...(base.reasoningEffortBySlot ?? {}),
      ...cleanOverride.reasoningEffortBySlot
    }
  }

  // 显式加固：Embedding 与 TTS 供应商密钥永不被小窝覆写篡改
  merged.globalEmbeddingProviderId = base.globalEmbeddingProviderId
  merged.globalEmbeddingModelId = base.globalEmbeddingModelId
  if (base.globalEmbeddingDimension !== undefined) {
    merged.globalEmbeddingDimension = base.globalEmbeddingDimension
  } else {
    delete merged.globalEmbeddingDimension
  }
  if (base.globalTtsProviderConfigs !== undefined) {
    merged.globalTtsProviderConfigs = base.globalTtsProviderConfigs
  } else {
    delete merged.globalTtsProviderConfigs
  }

  return merged
}

/** 按设置键把全局基线与当前小窝覆写合并为实际生效值 */
export function resolveEffectiveScopedSetting<T>(
  key: string,
  globalValue: T | null,
  vaultEntry?: VaultSettingsOverrideEntry | null
): T | null {
  if (!isVaultOverridableSettingsKey(key)) return globalValue
  const cleanEntry = sanitizeVaultSettingsOverrideEntry(vaultEntry)
  if (!cleanEntry) return globalValue

  if (key === 'global_models') {
    if (!cleanEntry.global_models) return globalValue
    return resolveEffectiveGlobalModels(
      globalValue as Partial<GlobalModelsConfig> | null,
      cleanEntry.global_models
    ) as unknown as T
  }

  const overridePatch = cleanEntry[key]
  if (!overridePatch || typeof overridePatch !== 'object') return globalValue
  if (globalValue && typeof globalValue === 'object' && !Array.isArray(globalValue)) {
    return {
      ...(globalValue as Record<string, unknown>),
      ...(overridePatch as Record<string, unknown>)
    } as T
  }
  return { ...(overridePatch as Record<string, unknown>) } as T
}

export function hasVaultModelSlotOverride(
  patch: VaultModelOverridePatch | null | undefined,
  slot: VaultOverridableModelSlot
): boolean {
  if (!patch) return false
  const { providerKey, modelKey } = SLOT_KEY_PAIRS[slot]
  const hasModel = Boolean(
    asNonEmptyString(patch[providerKey]) && asNonEmptyString(patch[modelKey])
  )
  if (hasModel) return true
  if (slot !== 'tts' && patch.reasoningEffortBySlot?.[slot]) {
    return true
  }
  return false
}

export function hasAnyVaultModelOverride(
  patch: VaultModelOverridePatch | null | undefined
): boolean {
  return Boolean(sanitizeVaultModelOverridePatch(patch))
}

export function setVaultModelSlotOverride(
  map: VaultSettingsOverridesMap,
  vaultId: string,
  slot: VaultOverridableModelSlot,
  providerId: string,
  modelId: string,
  reasoningEffort?: ReasoningEffortSetting,
  nowIso: string = new Date().toISOString()
): VaultSettingsOverridesMap {
  const id = vaultId.trim()
  const pId = providerId.trim()
  const mId = modelId.trim()
  if (!id || !pId || !mId) return sanitizeVaultSettingsOverridesMap(map)

  const current = sanitizeVaultSettingsOverridesMap(map)
  const existingEntry = current[id] ?? {}
  const existingModels = sanitizeVaultModelOverridePatch(existingEntry.global_models) ?? {}
  const { providerKey, modelKey } = SLOT_KEY_PAIRS[slot]

  const nextModels: VaultModelOverridePatch = {
    ...existingModels,
    [providerKey]: pId,
    [modelKey]: mId
  }

  if (slot !== 'tts' && reasoningEffort !== undefined) {
    nextModels.reasoningEffortBySlot = setReasoningEffortForSlot(
      nextModels.reasoningEffortBySlot,
      slot,
      reasoningEffort
    )
  }

  const cleanedModels = sanitizeVaultModelOverridePatch(nextModels)
  const nextEntry = sanitizeVaultSettingsOverrideEntry({
    ...existingEntry,
    global_models: cleanedModels,
    updatedAt: nowIso
  })

  if (!nextEntry) {
    const { [id]: _removed, ...rest } = current
    return rest
  }
  return { ...current, [id]: nextEntry }
}

export function setVaultModelSlotReasoningEffort(
  map: VaultSettingsOverridesMap,
  vaultId: string,
  slot: ModelReasoningSlot,
  effort: ReasoningEffortSetting,
  nowIso: string = new Date().toISOString()
): VaultSettingsOverridesMap {
  const id = vaultId.trim()
  if (!id) return sanitizeVaultSettingsOverridesMap(map)
  const current = sanitizeVaultSettingsOverridesMap(map)
  const existingEntry = current[id] ?? {}
  const existingModels = sanitizeVaultModelOverridePatch(existingEntry.global_models) ?? {}
  const nextReasoning = setReasoningEffortForSlot(
    existingModels.reasoningEffortBySlot,
    slot,
    effort
  )
  const nextModels = sanitizeVaultModelOverridePatch({
    ...existingModels,
    reasoningEffortBySlot: nextReasoning
  })
  const nextEntry = sanitizeVaultSettingsOverrideEntry({
    ...existingEntry,
    global_models: nextModels,
    updatedAt: nowIso
  })
  if (!nextEntry) {
    const { [id]: _removed, ...rest } = current
    return rest
  }
  return { ...current, [id]: nextEntry }
}

export function clearVaultModelSlotOverride(
  map: VaultSettingsOverridesMap,
  vaultId: string,
  slot: VaultOverridableModelSlot,
  nowIso: string = new Date().toISOString()
): VaultSettingsOverridesMap {
  const id = vaultId.trim()
  if (!id) return sanitizeVaultSettingsOverridesMap(map)
  const current = sanitizeVaultSettingsOverridesMap(map)
  const existingEntry = current[id]
  if (!existingEntry?.global_models) return current

  const nextModels: VaultModelOverridePatch = { ...existingEntry.global_models }
  const { providerKey, modelKey } = SLOT_KEY_PAIRS[slot]
  delete nextModels[providerKey]
  delete nextModels[modelKey]

  if (slot !== 'tts' && nextModels.reasoningEffortBySlot) {
    const { [slot]: _removedEffort, ...restEffort } = nextModels.reasoningEffortBySlot
    nextModels.reasoningEffortBySlot = Object.keys(restEffort).length > 0 ? restEffort : undefined
  }

  const cleanedModels = sanitizeVaultModelOverridePatch(nextModels)
  const { global_models: _oldModels, ...otherFields } = existingEntry
  const nextEntry = sanitizeVaultSettingsOverrideEntry({
    ...otherFields,
    ...(cleanedModels ? { global_models: cleanedModels } : {}),
    updatedAt: nowIso
  })

  if (!nextEntry) {
    const { [id]: _removed, ...rest } = current
    return rest
  }
  return { ...current, [id]: nextEntry }
}

export function clearVaultAllModelOverrides(
  map: VaultSettingsOverridesMap,
  vaultId: string,
  nowIso: string = new Date().toISOString()
): VaultSettingsOverridesMap {
  const id = vaultId.trim()
  if (!id) return sanitizeVaultSettingsOverridesMap(map)
  const current = sanitizeVaultSettingsOverridesMap(map)
  const existingEntry = current[id]
  if (!existingEntry) return current

  const { global_models: _removedModels, ...otherFields } = existingEntry
  const nextEntry = sanitizeVaultSettingsOverrideEntry({
    ...otherFields,
    updatedAt: nowIso
  })

  if (!nextEntry) {
    const { [id]: _removed, ...rest } = current
    return rest
  }
  return { ...current, [id]: nextEntry }
}

export function setVaultScopedSettingOverride<K extends VaultOverridableSettingsKey>(
  map: VaultSettingsOverridesMap,
  vaultId: string,
  key: K,
  patch: VaultSettingsOverrideEntry[K] | null | undefined,
  nowIso: string = new Date().toISOString()
): VaultSettingsOverridesMap {
  const id = vaultId.trim()
  if (!id) return sanitizeVaultSettingsOverridesMap(map)
  const current = sanitizeVaultSettingsOverridesMap(map)
  const existingEntry = current[id] ?? {}
  const nextRaw: Record<string, unknown> = { ...existingEntry, updatedAt: nowIso }

  if (patch == null) {
    delete nextRaw[key]
  } else {
    nextRaw[key] = patch
  }

  const nextEntry = sanitizeVaultSettingsOverrideEntry(nextRaw)
  if (!nextEntry) {
    const { [id]: _removed, ...rest } = current
    return rest
  }
  return { ...current, [id]: nextEntry }
}

export function deleteVaultOverridesEntry(
  map: VaultSettingsOverridesMap,
  vaultId: string
): VaultSettingsOverridesMap {
  const id = vaultId.trim()
  if (!id) return sanitizeVaultSettingsOverridesMap(map)
  const current = sanitizeVaultSettingsOverridesMap(map)
  if (!(id in current)) return current
  const { [id]: _removed, ...rest } = current
  return rest
}

export {
  applyVaultChatBackgroundToProfile,
  mergeVaultSettingsOverrides,
  mergeVaultSettingsOverridesJsonText,
  pruneDeletedVaultOverrides,
  pruneInvalidVaultModelOverrides,
  sanitizeVaultChatBackgroundConfig,
  sanitizeVaultChatBackgroundsMap
} from './vault-settings-override-merge.util'
