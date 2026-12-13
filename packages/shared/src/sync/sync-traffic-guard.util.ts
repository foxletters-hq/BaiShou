/**
 * 同步流量护栏：移动数据下是否弹出蜂窝流量警告。
 * Wi-Fi / unknown 不提示（宁可漏报不可误报）；桌面 isMetered 恒 false。
 *
 * S1 是 UI 护栏（确认弹窗），不是传输硬拦截——用户仍可选择继续同步。
 */

export type SyncTrafficThresholdUnit = 'MB' | 'GB'

export const DEFAULT_SYNC_TRAFFIC_PROMPT_ENABLED = true
/** 默认阈值 50 MB */
export const DEFAULT_SYNC_TRAFFIC_THRESHOLD_MB = 50
/** IEC 二进制换算：1 MB = 1024 * 1024 B，1 GB = 1024 MB */
export const SYNC_TRAFFIC_MB_PER_GB = 1024
export const SYNC_TRAFFIC_BYTES_PER_MB = 1024 * 1024
export const SYNC_TRAFFIC_MIN_THRESHOLD_MB = 1
export const SYNC_TRAFFIC_MAX_THRESHOLD_MB = 10 * SYNC_TRAFFIC_MB_PER_GB
export const SYNC_TRAFFIC_MAX_THRESHOLD_GB = SYNC_TRAFFIC_MAX_THRESHOLD_MB / SYNC_TRAFFIC_MB_PER_GB
export const DEFAULT_SYNC_TRAFFIC_THRESHOLD_BYTES =
  DEFAULT_SYNC_TRAFFIC_THRESHOLD_MB * SYNC_TRAFFIC_BYTES_PER_MB

export function isSyncTrafficThresholdUnit(value: unknown): value is SyncTrafficThresholdUnit {
  return value === 'MB' || value === 'GB'
}

export function normalizeSyncTrafficThresholdMb(rawMb: unknown): number {
  const parsed =
    typeof rawMb === 'number' && Number.isFinite(rawMb)
      ? Math.round(rawMb)
      : DEFAULT_SYNC_TRAFFIC_THRESHOLD_MB
  return Math.max(SYNC_TRAFFIC_MIN_THRESHOLD_MB, Math.min(SYNC_TRAFFIC_MAX_THRESHOLD_MB, parsed))
}

export function syncTrafficThresholdMbToBytes(thresholdMb: number): number {
  const mb = Number.isFinite(thresholdMb)
    ? Math.max(0, thresholdMb)
    : DEFAULT_SYNC_TRAFFIC_THRESHOLD_MB
  return Math.round(mb * SYNC_TRAFFIC_BYTES_PER_MB)
}

export function convertSyncTrafficThresholdToMb(
  value: number,
  unit: SyncTrafficThresholdUnit
): number | null {
  if (!Number.isFinite(value) || value <= 0) return null
  const rawMb = unit === 'GB' ? value * SYNC_TRAFFIC_MB_PER_GB : value
  return normalizeSyncTrafficThresholdMb(rawMb)
}

export function sanitizeSyncTrafficThresholdInputText(
  rawText: string,
  unit: SyncTrafficThresholdUnit
): string {
  if (unit === 'MB') {
    return rawText.replace(/[^\d]/g, '')
  }
  const cleaned = rawText.replace(/[^\d.]/g, '')
  const dotIdx = cleaned.indexOf('.')
  if (dotIdx === -1) return cleaned
  const intPart = cleaned.slice(0, dotIdx)
  const fracPart = cleaned
    .slice(dotIdx + 1)
    .replace(/\./g, '')
    .slice(0, 2)
  return `${intPart}.${fracPart}`
}

export function parseSyncTrafficThresholdInput(
  rawText: string,
  unit: SyncTrafficThresholdUnit
): number | null {
  const trimmed = rawText.trim()
  if (!trimmed) return null
  if (unit === 'MB') {
    if (!/^\d+$/.test(trimmed)) return null
  } else if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    return null
  }
  const parsed = Number(trimmed)
  return convertSyncTrafficThresholdToMb(parsed, unit)
}

function formatSyncTrafficGbDisplay(thresholdMb: number): string {
  const gb = thresholdMb / SYNC_TRAFFIC_MB_PER_GB
  if (Number.isInteger(gb)) return String(gb)
  return Number(gb.toFixed(2)).toString()
}

export function resolveSyncTrafficDisplayValue(
  thresholdMb: number,
  preferredUnit?: SyncTrafficThresholdUnit | null
): { valueText: string; unit: SyncTrafficThresholdUnit } {
  const normalizedMb = normalizeSyncTrafficThresholdMb(thresholdMb)
  const unit: SyncTrafficThresholdUnit = isSyncTrafficThresholdUnit(preferredUnit)
    ? preferredUnit
    : normalizedMb >= SYNC_TRAFFIC_MB_PER_GB && normalizedMb % SYNC_TRAFFIC_MB_PER_GB === 0
      ? 'GB'
      : 'MB'
  const valueText = unit === 'GB' ? formatSyncTrafficGbDisplay(normalizedMb) : String(normalizedMb)
  return { valueText, unit }
}

export function switchSyncTrafficThresholdUnit(
  currentThresholdMb: number,
  currentInputText: string,
  fromUnit: SyncTrafficThresholdUnit,
  toUnit: SyncTrafficThresholdUnit
): { thresholdMb: number; valueText: string; unit: SyncTrafficThresholdUnit } {
  const normalizedCurrentMb = normalizeSyncTrafficThresholdMb(currentThresholdMb)
  if (fromUnit === toUnit) {
    return {
      thresholdMb: normalizedCurrentMb,
      ...resolveSyncTrafficDisplayValue(normalizedCurrentMb, toUnit)
    }
  }

  if (fromUnit === 'MB' && toUnit === 'GB') {
    if (normalizedCurrentMb >= SYNC_TRAFFIC_MB_PER_GB) {
      return {
        thresholdMb: normalizedCurrentMb,
        valueText: formatSyncTrafficGbDisplay(normalizedCurrentMb),
        unit: 'GB'
      }
    }
    const trimmed = currentInputText.trim()
    const rawNum = /^\d+(\.\d+)?$/.test(trimmed) ? Number(trimmed) : Number.NaN
    if (Number.isFinite(rawNum) && rawNum > 0 && rawNum <= SYNC_TRAFFIC_MAX_THRESHOLD_GB) {
      const nextMb = convertSyncTrafficThresholdToMb(rawNum, 'GB') ?? SYNC_TRAFFIC_MB_PER_GB
      return {
        thresholdMb: nextMb,
        valueText: formatSyncTrafficGbDisplay(nextMb),
        unit: 'GB'
      }
    }
    return {
      thresholdMb: SYNC_TRAFFIC_MB_PER_GB,
      valueText: '1',
      unit: 'GB'
    }
  }

  const resolvedMb = parseSyncTrafficThresholdInput(currentInputText, 'GB') ?? normalizedCurrentMb
  return {
    thresholdMb: resolvedMb,
    valueText: String(resolvedMb),
    unit: 'MB'
  }
}

export function shouldWarnCellularSyncTraffic(input: {
  enabled: boolean
  thresholdBytes: number
  isMetered: boolean
  totalUploadBytes: number
  totalDownloadBytes: number
}): boolean {
  if (!input.enabled || !input.isMetered) return false
  const threshold =
    Number.isFinite(input.thresholdBytes) && input.thresholdBytes >= 0
      ? input.thresholdBytes
      : DEFAULT_SYNC_TRAFFIC_THRESHOLD_BYTES
  const uploadBytes = Number.isFinite(input.totalUploadBytes)
    ? Math.max(0, input.totalUploadBytes)
    : 0
  const downloadBytes = Number.isFinite(input.totalDownloadBytes)
    ? Math.max(0, input.totalDownloadBytes)
    : 0
  const total = uploadBytes + downloadBytes
  // 文案为「超过」阈值才提示，故用严格大于（恰好等于不警告）
  return total > threshold
}
