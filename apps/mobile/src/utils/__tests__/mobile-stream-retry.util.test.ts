import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { TFunction } from 'i18next'

const { appStateListeners, mockAppState, mockPlatform, mockGetStatus } = vi.hoisted(() => {
  const listeners = new Set<(state: string) => void>()
  return {
    appStateListeners: listeners,
    mockAppState: {
      currentState: 'active' as string,
      addEventListener: vi.fn((_event: string, listener: (state: string) => void) => {
        listeners.add(listener)
        return {
          remove: () => {
            listeners.delete(listener)
          }
        }
      })
    },
    mockPlatform: { OS: 'android' as string },
    mockGetStatus: vi.fn(() => ({
      ignoringBatteryOptimizations: false,
      notificationsEnabled: true,
      keepAliveActive: false,
      oemKey: 'honor' as const,
      sdkInt: 35
    }))
  }
})

vi.mock('react-native', () => ({
  AppState: mockAppState,
  Platform: mockPlatform
}))

vi.mock('../../services/mobile-agent-keep-alive.service', () => ({
  getMobileBackgroundKeepAliveStatus: () => mockGetStatus(),
  isAggressiveBackgroundOem: (key: string) => key !== 'generic'
}))

import {
  maybeShowBackgroundDisconnectKeepAliveHint,
  resetMobileStreamRetryHintsForTests,
  trackStreamBackgroundExposure,
  waitForMobileStreamRetryWindow
} from '../mobile-stream-retry.util'

describe('mobile-stream-retry.util', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    appStateListeners.clear()
    mockAppState.currentState = 'active'
    mockPlatform.OS = 'android'
    resetMobileStreamRetryHintsForTests()
  })

  it('waits foreground backoff and retries when active', async () => {
    const ok = await waitForMobileStreamRetryWindow({
      attempt: 1,
      maxRetries: 2,
      delays: { foregroundBaseMs: 5 }
    })
    expect(ok).toBe(true)
  })

  it('wakes final background retry when app returns to foreground', async () => {
    mockAppState.currentState = 'background'
    const promise = waitForMobileStreamRetryWindow({
      attempt: 2,
      maxRetries: 2,
      delays: {
        backgroundResumeMaxMs: 5_000,
        foregroundThawMs: 5
      }
    })

    // Simulate user returning from background after Honor froze background socket
    mockAppState.currentState = 'active'
    for (const listener of appStateListeners) {
      listener('active')
    }

    await expect(promise).resolves.toBe(true)
    expect(appStateListeners.size).toBe(0)
  })

  it('cancels retry wait immediately when abort signal fires', async () => {
    mockAppState.currentState = 'background'
    const controller = new AbortController()
    const promise = waitForMobileStreamRetryWindow({
      attempt: 2,
      maxRetries: 2,
      signal: controller.signal,
      delays: { backgroundResumeMaxMs: 5_000, foregroundThawMs: 5 }
    })

    controller.abort()
    await expect(promise).resolves.toBe(false)
    expect(appStateListeners.size).toBe(0)
  })

  it('tracks whether the stream experienced background transition', () => {
    const tracker = trackStreamBackgroundExposure()
    expect(tracker.wasBackgrounded()).toBe(false)
    for (const listener of appStateListeners) {
      listener('background')
    }
    expect(tracker.wasBackgrounded()).toBe(true)
    tracker.dispose()
    expect(appStateListeners.size).toBe(0)
  })

  it('shows generic background disconnect hint with cooldown', () => {
    const showWarning = vi.fn()
    const t = ((_key: string, fallback?: string) => fallback ?? _key) as unknown as TFunction

    const shown1 = maybeShowBackgroundDisconnectKeepAliveHint({
      wentBackground: true,
      toast: { showWarning },
      t,
      nowMs: 1_000_000
    })
    expect(shown1).toBe(true)
    expect(showWarning).toHaveBeenCalledWith(expect.stringContaining('后台保活权限'))
    expect(showWarning).not.toHaveBeenCalledWith(expect.stringContaining('荣耀'))

    // Within 10-minute cooldown: does not spam
    const shown2 = maybeShowBackgroundDisconnectKeepAliveHint({
      wentBackground: true,
      toast: { showWarning },
      t,
      nowMs: 1_100_000
    })
    expect(shown2).toBe(false)
    expect(showWarning).toHaveBeenCalledTimes(1)
  })
})
