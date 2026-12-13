import { describe, it, expect, vi, beforeEach } from 'vitest'
import { AppState, Platform, type AppStateStatus } from 'react-native'
import * as serverModule from 'expo-baishou-server'
import {
  acquireAgentStreamKeepAlive,
  heartbeatAgentStreamKeepAlive,
  releaseAgentStreamKeepAlive,
  checkAgentStreamKeepAliveActive,
  getMobileBackgroundKeepAliveStatus,
  isAggressiveBackgroundOem,
  requestMobileIgnoreBatteryOptimizations,
  openMobileOemBackgroundSettings,
  openMobileNotificationSettings,
  resetAgentStreamKeepAliveForTests
} from '../mobile-agent-keep-alive.service'

const appStateListeners = new Set<(state: AppStateStatus) => void>()

vi.mock('expo-baishou-server', () => ({
  supportsBackgroundOnlyAgentKeepAlive: vi.fn(() => false),
  startAgentKeepAlive: vi.fn(),
  touchAgentKeepAlive: vi.fn(),
  stopAgentKeepAlive: vi.fn(),
  isAgentKeepAliveActive: vi.fn(),
  getBackgroundKeepAliveStatus: vi.fn(() => ({
    ignoringBatteryOptimizations: false,
    notificationsEnabled: true,
    keepAliveActive: false,
    oemKey: 'generic',
    sdkInt: 35
  })),
  requestIgnoreBatteryOptimizations: vi.fn(),
  openOemBackgroundSettings: vi.fn(),
  openAppNotificationSettings: vi.fn()
}))

vi.mock('react-native', () => ({
  Platform: {
    OS: 'android'
  },
  AppState: {
    currentState: 'active' as AppStateStatus,
    addEventListener: vi.fn((_event: string, listener: (state: AppStateStatus) => void) => {
      appStateListeners.add(listener)
      return {
        remove: () => {
          appStateListeners.delete(listener)
        }
      }
    })
  }
}))

vi.mock('@baishou/shared', () => ({
  logger: {
    debug: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    info: vi.fn()
  }
}))

function emitAppState(nextState: AppStateStatus) {
  ;(AppState as { currentState: AppStateStatus }).currentState = nextState
  for (const listener of Array.from(appStateListeners)) {
    listener(nextState)
  }
}

describe('mobile-agent-keep-alive.service', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    appStateListeners.clear()
    ;(AppState as { currentState: AppStateStatus }).currentState = 'active'
    vi.mocked(serverModule.supportsBackgroundOnlyAgentKeepAlive).mockReturnValue(false)
    resetAgentStreamKeepAliveForTests()
    Platform.OS = 'android'
  })

  it('does not show keep-alive notification while chatting in the foreground', () => {
    vi.mocked(serverModule.startAgentKeepAlive).mockReturnValue(true)

    acquireAgentStreamKeepAlive('session-fg')

    expect(serverModule.startAgentKeepAlive).not.toHaveBeenCalled()

    releaseAgentStreamKeepAlive('session-fg')
    expect(serverModule.stopAgentKeepAlive).not.toHaveBeenCalled()
  })

  it('starts notification only after moving to background while streaming, and dismisses it on foreground return', () => {
    vi.mocked(serverModule.startAgentKeepAlive).mockReturnValue(true)
    vi.mocked(serverModule.stopAgentKeepAlive).mockReturnValue(true)

    acquireAgentStreamKeepAlive('session-bg')
    expect(serverModule.startAgentKeepAlive).not.toHaveBeenCalled()

    // App goes to background while still streaming -> show notification
    emitAppState('background')
    expect(serverModule.startAgentKeepAlive).toHaveBeenCalledTimes(1)
    expect(serverModule.startAgentKeepAlive).toHaveBeenCalledWith(
      'session-bg',
      expect.stringContaining('生成回复'),
      expect.stringContaining('后台运行')
    )

    // User returns to foreground mid-stream -> dismiss notification immediately
    emitAppState('active')
    expect(serverModule.stopAgentKeepAlive).toHaveBeenCalledTimes(1)

    // User switches away again before stream finishes -> re-promote notification
    emitAppState('background')
    expect(serverModule.startAgentKeepAlive).toHaveBeenCalledTimes(2)

    // Stream finishes while backgrounded -> stop service and dismiss notification
    releaseAgentStreamKeepAlive('session-bg')
    expect(serverModule.stopAgentKeepAlive).toHaveBeenCalledTimes(2)
    expect(serverModule.stopAgentKeepAlive).toHaveBeenLastCalledWith('session-bg')
  })

  it('starts keep-alive immediately with custom title and content when already in background', () => {
    ;(AppState as { currentState: AppStateStatus }).currentState = 'background'
    vi.mocked(serverModule.startAgentKeepAlive).mockReturnValue(true)

    acquireAgentStreamKeepAlive('session-2', {
      title: '自定义标题',
      content: '自定义内容'
    })

    expect(serverModule.startAgentKeepAlive).toHaveBeenCalledWith(
      'session-2',
      '自定义标题',
      '自定义内容'
    )
  })

  it('forwards lease registration immediately when native background-only lifecycle is supported', () => {
    vi.mocked(serverModule.supportsBackgroundOnlyAgentKeepAlive).mockReturnValue(true)
    vi.mocked(serverModule.startAgentKeepAlive).mockReturnValue(true)
    vi.mocked(serverModule.stopAgentKeepAlive).mockReturnValue(true)

    acquireAgentStreamKeepAlive('session-native')
    expect(serverModule.startAgentKeepAlive).toHaveBeenCalledWith(
      'session-native',
      expect.stringContaining('生成回复'),
      expect.stringContaining('后台运行')
    )

    releaseAgentStreamKeepAlive('session-native')
    expect(serverModule.stopAgentKeepAlive).toHaveBeenCalledWith('session-native')
  })

  it('does nothing when Platform is not android', () => {
    Platform.OS = 'ios'
    ;(AppState as { currentState: AppStateStatus }).currentState = 'background'

    acquireAgentStreamKeepAlive('session-ios')
    releaseAgentStreamKeepAlive('session-ios')
    const active = checkAgentStreamKeepAliveActive()

    expect(serverModule.startAgentKeepAlive).not.toHaveBeenCalled()
    expect(serverModule.stopAgentKeepAlive).not.toHaveBeenCalled()
    expect(active).toBe(false)
  })

  it('handles native call throwing gracefully without bubbling exception', () => {
    ;(AppState as { currentState: AppStateStatus }).currentState = 'background'
    vi.mocked(serverModule.startAgentKeepAlive).mockImplementation(() => {
      throw new Error('Native error')
    })

    expect(() => {
      acquireAgentStreamKeepAlive('session-err')
    }).not.toThrow()
  })

  it('checks active state correctly', () => {
    vi.mocked(serverModule.isAgentKeepAliveActive).mockReturnValue(true)

    const active = checkAgentStreamKeepAliveActive()
    expect(active).toBe(true)
    expect(serverModule.isAgentKeepAliveActive).toHaveBeenCalled()
  })

  it('holds outer keep-alive lease across queued inbox turns without stopping service mid-drain', () => {
    ;(AppState as { currentState: AppStateStatus }).currentState = 'background'
    vi.mocked(serverModule.startAgentKeepAlive).mockReturnValue(true)
    vi.mocked(serverModule.stopAgentKeepAlive).mockReturnValue(true)

    // Outer drain acquires lease (count = 1)
    acquireAgentStreamKeepAlive('session-q')
    // Turn 1 acquires nested lease (count = 2)
    acquireAgentStreamKeepAlive('session-q')
    // Turn 1 finishes (count = 1) -> must NOT stop ForegroundService before Turn 2!
    releaseAgentStreamKeepAlive('session-q')
    expect(serverModule.stopAgentKeepAlive).not.toHaveBeenCalled()

    // Turn 2 acquires nested lease (count = 2) & finishes (count = 1)
    acquireAgentStreamKeepAlive('session-q')
    releaseAgentStreamKeepAlive('session-q')
    expect(serverModule.stopAgentKeepAlive).not.toHaveBeenCalled()

    // Outer drain finishes (count = 0) -> stops ForegroundService once
    releaseAgentStreamKeepAlive('session-q')
    expect(serverModule.stopAgentKeepAlive).toHaveBeenCalledTimes(1)
    expect(serverModule.stopAgentKeepAlive).toHaveBeenCalledWith('session-q')
  })

  it('supports force release on user stop even when nested leases are active', () => {
    ;(AppState as { currentState: AppStateStatus }).currentState = 'background'
    vi.mocked(serverModule.startAgentKeepAlive).mockReturnValue(true)
    vi.mocked(serverModule.stopAgentKeepAlive).mockReturnValue(true)

    acquireAgentStreamKeepAlive('session-stop')
    acquireAgentStreamKeepAlive('session-stop')
    releaseAgentStreamKeepAlive('session-stop', { force: true })

    expect(serverModule.stopAgentKeepAlive).toHaveBeenCalledTimes(1)
    expect(serverModule.stopAgentKeepAlive).toHaveBeenCalledWith('session-stop')
  })

  it('throttles keep-alive heartbeat touches to once per 60 seconds while background lease is active', () => {
    ;(AppState as { currentState: AppStateStatus }).currentState = 'background'
    vi.mocked(serverModule.startAgentKeepAlive).mockReturnValue(true)
    vi.mocked(serverModule.touchAgentKeepAlive).mockReturnValue(true)

    // Without active lease, heartbeat does not cross bridge
    expect(heartbeatAgentStreamKeepAlive('session-hb', 100_000)).toBe(false)
    expect(serverModule.touchAgentKeepAlive).not.toHaveBeenCalled()

    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(100_000)
    try {
      acquireAgentStreamKeepAlive('session-hb')
      // Within 60s window: throttled
      expect(heartbeatAgentStreamKeepAlive('session-hb', 130_000)).toBe(false)
      expect(serverModule.touchAgentKeepAlive).not.toHaveBeenCalled()

      // At 60s boundary: touches native service once
      expect(heartbeatAgentStreamKeepAlive('session-hb', 160_000)).toBe(true)
      expect(serverModule.touchAgentKeepAlive).toHaveBeenCalledTimes(1)
      expect(serverModule.touchAgentKeepAlive).toHaveBeenCalledWith('session-hb')

      // Again within 60s of previous touch: throttled
      expect(heartbeatAgentStreamKeepAlive('session-hb', 190_000)).toBe(false)
      expect(serverModule.touchAgentKeepAlive).toHaveBeenCalledTimes(1)
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('exposes Android keep-alive status and OEM settings helpers with iOS safe fallbacks', () => {
    vi.mocked(serverModule.requestIgnoreBatteryOptimizations).mockReturnValue(true)
    vi.mocked(serverModule.openOemBackgroundSettings).mockReturnValue(true)
    vi.mocked(serverModule.openAppNotificationSettings).mockReturnValue(true)

    const status = getMobileBackgroundKeepAliveStatus()
    expect(status.oemKey).toBe('generic')
    expect(isAggressiveBackgroundOem('xiaomi')).toBe(true)
    expect(isAggressiveBackgroundOem('generic')).toBe(false)
    expect(requestMobileIgnoreBatteryOptimizations()).toBe(true)
    expect(openMobileOemBackgroundSettings()).toBe(true)
    expect(openMobileNotificationSettings()).toBe(true)

    Platform.OS = 'ios'
    expect(getMobileBackgroundKeepAliveStatus()).toEqual({
      ignoringBatteryOptimizations: true,
      notificationsEnabled: true,
      keepAliveActive: false,
      oemKey: 'generic',
      sdkInt: 0
    })
    expect(openMobileOemBackgroundSettings()).toBe(false)
  })
})
