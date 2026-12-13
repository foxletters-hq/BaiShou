import { describe, expect, it } from 'vitest'
import {
  createBaiShouCloudRequestId,
  createBillingIdempotencyKey,
  redactBaiShouDiagnosticText
} from '../baishou-cloud-trace.util'

/** 确定性伪随机生成器（Mulberry32），用于对脱敏函数进行高强度模糊不变性验证。 */
function createSeededRng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function randomToken(rng: () => number, alphabet: string, len: number): string {
  let out = ''
  for (let i = 0; i < len; i += 1) {
    out += alphabet[Math.floor(rng() * alphabet.length)]
  }
  return out
}

describe('baishou-cloud-trace.util 链路追踪与诊断日志脱敏不变性测试', () => {
  it('createBaiShouCloudRequestId 始终生成符合后端 X-Request-Id 约束的短追踪 ID', () => {
    const seen = new Set<string>()
    for (let i = 0; i < 120; i += 1) {
      const id = createBaiShouCloudRequestId()
      expect(id).toMatch(/^req_[0-9a-z]+_[0-9a-f]{12}$/)
      expect(id.length).toBeLessThanOrEqual(64)
      seen.add(id)
    }
    expect(seen.size).toBe(120)
  })

  it('createBillingIdempotencyKey 对任意套餐 ID 均生成 16~64 位安全幂等键', () => {
    const inputs = [
      '',
      'sakura_monthly',
      'addon_download_10gb',
      'a'.repeat(120),
      'plan/with spaces?and#symbols!'
    ]
    for (const planId of inputs) {
      const key = createBillingIdempotencyKey(planId)
      expect(key).toMatch(/^[A-Za-z0-9:._-]{16,64}$/)
      expect(key.startsWith('ck_')).toBe(true)
    }
  })

  it('redactBaiShouDiagnosticText 在 150 组随机敏感载荷下零泄露且不误伤状态码/追踪 ID', () => {
    const rng = createSeededRng(20261121)
    const tokenAlpha = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._-'
    const hexAlpha = '0123456789abcdef'

    for (let i = 0; i < 150; i += 1) {
      const bearer = `jwt_${randomToken(rng, tokenAlpha, 28)}`
      const refresh = `rt_${randomToken(rng, tokenAlpha, 24)}`
      const pwd = `pw_${randomToken(rng, tokenAlpha, 14)}`
      const qTok = `qt_${randomToken(rng, tokenAlpha, 18)}`
      const dekHex = randomToken(rng, hexAlpha, 64)
      const adminKey = `adm_${randomToken(rng, tokenAlpha, 20)}`
      const cookieVal = `sess_${randomToken(rng, tokenAlpha, 22)}`
      const reqId = `req_m9xyz_${randomToken(rng, hexAlpha, 12)}`

      const raw = [
        `2026-11-21T15:00:00.000Z [WARN] status=409 code=SYNC_REVISION_CONFLICT reqId=${reqId}`,
        `Authorization: Bearer ${bearer}`,
        `X-Admin-Key: ${adminKey}`,
        `Cookie: baishou_admin_key=${cookieVal}`,
        `https://sync.example.com/cb?token=${qTok}&page=1`,
        JSON.stringify({ refreshToken: refresh, password: pwd, dekHex }),
        `escaped="{\\"accessToken\\":\\"${bearer}\\"}"`,
        `master_key_hex=${dekHex}`
      ].join(' | ')

      const redacted = redactBaiShouDiagnosticText(raw)

      expect(redacted).not.toContain(bearer)
      expect(redacted).not.toContain(refresh)
      expect(redacted).not.toContain(pwd)
      expect(redacted).not.toContain(qTok)
      expect(redacted).not.toContain(dekHex)
      expect(redacted).not.toContain(adminKey)
      expect(redacted).not.toContain(cookieVal)

      // 合法诊断元信息必须完好保留
      expect(redacted).toContain('2026-11-21T15:00:00.000Z')
      expect(redacted).toContain('status=409')
      expect(redacted).toContain('SYNC_REVISION_CONFLICT')
      expect(redacted).toContain(reqId)
      expect(redacted).toContain('page=1')
    }
  })

  it('redacts Windows/macOS/Linux user home directories, third-party API/S3/WebDAV/recovery secrets, sk- tokens, and emails', () => {
    const groupedRecovery = Array.from({ length: 8 }, () => 'deadbeef').join('-')
    const raw = [
      'winPath=C:\\Users\\Alice\\AppData\\Roaming\\baishou\\baishou_logs',
      'winJson={"userData":"C:\\\\Users\\\\Alice\\\\AppData\\\\Roaming\\\\baishou"}',
      'macPath=/Users/Alice/Library/Application Support/baishou',
      'linuxPath=/home/alice/.config/baishou',
      'apiUrl=https://sync.foxletters.com/v1/users/profile',
      'pnpmStack=at fn (file:///app/node_modules/.pnpm/@baishou+ui@2.0.0-beta.next/index.js:12:4)',
      JSON.stringify({
        apiKey: 'ai-secret-key-999',
        secretAccessKey: 's3-secret-access-key-888',
        accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
        webdavPassword: 'nas-webdav-pwd-777',
        recoveryKey: 'raw-recovery-key-666',
        email: 'user@example.com'
      }),
      'x-api-key: header-api-secret-555',
      'inlineKey=sk-proj-AbCdEfGhIjKlMnOpQrStUvWxYz123456',
      'tavily=tvly-dev-ZyXwVuTsRqPoNmLkJiHgFeDcBa',
      `groupedRecovery=${groupedRecovery}`,
      'contact mailto:user@example.com?subject=sync'
    ].join(' | ')

    const redacted = redactBaiShouDiagnosticText(raw)

    expect(redacted).toContain('winPath=<USER_HOME>\\AppData\\Roaming\\baishou\\baishou_logs')
    expect(redacted).toContain('"userData":"<USER_HOME>\\\\AppData\\\\Roaming\\\\baishou"')
    expect(redacted).toContain('macPath=<USER_HOME>/Library/Application Support/baishou')
    expect(redacted).toContain('linuxPath=<USER_HOME>/.config/baishou')
    expect(redacted).not.toContain('Users\\Alice')
    expect(redacted).not.toContain('/Users/Alice')
    expect(redacted).not.toContain('/home/alice')

    expect(redacted).not.toContain('ai-secret-key-999')
    expect(redacted).not.toContain('s3-secret-access-key-888')
    expect(redacted).not.toContain('AKIAIOSFODNN7EXAMPLE')
    expect(redacted).not.toContain('nas-webdav-pwd-777')
    expect(redacted).not.toContain('raw-recovery-key-666')
    expect(redacted).not.toContain('header-api-secret-555')
    expect(redacted).not.toContain('AbCdEfGhIjKlMnOpQrStUvWxYz123456')
    expect(redacted).not.toContain('ZyXwVuTsRqPoNmLkJiHgFeDcBa')
    expect(redacted).not.toContain(groupedRecovery)
    expect(redacted).not.toContain('user@example.com')
    expect(redacted).toContain('<REDACTED_EMAIL>')

    // Non-sensitive REST path and pnpm package stack frame remain intact
    expect(redacted).toContain('https://sync.foxletters.com/v1/users/profile')
    expect(redacted).toContain('@baishou+ui@2.0.0-beta.next/index.js:12:4')
  })
})
