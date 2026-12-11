import type { AIProviderConfig } from '../types/settings.types'
import type { ModelReasoningSlot, ReasoningEffortBySlot } from './reasoning-effort-slot'
import {
  SLOT_KEY_PAIRS,
  VAULT_OVERRIDABLE_MODEL_SLOTS,
  VAULT_SETTINGS_OVERRIDES_KEY,
  clearVaultModelSlotOverride,
  sanitizeVaultModelOverridePatch,
  sanitizeVaultSettingsOverrideEntry,
  sanitizeVaultSettingsOverridesMap,
  type VaultChatBackgroundConfig,
  type VaultChatBackgroundsMap,
  type VaultModelOverridePatch,
  type VaultOverridableModelSlot,
  type VaultOverridableSettingsKey,
  type VaultSettingsOverrideEntry,
  type VaultSettingsOverridesMap
} from './vault-settings-override.util'

export function pruneDeletedVaultOverrides(
  map: VaultSettingsOverridesMap,
  validVaultIds: ReadonlySet<string> | readonly string[]
): VaultSettingsOverridesMap {
  const validSet = validVaultIds instanceof Set ? validVaultIds : new Set(validVaultIds)
  const current = sanitizeVaultSettingsOverridesMap(map)
  const next: VaultSettingsOverridesMap = {}
  for (const [vaultId, entry] of Object.entries(current)) {
    if (validSet.has(vaultId)) {
      next[vaultId] = entry
    }
  }
  return next
}

/**
 * 当用户停用/删除 AI 供应商或模型时，同步裁剪各小窝覆写中失效的模型引用（跳过 TTS 槽位）。
 */
export function pruneInvalidVaultModelOverrides(
  map: VaultSettingsOverridesMap,
  providers: readonly Pick<AIProviderConfig, 'id' | 'isEnabled' | 'enabledModels'>[]
): { map: VaultSettingsOverridesMap; changed: boolean } {
  const current = sanitizeVaultSettingsOverridesMap(map)
  const isValid = (pId?: string, mId?: string): boolean => {
    if (!pId || !mId) return true
    const prov = providers.find((p) => p.id === pId && p.isEnabled !== false)
    if (!prov) return false
    if (prov.enabledModels && !prov.enabledModels.includes(mId)) return false
    return true
  }

  let changed = false
  let nextMap = current
  const nonTtsSlots: Array<Exclude<VaultOverridableModelSlot, 'tts'>> = [
    'dialogue',
    'graph',
    'naming',
    'summary'
  ]

  for (const [vaultId, entry] of Object.entries(current)) {
    const models = entry.global_models
    if (!models) continue
    for (const slot of nonTtsSlots) {
      const { providerKey, modelKey } = SLOT_KEY_PAIRS[slot]
      const pId = models[providerKey] as string | undefined
      const mId = models[modelKey] as string | undefined
      if (pId && mId && !isValid(pId, mId)) {
        nextMap = clearVaultModelSlotOverride(nextMap, vaultId, slot)
        changed = true
      }
    }
  }

  return { map: nextMap, changed }
}

function stableEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
}

function parseIsoMs(value: string | undefined): number {
  if (!value) return 0
  const parsed = Date.parse(value)
  return Number.isNaN(parsed) ? 0 : parsed
}

function pickThreeWayValue<T>(
  localVal: T | undefined,
  remoteVal: T | undefined,
  ancestorVal: T | undefined,
  preferLocalOnBothChanged: boolean
): T | undefined {
  if (stableEqual(localVal, remoteVal)) return localVal
  const localChanged = !stableEqual(localVal, ancestorVal)
  const remoteChanged = !stableEqual(remoteVal, ancestorVal)
  if (localChanged && !remoteChanged) return localVal
  if (remoteChanged && !localChanged) return remoteVal
  return preferLocalOnBothChanged ? localVal : remoteVal
}

function mergeModelPatch(
  localPatch: VaultModelOverridePatch | undefined,
  remotePatch: VaultModelOverridePatch | undefined,
  ancestorPatch: VaultModelOverridePatch | undefined,
  preferLocalOnBothChanged: boolean
): VaultModelOverridePatch | undefined {
  if (stableEqual(localPatch, remotePatch)) return sanitizeVaultModelOverridePatch(localPatch)
  const out: VaultModelOverridePatch = {}

  for (const slot of VAULT_OVERRIDABLE_MODEL_SLOTS) {
    const { providerKey, modelKey } = SLOT_KEY_PAIRS[slot]
    const lPair =
      localPatch?.[providerKey] && localPatch?.[modelKey]
        ? [localPatch[providerKey], localPatch[modelKey]]
        : undefined
    const rPair =
      remotePatch?.[providerKey] && remotePatch?.[modelKey]
        ? [remotePatch[providerKey], remotePatch[modelKey]]
        : undefined
    const aPair =
      ancestorPatch?.[providerKey] && ancestorPatch?.[modelKey]
        ? [ancestorPatch[providerKey], ancestorPatch[modelKey]]
        : undefined
    const chosen = pickThreeWayValue(lPair, rPair, aPair, preferLocalOnBothChanged)
    if (chosen) {
      ;(out as Record<string, unknown>)[providerKey] = chosen[0]
      ;(out as Record<string, unknown>)[modelKey] = chosen[1]
    }
  }

  const monthly = pickThreeWayValue(
    localPatch?.monthlySummarySource,
    remotePatch?.monthlySummarySource,
    ancestorPatch?.monthlySummarySource,
    preferLocalOnBothChanged
  )
  if (monthly) out.monthlySummarySource = monthly

  const ttsSettings = pickThreeWayValue(
    localPatch?.globalTtsSettings,
    remotePatch?.globalTtsSettings,
    ancestorPatch?.globalTtsSettings,
    preferLocalOnBothChanged
  )
  if (ttsSettings) out.globalTtsSettings = ttsSettings

  const reasoningSlots: ModelReasoningSlot[] = ['dialogue', 'graph', 'naming', 'summary']
  const mergedReasoning: ReasoningEffortBySlot = {}
  for (const slot of reasoningSlots) {
    const chosen = pickThreeWayValue(
      localPatch?.reasoningEffortBySlot?.[slot],
      remotePatch?.reasoningEffortBySlot?.[slot],
      ancestorPatch?.reasoningEffortBySlot?.[slot],
      preferLocalOnBothChanged
    )
    if (chosen) mergedReasoning[slot] = chosen
  }
  if (Object.keys(mergedReasoning).length > 0) {
    out.reasoningEffortBySlot = mergedReasoning
  }

  return sanitizeVaultModelOverridePatch(out)
}

/**
 * 三向合并两端的 `vault_overrides` 映射：
 * - 按 `vaultId` 隔离合并，双端各自改不同小窝的覆写永不互相覆盖
 * - 同一个小窝内按设置键与模型槽位逐项合并，未冲突的槽位改动全部保留
 */
export function mergeVaultSettingsOverrides(
  localRaw: VaultSettingsOverridesMap,
  remoteRaw: VaultSettingsOverridesMap,
  ancestorRaw: VaultSettingsOverridesMap = {}
): VaultSettingsOverridesMap {
  const localMap = sanitizeVaultSettingsOverridesMap(localRaw)
  const remoteMap = sanitizeVaultSettingsOverridesMap(remoteRaw)
  const ancestorMap = sanitizeVaultSettingsOverridesMap(ancestorRaw)

  const allVaultIds = new Set<string>([...Object.keys(localMap), ...Object.keys(remoteMap)])
  const merged: VaultSettingsOverridesMap = {}

  const otherKeys: Array<Exclude<VaultOverridableSettingsKey, 'global_models'>> = [
    'summary_config',
    'diary_template_config',
    'agent_behavior',
    'tool_management_config',
    'rag_config',
    'web_search_config'
  ]

  for (const vaultId of [...allVaultIds].sort()) {
    const localEntry = localMap[vaultId]
    const remoteEntry = remoteMap[vaultId]
    const ancestorEntry = ancestorMap[vaultId]

    if (stableEqual(localEntry, remoteEntry)) {
      if (localEntry) merged[vaultId] = localEntry
      continue
    }

    const localMs = parseIsoMs(localEntry?.updatedAt)
    const remoteMs = parseIsoMs(remoteEntry?.updatedAt)
    const preferLocal =
      localMs !== remoteMs
        ? localMs > remoteMs
        : JSON.stringify(localEntry ?? null).localeCompare(JSON.stringify(remoteEntry ?? null)) <= 0

    const nextEntry: VaultSettingsOverrideEntry = {}

    const nextModels = mergeModelPatch(
      localEntry?.global_models,
      remoteEntry?.global_models,
      ancestorEntry?.global_models,
      preferLocal
    )
    if (nextModels) nextEntry.global_models = nextModels

    for (const key of otherKeys) {
      const chosen = pickThreeWayValue(
        localEntry?.[key],
        remoteEntry?.[key],
        ancestorEntry?.[key],
        preferLocal
      )
      if (chosen) {
        ;(nextEntry as Record<string, unknown>)[key] = chosen
      }
    }

    const maxUpdated = Math.max(localMs, remoteMs)
    if (maxUpdated > 0) {
      nextEntry.updatedAt = new Date(maxUpdated).toISOString()
    } else {
      const candidates = [localEntry?.updatedAt, remoteEntry?.updatedAt].filter(
        (v): v is string => typeof v === 'string' && v.trim().length > 0
      )
      if (candidates.length > 0) {
        candidates.sort()
        nextEntry.updatedAt = candidates[candidates.length - 1]
      }
    }

    const cleaned = sanitizeVaultSettingsOverrideEntry(nextEntry)
    if (cleaned) {
      merged[vaultId] = cleaned
    }
  }

  return merged
}

/**
 * 对 `.baishou/settings/vault_overrides.json` 域文件文本执行三向结构化合并。
 * 域文件格式为 `{ "vault_overrides": { [vaultId]: ... } }`。
 */
export function mergeVaultSettingsOverridesJsonText(
  localRaw: string,
  remoteRaw: string,
  ancestorRaw?: string | null
): string | null {
  try {
    const localObj = JSON.parse(localRaw) as Record<string, unknown>
    const remoteObj = JSON.parse(remoteRaw) as Record<string, unknown>
    if (
      !localObj ||
      typeof localObj !== 'object' ||
      Array.isArray(localObj) ||
      !remoteObj ||
      typeof remoteObj !== 'object' ||
      Array.isArray(remoteObj)
    ) {
      return null
    }
    let ancestorMap: VaultSettingsOverridesMap = {}
    if (ancestorRaw && ancestorRaw.trim()) {
      try {
        const parsed = JSON.parse(ancestorRaw) as Record<string, unknown>
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          ancestorMap = sanitizeVaultSettingsOverridesMap(parsed[VAULT_SETTINGS_OVERRIDES_KEY])
        }
      } catch {
        ancestorMap = {}
      }
    }

    const merged = mergeVaultSettingsOverrides(
      sanitizeVaultSettingsOverridesMap(localObj[VAULT_SETTINGS_OVERRIDES_KEY]),
      sanitizeVaultSettingsOverridesMap(remoteObj[VAULT_SETTINGS_OVERRIDES_KEY]),
      ancestorMap
    )
    return JSON.stringify({ [VAULT_SETTINGS_OVERRIDES_KEY]: merged }, null, 2)
  } catch {
    return null
  }
}

export function sanitizeVaultChatBackgroundConfig(
  raw: unknown
): VaultChatBackgroundConfig | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const obj = raw as Record<string, unknown>
  const pathVal =
    obj.chatBackgroundPath === null
      ? null
      : typeof obj.chatBackgroundPath === 'string' && obj.chatBackgroundPath.trim()
        ? obj.chatBackgroundPath.trim()
        : null
  const blur =
    typeof obj.chatBackgroundBlur === 'number' && Number.isFinite(obj.chatBackgroundBlur)
      ? obj.chatBackgroundBlur
      : undefined
  const overlay =
    typeof obj.chatBackgroundOverlayOpacity === 'number' &&
    Number.isFinite(obj.chatBackgroundOverlayOpacity)
      ? obj.chatBackgroundOverlayOpacity
      : undefined
  return {
    chatBackgroundPath: pathVal,
    ...(blur !== undefined ? { chatBackgroundBlur: blur } : {}),
    ...(overlay !== undefined ? { chatBackgroundOverlayOpacity: overlay } : {})
  }
}

export function sanitizeVaultChatBackgroundsMap(raw: unknown): VaultChatBackgroundsMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: VaultChatBackgroundsMap = {}
  for (const [vaultId, entry] of Object.entries(raw as Record<string, unknown>)) {
    const id = vaultId.trim()
    if (!id) continue
    const cleaned = sanitizeVaultChatBackgroundConfig(entry)
    if (cleaned) out[id] = cleaned
  }
  return out
}

export function applyVaultChatBackgroundToProfile<
  T extends {
    chatBackgroundPath?: string | null
    chatBackgroundBlur?: number
    chatBackgroundOverlayOpacity?: number
  }
>(profile: T, vaultBg: VaultChatBackgroundConfig | null | undefined): T {
  if (!vaultBg) return profile
  return {
    ...profile,
    chatBackgroundPath: vaultBg.chatBackgroundPath,
    ...(vaultBg.chatBackgroundBlur !== undefined
      ? { chatBackgroundBlur: vaultBg.chatBackgroundBlur }
      : {}),
    ...(vaultBg.chatBackgroundOverlayOpacity !== undefined
      ? { chatBackgroundOverlayOpacity: vaultBg.chatBackgroundOverlayOpacity }
      : {})
  }
}
