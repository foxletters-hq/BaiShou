import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BaiShouCloudOrderRecordDto, BaiShouCloudUserDto } from '@baishou/shared'

const memoryStorage = new Map<string, string>()

vi.mock('react-native', () => ({
  Platform: {
    OS: 'android'
  }
}))

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async (key: string) => memoryStorage.get(key) ?? null),
    setItem: vi.fn(async (key: string, value: string) => {
      memoryStorage.set(key, value)
    }),
    removeItem: vi.fn(async (key: string) => {
      memoryStorage.delete(key)
    })
  }
}))

import { MOBILE_CLOUD_SESSION_STORAGE_KEY } from '../mobile-baishou-cloud-session.cipher'
import { resolveMobileCloudDeviceName } from '../mobile-baishou-cloud-device.util'
import {
  mobileBaiShouCloudSessionStore,
  subscribeMobileCloudAuthRevoked
} from '../mobile-baishou-cloud-session.store'

const USER_A: BaiShouCloudUserDto = {
  id: 'user-alpha-01',
  email: 'test@example.com',
  nickname: 'Alpha',
  avatarUrl: null,
  hasE2eeMasterKey: true
}

const USER_B: BaiShouCloudUserDto = {
  id: 'user-beta-02',
  email: 'other@example.com',
  nickname: 'Beta',
  avatarUrl: null,
  hasE2eeMasterKey: false
}

const SAMPLE_DEK_A = 'a'.repeat(64)

describe('MobileBaiShouCloudSessionStore encryption, migration & multi-account isolation', () => {
  beforeEach(() => {
    memoryStorage.clear()
    mobileBaiShouCloudSessionStore.resetCacheForTesting()
  })

  it('encrypts accessToken, refreshToken and dekHex in AsyncStorage and restores after cold reload', async () => {
    await mobileBaiShouCloudSessionStore.saveAuthSession({
      accessToken: 'secret-access-token-alpha',
      refreshToken: 'secret-refresh-token-alpha',
      user: USER_A
    })
    await mobileBaiShouCloudSessionStore.setDekHex(SAMPLE_DEK_A)

    const raw = memoryStorage.get(MOBILE_CLOUD_SESSION_STORAGE_KEY)
    expect(raw).toBeTruthy()
    expect(raw).not.toContain('secret-access-token-alpha')
    expect(raw).not.toContain('secret-refresh-token-alpha')
    expect(raw).not.toContain(SAMPLE_DEK_A)

    const parsed = JSON.parse(raw!) as { version: number; cipherSecrets: string }
    expect(parsed.version).toBe(2)
    expect(parsed.cipherSecrets.startsWith('v1:')).toBe(true)

    // Cold reload keeping wrap key in AsyncStorage
    const savedWrap = new Map(memoryStorage)
    mobileBaiShouCloudSessionStore.resetCacheForTesting()
    memoryStorage.clear()
    for (const [k, v] of savedWrap.entries()) memoryStorage.set(k, v)

    const state = await mobileBaiShouCloudSessionStore.getSessionState()
    expect(state.loggedIn).toBe(true)
    expect(state.unlocked).toBe(true)
    expect(mobileBaiShouCloudSessionStore.peekCached().accessToken).toBe(
      'secret-access-token-alpha'
    )
    expect(mobileBaiShouCloudSessionStore.peekCached().dekHex).toBe(SAMPLE_DEK_A)
  })

  it('smoothly migrates legacy v1 plaintext session into v2 encrypted per-user buckets', async () => {
    const legacyOrder: BaiShouCloudOrderRecordDto = {
      outTradeNo: 'ORD-LEGACY-001',
      planId: 'sakura_monthly',
      channel: 'alipay',
      amountCents: 990,
      status: 'paid',
      paidAt: '2026-11-10T08:00:00.000Z',
      createdAt: '2026-11-10T07:59:00.000Z'
    }
    memoryStorage.set(
      MOBILE_CLOUD_SESSION_STORAGE_KEY,
      JSON.stringify({
        apiBaseUrl: 'https://cloud.foxletters.com',
        deviceId: 'mobile-android-legacy01',
        user: USER_A,
        accessToken: 'legacy-plain-at',
        refreshToken: 'legacy-plain-rt',
        dekHex: SAMPLE_DEK_A,
        userExplicitlyDisabledSync: true,
        lastAutoSyncAt: '2026-11-12T10:00:00.000Z',
        subscriptionStatus: 'active',
        orders: [legacyOrder]
      })
    )

    const state = await mobileBaiShouCloudSessionStore.getSessionState()
    expect(state.loggedIn).toBe(true)
    expect(state.unlocked).toBe(true)
    expect(state.userExplicitlyDisabledSync).toBe(true)
    expect(state.lastSyncedAt).toBe('2026-11-12T10:00:00.000Z')
    expect(state.subscriptionStatus).toBe('active')
    expect(await mobileBaiShouCloudSessionStore.listOrderRecords()).toHaveLength(1)

    const migratedRaw = memoryStorage.get(MOBILE_CLOUD_SESSION_STORAGE_KEY)!
    expect(migratedRaw).not.toContain('legacy-plain-at')
    expect(JSON.parse(migratedRaw).version).toBe(2)
  })

  it('isolates orders, sync disabled flag, lastSyncedAt, summary and subscription per userId', async () => {
    await mobileBaiShouCloudSessionStore.saveAuthSession({
      accessToken: 'at-a',
      refreshToken: 'rt-a',
      user: USER_A
    })
    await mobileBaiShouCloudSessionStore.setUserExplicitlyDisabledSync(true)
    await mobileBaiShouCloudSessionStore.setSubscriptionStatus('active')
    await mobileBaiShouCloudSessionStore.recordSyncCompleted({
      syncedAt: '2026-11-15T01:00:00.000Z',
      uploaded: 3,
      downloaded: 1,
      deletedLocal: 0,
      deletedRemote: 0,
      conflicts: 0,
      skipped: 10,
      durationMs: 1420
    })
    await mobileBaiShouCloudSessionStore.upsertOrderRecord({
      outTradeNo: 'ORD-A-1',
      planId: 'breeze_monthly',
      channel: 'wechat',
      amountCents: 1990,
      status: 'paid',
      paidAt: '2026-11-15T00:50:00.000Z',
      createdAt: '2026-11-15T00:49:00.000Z'
    })

    // Switch to User B
    await mobileBaiShouCloudSessionStore.saveAuthSession({
      accessToken: 'at-b',
      refreshToken: 'rt-b',
      user: USER_B
    })
    const stateB = await mobileBaiShouCloudSessionStore.getSessionState()
    expect(stateB.user?.email).toBe('other@example.com')
    expect(stateB.userExplicitlyDisabledSync).toBe(false)
    expect(stateB.lastSyncedAt).toBeNull()
    expect(stateB.subscriptionStatus).toBeNull()
    expect(mobileBaiShouCloudSessionStore.getLastSyncSummary()).toBeNull()
    expect(await mobileBaiShouCloudSessionStore.listOrderRecords()).toEqual([])

    // Switch back to User A -> User A's isolated state is intact
    await mobileBaiShouCloudSessionStore.saveAuthSession({
      accessToken: 'at-a-2',
      refreshToken: 'rt-a-2',
      user: USER_A
    })
    const stateA = await mobileBaiShouCloudSessionStore.getSessionState()
    expect(stateA.userExplicitlyDisabledSync).toBe(true)
    expect(stateA.lastSyncedAt).toBe('2026-11-15T01:00:00.000Z')
    expect(stateA.subscriptionStatus).toBe('active')
    expect(mobileBaiShouCloudSessionStore.getLastSyncSummary()?.durationMs).toBe(1420)
    expect(await mobileBaiShouCloudSessionStore.listOrderRecords()).toHaveLength(1)
  })

  it('emits global auth-revoked event and clears bound DEK on 401 DEVICE_REVOKED', async () => {
    await mobileBaiShouCloudSessionStore.saveAuthSession({
      accessToken: 'at-expired',
      refreshToken: 'rt-revoked',
      user: USER_A
    })
    await mobileBaiShouCloudSessionStore.setDekHex(SAMPLE_DEK_A)

    const revokedEvents: Array<{ code?: string }> = []
    const unsub = subscribeMobileCloudAuthRevoked((p) => revokedEvents.push(p))

    const mockFetch: typeof fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ error: { code: 'DEVICE_REVOKED', message: 'Device revoked' } }),
          {
            status: 401,
            headers: { 'content-type': 'application/json' }
          }
        )
    )

    const client = mobileBaiShouCloudSessionStore.createApiClient(undefined, {
      fetchImpl: mockFetch
    })
    await expect(client.getAccountOverview()).rejects.toThrow()
    // Flush microtasks for async clearAuth().then(emitMobileCloudAuthRevoked)
    await new Promise((r) => setTimeout(r, 15))
    unsub()

    expect(revokedEvents.length).toBeGreaterThanOrEqual(1)
    expect(revokedEvents[0]?.code).toBe('DEVICE_REVOKED')
    const after = await mobileBaiShouCloudSessionStore.getSessionState()
    expect(after.loggedIn).toBe(false)
    expect(after.unlocked).toBe(false)
  })

  it('exposes synchronous peekSessionState only after store is loaded and matches getSessionState', async () => {
    expect(mobileBaiShouCloudSessionStore.peekSessionState()).toBeNull()

    const loaded = await mobileBaiShouCloudSessionStore.getSessionState()
    expect(mobileBaiShouCloudSessionStore.peekSessionState()).toEqual(loaded)
    expect(mobileBaiShouCloudSessionStore.peekSessionState()?.loggedIn).toBe(false)

    await mobileBaiShouCloudSessionStore.saveAuthSession({
      accessToken: 'at-peek',
      refreshToken: 'rt-peek',
      user: USER_A
    })
    const peekedLoggedIn = mobileBaiShouCloudSessionStore.peekSessionState()
    expect(peekedLoggedIn).toEqual(await mobileBaiShouCloudSessionStore.getSessionState())
    expect(peekedLoggedIn?.loggedIn).toBe(true)
    expect(peekedLoggedIn?.user?.email).toBe('test@example.com')
  })

  it('resolves readable mobile device names with model and (Dev) variant distinction', () => {
    expect(
      resolveMobileCloudDeviceName({
        platform: 'android',
        platformConstants: { Brand: 'xiaomi', Model: '23127PN0CC' },
        applicationId: 'com.baishou.baishou',
        isDev: false
      })
    ).toBe('Xiaomi 23127PN0CC')

    expect(
      resolveMobileCloudDeviceName({
        platform: 'android',
        platformConstants: { Brand: 'Xiaomi', Model: 'Xiaomi 14' },
        applicationId: 'com.baishou.baishou.dev',
        isDev: true
      })
    ).toBe('Xiaomi 14 (Dev)')

    expect(
      resolveMobileCloudDeviceName({
        platform: 'android',
        platformConstants: null,
        applicationId: 'com.baishou.baishou.dev',
        isDev: false
      })
    ).toBe('BaiShou Android (Dev)')

    expect(
      resolveMobileCloudDeviceName({
        platform: 'ios',
        platformConstants: { interfaceIdiom: 'pad' },
        applicationId: 'com.baishou.baishou',
        isDev: false
      })
    ).toBe('BaiShou iPad')
  })
})
