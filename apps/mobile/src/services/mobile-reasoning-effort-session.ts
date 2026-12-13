import AsyncStorage from '@react-native-async-storage/async-storage'
import {
  applySessionReasoningEffort,
  nextReasoningEffortMap,
  parseReasoningEffortMap,
  REASONING_EFFORT_BY_MODEL_KEY,
  resolveReasoningEffortFromMap,
  resolveSessionReasoningEffort,
  type ReasoningEffortSetting
} from '@baishou/shared'

const SESSION_MAP_KEY = 'baishou.reasoningEffort.bySession.v1'

let memoryOverride: ReasoningEffortSetting = 'auto'

export function getMobileSessionReasoningEffort(): ReasoningEffortSetting {
  return memoryOverride
}

export function peekMobileSessionReasoningEffort(): ReasoningEffortSetting {
  return memoryOverride
}

export function setMobileSessionReasoningEffortMemory(value: ReasoningEffortSetting): void {
  memoryOverride = value
}

export async function loadMobileModelReasoningEffortMap(): Promise<Record<string, string>> {
  return parseReasoningEffortMap(await AsyncStorage.getItem(REASONING_EFFORT_BY_MODEL_KEY))
}

function isAllowedEffort(
  value: ReasoningEffortSetting | undefined,
  allowedOptions?: readonly ReasoningEffortSetting[]
): value is ReasoningEffortSetting {
  if (!value) return false
  if (!allowedOptions || allowedOptions.length === 0) return true
  return allowedOptions.includes(value)
}

export async function loadMobileSessionReasoningEffort(
  sessionId: string | null,
  providerId?: string | null,
  modelId?: string | null,
  fallback: ReasoningEffortSetting = 'auto',
  allowedOptions?: readonly ReasoningEffortSetting[],
  preloadedByModel?: Record<string, string>
): Promise<ReasoningEffortSetting> {
  if (sessionId) {
    const map = parseReasoningEffortMap(await AsyncStorage.getItem(SESSION_MAP_KEY))
    const fromSession = resolveSessionReasoningEffort(map[sessionId] ?? null)
    if (fromSession && fromSession !== 'auto' && isAllowedEffort(fromSession, allowedOptions)) {
      memoryOverride = fromSession
      return memoryOverride
    }
  }
  const byModel = preloadedByModel ?? (await loadMobileModelReasoningEffortMap())
  const remembered = resolveReasoningEffortFromMap(byModel, providerId, modelId)
  if (remembered !== 'auto' && isAllowedEffort(remembered, allowedOptions)) {
    memoryOverride = remembered
    return memoryOverride
  }
  memoryOverride = isAllowedEffort(fallback, allowedOptions) ? fallback : 'auto'
  return memoryOverride
}

export async function resolveMobileModelReasoningEffort(
  providerId: string | null | undefined,
  modelId: string | null | undefined,
  fallback: ReasoningEffortSetting = 'auto',
  allowedOptions?: readonly ReasoningEffortSetting[]
): Promise<ReasoningEffortSetting> {
  const byModel = await loadMobileModelReasoningEffortMap()
  const remembered = resolveReasoningEffortFromMap(byModel, providerId, modelId)
  if (remembered !== 'auto' && isAllowedEffort(remembered, allowedOptions)) {
    return remembered
  }
  return isAllowedEffort(fallback, allowedOptions) ? fallback : 'auto'
}

export async function syncMobileSessionReasoningEffortOverride(
  sessionId: string | null,
  value: ReasoningEffortSetting
): Promise<void> {
  memoryOverride = value
  if (!sessionId) return
  const map = parseReasoningEffortMap(await AsyncStorage.getItem(SESSION_MAP_KEY))
  const next = { ...map }
  if (value === 'auto') delete next[sessionId]
  else next[sessionId] = value
  await AsyncStorage.setItem(SESSION_MAP_KEY, JSON.stringify(next))
}

export async function saveMobileSessionReasoningEffort(
  sessionId: string | null,
  providerId: string | null | undefined,
  modelId: string | null | undefined,
  value: ReasoningEffortSetting
): Promise<void> {
  await syncMobileSessionReasoningEffortOverride(sessionId, value)
  if (providerId && modelId) {
    const map = parseReasoningEffortMap(await AsyncStorage.getItem(REASONING_EFFORT_BY_MODEL_KEY))
    await AsyncStorage.setItem(
      REASONING_EFFORT_BY_MODEL_KEY,
      JSON.stringify(nextReasoningEffortMap(map, providerId, modelId, value))
    )
  }
}

export function applyMobileSessionReasoningEffort<T extends Record<string, unknown>>(
  userConfig: T,
  override?: string | null
): T {
  return applySessionReasoningEffort(userConfig, override ?? memoryOverride)
}
