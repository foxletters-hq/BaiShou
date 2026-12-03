import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  DIARY_SYNC_INITIAL_WAVE_RATIO,
  resolveOfficialCloudMobileWaveRatio
} from '../diary-sync-cloud-wave.util'

const here = dirname(fileURLToPath(import.meta.url))
const mobileSrcRoot = join(here, '..', '..', '..', '..')

describe('Official cloud mobile rising wave progress', () => {
  it('starts at gentle initial water level and advances monotonically up to 99% while syncing', () => {
    let ratio = resolveOfficialCloudMobileWaveRatio(0, null)
    expect(ratio).toBe(DIARY_SYNC_INITIAL_WAVE_RATIO)

    ratio = resolveOfficialCloudMobileWaveRatio(ratio, 5)
    expect(ratio).toBe(DIARY_SYNC_INITIAL_WAVE_RATIO)

    ratio = resolveOfficialCloudMobileWaveRatio(ratio, 38)
    expect(ratio).toBeCloseTo(0.38, 5)

    // Never drops backwards if a transient lower percentage arrives
    ratio = resolveOfficialCloudMobileWaveRatio(ratio, 20)
    expect(ratio).toBeCloseTo(0.38, 5)

    ratio = resolveOfficialCloudMobileWaveRatio(ratio, 100)
    expect(ratio).toBeCloseTo(0.99, 5)
  })

  it('wires background auto-sync progress into IncrementalSyncProvider and DiarySyncCloudButton wave', () => {
    const autoSyncSrc = readFileSync(
      join(mobileSrcRoot, 'providers', 'useOfficialCloudAutoSync.ts'),
      'utf8'
    )
    expect(autoSyncSrc).toContain('onAutoSyncProgressRef.current?.(p)')
    expect(autoSyncSrc).not.toContain('incrementalSyncService.sync(() => {})')

    const providerSrc = readFileSync(
      join(mobileSrcRoot, 'providers', 'IncrementalSyncProvider.tsx'),
      'utf8'
    )
    expect(providerSrc).toContain('syncProgressPercent')
    expect(providerSrc).toContain('onAutoSyncProgress: reportSyncProgress')

    const buttonSrc = readFileSync(
      join(mobileSrcRoot, 'screens', 'DiaryScreen', 'components', 'DiarySyncCloudButton.tsx'),
      'utf8'
    )
    expect(buttonSrc).toContain('showOfficialWave')
    expect(buttonSrc).toContain('isSelfHostedSyncing')
    expect(buttonSrc).toContain('toValue: 1')
  })
})
