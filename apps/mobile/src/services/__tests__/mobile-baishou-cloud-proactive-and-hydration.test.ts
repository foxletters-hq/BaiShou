import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bytesToBase64, type BaiShouCloudUserDto } from '@baishou/shared'

const memoryStorage = new Map<string, string>()

vi.mock('react-native', () => ({
  Platform: { OS: 'android' }
}))

vi.mock('../../cache/mobile-cache-coordinator', () => ({
  emitSyncMutation: vi.fn()
}))

vi.mock('../../screens/DiaryScreen/diary-local-history.util', () => ({
  captureMobileDiarySnapshot: vi.fn(async () => null)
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

import {
  mobileBaiShouCloudSessionStore,
  subscribeMobileCloudAuthRevoked
} from '../mobile-baishou-cloud-session.store'
import {
  MobileBaiShouCloudRealtimeClient,
  type MobileSseXhrLike
} from '../mobile-baishou-cloud-realtime.service'
import { listMobileCloudDiaryFiles } from '../mobile-baishou-cloud-versions.service'

const ALICE: BaiShouCloudUserDto = {
  id: 'user-alice-01',
  email: 'user@example.com',
  nickname: 'Alice',
  avatarUrl: null,
  hasE2eeMasterKey: true
}

function makeJwt(expSeconds: number, label: string): string {
  const b64 = (obj: unknown) =>
    bytesToBase64(new TextEncoder().encode(JSON.stringify(obj)))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '')
  return `${b64({ alg: 'HS256' })}.${b64({ sub: ALICE.id, exp: expSeconds, label })}.sig`
}

function jsonResponse(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' }
  })
}

class FakeXhr implements MobileSseXhrLike {
  readyState = 0
  status = 0
  responseText = ''
  onprogress: (() => void) | null = null
  onreadystatechange: (() => void) | null = null
  onerror: (() => void) | null = null
  onload: (() => void) | null = null
  headers: Record<string, string> = {}
  aborted = false
  open(): void {
    this.readyState = 1
  }
  setRequestHeader(k: string, v: string): void {
    this.headers[k] = v
  }
  send(): void {}
  abort(): void {
    this.aborted = true
  }
  emitConnected(): void {
    this.status = 200
    this.readyState = 3
    this.responseText +=
      'event: sync-connected\ndata: {"headRevision":5,"subscriptionStatus":"active"}\n\n'
    this.onprogress?.()
  }
}

describe('Mobile cold-boot hydration, concurrent refresh state preservation & unified versions auth', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    memoryStorage.clear()
    mobileBaiShouCloudSessionStore.resetCacheForTesting()
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it('hydrates AsyncStorage before sending requests when createApiClient() is called on cold boot (no empty-Bearer 401 or blind refresh)', async () => {
    const nowSec = Math.floor(Date.now() / 1000)
    const validJwt = makeJwt(nowSec + 3000, 'cold-boot-valid')

    await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://custom-node.example.com',
      accessToken: validJwt,
      refreshToken: 'rt-cold-1',
      expiresInSeconds: 3000,
      user: ALICE
    })

    // Simulate cold app restart: clear in-memory cache while keeping AsyncStorage intact
    const snapshot = new Map(memoryStorage)
    mobileBaiShouCloudSessionStore.resetCacheForTesting()
    for (const [k, v] of snapshot.entries()) memoryStorage.set(k, v)
    expect(mobileBaiShouCloudSessionStore.peekSessionState()).toBeNull()

    let refreshCount = 0
    const seenRequests: Array<{ url: string; auth: string }> = []
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/v1/auth/refresh')) {
        refreshCount += 1
      }
      seenRequests.push({
        url,
        auth: (init?.headers as Record<string, string>)?.Authorization ?? ''
      })
      return jsonResponse(200, {
        ok: true,
        data: { headRevision: 9, subscriptionStatus: 'active' }
      })
    })

    // Synchronously construct client BEFORE ensureLoaded() has run!
    const coldClient = mobileBaiShouCloudSessionStore.createApiClient(undefined, {
      fetchImpl: fetchMock as unknown as typeof fetch
    })
    const [r1, r2] = await Promise.all([coldClient.getSyncHead(), coldClient.getSyncHead()])

    expect(r1.headRevision).toBe(9)
    expect(r2.headRevision).toBe(9)
    expect(refreshCount).toBe(0)
    expect(seenRequests).toEqual([
      { url: 'https://custom-node.example.com/v1/sync/head', auth: `Bearer ${validJwt}` },
      { url: 'https://custom-node.example.com/v1/sync/head', auth: `Bearer ${validJwt}` }
    ])
  })

  it('preserves concurrent setDekHex / subscription mutations during in-flight refresh and aborts write if clearAuth ran', async () => {
    const nowSec = Math.floor(Date.now() / 1000)
    const expiringJwt = makeJwt(nowSec + 120, 'expiring-1')
    const refreshedJwt = makeJwt(nowSec + 3600, 'refreshed-2')
    const freshDek = 'd'.repeat(64)

    await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://api.example.com',
      accessToken: expiringJwt,
      refreshToken: 'rt-race-1',
      expiresInSeconds: 120,
      user: ALICE
    })

    let releaseRefresh!: () => void
    const refreshGate = new Promise<void>((resolve) => {
      releaseRefresh = resolve
    })

    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/v1/auth/refresh')) {
        await refreshGate
        return jsonResponse(200, {
          ok: true,
          data: { accessToken: refreshedJwt, refreshToken: 'rt-race-2', expiresInSeconds: 3600 }
        })
      }
      return jsonResponse(200, { ok: true, data: {} })
    })

    const refreshPromise = mobileBaiShouCloudSessionStore.ensureFreshAccessToken(
      undefined,
      fetchMock as unknown as typeof fetch
    )
    // Mutate dekHex and subscriptionStatus WHILE /v1/auth/refresh network await is suspended
    await mobileBaiShouCloudSessionStore.setDekHex(freshDek)
    await mobileBaiShouCloudSessionStore.setSubscriptionStatus('active')
    releaseRefresh()

    const tokenOut = await refreshPromise
    expect(tokenOut).toBe(refreshedJwt)
    expect(mobileBaiShouCloudSessionStore.peekCached().dekHex).toBe(freshDek)
    expect(mobileBaiShouCloudSessionStore.getSubscriptionStatus()).toBe('active')

    // Now test concurrent clearAuth() during refresh -> must NOT resurrect logged-out session!
    const expiringJwt2 = makeJwt(nowSec + 60, 'expiring-3')
    await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://api.example.com',
      accessToken: expiringJwt2,
      refreshToken: 'rt-logout-race',
      expiresInSeconds: 60,
      user: ALICE
    })

    let releaseLogoutRefresh!: () => void
    const logoutRefreshGate = new Promise<void>((resolve) => {
      releaseLogoutRefresh = resolve
    })
    const slowFetch = vi.fn(async () => {
      await logoutRefreshGate
      return jsonResponse(200, {
        ok: true,
        data: {
          accessToken: makeJwt(nowSec + 3600, 'should-not-resurrect'),
          refreshToken: 'rt-resurrected',
          expiresInSeconds: 3600
        }
      })
    })

    const inflight = mobileBaiShouCloudSessionStore.refreshAccessTokenViaServer(
      undefined,
      expiringJwt2,
      slowFetch as unknown as typeof fetch
    )
    await mobileBaiShouCloudSessionStore.clearAuth()
    releaseLogoutRefresh()

    expect(await inflight).toBeNull()
    expect((await mobileBaiShouCloudSessionStore.getSessionState()).loggedIn).toBe(false)
    expect(mobileBaiShouCloudSessionStore.peekCached().accessToken).toBe('')
  })

  it('proactively refreshes in mobile versions service & SSE, and emits auth-revoked on terminal 401 in versions service', async () => {
    vi.useFakeTimers()
    try {
      const baseMs = Date.parse('2026-11-28T15:00:00.000Z')
      vi.setSystemTime(baseMs)
      const soonJwt = makeJwt(Math.floor(baseMs / 1000) + 180, 'ver-soon')
      const nextJwt = makeJwt(Math.floor(baseMs / 1000) + 360, 'ver-fresh')

      await mobileBaiShouCloudSessionStore.saveAuthSession({
        apiBaseUrl: 'https://api.example.com',
        accessToken: soonJwt,
        refreshToken: 'rt-ver-1',
        expiresInSeconds: 180,
        user: ALICE
      })
      await mobileBaiShouCloudSessionStore.setDekHex('e'.repeat(64))
      await mobileBaiShouCloudSessionStore.setSubscriptionStatus('active')

      const filesAuthHeaders: string[] = []
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url.endsWith('/v1/auth/refresh')) {
          return jsonResponse(200, {
            ok: true,
            data: { accessToken: nextJwt, refreshToken: 'rt-ver-2', expiresInSeconds: 360 }
          })
        }
        filesAuthHeaders.push((init?.headers as Record<string, string>)?.Authorization ?? '')
        return jsonResponse(200, {
          ok: true,
          data: { headRevision: 3, files: [], hasMore: false, nextCursor: null }
        })
      }) as unknown as typeof fetch

      await listMobileCloudDiaryFiles()
      expect(filesAuthHeaders).toEqual([`Bearer ${nextJwt}`])

      // SSE proactive rotation at exp - 5min on mobile XHR
      const rotatedJwt = makeJwt(Math.floor(baseMs / 1000) + 7200, 'sse-rotated')
      globalThis.fetch = vi.fn(async () =>
        jsonResponse(200, {
          ok: true,
          data: { accessToken: rotatedJwt, refreshToken: 'rt-ver-3', expiresInSeconds: 3600 }
        })
      ) as unknown as typeof fetch

      const xhrs: FakeXhr[] = []
      const sse = new MobileBaiShouCloudRealtimeClient(() => {
        const x = new FakeXhr()
        xhrs.push(x)
        return x
      })
      sse.setForegroundActive(true)
      await vi.advanceTimersByTimeAsync(0)
      expect(xhrs[0]?.headers.Authorization).toBe(`Bearer ${nextJwt}`)
      xhrs[0]!.emitConnected()

      await vi.advanceTimersByTimeAsync(60_000 + 50)
      expect(xhrs[0]?.aborted).toBe(true)
      expect(xhrs[1]?.headers.Authorization).toBe(`Bearer ${rotatedJwt}`)
      sse.stop()
    } finally {
      vi.useRealTimers()
    }

    // Terminal 401 DEVICE_REVOKED in versions service must emit global auth-revoked event
    const revokedEvents: string[] = []
    const unsub = subscribeMobileCloudAuthRevoked((ev) => revokedEvents.push(ev.code ?? ''))
    globalThis.fetch = vi.fn(async () =>
      jsonResponse(401, {
        ok: false,
        error: { code: 'DEVICE_REVOKED', message: '设备已移除' }
      })
    ) as unknown as typeof fetch

    await expect(listMobileCloudDiaryFiles()).rejects.toMatchObject({
      status: 401,
      code: 'DEVICE_REVOKED'
    })
    await new Promise((r) => setTimeout(r, 15))
    unsub()

    expect(revokedEvents).toContain('DEVICE_REVOKED')
    expect((await mobileBaiShouCloudSessionStore.getSessionState()).loggedIn).toBe(false)
  })
})
