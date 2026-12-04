import AsyncStorage from '@react-native-async-storage/async-storage'
import {
  DEFAULT_SYNC_TRAFFIC_PROMPT_ENABLED,
  DEFAULT_SYNC_TRAFFIC_THRESHOLD_MB,
  isSyncTrafficThresholdUnit,
  normalizeSyncTrafficThresholdMb,
  type SyncTrafficThresholdUnit
} from '@baishou/shared'

const STORAGE_KEY = 'baishou_sync_traffic_settings'

export interface SyncTrafficSettings {
  /** 移动数据超阈值时是否提示；默认开 */
  enabled: boolean
  /** 提示阈值（MB，1 ~ 10240）；默认 50 */
  thresholdMb: number
  /** 用户偏好的展示单位（可选，兼容旧存储格式） */
  thresholdUnit?: SyncTrafficThresholdUnit
}

const DEFAULT_SETTINGS: SyncTrafficSettings = {
  enabled: DEFAULT_SYNC_TRAFFIC_PROMPT_ENABLED,
  thresholdMb: DEFAULT_SYNC_TRAFFIC_THRESHOLD_MB
}

let memoryCache: SyncTrafficSettings | null = null
let pendingWriteChain: Promise<void> = Promise.resolve()

export function normalizeSyncTrafficSettings(
  raw: Partial<SyncTrafficSettings> | null | undefined
): SyncTrafficSettings {
  const enabled =
    typeof raw?.enabled === 'boolean' ? raw.enabled : DEFAULT_SYNC_TRAFFIC_PROMPT_ENABLED
  const thresholdMb = normalizeSyncTrafficThresholdMb(raw?.thresholdMb)
  const thresholdUnit = isSyncTrafficThresholdUnit(raw?.thresholdUnit)
    ? raw.thresholdUnit
    : undefined
  return thresholdUnit ? { enabled, thresholdMb, thresholdUnit } : { enabled, thresholdMb }
}

export async function getSyncTrafficSettings(): Promise<SyncTrafficSettings> {
  if (memoryCache) return memoryCache
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY)
    if (!raw) {
      memoryCache = { ...DEFAULT_SETTINGS }
      return memoryCache
    }
    memoryCache = normalizeSyncTrafficSettings(JSON.parse(raw) as Partial<SyncTrafficSettings>)
    return memoryCache
  } catch {
    memoryCache = { ...DEFAULT_SETTINGS }
    return memoryCache
  }
}

export async function saveSyncTrafficSettings(
  next: Partial<SyncTrafficSettings>
): Promise<SyncTrafficSettings> {
  const base = memoryCache ?? (await getSyncTrafficSettings())
  const merged = normalizeSyncTrafficSettings({ ...base, ...next })
  memoryCache = merged
  const serialized = JSON.stringify(merged)
  const writeOp = pendingWriteChain
    .catch(() => {})
    .then(async () => {
      try {
        await AsyncStorage.setItem(STORAGE_KEY, serialized)
      } catch {
        // 内存缓存仍可用
      }
    })
  pendingWriteChain = writeOp
  await writeOp
  return merged
}

/** 仅测试用：清空内存缓存与写队列 */
export function clearSyncTrafficSettingsCacheForTests(): void {
  memoryCache = null
  pendingWriteChain = Promise.resolve()
}
