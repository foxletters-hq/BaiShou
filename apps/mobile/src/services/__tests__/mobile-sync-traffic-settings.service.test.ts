import { beforeEach, describe, expect, it, vi } from 'vitest'

const storageMap = new Map<string, string>()
let pendingDelayMs = 0

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async (key: string) => storageMap.get(key) ?? null),
    setItem: vi.fn(async (key: string, value: string) => {
      if (pendingDelayMs > 0) {
        const delay = pendingDelayMs
        await new Promise((resolve) => setTimeout(resolve, delay))
      }
      storageMap.set(key, value)
    })
  }
}))

import { shouldWarnCellularSyncTraffic, syncTrafficThresholdMbToBytes } from '@baishou/shared'
import {
  clearSyncTrafficSettingsCacheForTests,
  getSyncTrafficSettings,
  normalizeSyncTrafficSettings,
  saveSyncTrafficSettings
} from '../mobile-sync-traffic-settings.service'

describe('mobile-sync-traffic-settings.service', () => {
  beforeEach(() => {
    storageMap.clear()
    pendingDelayMs = 0
    clearSyncTrafficSettingsCacheForTests()
  })

  it('returns default settings (enabled=true, thresholdMb=50) when storage is empty', async () => {
    const settings = await getSyncTrafficSettings()
    expect(settings).toEqual({ enabled: true, thresholdMb: 50 })
  })

  it('remains backward compatible with legacy stored payloads without thresholdUnit', async () => {
    storageMap.set(
      'baishou_sync_traffic_settings',
      JSON.stringify({ enabled: true, thresholdMb: 2048 })
    )
    const loaded = await getSyncTrafficSettings()
    expect(loaded).toEqual({ enabled: true, thresholdMb: 2048 })
  })

  it('persists GB unit preference alongside MB storage and validates range [1, 10240]', async () => {
    const saved = await saveSyncTrafficSettings({
      enabled: true,
      thresholdMb: 1536,
      thresholdUnit: 'GB'
    })
    expect(saved).toEqual({ enabled: true, thresholdMb: 1536, thresholdUnit: 'GB' })

    clearSyncTrafficSettingsCacheForTests()
    const reloaded = await getSyncTrafficSettings()
    expect(reloaded).toEqual({ enabled: true, thresholdMb: 1536, thresholdUnit: 'GB' })

    expect(normalizeSyncTrafficSettings({ thresholdMb: 0 })).toEqual({
      enabled: true,
      thresholdMb: 1
    })
    expect(normalizeSyncTrafficSettings({ thresholdMb: 999999, thresholdUnit: 'GB' })).toEqual({
      enabled: true,
      thresholdMb: 10240,
      thresholdUnit: 'GB'
    })
  })

  it('serializes concurrent saveSyncTrafficSettings writes without clobbering earlier field changes', async () => {
    await getSyncTrafficSettings()
    pendingDelayMs = 15
    const p1 = saveSyncTrafficSettings({ thresholdMb: 2048, thresholdUnit: 'GB' })
    pendingDelayMs = 1
    const p2 = saveSyncTrafficSettings({ enabled: false })
    await Promise.all([p1, p2])

    const inMemory = await getSyncTrafficSettings()
    expect(inMemory).toEqual({ enabled: false, thresholdMb: 2048, thresholdUnit: 'GB' })

    clearSyncTrafficSettingsCacheForTests()
    const persisted = await getSyncTrafficSettings()
    expect(persisted).toEqual({ enabled: false, thresholdMb: 2048, thresholdUnit: 'GB' })
  })

  it('integrates persisted thresholdMb with cellular warning guard strictly', async () => {
    await saveSyncTrafficSettings({ enabled: true, thresholdMb: 1024, thresholdUnit: 'GB' })
    const settings = await getSyncTrafficSettings()
    const thresholdBytes = syncTrafficThresholdMbToBytes(settings.thresholdMb)

    expect(
      shouldWarnCellularSyncTraffic({
        enabled: settings.enabled,
        thresholdBytes,
        isMetered: true,
        totalUploadBytes: 512 * 1024 * 1024,
        totalDownloadBytes: 512 * 1024 * 1024
      })
    ).toBe(false)

    expect(
      shouldWarnCellularSyncTraffic({
        enabled: settings.enabled,
        thresholdBytes,
        isMetered: true,
        totalUploadBytes: 512 * 1024 * 1024,
        totalDownloadBytes: 512 * 1024 * 1024 + 1
      })
    ).toBe(true)

    await saveSyncTrafficSettings({ enabled: false })
    const disabledSettings = await getSyncTrafficSettings()
    expect(
      shouldWarnCellularSyncTraffic({
        enabled: disabledSettings.enabled,
        thresholdBytes: syncTrafficThresholdMbToBytes(disabledSettings.thresholdMb),
        isMetered: true,
        totalUploadBytes: 2 * 1024 * 1024 * 1024,
        totalDownloadBytes: 0
      })
    ).toBe(false)
  })
})
