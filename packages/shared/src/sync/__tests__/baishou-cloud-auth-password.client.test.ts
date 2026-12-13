import { describe, expect, it, vi } from 'vitest'
import { BaiShouCloudApiClient } from '../baishou-cloud-api.client'

function jsonResponse(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' }
  })
}

describe('BaiShouCloudApiClient password registration and account password update', () => {
  it('sends POST /v1/auth/register and PUT /v1/account/password with normalized payloads', async () => {
    const calls: Array<{
      url: string
      method?: string
      headers: Record<string, string>
      body?: unknown
    }> = []
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({
        url,
        method: init?.method,
        headers: { ...(init?.headers as Record<string, string>) },
        body: init?.body ? JSON.parse(String(init.body)) : undefined
      })
      if (url.endsWith('/v1/auth/register')) {
        return jsonResponse(200, {
          ok: true,
          data: {
            accessToken: 'acc-reg-1',
            refreshToken: 'ref-reg-1',
            expiresInSeconds: 3600,
            user: {
              id: 'u-reg-1',
              email: 'alice@example.com',
              nickname: 'Alice',
              avatarUrl: null,
              hasE2eeMasterKey: false,
              hasPassword: true
            }
          }
        })
      }
      return jsonResponse(200, {
        ok: true,
        data: {
          passwordUpdated: true,
          hasPassword: true,
          revokedOtherSessions: 1
        }
      })
    })

    const client = new BaiShouCloudApiClient({
      apiBaseUrl: 'https://sync.foxletters.com',
      getAccessToken: () => 'tok-active-1',
      fetchImpl: fetchMock as unknown as typeof fetch
    })

    const regRes = await client.registerWithPassword(
      ' Alice@Example.com ',
      ' 123456 ',
      'MySecurePass#2026',
      {
        deviceId: 'dev-1',
        deviceName: 'TestDevice',
        platform: 'windows',
        appVersion: '2.0.0'
      },
      { nickname: ' Alice ', agreementVersion: '2026-12-01' }
    )
    expect(regRes.user.hasPassword).toBe(true)
    expect(calls[0]?.url).toBe('https://sync.foxletters.com/v1/auth/register')
    expect(calls[0]?.method).toBe('POST')
    expect(calls[0]?.headers.Authorization).toBeUndefined()
    expect(calls[0]?.body).toEqual({
      email: 'alice@example.com',
      code: '123456',
      password: 'MySecurePass#2026',
      nickname: 'Alice',
      device: {
        deviceId: 'dev-1',
        deviceName: 'TestDevice',
        platform: 'windows',
        appVersion: '2.0.0'
      },
      agreementVersion: '2026-12-01'
    })

    const pwdRes1 = await client.updateAccountPassword({
      mode: 'code',
      code: ' 654321 ',
      newPassword: 'BrandNewPass#2026'
    })
    expect(pwdRes1).toEqual({ passwordUpdated: true, hasPassword: true, revokedOtherSessions: 1 })
    expect(calls[1]?.url).toBe('https://sync.foxletters.com/v1/account/password')
    expect(calls[1]?.method).toBe('PUT')
    expect(calls[1]?.headers.Authorization).toBe('Bearer tok-active-1')
    expect(calls[1]?.body).toEqual({
      mode: 'code',
      code: '654321',
      newPassword: 'BrandNewPass#2026'
    })

    await client.updateAccountPassword({
      mode: 'current_password',
      currentPassword: 'OldPassword#2026',
      newPassword: 'NextPassword#2026'
    })
    expect(calls[2]?.body).toEqual({
      mode: 'current_password',
      currentPassword: 'OldPassword#2026',
      newPassword: 'NextPassword#2026'
    })
  })
})
