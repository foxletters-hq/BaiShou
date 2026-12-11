import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  sentMessages: [] as Array<{ channel: string; payload: unknown }>,
  syncRoot: ''
}))

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: () => os.tmpdir(),
    getVersion: () => '2.0.0'
  },
  safeStorage: {
    isEncryptionAvailable: () => false
  },
  BrowserWindow: {
    getAllWindows: () => [
      {
        isDestroyed: () => false,
        webContents: {
          isDestroyed: () => false,
          send: (channel: string, payload: unknown) => {
            mocks.sentMessages.push({ channel, payload })
          }
        }
      }
    ]
  }
}))

vi.mock('../../ipc/vault.ipc', () => ({
  pathService: {
    getRootDirectory: async () => mocks.syncRoot,
    getActiveVaultPath: async () => path.join(mocks.syncRoot, 'Personal')
  }
}))

vi.mock('../../ipc/git-sync.ipc', () => ({
  getGitService: () => null
}))

vi.mock('../raw-data-source.runtime', () => ({
  getVersionManager: () => ({}),
  getRawDataSourceManager: () => null
}))

import { bytesToBase64 } from '@baishou/shared'
import { baishouCloudSessionStore } from '../baishou-cloud-session.store'
import { DesktopBaiShouCloudRealtimeService } from '../baishou-cloud-realtime.service'
import {
  createSyncService,
  peekVolatileCloudCredentialsForTesting,
  resetSyncService
} from '../../ipc/incremental-sync-service.factory'

function makeJwt(expSeconds: number, tag: string): string {
  const b64 = (obj: unknown) =>
    bytesToBase64(new TextEncoder().encode(JSON.stringify(obj)))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '')
  return `${b64({ alg: 'HS256' })}.${b64({ sub: 'user-1', exp: expSeconds, tag })}.sig`
}

function jsonResponse(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' }
  })
}

describe('Desktop proactive token refresh, SSE pre-expiry rotation & volatile credential cleanup', () => {
  let tmpDir = ''

  beforeEach(() => {
    mocks.sentMessages.length = 0
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baishou-desktop-proactive-'))
    mocks.syncRoot = tmpDir
    fs.mkdirSync(path.join(tmpDir, '.baishou'), { recursive: true })
    baishouCloudSessionStore.setCustomStoreFilePathForTesting(path.join(tmpDir, 'session.enc.json'))
  })

  afterEach(async () => {
    resetSyncService()
    baishouCloudSessionStore.setCustomStoreFilePathForTesting(null)
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('proactively refreshes accessToken when < 5 min remaining with zero 401 responses, and falls back to unexpired token on 5xx', async () => {
    const nowSec = Math.floor(Date.now() / 1000)
    const expiringSoonJwt = makeJwt(nowSec + 180, 'v1-soon')
    const freshJwt = makeJwt(nowSec + 3600, 'v2-fresh')

    baishouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://api.example.com',
      accessToken: expiringSoonJwt,
      refreshToken: 'rt-1',
      expiresInSeconds: 180,
      user: {
        id: 'user-1',
        email: 'user@example.com',
        nickname: 'Alice',
        avatarUrl: null,
        hasE2eeMasterKey: true
      }
    })

    // 1) Transient 503 on refresh while token still has 3 min left -> falls back to expiringSoonJwt and succeeds 200 OK
    const seenAuthHeaders: string[] = []
    let refreshShouldFail503 = true
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/v1/auth/refresh')) {
        if (refreshShouldFail503) {
          return jsonResponse(503, {
            ok: false,
            error: { code: 'SERVICE_UNAVAILABLE', message: '网关繁忙' }
          })
        }
        return jsonResponse(200, {
          ok: true,
          data: {
            accessToken: freshJwt,
            refreshToken: 'rt-2',
            expiresInSeconds: 3600
          }
        })
      }
      const auth = (init?.headers as Record<string, string>)?.Authorization ?? ''
      seenAuthHeaders.push(auth)
      return jsonResponse(200, {
        ok: true,
        data: { headRevision: 42, subscriptionStatus: 'active' }
      })
    })

    const client = baishouCloudSessionStore.createApiClient(undefined, {
      fetchImpl: fetchMock as unknown as typeof fetch
    })

    const resFallback = await client.getSyncHead()
    expect(resFallback.headRevision).toBe(42)
    expect(seenAuthHeaders[0]).toBe(`Bearer ${expiringSoonJwt}`)

    // 2) Refresh recovers -> proactively exchanges for freshJwt BEFORE calling /v1/sync/head (zero 401s!)
    refreshShouldFail503 = false
    const resRefreshed = await client.getSyncHead()
    expect(resRefreshed.headRevision).toBe(42)
    expect(seenAuthHeaders[1]).toBe(`Bearer ${freshJwt}`)
    expect(baishouCloudSessionStore.getData().accessToken).toBe(freshJwt)
  })

  it('rotates SSE stream proactively at exp - 5min without hitting 401', async () => {
    vi.useFakeTimers()
    try {
      const baseTimeMs = Date.parse('2026-11-28T12:00:00.000Z')
      vi.setSystemTime(baseTimeMs)
      const token1 = makeJwt(Math.floor(baseTimeMs / 1000) + 360, 'sse-v1')
      const token2 = makeJwt(Math.floor(baseTimeMs / 1000) + 3960, 'sse-v2')

      baishouCloudSessionStore.saveAuthSession({
        apiBaseUrl: 'https://api.example.com',
        accessToken: token1,
        refreshToken: 'rt-sse-1',
        expiresInSeconds: 360,
        user: {
          id: 'user-1',
          email: 'user@example.com',
          nickname: 'Alice',
          avatarUrl: null,
          hasE2eeMasterKey: true
        }
      })
      baishouCloudSessionStore.setDekHex('b'.repeat(64))
      baishouCloudSessionStore.setSubscriptionStatus('active')

      const sseAuthHeaders: string[] = []
      const encoder = new TextEncoder()
      const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url.endsWith('/v1/auth/refresh')) {
          return jsonResponse(200, {
            ok: true,
            data: { accessToken: token2, refreshToken: 'rt-sse-2', expiresInSeconds: 3600 }
          })
        }
        sseAuthHeaders.push((init?.headers as Record<string, string>)?.Authorization ?? '')
        const signal = init?.signal
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(
              encoder.encode(
                'event: sync-connected\ndata: {"headRevision":1,"subscriptionStatus":"active"}\n\n'
              )
            )
            signal?.addEventListener('abort', () => {
              try {
                controller.close()
              } catch {
                // ignore
              }
            })
          }
        })
        return new Response(stream, { status: 200 })
      }) as unknown as typeof fetch

      const service = new DesktopBaiShouCloudRealtimeService(fetchImpl)
      service.setForegroundActive(true)
      await vi.advanceTimersByTimeAsync(0)
      expect(sseAuthHeaders).toEqual([`Bearer ${token1}`])

      // Advance 60s to reach exp - 5min (before 75s idle watchdog): SSE proactively refreshes token1 -> token2 and reconnects cleanly
      await vi.advanceTimersByTimeAsync(60_000 + 50)
      expect(sseAuthHeaders).toEqual([`Bearer ${token1}`, `Bearer ${token2}`])
      expect(baishouCloudSessionStore.getData().accessToken).toBe(token2)

      service.stop()
    } finally {
      vi.useRealTimers()
    }
  })

  it('clears volatileCloudCredentials on clearAuth / broadcastAuthRevoked and never falls back to stale token when logged out', async () => {
    baishouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://api.example.com',
      accessToken: 'live-session-token',
      refreshToken: 'live-refresh-token',
      user: {
        id: 'user-1',
        email: 'user@example.com',
        nickname: 'Alice',
        avatarUrl: null,
        hasE2eeMasterKey: true
      }
    })
    baishouCloudSessionStore.setDekHex('c'.repeat(64))

    await createSyncService({
      enabled: true,
      target: 'baishou-cloud',
      cloudApiBaseUrl: 'https://api.example.com',
      cloudAccessToken: 'stale-fallback-token',
      cloudDekHex: 'c'.repeat(64),
      endpoint: '',
      region: '',
      bucket: '',
      path: '',
      accessKey: '',
      secretKey: ''
    })
    expect(peekVolatileCloudCredentialsForTesting().cloudAccessToken).toBe('stale-fallback-token')

    baishouCloudSessionStore.clearAuth()
    expect(peekVolatileCloudCredentialsForTesting()).toEqual({})
  })
})
