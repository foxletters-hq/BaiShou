import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockElectronApp = vi.hoisted(() => ({
  isPackaged: false,
  getPath: () => '',
  getVersion: () => '2.0.0'
}))

vi.mock('electron', () => ({
  app: mockElectronApp,
  BrowserWindow: {
    getAllWindows: () => []
  },
  safeStorage: {
    isEncryptionAvailable: () => false
  }
}))

import { createMasterKeyEnvelope } from '@baishou/shared'
import { baishouCloudSessionStore } from '../baishou-cloud-session.store'
import {
  buildDiagnosticLogExportText,
  resetDesktopDiagnosticLogForTests
} from '../desktop-diagnostic-log.service'

function jsonResponse(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' }
  })
}

describe('BaiShouCloudSessionStore concurrent refresh deduplication & 403 non-logout guard', () => {
  let tmpDir = ''

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'baishou-cloud-store-test-'))
    baishouCloudSessionStore.setCustomStoreFilePathForTesting(path.join(tmpDir, 'session.enc.json'))
    baishouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'access-v1-expired',
      refreshToken: 'refresh-v1-single-use',
      user: {
        id: 'user-1',
        email: 'demo@example.com',
        nickname: 'DemoUser',
        avatarUrl: null,
        hasE2eeMasterKey: true,
        createdAt: '2026-01-01T00:00:00.000Z'
      }
    })
    baishouCloudSessionStore.setDekHex('a'.repeat(64))
  })

  afterEach(() => {
    resetDesktopDiagnosticLogForTests()
    baishouCloudSessionStore.setCustomStoreFilePathForTesting(null)
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('deduplicates concurrent one-time refresh token rotation across separate clients and keeps session logged in on 403 risk-control error', async () => {
    let validRefreshToken = 'refresh-v1-single-use'
    let refreshCallCount = 0

    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/v1/auth/refresh')) {
        refreshCallCount += 1
        const body = JSON.parse(String(init?.body ?? '{}')) as { refreshToken?: string }
        await new Promise((r) => setTimeout(r, 15))
        if (body.refreshToken !== validRefreshToken) {
          return jsonResponse(401, {
            ok: false,
            error: {
              code: 'AUTH_REFRESH_TOKEN_INVALID',
              message: '登录状态已失效，请重新登录'
            }
          })
        }
        validRefreshToken = 'refresh-v2-rotated'
        return jsonResponse(200, {
          ok: true,
          data: {
            accessToken: 'access-v2-fresh',
            refreshToken: validRefreshToken,
            expiresInSeconds: 900
          }
        })
      }

      const authHeader = (init?.headers as Record<string, string> | undefined)?.Authorization
      if (authHeader !== 'Bearer access-v2-fresh') {
        return jsonResponse(401, {
          ok: false,
          error: { code: 'AUTH_TOKEN_EXPIRED', message: '登录凭证已过期' }
        })
      }

      if (url.endsWith('/v1/billing/checkout')) {
        return jsonResponse(403, {
          ok: false,
          error: {
            code: 'BILLING_MONTHLY_REFUND_LIMIT_EXCEEDED',
            message: '本月退款次数已达风控上限，当月暂停创建新订单'
          }
        })
      }

      return jsonResponse(200, {
        ok: true,
        data: {
          user: baishouCloudSessionStore.getData().user,
          subscription: null,
          activeDeviceCount: 1
        }
      })
    })

    const clientA = baishouCloudSessionStore.createApiClient(undefined, {
      fetchImpl: fetchMock as unknown as typeof fetch
    })
    const clientB = baishouCloudSessionStore.createApiClient(undefined, {
      fetchImpl: fetchMock as unknown as typeof fetch
    })

    const [overviewRes, orderRes] = await Promise.allSettled([
      clientA.getAccountOverview(),
      clientB.createOrder('breeze_monthly')
    ])

    expect(refreshCallCount).toBe(1)
    expect(overviewRes.status).toBe('fulfilled')
    expect(orderRes.status).toBe('rejected')
    if (orderRes.status === 'rejected') {
      expect(orderRes.reason).toMatchObject({
        status: 403,
        code: 'BILLING_MONTHLY_REFUND_LIMIT_EXCEEDED',
        message: '本月退款次数已达风控上限，当月暂停创建新订单'
      })
    }

    const state = baishouCloudSessionStore.getSessionState()
    expect(state.loggedIn).toBe(true)
    expect(state.unlocked).toBe(true)
    expect(baishouCloudSessionStore.getData().accessToken).toBe('access-v2-fresh')
  })

  it('ignores non-401 business/transient codes in broadcastAuthRevoked and logs out on true 401 revocation', async () => {
    baishouCloudSessionStore.broadcastAuthRevoked({
      status: 403,
      code: 'BILLING_MONTHLY_REFUND_LIMIT_EXCEEDED',
      message: '本月退款次数已达风控上限'
    })
    baishouCloudSessionStore.broadcastAuthRevoked({
      code: 'ACCOUNT_SUSPENDED',
      message: '账号已被冻结'
    })
    baishouCloudSessionStore.broadcastAuthRevoked({
      code: 'NETWORK_UNREACHABLE',
      message: '网络异常'
    })
    expect(baishouCloudSessionStore.getSessionState().loggedIn).toBe(true)

    const revokedFetch = vi.fn().mockResolvedValue(
      jsonResponse(401, {
        ok: false,
        error: { code: 'DEVICE_REVOKED', message: '设备已解绑' }
      })
    )
    const client = baishouCloudSessionStore.createApiClient(undefined, {
      fetchImpl: revokedFetch as unknown as typeof fetch
    })
    await expect(client.getAccountOverview()).rejects.toMatchObject({
      status: 401,
      code: 'DEVICE_REVOKED'
    })
    expect(baishouCloudSessionStore.getSessionState().loggedIn).toBe(false)
    // DEVICE_REVOKED also purges bound-device DEK so re-login requires fresh verification
    const afterRevoke = baishouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'access-after-revoke',
      refreshToken: 'refresh-after-revoke',
      user: {
        id: 'user-1',
        email: 'demo@example.com',
        nickname: 'DemoUser',
        avatarUrl: null,
        hasE2eeMasterKey: true,
        createdAt: '2026-01-01T00:00:00.000Z'
      }
    })
    expect(afterRevoke.unlocked).toBe(false)
  })

  it('#8 preserves bound-device E2EE DEK across subscription/refresh-token expiry + renewal re-login without leaking to other accounts', () => {
    const initialDeviceId = baishouCloudSessionStore.getData().deviceId

    // 1. Subscription expires & 30-day refresh token expires -> clearAuth() clears active tokens
    baishouCloudSessionStore.broadcastAuthRevoked({
      status: 401,
      code: 'AUTH_REFRESH_TOKEN_INVALID',
      message: '登录状态已失效'
    })
    expect(baishouCloudSessionStore.getSessionState().loggedIn).toBe(false)
    expect(baishouCloudSessionStore.getSessionState().unlocked).toBe(false)

    // 2. Logging into a different account on this machine does NOT inherit user-1's DEK
    const otherLogin = baishouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'other-access',
      refreshToken: 'other-refresh',
      user: {
        id: 'user-2',
        email: 'other@example.com',
        nickname: 'Other',
        avatarUrl: null,
        hasE2eeMasterKey: true,
        createdAt: '2026-01-01T00:00:00.000Z'
      }
    })
    expect(otherLogin.unlocked).toBe(false)

    // 3. User-1 logs back in on the same bound device and renews subscription -> DEK auto-restored!
    const renewedLogin = baishouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'renewed-access',
      refreshToken: 'renewed-refresh',
      user: {
        id: 'user-1',
        email: 'demo@example.com',
        nickname: 'DemoUser',
        avatarUrl: null,
        hasE2eeMasterKey: true,
        createdAt: '2026-01-01T00:00:00.000Z'
      }
    })
    expect(renewedLogin.deviceId).toBe(initialDeviceId)
    expect(renewedLogin.loggedIn).toBe(true)
    expect(renewedLogin.unlocked).toBe(true)
    expect(baishouCloudSessionStore.getDekHex()).toBe('a'.repeat(64))
    expect(baishouCloudSessionStore.isSyncReady('https://sync.foxletters.com')).toBe(true)

    // 4. Reloading from disk keeps bound DEK unlocked
    const persistedPath = baishouCloudSessionStore.getStoreFilePath()
    baishouCloudSessionStore.setCustomStoreFilePathForTesting(persistedPath)
    expect(baishouCloudSessionStore.getSessionState().unlocked).toBe(true)
  })

  it('#4b forces official production API URL when app.isPackaged is true', () => {
    mockElectronApp.isPackaged = true
    try {
      const url = baishouCloudSessionStore.setApiBaseUrl('http://127.0.0.1:3100')
      expect(url).toBe('https://sync.foxletters.com')
      expect(baishouCloudSessionStore.getApiBaseUrl()).toBe('https://sync.foxletters.com')
    } finally {
      mockElectronApp.isPackaged = false
    }
  })

  it('Round2 #4 persists migrated legacy dekHex to disk, survives logout + verification-code re-login across localhost/127.0.0.1, and reconciles with key envelope', async () => {
    const created = await createMasterKeyEnvelope({ masterPassword: 'DesktopBoundPassword!2026' })
    const envelopeDto = {
      ...created.request,
      keyVersion: 1,
      updatedAt: '2026-11-14T00:00:00.000Z'
    }

    // Simulate legacy pre-Round1 disk payload (dekHex present, dekHexByScope missing, localhost URL)
    const legacyFile = path.join(tmpDir, 'legacy-session.enc.json')
    fs.writeFileSync(
      legacyFile,
      JSON.stringify({
        version: 1,
        scheme: 'plain-fallback',
        payloadBase64: Buffer.from(
          JSON.stringify({
            apiBaseUrl: 'http://localhost:3100',
            deviceId: 'desktop-bound-device-01',
            accessToken: 'legacy-access',
            refreshToken: 'legacy-refresh',
            user: {
              id: 'user-round2',
              email: 'demo2@example.com',
              nickname: 'DemoUser',
              avatarUrl: null,
              hasE2eeMasterKey: true,
              createdAt: '2026-01-01T00:00:00.000Z'
            },
            dekHex: created.dekHex
          }),
          'utf8'
        ).toString('base64')
      }),
      'utf8'
    )

    baishouCloudSessionStore.setCustomStoreFilePathForTesting(legacyFile)
    expect(baishouCloudSessionStore.getSessionState().unlocked).toBe(true)

    // User clicks "退出登录" -> clearAuth() clears active tokens & active dekHex
    baishouCloudSessionStore.clearAuth()
    expect(baishouCloudSessionStore.getSessionState().loggedIn).toBe(false)
    expect(baishouCloudSessionStore.getSessionState().unlocked).toBe(false)

    // User logs back in via email verification code on 127.0.0.1 alias -> unlocked immediately without password prompt!
    const reloginState = baishouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'http://127.0.0.1:3100',
      accessToken: 'code-login-access',
      refreshToken: 'code-login-refresh',
      user: {
        id: 'user-round2',
        email: 'demo2@example.com',
        nickname: 'DemoUser',
        avatarUrl: null,
        hasE2eeMasterKey: true,
        createdAt: '2026-01-01T00:00:00.000Z'
      }
    })
    expect(reloginState.loggedIn).toBe(true)
    expect(reloginState.unlocked).toBe(true)
    expect(baishouCloudSessionStore.reconcileDekWithEnvelope(envelopeDto).dekHex).toBe(
      created.dekHex
    )
    expect(baishouCloudSessionStore.getDekHex()).toBe(created.dekHex)
  })

  it('injects X-Client-Platform / X-Client-Version and logs failed API calls to desktop diagnostic log', async () => {
    resetDesktopDiagnosticLogForTests()
    let seenHeaders: Record<string, string> = {}
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      seenHeaders = { ...(init?.headers as Record<string, string>) }
      return new Response(
        JSON.stringify({
          ok: false,
          error: { code: 'RATE_LIMITED', message: '请求过于频繁' }
        }),
        {
          status: 429,
          headers: {
            'content-type': 'application/json',
            'x-request-id': 'srv_store_req_429'
          }
        }
      )
    })

    const client = baishouCloudSessionStore.createApiClient(undefined, {
      fetchImpl: fetchMock as unknown as typeof fetch
    })

    await expect(client.getAccountOverview()).rejects.toMatchObject({
      status: 429,
      code: 'RATE_LIMITED',
      requestId: 'srv_store_req_429'
    })

    expect(seenHeaders['X-Client-Platform']).toBe(process.platform)
    expect(seenHeaders['X-Client-Version']).toBe('2.0.0')
    expect(seenHeaders['X-Request-Id']).toMatch(/^req_/)

    const logText = await buildDiagnosticLogExportText()
    expect(logText).toContain(
      '[BaiShouCloud] GET /v1/account/me failed status=429 code=RATE_LIMITED reqId=srv_store_req_429'
    )
  })

  it('preserves cached equippedTitle on same-user re-login and clears it cleanly on cross-account switch or logout', () => {
    const sakuraTitle = {
      id: 'title-sakura',
      label: '初代同行者',
      stylePreset: 'sakura' as const,
      description: '春樱纪念',
      grantedAt: '2026-12-01T00:00:00.000Z',
      i18nKey: null
    }
    const curUser = baishouCloudSessionStore.getData().user!
    baishouCloudSessionStore.updateUser({ ...curUser, equippedTitle: sakuraTitle })
    expect(baishouCloudSessionStore.getSessionState().user?.equippedTitle?.label).toBe('初代同行者')

    // Re-login of same user where /v1/auth/login-* omits equippedTitle -> keeps cached title (zero flicker)
    const reloginSame = baishouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'tok-same-2',
      refreshToken: 'ref-same-2',
      user: {
        id: 'user-1',
        email: 'demo@example.com',
        nickname: 'DemoUser',
        avatarUrl: null,
        hasE2eeMasterKey: true
      }
    })
    expect(reloginSame.user?.equippedTitle?.id).toBe('title-sakura')

    // Switching to another account -> never inherits previous user's equippedTitle, and keeps undefined when unqueried
    const switchedOther = baishouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'tok-other-1',
      refreshToken: 'ref-other-1',
      user: {
        id: 'user-2',
        email: 'other@example.com',
        nickname: 'OtherUser',
        avatarUrl: null,
        hasE2eeMasterKey: false
      }
    })
    expect(switchedOther.user?.equippedTitle).toBeUndefined()

    baishouCloudSessionStore.clearAuth()
    expect(baishouCloudSessionStore.getSessionState().user).toBeNull()
  })
})
