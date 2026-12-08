import { describe, expect, it, vi } from 'vitest'
import {
  BAISHOU_CLOUD_PROACTIVE_REFRESH_THRESHOLD_MS,
  BaiShouCloudApiClient,
  BaiShouCloudApiError,
  bytesToBase64,
  computeProactiveRefreshDelayMs,
  isAccessTokenExpired,
  isAccessTokenExpiringSoon,
  MAX_PROACTIVE_REFRESH_TIMER_DELAY_MS,
  parseBaiShouCloudJwtExpMs,
  resolveAccessTokenExpiresAtMs
} from '../../index.sync'

function toBase64Url(json: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(json))
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function makeTestJwt(expSeconds: number, extraPayload?: Record<string, unknown>): string {
  const header = toBase64Url({ alg: 'HS256', typ: 'JWT' })
  const payload = toBase64Url({ sub: 'user-1', exp: expSeconds, ...extraPayload })
  return `${header}.${payload}.sig_placeholder`
}

describe('baishou-cloud-jwt.util & BaiShouCloudApiClient async proactive hooks', () => {
  it('parses standard base64url JWT exp and safely returns null for non-JWT or malformed tokens', () => {
    const expSec = 1_800_000_000
    const jwt = makeTestJwt(expSec, { note: 'url-safe?test/chars+ok' })
    expect(parseBaiShouCloudJwtExpMs(jwt)).toBe(expSec * 1000)

    expect(parseBaiShouCloudJwtExpMs('')).toBeNull()
    expect(parseBaiShouCloudJwtExpMs(null)).toBeNull()
    expect(parseBaiShouCloudJwtExpMs('opaque-mock-token')).toBeNull()
    expect(parseBaiShouCloudJwtExpMs('a.b')).toBeNull()
    expect(parseBaiShouCloudJwtExpMs('a.%%%invalid%%%.c')).toBeNull()
    expect(
      parseBaiShouCloudJwtExpMs(`${toBase64Url({ alg: 'HS256' })}.${toBase64Url({})}.sig`)
    ).toBeNull()
  })

  it('resolves accessTokenExpiresAtMs with normal clock alignment and clamps extreme local clock skew', () => {
    const nowMs = 1_760_000_000_000
    const alignedJwt = makeTestJwt(Math.floor(nowMs / 1000) + 3595)
    expect(resolveAccessTokenExpiresAtMs(alignedJwt, 3600, nowMs)).toBe(
      (Math.floor(nowMs / 1000) + 3595) * 1000
    )

    // Local clock is 2 hours ahead of server: must use relative expiresInSeconds to avoid infinite refresh loop
    const serverBehindJwt = makeTestJwt(Math.floor((nowMs - 2 * 3600_000) / 1000) + 3600)
    expect(resolveAccessTokenExpiresAtMs(serverBehindJwt, 3600, nowMs)).toBe(nowMs + 3_600_000)

    // Legacy persisted JWT without expiresInSeconds falls back to JWT exp
    expect(resolveAccessTokenExpiresAtMs(alignedJwt, undefined, nowMs)).toBe(
      (Math.floor(nowMs / 1000) + 3595) * 1000
    )

    // Opaque mock token without expiresInSeconds returns null
    expect(resolveAccessTokenExpiresAtMs('mock-token', undefined, nowMs)).toBeNull()
  })

  it('evaluates 5-minute proactive refresh window, true expiry, and safe setTimeout delay bounds', () => {
    const nowMs = 1_760_000_000_000
    const freshJwt = makeTestJwt(Math.floor((nowMs + 10 * 60_000) / 1000))
    const soonJwt = makeTestJwt(Math.floor((nowMs + 4 * 60_000) / 1000))
    const expiredJwt = makeTestJwt(Math.floor((nowMs - 10_000) / 1000))

    expect(
      isAccessTokenExpiringSoon(
        freshJwt,
        undefined,
        BAISHOU_CLOUD_PROACTIVE_REFRESH_THRESHOLD_MS,
        nowMs
      )
    ).toBe(false)
    expect(
      isAccessTokenExpiringSoon(
        soonJwt,
        undefined,
        BAISHOU_CLOUD_PROACTIVE_REFRESH_THRESHOLD_MS,
        nowMs
      )
    ).toBe(true)
    expect(isAccessTokenExpired(soonJwt, undefined, nowMs)).toBe(false)
    expect(isAccessTokenExpired(expiredJwt, undefined, nowMs)).toBe(true)

    // Non-JWT opaque token without persistedExpiresAtMs never triggers proactive refresh
    expect(isAccessTokenExpiringSoon('access-v1-expired', null, 300_000, nowMs)).toBe(false)
    expect(computeProactiveRefreshDelayMs('access-v1-expired', null, 300_000, nowMs)).toBeNull()

    const delayFresh = computeProactiveRefreshDelayMs(freshJwt, null, 300_000, nowMs)
    expect(delayFresh).toBeGreaterThan(4 * 60_000)
    expect(delayFresh).toBeLessThanOrEqual(5 * 60_000)
    expect(computeProactiveRefreshDelayMs(soonJwt, null, 300_000, nowMs)).toBe(0)

    const hugeFutureExp = nowMs + 90 * 24 * 3600_000
    expect(computeProactiveRefreshDelayMs('tok', hugeFutureExp, 300_000, nowMs)).toBe(
      MAX_PROACTIVE_REFRESH_TIMER_DELAY_MS
    )
  })

  it('supports async getBaseUrl + getAccessToken in BaiShouCloudApiClient and propagates terminal auth revocation', async () => {
    let seenUrl = ''
    let seenAuth = ''
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      seenUrl = url
      seenAuth = (init?.headers as Record<string, string>)?.Authorization ?? ''
      return new Response(
        JSON.stringify({
          ok: true,
          data: { headRevision: 7, subscriptionStatus: 'active' }
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    })

    const client = new BaiShouCloudApiClient({
      apiBaseUrl: 'https://default.example.com',
      getBaseUrl: async () => 'https://hydrated.example.com/',
      getAccessToken: async () => 'proactively-refreshed-jwt',
      fetchImpl: fetchMock as unknown as typeof fetch
    })

    const head = await client.getSyncHead()
    expect(head.headRevision).toBe(7)
    expect(seenUrl).toBe('https://hydrated.example.com/v1/sync/head')
    expect(seenAuth).toBe('Bearer proactively-refreshed-jwt')

    const onAuthRevoked = vi.fn()
    const onRequestError = vi.fn()
    const revokedClient = new BaiShouCloudApiClient({
      apiBaseUrl: 'https://hydrated.example.com',
      getAccessToken: async () => {
        throw new BaiShouCloudApiError(401, 'DEVICE_REVOKED', '设备已解绑')
      },
      onAuthRevoked,
      onRequestError,
      fetchImpl: fetchMock as unknown as typeof fetch
    })

    await expect(revokedClient.getSyncHead()).rejects.toMatchObject({
      status: 401,
      code: 'DEVICE_REVOKED'
    })
    expect(onAuthRevoked).toHaveBeenCalledWith({
      code: 'DEVICE_REVOKED',
      message: '设备已解绑'
    })
    expect(onRequestError).toHaveBeenCalledTimes(1)
  })
})
