import { describe, expect, it } from 'vitest'
import {
  clampDrawerProgress,
  computeDrawerSettleDuration,
  DRAWER_CLOSE_MS,
  DRAWER_OPEN_MS,
  DRAWER_SWIPE_MIN_SETTLE_MS,
  resolveDrawerCloseFromSwipe,
  resolveDrawerOpenFromSwipe
} from '../agent-drawer.motion'

describe('agent-drawer.motion', () => {
  it('clamps progress strictly within [0, 1]', () => {
    expect(clampDrawerProgress(-0.4)).toBe(0)
    expect(clampDrawerProgress(0)).toBe(0)
    expect(clampDrawerProgress(0.35)).toBe(0.35)
    expect(clampDrawerProgress(1)).toBe(1)
    expect(clampDrawerProgress(1.8)).toBe(1)
  })

  it('opens drawer when dragged past progress/distance threshold or fast right fling', () => {
    expect(resolveDrawerOpenFromSwipe(0.35, 98, 50)).toBe(true)
    expect(resolveDrawerOpenFromSwipe(0.2, 60, 0)).toBe(true)
    expect(resolveDrawerOpenFromSwipe(0.14, 38, 420)).toBe(true)
    expect(resolveDrawerOpenFromSwipe(0.15, 28, 800)).toBe(false)
    expect(resolveDrawerOpenFromSwipe(0.18, 40, 120)).toBe(false)
  })

  it('closes drawer when dragged past close threshold or fast left fling', () => {
    expect(resolveDrawerCloseFromSwipe(0.65, -98, -20)).toBe(true)
    expect(resolveDrawerCloseFromSwipe(0.85, -40, -450)).toBe(true)
    expect(resolveDrawerCloseFromSwipe(0.92, -20, -600)).toBe(false)
    expect(resolveDrawerCloseFromSwipe(0.8, -50, -100)).toBe(false)
  })

  it('computes proportional settle duration bounded by [minSettle, baseDuration]', () => {
    expect(computeDrawerSettleDuration(1, 1, DRAWER_OPEN_MS)).toBe(0)
    expect(computeDrawerSettleDuration(0, 0, DRAWER_CLOSE_MS)).toBe(0)
    expect(computeDrawerSettleDuration(0, 1, DRAWER_OPEN_MS)).toBe(DRAWER_OPEN_MS)
    expect(computeDrawerSettleDuration(0.5, 1, DRAWER_OPEN_MS)).toBe(Math.round(DRAWER_OPEN_MS / 2))
    expect(computeDrawerSettleDuration(0.95, 1, DRAWER_OPEN_MS)).toBe(DRAWER_SWIPE_MIN_SETTLE_MS)
    expect(computeDrawerSettleDuration(0.1, 0, DRAWER_CLOSE_MS)).toBe(DRAWER_SWIPE_MIN_SETTLE_MS)
  })
})
