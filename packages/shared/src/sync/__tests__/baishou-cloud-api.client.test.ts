import { describe, expect, it, vi } from 'vitest'
import {
  BaiShouCloudApiClient,
  BaiShouCloudApiError,
  canRetryBaiShouCloudTokenRefresh,
  isBaiShouCloudTerminalAuthCode,
  shouldRevokeBaiShouCloudAuth
} from '../baishou-cloud-api.client'
import {
  createBaiShouCloudRequestId,
  createBillingIdempotencyKey,
  redactBaiShouDiagnosticText
} from '../baishou-cloud-trace.util'

function jsonResponse(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' }
  })
}

describe('BaiShouCloudApiClient auth revocation vs 403/429 business errors', () => {
  it('classifies only 401 auth/token/device/session codes as auth revocation and never 403/429/5xx/0', () => {
    expect(shouldRevokeBaiShouCloudAuth(403, 'BILLING_MONTHLY_REFUND_LIMIT_EXCEEDED')).toBe(false)
    expect(shouldRevokeBaiShouCloudAuth(403, 'BILLING_PLAN_DOWNGRADE_FORBIDDEN')).toBe(false)
    expect(shouldRevokeBaiShouCloudAuth(403, 'ACCOUNT_SUSPENDED')).toBe(false)
    expect(shouldRevokeBaiShouCloudAuth(403, 'AUTH_UNAUTHORIZED')).toBe(false)
    expect(shouldRevokeBaiShouCloudAuth(403, 'SUBSCRIPTION_EXPIRED_READONLY')).toBe(false)
    expect(shouldRevokeBaiShouCloudAuth(429, 'RATE_LIMITED')).toBe(false)
    expect(shouldRevokeBaiShouCloudAuth(500, 'INTERNAL_ERROR')).toBe(false)
    expect(shouldRevokeBaiShouCloudAuth(0, 'NETWORK_UNREACHABLE')).toBe(false)
    expect(shouldRevokeBaiShouCloudAuth(401, 'AUTH_INVALID_CREDENTIALS')).toBe(false)
    expect(shouldRevokeBaiShouCloudAuth(401, 'PAYMENT_SIGNATURE_INVALID')).toBe(false)

    expect(shouldRevokeBaiShouCloudAuth(401, 'AUTH_TOKEN_EXPIRED')).toBe(true)
    expect(shouldRevokeBaiShouCloudAuth(401, 'AUTH_UNAUTHORIZED')).toBe(true)
    expect(shouldRevokeBaiShouCloudAuth(401, 'AUTH_REFRESH_TOKEN_INVALID')).toBe(true)
    expect(shouldRevokeBaiShouCloudAuth(401, 'DEVICE_REVOKED')).toBe(true)
    expect(shouldRevokeBaiShouCloudAuth(401, 'TOKEN_REVOKED')).toBe(true)
    expect(shouldRevokeBaiShouCloudAuth(401, 'SESSION_EXPIRED')).toBe(true)
    expect(shouldRevokeBaiShouCloudAuth(401, 'HTTP_ERROR')).toBe(true)

    expect(isBaiShouCloudTerminalAuthCode('DEVICE_REVOKED')).toBe(true)
    expect(isBaiShouCloudTerminalAuthCode('AUTH_REFRESH_TOKEN_INVALID')).toBe(true)
    expect(isBaiShouCloudTerminalAuthCode('AUTH_TOKEN_EXPIRED')).toBe(false)
    expect(canRetryBaiShouCloudTokenRefresh(401, 'AUTH_TOKEN_EXPIRED')).toBe(true)
    expect(canRetryBaiShouCloudTokenRefresh(401, 'DEVICE_REVOKED')).toBe(false)
    expect(canRetryBaiShouCloudTokenRefresh(403, 'BILLING_MONTHLY_REFUND_LIMIT_EXCEEDED')).toBe(
      false
    )
  })

  it('never refreshes or logs out on 403 risk-control / business errors or 429 rate limits', async () => {
    const onTokenRefresh = vi.fn()
    const onAuthRevoked = vi.fn()
    const cases = [
      {
        status: 403,
        code: 'BILLING_MONTHLY_REFUND_LIMIT_EXCEEDED',
        message: '本月退款次数已达风控上限，当月暂停创建新订单'
      },
      {
        status: 403,
        code: 'BILLING_PLAN_DOWNGRADE_FORBIDDEN',
        message: '有效期内暂不支持降级套餐'
      },
      {
        status: 403,
        code: 'ACCOUNT_SUSPENDED',
        message: '账号已被冻结，请联系客服'
      },
      {
        status: 429,
        code: 'RATE_LIMITED',
        message: '操作过于频繁，请稍后再试'
      }
    ]

    for (const item of cases) {
      const fetchMock = vi.fn().mockResolvedValue(
        jsonResponse(item.status, {
          ok: false,
          error: { code: item.code, message: item.message }
        })
      )
      const client = new BaiShouCloudApiClient({
        apiBaseUrl: 'https://sync.foxletters.com',
        getAccessToken: () => 'access-token-ok',
        onTokenRefresh,
        onAuthRevoked,
        fetchImpl: fetchMock as unknown as typeof fetch
      })

      await expect(client.createOrder('breeze_monthly')).rejects.toMatchObject({
        name: 'BaiShouCloudApiError',
        status: item.status,
        code: item.code,
        message: item.message
      })
    }

    expect(onTokenRefresh).not.toHaveBeenCalled()
    expect(onAuthRevoked).not.toHaveBeenCalled()
  })

  it('refreshes expired accessToken once and still preserves auth when retried createOrder returns 403 risk control', async () => {
    let currentToken = 'expired-access-1'
    const onTokenRefresh = vi.fn(async (failedToken?: string) => {
      expect(failedToken).toBe('expired-access-1')
      currentToken = 'fresh-access-2'
      return currentToken
    })
    const onAuthRevoked = vi.fn()

    const fetchMock = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
      const auth = (init?.headers as Record<string, string> | undefined)?.Authorization
      if (auth === 'Bearer expired-access-1') {
        return jsonResponse(401, {
          ok: false,
          error: { code: 'AUTH_TOKEN_EXPIRED', message: '登录凭证已过期，请刷新令牌' }
        })
      }
      return jsonResponse(403, {
        ok: false,
        error: {
          code: 'BILLING_MONTHLY_REFUND_LIMIT_EXCEEDED',
          message: '本月退款次数已达风控上限，当月暂停创建新订单'
        }
      })
    })

    const client = new BaiShouCloudApiClient({
      apiBaseUrl: 'https://sync.foxletters.com',
      getAccessToken: () => currentToken,
      onTokenRefresh,
      onAuthRevoked,
      fetchImpl: fetchMock as unknown as typeof fetch
    })

    await expect(client.createOrder('breeze_monthly')).rejects.toMatchObject({
      status: 403,
      code: 'BILLING_MONTHLY_REFUND_LIMIT_EXCEEDED'
    })
    expect(onTokenRefresh).toHaveBeenCalledTimes(1)
    expect(onAuthRevoked).not.toHaveBeenCalled()
  })

  it('triggers onAuthRevoked on 401 DEVICE_REVOKED or 401 refresh failure, but not on transient refresh failure', async () => {
    const onTokenRefresh = vi.fn()
    const onAuthRevoked = vi.fn()
    const revokedFetch = vi.fn().mockResolvedValue(
      jsonResponse(401, {
        ok: false,
        error: { code: 'DEVICE_REVOKED', message: '当前设备已被解除绑定' }
      })
    )
    const revokedClient = new BaiShouCloudApiClient({
      apiBaseUrl: 'https://sync.foxletters.com',
      getAccessToken: () => 'token-1',
      onTokenRefresh,
      onAuthRevoked,
      fetchImpl: revokedFetch as unknown as typeof fetch
    })

    await expect(revokedClient.getAccountOverview()).rejects.toMatchObject({
      status: 401,
      code: 'DEVICE_REVOKED'
    })
    expect(onTokenRefresh).not.toHaveBeenCalled()
    expect(onAuthRevoked).toHaveBeenCalledWith({
      code: 'DEVICE_REVOKED',
      message: '当前设备已被解除绑定'
    })

    const onTransientRevoked = vi.fn()
    const transientClient = new BaiShouCloudApiClient({
      apiBaseUrl: 'https://sync.foxletters.com',
      getAccessToken: () => 'expired-token',
      onTokenRefresh: async () => {
        throw new BaiShouCloudApiError(0, 'NETWORK_UNREACHABLE', '网络不可达')
      },
      onAuthRevoked: onTransientRevoked,
      fetchImpl: vi.fn().mockResolvedValue(
        jsonResponse(401, {
          ok: false,
          error: { code: 'AUTH_TOKEN_EXPIRED', message: 'expired' }
        })
      ) as unknown as typeof fetch
    })

    await expect(transientClient.getAccountOverview()).rejects.toMatchObject({
      status: 0,
      code: 'NETWORK_UNREACHABLE'
    })
    expect(onTransientRevoked).not.toHaveBeenCalled()

    const onInvalidRefreshRevoked = vi.fn()
    const invalidRefreshClient = new BaiShouCloudApiClient({
      apiBaseUrl: 'https://sync.foxletters.com',
      getAccessToken: () => 'expired-token',
      onTokenRefresh: async () => {
        throw new BaiShouCloudApiError(401, 'AUTH_REFRESH_TOKEN_INVALID', '刷新令牌已失效')
      },
      onAuthRevoked: onInvalidRefreshRevoked,
      fetchImpl: vi.fn().mockResolvedValue(
        jsonResponse(401, {
          ok: false,
          error: { code: 'AUTH_TOKEN_EXPIRED', message: 'expired' }
        })
      ) as unknown as typeof fetch
    })

    await expect(invalidRefreshClient.getAccountOverview()).rejects.toMatchObject({
      status: 401,
      code: 'AUTH_REFRESH_TOKEN_INVALID'
    })
    expect(onInvalidRefreshRevoked).toHaveBeenCalledWith({
      code: 'AUTH_REFRESH_TOKEN_INVALID',
      message: '刷新令牌已失效'
    })
  })

  it('aborts hanging requests promptly at 10s default timeout even if fetch ignores AbortSignal', async () => {
    vi.useFakeTimers()
    try {
      const neverSettlingFetch = vi.fn(() => new Promise<Response>(() => {}))
      const client = new BaiShouCloudApiClient({
        apiBaseUrl: 'https://sync.foxletters.com',
        fetchImpl: neverSettlingFetch as unknown as typeof fetch
      })

      const loginPromise = client.loginWithPassword('user@example.com', 'secret123', {
        deviceId: 'dev-1',
        deviceName: 'TestDevice',
        platform: 'android',
        appVersion: '2.0.0'
      })
      const assertion = expect(loginPromise).rejects.toMatchObject({
        name: 'BaiShouCloudApiError',
        status: 0,
        code: 'NETWORK_TIMEOUT'
      })

      await vi.advanceTimersByTimeAsync(10_000)
      await assertion
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('BaiShouCloudApiClient tracing, idempotency, channel polling and redaction', () => {
  it('propagates X-Request-Id, X-Client-Platform, X-Client-Version and recovers x-request-id into BaiShouCloudApiError and onRequestError', async () => {
    const capturedHeaders: Record<string, string>[] = []
    const onRequestError = vi.fn(() => {
      throw new Error('listener boom should never mask API error')
    })

    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async (_url: string, init?: RequestInit) => {
        capturedHeaders.push({ ...(init?.headers as Record<string, string>) })
        return new Response(
          JSON.stringify({
            ok: false,
            error: { code: 'SUBSCRIPTION_REQUIRED', message: '请先开通订阅' }
          }),
          {
            status: 403,
            headers: {
              'content-type': 'application/json',
              'x-request-id': 'srv_req_abc123'
            }
          }
        )
      })
      .mockImplementationOnce(async (_url: string, init?: RequestInit) => {
        capturedHeaders.push({ ...(init?.headers as Record<string, string>) })
        return new Response(
          JSON.stringify({
            ok: false,
            error: { code: 'INTERNAL_ERROR', message: '服务端异常' }
          }),
          { status: 500 }
        )
      })

    const client = new BaiShouCloudApiClient({
      apiBaseUrl: 'https://sync.foxletters.com',
      getAccessToken: () => 'access-tok-demo',
      clientPlatform: 'win32',
      clientVersion: '2.0.0',
      onRequestError,
      fetchImpl: fetchMock as unknown as typeof fetch
    })

    await expect(client.getAccountOverview()).rejects.toMatchObject({
      name: 'BaiShouCloudApiError',
      status: 403,
      code: 'SUBSCRIPTION_REQUIRED',
      requestId: 'srv_req_abc123'
    })

    expect(capturedHeaders[0]?.['X-Request-Id']).toMatch(/^req_[a-z0-9]+_[0-9a-f]{12}$/)
    expect(capturedHeaders[0]?.['X-Client-Platform']).toBe('win32')
    expect(capturedHeaders[0]?.['X-Client-Version']).toBe('2.0.0')
    expect(onRequestError).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        method: 'GET',
        path: '/v1/account/me',
        status: 403,
        code: 'SUBSCRIPTION_REQUIRED',
        requestId: 'srv_req_abc123',
        durationMs: expect.any(Number)
      })
    )

    // Falls back to client-generated requestId when response omits x-request-id
    let fallbackErr: BaiShouCloudApiError | null = null
    try {
      await client.getAccountOverview()
    } catch (err) {
      fallbackErr = err as BaiShouCloudApiError
    }
    expect(fallbackErr).toBeInstanceOf(BaiShouCloudApiError)
    expect(fallbackErr?.requestId).toBe(capturedHeaders[1]?.['X-Request-Id'])
  })

  it('invokes onRequestError on network unreachable error and skips it on transparent 401 refresh recovery', async () => {
    const onRequestError = vi.fn()
    const netClient = new BaiShouCloudApiClient({
      apiBaseUrl: 'https://sync.foxletters.com',
      onRequestError,
      fetchImpl: vi.fn().mockRejectedValue(new TypeError('fetch failed')) as unknown as typeof fetch
    })

    await expect(netClient.getPlans()).rejects.toMatchObject({
      status: 0,
      code: 'NETWORK_UNREACHABLE',
      requestId: expect.stringMatching(/^req_/)
    })
    expect(onRequestError).toHaveBeenCalledTimes(1)
    expect(onRequestError).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'GET',
        path: '/v1/billing/plans',
        status: 0,
        code: 'NETWORK_UNREACHABLE'
      })
    )

    onRequestError.mockReset()
    let currentToken = 'expired-tok'
    const refreshClient = new BaiShouCloudApiClient({
      apiBaseUrl: 'https://sync.foxletters.com',
      getAccessToken: () => currentToken,
      onTokenRefresh: async () => {
        currentToken = 'fresh-tok'
        return currentToken
      },
      onRequestError,
      fetchImpl: vi.fn(async (_url: string, init?: RequestInit) => {
        const auth = (init?.headers as Record<string, string> | undefined)?.Authorization
        if (auth === 'Bearer expired-tok') {
          return jsonResponse(401, {
            ok: false,
            error: { code: 'AUTH_TOKEN_EXPIRED', message: 'expired' }
          })
        }
        return jsonResponse(200, { ok: true, data: { plans: [] } })
      }) as unknown as typeof fetch
    })

    const plans = await refreshClient.getPlans()
    expect(plans.plans).toEqual([])
    expect(onRequestError).not.toHaveBeenCalled()
  })

  it('sends Idempotency-Key header & body in createCheckout and optional channel query in getOrderStatus', async () => {
    const calls: Array<{ url: string; headers: Record<string, string>; body?: string }> = []
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({
        url,
        headers: { ...(init?.headers as Record<string, string>) },
        body: init?.body ? String(init.body) : undefined
      })
      if (url.includes('/v1/billing/checkout')) {
        return jsonResponse(200, {
          ok: true,
          data: {
            outTradeNo: 'BS123456',
            planId: 'breeze_monthly',
            channel: null,
            amountCents: 1200,
            payUrlOrQrCode: null,
            expiresAt: '2026-11-19T00:00:00.000Z'
          }
        })
      }
      return jsonResponse(200, {
        ok: true,
        data: {
          outTradeNo: 'BS123456',
          planId: 'breeze_monthly',
          channel: 'wechat',
          amountCents: 1200,
          status: 'pending',
          paidAt: null,
          createdAt: '2026-11-18T23:50:00.000Z'
        }
      })
    })

    const client = new BaiShouCloudApiClient({
      apiBaseUrl: 'https://sync.foxletters.com',
      getAccessToken: () => 'tok-1',
      fetchImpl: fetchMock as unknown as typeof fetch
    })

    const key = createBillingIdempotencyKey('breeze_monthly')
    expect(key).toMatch(/^[A-Za-z0-9:._-]{16,64}$/)
    expect(createBillingIdempotencyKey('x'.repeat(120))).toMatch(/^[A-Za-z0-9:._-]{16,64}$/)
    expect(createBaiShouCloudRequestId()).toMatch(/^req_[a-z0-9]+_[0-9a-f]{12}$/)

    await client.createCheckout({
      planId: 'breeze_monthly',
      idempotencyKey: key
    })
    expect(calls[0]?.headers['Idempotency-Key']).toBe(key)
    expect(JSON.parse(calls[0]!.body!)).toEqual({
      planId: 'breeze_monthly',
      idempotencyKey: key
    })

    await client.getOrderStatus('BS123456', 'wechat')
    expect(calls[1]?.url).toBe(
      'https://sync.foxletters.com/v1/billing/orders/BS123456?channel=wechat'
    )

    await client.getOrderStatus('BS123456')
    expect(calls[2]?.url).toBe('https://sync.foxletters.com/v1/billing/orders/BS123456')
  })

  it('redacts sensitive credentials without damaging timestamps, UUIDs, status codes, error codes or Chinese logs', () => {
    const fakeHex64 = '0123456789abcdef'.repeat(4)
    const shaHex64 = 'aabbccddeeff0011'.repeat(4)
    const raw = [
      '2026-11-18T23:07:45.123Z [WARN] 同步异常 550e8400-e29b-41d4-a716-446655440000 409 SYNC_REVISION_CONFLICT code=SYNC_REVISION_CONFLICT',
      `contentSha256=${shaHex64}`,
      'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig',
      'X-Admin-Key: adm-secret-999',
      'X-Admin-Totp: 123456',
      'Cookie: sid=sess_abc; csrf=xyz',
      'GET https://sync.foxletters.com/v1/auth?email=user@example.com&adminKey=ak1&admin_key=ak2&secret=s1&secretKey=s2&key=k1&totp=654321&token=t1&access_token=at1&refresh_token=rt1&password=pw1&code=998877&channel=wechat',
      JSON.stringify({
        accessToken: 'at-json-1',
        refreshToken: 'rt-json-1',
        password: 'pw-json-1',
        newPassword: 'npw-json-1',
        secretKey: 'sk-json-1',
        adminKey: 'ak-json-1',
        totpCode: '112233',
        dekHex: fakeHex64,
        dek: 'dek-json-1',
        encryptedMasterKeyBase64: 'ZW5jcnlwdGVk',
        verificationCode: '445566',
        redeemCode: 'BS-TEST-0001-0002',
        code: 'SYNC_REVISION_CONFLICT'
      }),
      `dek=${fakeHex64}`,
      `masterKey: ${fakeHex64}`,
      `secret=${fakeHex64}`,
      `token ${fakeHex64}`
    ].join('\n')

    const redacted = redactBaiShouDiagnosticText(raw)

    // Preserved diagnostics
    expect(redacted).toContain('2026-11-18T23:07:45.123Z')
    expect(redacted).toContain('550e8400-e29b-41d4-a716-446655440000')
    expect(redacted).toContain('409 SYNC_REVISION_CONFLICT')
    expect(redacted).toContain('code=SYNC_REVISION_CONFLICT')
    expect(redacted).toContain('"code":"SYNC_REVISION_CONFLICT"')
    expect(redacted).toContain(`contentSha256=${shaHex64}`)
    expect(redacted).toContain('email=<REDACTED_EMAIL>')
    expect(redacted).not.toContain('user@example.com')
    expect(redacted).toContain('channel=wechat')
    expect(redacted).toContain('同步异常')

    // Redacted secrets
    expect(redacted).toContain('Authorization: Bearer ***')
    expect(redacted).toContain('X-Admin-Key: ***')
    expect(redacted).toContain('X-Admin-Totp: ***')
    expect(redacted).toContain('Cookie: ***')
    expect(redacted).not.toContain('eyJhbGciOiJIUzI1NiJ9')
    expect(redacted).not.toContain('adm-secret-999')
    expect(redacted).not.toContain('sess_abc')
    expect(redacted).not.toContain('ak1')
    expect(redacted).not.toContain('ak2')
    expect(redacted).not.toContain('s1')
    expect(redacted).not.toContain('k1')
    expect(redacted).not.toContain('654321')
    expect(redacted).not.toContain('998877')
    expect(redacted).not.toContain('at-json-1')
    expect(redacted).not.toContain('rt-json-1')
    expect(redacted).not.toContain('pw-json-1')
    expect(redacted).not.toContain('npw-json-1')
    expect(redacted).not.toContain('sk-json-1')
    expect(redacted).not.toContain('ak-json-1')
    expect(redacted).not.toContain('112233')
    expect(redacted).not.toContain('dek-json-1')
    expect(redacted).not.toContain('ZW5jcnlwdGVk')
    expect(redacted).not.toContain('445566')
    expect(redacted).not.toContain('BS-TEST-0001-0002')
    expect(redacted).not.toContain(fakeHex64)
  })
})
