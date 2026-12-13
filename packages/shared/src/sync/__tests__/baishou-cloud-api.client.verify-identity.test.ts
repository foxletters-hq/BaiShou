import { describe, expect, it, vi } from 'vitest'
import { BaiShouCloudApiClient } from '../baishou-cloud-api.client'

function jsonResponse(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' }
  })
}

describe('BaiShouCloudApiClient verify-identity', () => {
  it('calls POST /v1/account/verify-identity for password and email code without revoking auth on 401 AUTH_INVALID_CREDENTIALS', async () => {
    const requests: Array<{ url: string; method?: string; body?: string; auth?: string }> = []
    const onAuthRevoked = vi.fn()
    const onTokenRefresh = vi.fn()

    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      requests.push({
        url,
        method: init?.method,
        body: init?.body ? String(init.body) : undefined,
        auth: (init?.headers as Record<string, string> | undefined)?.Authorization
      })
      if (url.includes('/v1/auth/send-code')) {
        return jsonResponse(200, { ok: true, data: { cooldownSeconds: 60 } })
      }
      if (url.includes('/v1/dev/verification-code')) {
        return jsonResponse(404, {
          ok: false,
          error: { code: 'RESOURCE_NOT_FOUND', message: 'n/a' }
        })
      }
      const parsed = JSON.parse(String(init?.body || '{}')) as {
        mode?: string
        password?: string
        code?: string
      }
      if (parsed.mode === 'password' && parsed.password === 'wrong-pass') {
        return jsonResponse(401, {
          ok: false,
          error: { code: 'AUTH_INVALID_CREDENTIALS', message: '账号登录密码错误' }
        })
      }
      return jsonResponse(200, {
        ok: true,
        data: { verified: true, verifiedAt: '2026-12-05T08:00:00.000Z' }
      })
    })

    const client = new BaiShouCloudApiClient({
      apiBaseUrl: 'https://sync.foxletters.com',
      getAccessToken: () => 'live-access-token',
      onTokenRefresh,
      onAuthRevoked,
      fetchImpl: fetchMock as unknown as typeof fetch
    })

    await client.sendCode('User@Example.com', 'verify_identity')
    expect(requests[0]?.body).toBe(
      JSON.stringify({ email: 'user@example.com', purpose: 'verify_identity' })
    )

    const pwdOk = await client.verifyIdentity({ mode: 'password', password: 'ValidPass#2026' })
    expect(pwdOk).toEqual({ verified: true, verifiedAt: '2026-12-05T08:00:00.000Z' })
    expect(requests.at(-1)).toMatchObject({
      url: 'https://sync.foxletters.com/v1/account/verify-identity',
      method: 'POST',
      auth: 'Bearer live-access-token',
      body: JSON.stringify({ mode: 'password', password: 'ValidPass#2026' })
    })

    const codeOk = await client.verifyIdentity({ mode: 'code', code: ' 654321 ' })
    expect(codeOk.verified).toBe(true)
    expect(requests.at(-1)?.body).toBe(JSON.stringify({ mode: 'code', code: '654321' }))

    await expect(
      client.verifyIdentity({ mode: 'password', password: 'wrong-pass' })
    ).rejects.toMatchObject({
      status: 401,
      code: 'AUTH_INVALID_CREDENTIALS'
    })
    expect(onAuthRevoked).not.toHaveBeenCalled()
    expect(onTokenRefresh).not.toHaveBeenCalled()
  })
})
