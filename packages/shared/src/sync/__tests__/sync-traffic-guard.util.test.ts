import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SYNC_TRAFFIC_PROMPT_ENABLED,
  DEFAULT_SYNC_TRAFFIC_THRESHOLD_BYTES,
  DEFAULT_SYNC_TRAFFIC_THRESHOLD_MB,
  SYNC_TRAFFIC_MAX_THRESHOLD_MB,
  SYNC_TRAFFIC_MB_PER_GB,
  convertSyncTrafficThresholdToMb,
  normalizeSyncTrafficThresholdMb,
  parseSyncTrafficThresholdInput,
  resolveSyncTrafficDisplayValue,
  sanitizeSyncTrafficThresholdInputText,
  shouldWarnCellularSyncTraffic,
  switchSyncTrafficThresholdUnit,
  syncTrafficThresholdMbToBytes
} from '../sync-traffic-guard.util'

describe('sync-traffic-guard.util', () => {
  it('uses IEC 1024-based conversion and defaults threshold to 50 MB', () => {
    expect(DEFAULT_SYNC_TRAFFIC_PROMPT_ENABLED).toBe(true)
    expect(DEFAULT_SYNC_TRAFFIC_THRESHOLD_MB).toBe(50)
    expect(SYNC_TRAFFIC_MB_PER_GB).toBe(1024)
    expect(DEFAULT_SYNC_TRAFFIC_THRESHOLD_BYTES).toBe(50 * 1024 * 1024)
    expect(syncTrafficThresholdMbToBytes(50)).toBe(50 * 1024 * 1024)
    expect(syncTrafficThresholdMbToBytes(1024)).toBe(1024 * 1024 * 1024)
    expect(syncTrafficThresholdMbToBytes(-1)).toBe(0)
    expect(syncTrafficThresholdMbToBytes(Number.NaN)).toBe(50 * 1024 * 1024)
  })

  it('does not warn on Wi-Fi / unknown (isMetered false)', () => {
    expect(
      shouldWarnCellularSyncTraffic({
        enabled: true,
        thresholdBytes: 1024,
        isMetered: false,
        totalUploadBytes: 10_000_000,
        totalDownloadBytes: 10_000_000
      })
    ).toBe(false)
  })

  it('does not warn when feature disabled', () => {
    expect(
      shouldWarnCellularSyncTraffic({
        enabled: false,
        thresholdBytes: 1024,
        isMetered: true,
        totalUploadBytes: 10_000_000,
        totalDownloadBytes: 0
      })
    ).toBe(false)
  })

  it('warns strictly when metered and upload + download exceeds threshold (exact equality does not warn)', () => {
    const fiftyMbBytes = syncTrafficThresholdMbToBytes(50)
    // 超过阈值（52 MB > 50 MB）触发
    expect(
      shouldWarnCellularSyncTraffic({
        enabled: true,
        thresholdBytes: fiftyMbBytes,
        isMetered: true,
        totalUploadBytes: 12 * 1024 * 1024,
        totalDownloadBytes: 40 * 1024 * 1024
      })
    ).toBe(true)

    // 恰好超过 1 字节触发
    expect(
      shouldWarnCellularSyncTraffic({
        enabled: true,
        thresholdBytes: fiftyMbBytes,
        isMetered: true,
        totalUploadBytes: 10 * 1024 * 1024 + 1,
        totalDownloadBytes: 40 * 1024 * 1024
      })
    ).toBe(true)

    // 恰好等于阈值不触发
    expect(
      shouldWarnCellularSyncTraffic({
        enabled: true,
        thresholdBytes: fiftyMbBytes,
        isMetered: true,
        totalUploadBytes: 10 * 1024 * 1024,
        totalDownloadBytes: 40 * 1024 * 1024
      })
    ).toBe(false)

    // 1 GB 阈值边界校验（1024 MB = 1,073,741,824 B）
    const oneGbBytes = syncTrafficThresholdMbToBytes(convertSyncTrafficThresholdToMb(1, 'GB')!)
    expect(
      shouldWarnCellularSyncTraffic({
        enabled: true,
        thresholdBytes: oneGbBytes,
        isMetered: true,
        totalUploadBytes: 1024 * 1024 * 1024,
        totalDownloadBytes: 0
      })
    ).toBe(false)
    expect(
      shouldWarnCellularSyncTraffic({
        enabled: true,
        thresholdBytes: oneGbBytes,
        isMetered: true,
        totalUploadBytes: 1024 * 1024 * 1024,
        totalDownloadBytes: 1
      })
    ).toBe(true)

    // 非法字节值（NaN / Infinity / 负数）安全归零不误报
    expect(
      shouldWarnCellularSyncTraffic({
        enabled: true,
        thresholdBytes: fiftyMbBytes,
        isMetered: true,
        totalUploadBytes: Number.POSITIVE_INFINITY,
        totalDownloadBytes: Number.NaN
      })
    ).toBe(false)
  })

  it('normalizes, converts, sanitizes, and parses MB / GB threshold inputs accurately', () => {
    expect(normalizeSyncTrafficThresholdMb(undefined)).toBe(50)
    expect(normalizeSyncTrafficThresholdMb(0)).toBe(1)
    expect(normalizeSyncTrafficThresholdMb(99999)).toBe(SYNC_TRAFFIC_MAX_THRESHOLD_MB)
    expect(normalizeSyncTrafficThresholdMb(1536)).toBe(1536)

    expect(convertSyncTrafficThresholdToMb(0, 'MB')).toBeNull()
    expect(convertSyncTrafficThresholdToMb(-5, 'GB')).toBeNull()
    expect(convertSyncTrafficThresholdToMb(1, 'GB')).toBe(1024)
    expect(convertSyncTrafficThresholdToMb(1.5, 'GB')).toBe(1536)
    expect(convertSyncTrafficThresholdToMb(0.5, 'GB')).toBe(512)
    expect(convertSyncTrafficThresholdToMb(12, 'GB')).toBe(10240)

    expect(sanitizeSyncTrafficThresholdInputText('50a.8', 'MB')).toBe('508')
    expect(sanitizeSyncTrafficThresholdInputText('1.25.9', 'GB')).toBe('1.25')

    expect(parseSyncTrafficThresholdInput('', 'MB')).toBeNull()
    expect(parseSyncTrafficThresholdInput('0', 'MB')).toBeNull()
    expect(parseSyncTrafficThresholdInput('1.', 'GB')).toBeNull()
    expect(parseSyncTrafficThresholdInput('1e3', 'MB')).toBeNull()
    expect(parseSyncTrafficThresholdInput('120', 'MB')).toBe(120)
    expect(parseSyncTrafficThresholdInput('2.5', 'GB')).toBe(2560)
  })

  it('resolves smart display units and switches cleanly between MB and GB', () => {
    // 兼容旧存储（未存 thresholdUnit）：1024 整数倍智能回显为 GB，否则 MB
    expect(resolveSyncTrafficDisplayValue(50)).toEqual({ valueText: '50', unit: 'MB' })
    expect(resolveSyncTrafficDisplayValue(1024)).toEqual({ valueText: '1', unit: 'GB' })
    expect(resolveSyncTrafficDisplayValue(2048)).toEqual({ valueText: '2', unit: 'GB' })
    expect(resolveSyncTrafficDisplayValue(1536)).toEqual({ valueText: '1536', unit: 'MB' })

    // 显式偏好单位优先回显
    expect(resolveSyncTrafficDisplayValue(1024, 'MB')).toEqual({ valueText: '1024', unit: 'MB' })
    expect(resolveSyncTrafficDisplayValue(1536, 'GB')).toEqual({ valueText: '1.5', unit: 'GB' })
    expect(resolveSyncTrafficDisplayValue(512, 'GB')).toEqual({ valueText: '0.5', unit: 'GB' })

    // 默认 50 MB 切到 GB -> 合理切到 1 GB（不出现 0.05 GB 也不超上限）
    expect(switchSyncTrafficThresholdUnit(50, '50', 'MB', 'GB')).toEqual({
      thresholdMb: 1024,
      valueText: '1',
      unit: 'GB'
    })
    // 用户先输入 2 再切 GB -> 2 GB (2048 MB)
    expect(switchSyncTrafficThresholdUnit(50, '2', 'MB', 'GB')).toEqual({
      thresholdMb: 2048,
      valueText: '2',
      unit: 'GB'
    })
    // 2048 MB 切 GB -> 2 GB
    expect(switchSyncTrafficThresholdUnit(2048, '2048', 'MB', 'GB')).toEqual({
      thresholdMb: 2048,
      valueText: '2',
      unit: 'GB'
    })
    // 1.5 GB 切 MB -> 1536 MB
    expect(switchSyncTrafficThresholdUnit(1536, '1.5', 'GB', 'MB')).toEqual({
      thresholdMb: 1536,
      valueText: '1536',
      unit: 'MB'
    })
  })
})
