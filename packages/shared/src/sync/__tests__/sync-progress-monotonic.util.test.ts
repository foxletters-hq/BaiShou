import { describe, expect, it } from 'vitest'
import {
  advanceMonotonicSyncPercent,
  mapSyncPhaseProgressToPercent
} from '../sync-progress-monotonic.util'

describe('sync-progress-monotonic.util', () => {
  it('interpolates large single-file byte progress smoothly during syncing phase', () => {
    const p0 = mapSyncPhaseProgressToPercent({
      phase: 'syncing',
      current: 0,
      total: 1,
      fileBytesDone: 0,
      fileBytesTotal: 10_000_000
    })
    const p25 = mapSyncPhaseProgressToPercent({
      phase: 'syncing',
      current: 0,
      total: 1,
      fileBytesDone: 2_500_000,
      fileBytesTotal: 10_000_000
    })
    const p50 = mapSyncPhaseProgressToPercent({
      phase: 'syncing',
      current: 0,
      total: 1,
      fileBytesDone: 5_000_000,
      fileBytesTotal: 10_000_000
    })
    const p90 = mapSyncPhaseProgressToPercent({
      phase: 'syncing',
      current: 0,
      total: 1,
      fileBytesDone: 9_000_000,
      fileBytesTotal: 10_000_000
    })

    expect(p0).toBe(18)
    expect(p25).toBeGreaterThan(p0)
    expect(p50).toBeGreaterThan(p25)
    expect(p90).toBeGreaterThan(p50)
    expect(p90).toBeLessThan(95)
  })

  it('supports optional phase events from mobile incremental engine monotonically', () => {
    let pct: number | null = null
    pct = advanceMonotonicSyncPercent(pct, { phase: 'comparing', current: 1, total: 1 })
    expect(pct).toBe(18)

    pct = advanceMonotonicSyncPercent(pct, {
      phase: 'syncing',
      current: 1,
      total: 4,
      fileBytesDone: 512 * 1024,
      fileBytesTotal: 1024 * 1024
    })
    expect(pct).toBe(47)

    // Out-of-order smaller tick never regresses monotonic percentage
    pct = advanceMonotonicSyncPercent(pct, { phase: 'syncing', current: 1, total: 4 })
    expect(pct).toBe(47)

    pct = advanceMonotonicSyncPercent(pct, { phase: 'finalizing', current: 1, total: 1 })
    expect(pct).toBe(99)

    expect(advanceMonotonicSyncPercent(pct, null)).toBeNull()
  })
})
