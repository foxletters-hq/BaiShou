import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-native', () => ({
  Platform: { OS: 'android' }
}))

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async () => null),
    setItem: vi.fn(async () => {}),
    removeItem: vi.fn(async () => {})
  }
}))

vi.mock('../../../cache/mobile-cache-coordinator', () => ({
  emitSyncMutation: vi.fn()
}))

import {
  mobileBaiShouCloudSessionStore,
  type MobilePersistedCloudSession
} from '../../../services/mobile-baishou-cloud-session.store'
import {
  fetchMobileCloudHistoryMaxVersions,
  syncMobileCloudHistoryMaxVersions
} from '../../../services/mobile-baishou-cloud-versions.service'

const mockUnlockedSession: MobilePersistedCloudSession = {
  apiBaseUrl: 'https://cloud.example.com',
  deviceId: 'dev_test_01',
  user: null,
  accessToken: 'tok_valid',
  refreshToken: 'ref_valid',
  dekHex: 'a'.repeat(64)
}

describe('mobile cloud history maxVersions retention sync', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('syncs unified maxVersions via PUT /v1/sync/versions/settings and fetches cloud historyMaxVersions via GET /v1/sync/head', async () => {
    vi.spyOn(mobileBaiShouCloudSessionStore, 'ensureLoaded').mockResolvedValue(mockUnlockedSession)
    vi.spyOn(mobileBaiShouCloudSessionStore, 'peekCached').mockReturnValue(mockUnlockedSession)
    vi.spyOn(mobileBaiShouCloudSessionStore, 'getSubscriptionStatus').mockReturnValue('active')

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            data: { maxVersions: 3, prunedCount: 5, freedBytes: 4096, historyUsedBytes: 2048 }
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            data: {
              headRevision: 15,
              storageUsedBytes: 1000,
              storageQuotaBytes: 10000,
              historyUsedBytes: 2048,
              historyQuotaBytes: 10000,
              historyMaxVersions: 10,
              subscriptionStatus: 'active'
            }
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )

    const syncRes = await syncMobileCloudHistoryMaxVersions(3)
    expect(syncRes).toEqual({
      status: 'synced',
      maxVersions: 3,
      prunedCount: 5,
      freedBytes: 4096,
      historyUsedBytes: 2048
    })
    expect(fetchSpy.mock.calls[0]?.[0]).toBe('https://cloud.example.com/v1/sync/versions/settings')
    expect(fetchSpy.mock.calls[0]?.[1]?.method).toBe('PUT')
    expect(JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body))).toEqual({ maxVersions: 3 })

    const fetchedMax = await fetchMobileCloudHistoryMaxVersions()
    expect(fetchedMax).toBe(10)
    expect(fetchSpy.mock.calls[1]?.[0]).toBe('https://cloud.example.com/v1/sync/head')
  })
})
