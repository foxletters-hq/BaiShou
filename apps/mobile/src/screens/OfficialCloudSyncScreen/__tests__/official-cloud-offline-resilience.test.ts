import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const memoryStorage = new Map<string, string>()

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  AppState: {
    currentState: 'active',
    addEventListener: vi.fn(() => ({ remove: vi.fn() }))
  },
  BackHandler: {
    addEventListener: vi.fn(() => ({ remove: vi.fn() }))
  }
}))

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async (key: string) => memoryStorage.get(key) ?? null),
    setItem: vi.fn(async (key: string, val: string) => {
      memoryStorage.set(key, val)
    }),
    removeItem: vi.fn(async (key: string) => {
      memoryStorage.delete(key)
    })
  }
}))

vi.mock('expo-image-picker', () => ({
  requestMediaLibraryPermissionsAsync: vi.fn(),
  launchImageLibraryAsync: vi.fn()
}))

vi.mock('expo-image-manipulator', () => ({
  manipulateAsync: vi.fn(),
  SaveFormat: { JPEG: 'jpeg' }
}))

vi.mock('@baishou/ui/native', () => ({
  launchAvatarImageLibraryAsync: vi.fn(),
  requestAvatarLibraryPermission: vi.fn()
}))

import {
  BaiShouCloudApiError,
  type BaiShouCloudSessionStateDto,
  type S3SyncConfig
} from '@baishou/shared'
import { mobileBaiShouCloudSessionStore } from '../../../services/mobile-baishou-cloud-session.store'
import {
  verifyMobileOfficialCloudBeforePlan,
  verifyMobileOfficialCloudForAutoSync
} from '../../../services/mobile-official-cloud-sync-guard'
import { isExpectedAutoSyncNetworkError } from '../../../utils/transient-network-error.util'
import { performMobileCloudLogoutCleanup } from '../official-cloud-mobile.utils'

const here = dirname(fileURLToPath(import.meta.url))
const screenDir = join(here, '..')
const providersDir = join(screenDir, '..', '..', 'providers')
const servicesDir = join(screenDir, '..', '..', 'services')

const baseSyncCfg: S3SyncConfig = {
  enabled: true,
  target: 'baishou-cloud',
  endpoint: '',
  bucket: '',
  accessKey: '',
  secretKey: '',
  region: '',
  path: '',
  cloudApiBaseUrl: 'https://sync.foxletters.com',
  cloudReady: true
}

const clearedSession: BaiShouCloudSessionStateDto = {
  apiBaseUrl: 'https://sync.foxletters.com',
  loggedIn: false,
  unlocked: false,
  deviceId: 'mobile-android-demo',
  user: null,
  subscriptionStatus: null,
  userExplicitlyDisabledSync: false,
  lastSyncedAt: null
}

describe('Official Cloud mobile offline resilience & instant logout', () => {
  beforeEach(() => {
    memoryStorage.clear()
    mobileBaiShouCloudSessionStore.resetCacheForTesting()
    ;(globalThis as unknown as { __DEV__?: boolean }).__DEV__ = true
  })

  it('skips remote logout request when offline and clears local state immediately', async () => {
    const logoutSpy = vi.fn().mockResolvedValue({ loggedOut: true })
    const clearAuthSpy = vi.fn().mockResolvedValue(clearedSession)
    const saveConfigSpy = vi.fn().mockResolvedValue(undefined)
    const refreshConfiguredSpy = vi.fn().mockResolvedValue(undefined)

    const next = await performMobileCloudLogoutCleanup({
      store: {
        createApiClient: vi.fn(() => ({ logout: logoutSpy })),
        createDetachedLogoutClient: vi.fn(() => ({ logout: logoutSpy })),
        clearAuth: clearAuthSpy
      },
      apiBaseUrl: 'https://sync.foxletters.com',
      isOnline: false,
      syncService: { saveConfig: saveConfigSpy },
      syncCfg: baseSyncCfg,
      refreshConfigured: refreshConfiguredSpy
    })

    expect(next.loggedIn).toBe(false)
    expect(logoutSpy).not.toHaveBeenCalled()
    expect(saveConfigSpy).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: false, cloudReady: false })
    )
    expect(refreshConfiguredSpy).toHaveBeenCalledTimes(1)
    expect(clearAuthSpy).toHaveBeenCalledTimes(1)
  })

  it('does not block local logout when online remote logout hangs or times out', async () => {
    const neverResolvingLogout = vi.fn(() => new Promise<never>(() => {}))
    const clearAuthSpy = vi.fn().mockResolvedValue(clearedSession)
    const saveConfigSpy = vi.fn().mockResolvedValue(undefined)
    const refreshConfiguredSpy = vi.fn().mockResolvedValue(undefined)

    const next = await performMobileCloudLogoutCleanup({
      store: {
        createApiClient: vi.fn(() => ({ logout: neverResolvingLogout })),
        createDetachedLogoutClient: vi.fn(() => ({ logout: neverResolvingLogout })),
        clearAuth: clearAuthSpy
      },
      apiBaseUrl: 'https://sync.foxletters.com',
      isOnline: true,
      syncService: { saveConfig: saveConfigSpy },
      syncCfg: baseSyncCfg,
      refreshConfigured: refreshConfiguredSpy
    })

    expect(next.loggedIn).toBe(false)
    expect(clearAuthSpy).toHaveBeenCalledTimes(1)
    expect(neverResolvingLogout).toHaveBeenCalledTimes(1)
  })

  it('creates a detached logout client using snapshotted token even after clearAuth', async () => {
    await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'snapshot-token-123',
      refreshToken: 'refresh-token-123',
      user: {
        id: 'u-offline-1',
        email: 'user@example.com',
        nickname: 'Alice',
        avatarUrl: null,
        hasE2eeMasterKey: false,
        createdAt: '2026-01-01T00:00:00.000Z'
      }
    })

    let capturedAuthHeader: string | null = null
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string> | undefined
      capturedAuthHeader = headers?.Authorization ?? null
      return new Response(JSON.stringify({ ok: true, data: { loggedOut: true } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    })

    const detached = mobileBaiShouCloudSessionStore.createDetachedLogoutClient(undefined, {
      fetchImpl: fetchMock as unknown as typeof fetch
    })
    expect(detached).not.toBeNull()

    await mobileBaiShouCloudSessionStore.clearAuth()
    expect((await mobileBaiShouCloudSessionStore.getSessionState()).loggedIn).toBe(false)

    await detached!.logout()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(capturedAuthHeader).toBe('Bearer snapshot-token-123')
  })

  it('skips silent auto-sync when overview refresh fails due to network error, while keeping manual sync cache fallback', async () => {
    await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'token-active',
      refreshToken: 'refresh-active',
      user: {
        id: 'u-offline-2',
        email: 'user@example.com',
        nickname: 'Alice',
        avatarUrl: null,
        hasE2eeMasterKey: true,
        createdAt: '2026-01-01T00:00:00.000Z'
      }
    })
    await mobileBaiShouCloudSessionStore.setSubscriptionStatus('active')

    const spy = vi.spyOn(mobileBaiShouCloudSessionStore, 'createApiClient').mockReturnValue({
      getAccountOverview: vi.fn().mockRejectedValue(new TypeError('Network request failed'))
    } as unknown as ReturnType<typeof mobileBaiShouCloudSessionStore.createApiClient>)

    try {
      const autoAllowed = await verifyMobileOfficialCloudForAutoSync('https://sync.foxletters.com')
      expect(autoAllowed).toBe(false)

      const toast = {
        showSuccess: vi.fn(),
        showWarning: vi.fn(),
        showError: vi.fn(),
        showInfo: vi.fn()
      }
      const manualGate = await verifyMobileOfficialCloudBeforePlan({
        target: 'baishou-cloud',
        cloudApiBaseUrl: 'https://sync.foxletters.com',
        t: ((_key: string, fallback?: string) => fallback ?? _key) as never,
        toast
      })
      expect(manualGate).toBe('proceed')
      expect(toast.showWarning).not.toHaveBeenCalled()
    } finally {
      spy.mockRestore()
    }
  })

  it('classifies transient/offline network errors for auto-sync log downgrade', () => {
    expect(isExpectedAutoSyncNetworkError(new TypeError('Network request failed'))).toBe(true)
    expect(
      isExpectedAutoSyncNetworkError(
        new BaiShouCloudApiError(0, 'NETWORK_UNREACHABLE', '无法连接白守官方云服务')
      )
    ).toBe(true)
    expect(
      isExpectedAutoSyncNetworkError(
        new BaiShouCloudApiError(0, 'NETWORK_TIMEOUT', '连接白守云服务超时')
      )
    ).toBe(true)
    expect(isExpectedAutoSyncNetworkError(new Error('DEK mismatch'))).toBe(false)
  })

  it('wires isOnline gate, manifest transient retry, and logout button re-entry guard', () => {
    const providerSrc = readFileSync(join(providersDir, 'IncrementalSyncProvider.tsx'), 'utf8')
    expect(providerSrc).toContain(
      'const { isOnline, connectionType, isMetered } = useNetworkStatus()'
    )
    expect(providerSrc).toContain('isOnline,')

    const autoSyncSrc = readFileSync(join(providersDir, 'useOfficialCloudAutoSync.ts'), 'utf8')
    expect(autoSyncSrc).toContain('if (!isOnlineRef.current) return')
    expect(autoSyncSrc).toContain(
      "logger.warn('[OfficialCloudAutoSync] 后台自动增量同步跳过（网络不可用）'"
    )

    const engineIoSrc = readFileSync(
      join(servicesDir, 'mobile-incremental-engine-io.helpers.ts'),
      'utf8'
    )
    expect(engineIoSrc).toContain('withTransientNetworkRetry(')
    expect(engineIoSrc).toContain('fetchAuthoritativeBaiShouCloudManifest')

    const actionsSrc = readFileSync(join(screenDir, 'useOfficialCloudScreenActions.ts'), 'utf8')
    expect(actionsSrc).toContain('if (loggingOutRef.current) return')
    expect(actionsSrc).toContain('isOnline,')

    const accountCardSrc = readFileSync(
      join(screenDir, 'OfficialCloudMobileAccountCard.tsx'),
      'utf8'
    )
    expect(accountCardSrc).toContain('isLoading={loggingOut}')
    expect(accountCardSrc).toContain('isDisabled={loggingOut}')
    expect(accountCardSrc).not.toContain('auto_sync_last_time')
    expect(accountCardSrc).not.toContain('member_state_active')
    expect(accountCardSrc).not.toContain('<RefreshCw')

    const afterSyncSrc = readFileSync(
      join(servicesDir, 'mobile-incremental-sync-after.util.ts'),
      'utf8'
    )
    expect(afterSyncSrc).toContain('clearDiaryAttachmentAbsPathCache()')
    expect(afterSyncSrc).toContain('clearAllAttachmentImageCaches()')
  })
})
