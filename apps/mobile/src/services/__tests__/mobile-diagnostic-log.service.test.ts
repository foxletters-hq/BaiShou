import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const {
  mockWriteStringSync,
  mockWriteAsStringAsync,
  mockReadAsStringAsync,
  mockGetInfoAsync,
  appStateListeners
} = vi.hoisted(() => ({
  mockWriteStringSync: vi.fn((..._args: unknown[]) => undefined),
  mockWriteAsStringAsync: vi.fn(async (..._args: unknown[]) => undefined),
  mockReadAsStringAsync: vi.fn(async (..._args: unknown[]) => ''),
  mockGetInfoAsync: vi.fn(async (..._args: unknown[]) => ({ exists: false, isDirectory: false })),
  appStateListeners: new Set<(state: string) => void>()
}))

vi.mock('react-native', () => ({
  Platform: { OS: 'android', Version: 35, constants: {} },
  AppState: {
    currentState: 'active',
    addEventListener: vi.fn((event: string, listener: (state: string) => void) => {
      if (event === 'change') {
        appStateListeners.add(listener)
      }
      return {
        remove: () => {
          appStateListeners.delete(listener)
        }
      }
    })
  }
}))

vi.mock('expo-constants', () => ({
  default: {
    expoConfig: { version: '2.0.9', android: { versionCode: 209 } },
    platform: { android: { brand: 'TestBrand', model: 'TestModel' } }
  }
}))

vi.mock('expo-sharing', () => ({
  isAvailableAsync: vi.fn(async () => false),
  shareAsync: vi.fn(async () => undefined)
}))

vi.mock('../mobile-app-paths', () => ({
  getAppCacheDirectory: () => '/sandbox/cache/'
}))

vi.mock('../android-external-fs', () => ({
  stripFileScheme: (p: string) => p.replace(/^file:\/\//, ''),
  toFileUri: (p: string) => (p.startsWith('file://') ? p : `file://${p}`)
}))

vi.mock('../mobile-sandbox-fs', () => ({
  deleteAsync: vi.fn(async () => undefined),
  getInfoAsync: (...args: unknown[]) => mockGetInfoAsync(...args),
  readAsStringAsync: (...args: unknown[]) => mockReadAsStringAsync(...args),
  writeAsStringAsync: (...args: unknown[]) => mockWriteAsStringAsync(...args),
  writeStringSync: (...args: unknown[]) => mockWriteStringSync(...args)
}))

import {
  appendDiagnosticBreadcrumb,
  bootstrapDiagnosticLogFromDisk,
  installMobileDiagnosticLogCapture,
  resetMobileDiagnosticLogForTests
} from '../mobile-diagnostic-log.service'

describe('mobile-diagnostic-log.service background sync flush', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    resetMobileDiagnosticLogForTests()
    appStateListeners.clear()
    mockWriteStringSync.mockReset()
    mockWriteAsStringAsync.mockReset()
    mockReadAsStringAsync.mockReset()
    mockGetInfoAsync.mockReset().mockResolvedValue({ exists: false, isDirectory: false })
  })

  afterEach(() => {
    resetMobileDiagnosticLogForTests()
    vi.useRealTimers()
  })

  it('flushes buffered <1000ms breadcrumbs synchronously when app leaves active state', async () => {
    installMobileDiagnosticLogCapture()
    await bootstrapDiagnosticLogFromDisk()

    appendDiagnosticBreadcrumb('[SendTrace] startAgentChat.ready session=sess-1 model=test-model')
    expect(mockWriteStringSync).not.toHaveBeenCalled()

    // App transitions to background well before the 1000ms debounce timer fires
    for (const listener of appStateListeners) {
      listener('background')
    }

    expect(mockWriteStringSync).toHaveBeenCalledTimes(1)
    const writtenText = String(mockWriteStringSync.mock.calls[0]?.[1] ?? '')
    expect(writtenText).toContain(
      '[SendTrace] startAgentChat.ready session=sess-1 model=test-model'
    )
  })

  it('does not overwrite disk log on background transition before bootstrapDiagnosticLogFromDisk completes', () => {
    installMobileDiagnosticLogCapture()
    appendDiagnosticBreadcrumb('early-boot-entry')

    for (const listener of appStateListeners) {
      listener('inactive')
    }

    expect(mockWriteStringSync).not.toHaveBeenCalled()
  })
})
