import { createServer } from 'node:http'

const GB = 1024 * 1024 * 1024
const MB = 1024 * 1024

const MOCK_PLANS = [
  {
    planId: 'sakura_monthly',
    name: '春樱 · Sakura 月度会员',
    tier: 'sakura',
    billingCycle: 'monthly',
    priceCents: 600,
    storageQuotaBytes: 500 * MB,
    historyQuotaBytes: 500 * MB,
    historyRetentionDays: 30,
    monthlyDownloadQuotaBytes: 5 * GB,
    maxDevices: 3,
    maxSingleFileSizeBytes: 50 * MB
  },
  {
    planId: 'addon_download_10gb',
    name: '10 GB 独立流量加油包',
    tier: 'addon',
    billingCycle: 'one_time',
    priceCents: 500,
    storageQuotaBytes: 0,
    historyQuotaBytes: 0,
    historyRetentionDays: 30,
    monthlyDownloadQuotaBytes: 10 * GB,
    maxDevices: 0,
    maxSingleFileSizeBytes: 0
  }
]

const MOCK_AGREEMENT_MD = `# 白守云同步用户服务协议与隐私保护声明

版本：2026-12-01

## 4.3 流量加油包与只读宽限期规则

- 下载流量加油包仅补充下载流量额度，不会延长会员订阅有效期或 30 天只读宽限期。
- 若账户处于只读宽限期内，加油包实际可用时间截止至只读宽限期结束时刻；未用完且仍在 30 天账面有效期内的额度将在宽限期结束后暂停，续费恢复会员后可继续使用。
`

/**
 * 零外部依赖的本地回环 (127.0.0.1:0) 官方云 Mock Server，
 * 供桌面端沙盒 E2E 在 100% 离线环境下走通登录鉴权、配额透明化与只读宽限期加油包红/琥珀分级强警告。
 */
export async function startMockOfficialCloudServer() {
  let scenario = 'grace_warning_6d'
  let orderSeq = 1

  function buildSubscription() {
    const now = Date.now()
    if (scenario === 'grace_critical_45m') {
      return {
        planId: 'sakura_monthly',
        status: 'expired_readonly',
        storageQuotaBytes: 500 * MB,
        storageUsedBytes: 128 * MB,
        historyQuotaBytes: 500 * MB,
        historyUsedBytes: 32 * MB,
        historyRetentionDays: 30,
        monthlyDownloadQuotaBytes: 5 * GB,
        monthlyDownloadUsedBytes: 5 * GB,
        addonDownloadQuotaBytes: 10 * GB,
        addonDownloadUsedBytes: 2 * GB,
        addonDownloadRemainingBytes: 8 * GB,
        addonDownloadExpiresAt: new Date(now + 20 * 86_400_000).toISOString(),
        maxDevices: 3,
        maxSingleFileSizeBytes: 50 * MB,
        headRevision: 12,
        currentPeriodEnd: new Date(now - 29 * 86_400_000).toISOString(),
        readonlyPeriodEnd: new Date(now + 45 * 60 * 1000).toISOString(),
        frozenPeriodEnd: new Date(now + 7 * 86_400_000).toISOString()
      }
    }
    if (scenario === 'expired_frozen') {
      return {
        planId: 'sakura_monthly',
        status: 'expired_frozen',
        storageQuotaBytes: 500 * MB,
        storageUsedBytes: 128 * MB,
        historyQuotaBytes: 500 * MB,
        historyUsedBytes: 32 * MB,
        historyRetentionDays: 30,
        monthlyDownloadQuotaBytes: 5 * GB,
        monthlyDownloadUsedBytes: 5 * GB,
        addonDownloadQuotaBytes: 10 * GB,
        addonDownloadUsedBytes: 2 * GB,
        addonDownloadRemainingBytes: 8 * GB,
        addonDownloadExpiresAt: new Date(now + 18 * 86_400_000).toISOString(),
        maxDevices: 3,
        maxSingleFileSizeBytes: 50 * MB,
        headRevision: 12,
        currentPeriodEnd: new Date(now - 32 * 86_400_000).toISOString(),
        readonlyPeriodEnd: new Date(now - 2 * 86_400_000).toISOString(),
        frozenPeriodEnd: new Date(now + 5 * 86_400_000).toISOString()
      }
    }
    return {
      planId: 'sakura_monthly',
      status: 'expired_readonly',
      storageQuotaBytes: 500 * MB,
      storageUsedBytes: 128 * MB,
      historyQuotaBytes: 500 * MB,
      historyUsedBytes: 32 * MB,
      historyRetentionDays: 30,
      monthlyDownloadQuotaBytes: 5 * GB,
      monthlyDownloadUsedBytes: 5 * GB,
      addonDownloadQuotaBytes: 10 * GB,
      addonDownloadUsedBytes: 2 * GB,
      addonDownloadRemainingBytes: 8 * GB,
      addonDownloadExpiresAt: new Date(now + 25 * 86_400_000).toISOString(),
      maxDevices: 3,
      maxSingleFileSizeBytes: 50 * MB,
      headRevision: 12,
      currentPeriodEnd: new Date(now - 24 * 86_400_000).toISOString(),
      readonlyPeriodEnd: new Date(now + 6 * 86_400_000 + 2 * 3600_000).toISOString(),
      frozenPeriodEnd: new Date(now + 13 * 86_400_000).toISOString()
    }
  }

  const mockUser = {
    id: 'user-e2e-alice',
    email: 'alice@example.com',
    nickname: 'Alice',
    avatarUrl: null,
    hasE2eeMasterKey: false,
    createdAt: '2026-01-01T00:00:00.000Z'
  }

  function readBody(req) {
    return new Promise((resolveBody) => {
      const chunks = []
      req.on('data', (c) => chunks.push(c))
      req.on('end', () => {
        try {
          resolveBody(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'))
        } catch {
          resolveBody({})
        }
      })
    })
  }

  function sendJson(res, status, data) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ ok: status < 400, data }))
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    const pathname = url.pathname

    if (req.method === 'GET' && pathname === '/v1/legal/agreement') {
      return sendJson(res, 200, {
        version: '2026-12-01',
        updatedAt: '2026-12-01T00:00:00.000Z',
        title: '白守云同步用户服务协议与隐私保护声明',
        markdown: MOCK_AGREEMENT_MD
      })
    }
    if (req.method === 'POST' && pathname === '/v1/auth/send-code') {
      return sendJson(res, 200, { cooldownSeconds: 60 })
    }
    if (req.method === 'GET' && pathname === '/v1/dev/verification-code') {
      return sendJson(res, 200, { code: '246810' })
    }
    if (
      req.method === 'POST' &&
      (pathname === '/v1/auth/login-password' || pathname === '/v1/auth/login-code')
    ) {
      const body = await readBody(req)
      if (pathname === '/v1/auth/login-password' && body.password === 'wrong-pass') {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(
          JSON.stringify({
            ok: false,
            error: { code: 'AUTH_INVALID_CREDENTIALS', message: '账号或密码不正确' }
          })
        )
        return
      }
      return sendJson(res, 200, {
        accessToken: 'mock-access-token-e2e',
        refreshToken: 'mock-refresh-token-e2e',
        expiresInSeconds: 3600,
        user: { ...mockUser, email: body.email || mockUser.email }
      })
    }
    if (req.method === 'POST' && pathname === '/v1/auth/logout') {
      return sendJson(res, 200, { loggedOut: true })
    }
    if (req.method === 'GET' && pathname === '/v1/account/me') {
      return sendJson(res, 200, {
        user: mockUser,
        activeDeviceCount: 1,
        subscription: buildSubscription()
      })
    }
    if (req.method === 'GET' && pathname === '/v1/account/e2ee-key') {
      return sendJson(res, 200, { envelope: null })
    }
    if (req.method === 'GET' && pathname === '/v1/account/devices') {
      return sendJson(res, 200, {
        devices: [
          {
            deviceId: 'dev-e2e-1',
            deviceName: 'TestSandboxPC',
            platform: 'windows',
            appVersion: '2.0.0',
            lastSeenAt: new Date().toISOString(),
            isCurrent: true
          }
        ]
      })
    }
    if (req.method === 'GET' && pathname === '/v1/billing/plans') {
      return sendJson(res, 200, { plans: MOCK_PLANS })
    }
    if (req.method === 'POST' && pathname === '/v1/billing/checkout') {
      const body = await readBody(req)
      const outTradeNo = body.outTradeNo || `BS_E2E_ORDER_${orderSeq++}`
      return sendJson(res, 200, {
        outTradeNo,
        planId: body.planId || 'addon_download_10gb',
        channel: body.channel || 'wechat',
        amountCents: 500,
        status: 'pending',
        payUrlOrQrCode: `http://127.0.0.1/mock-qr/${outTradeNo}`,
        channelPayUrls: {
          wechat: `http://127.0.0.1/mock-qr/${outTradeNo}`,
          alipay: `http://127.0.0.1/mock-alipay/${outTradeNo}`
        },
        expiresAt: new Date(Date.now() + 900_000).toISOString()
      })
    }
    if (req.method === 'GET' && pathname.startsWith('/v1/billing/orders/')) {
      const outTradeNo = decodeURIComponent(pathname.slice('/v1/billing/orders/'.length))
      return sendJson(res, 200, {
        outTradeNo,
        planId: 'addon_download_10gb',
        channel: 'wechat',
        amountCents: 500,
        status: 'pending',
        paidAt: null,
        createdAt: new Date().toISOString()
      })
    }
    if (req.method === 'GET' && pathname === '/v1/billing/orders') {
      return sendJson(res, 200, { orders: [] })
    }
    if (req.method === 'GET' && pathname === '/v1/sync/head') {
      return sendJson(res, 200, { headRevision: 12, updatedAt: new Date().toISOString() })
    }
    if (req.method === 'POST' && pathname === '/v1/embeddings') {
      const body = await readBody(req)
      const inputs = Array.isArray(body.input) ? body.input : [String(body.input || '')]
      const data = inputs.map((text, index) => {
        const vec = Array.from({ length: 64 }, (_, i) => {
          const seed = (String(text).charCodeAt(i % Math.max(1, String(text).length)) || 1) + i
          return Number((Math.sin(seed) * 0.125).toFixed(6))
        })
        return { object: 'embedding', index, embedding: vec }
      })
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(
        JSON.stringify({
          object: 'list',
          data,
          model: body.model || 'mock-embed-64',
          usage: { prompt_tokens: 12, total_tokens: 12 }
        })
      )
      return
    }
    if (req.method === 'POST' && pathname === '/v1/chat/completions') {
      const body = await readBody(req)
      const replyContent = '路线已规划：环千岛湖 88 公里，建议在淳安驿站补充水分与电解质。'
      if (body.stream) {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive'
        })
        const chunkPayload = {
          id: 'chatcmpl-e2e-mock',
          object: 'chat.completion.chunk',
          created: Math.floor(Date.now() / 1000),
          model: body.model || 'mock-chat-v1',
          choices: [
            { index: 0, delta: { role: 'assistant', content: replyContent }, finish_reason: null }
          ]
        }
        const donePayload = {
          id: 'chatcmpl-e2e-mock',
          object: 'chat.completion.chunk',
          created: Math.floor(Date.now() / 1000),
          model: body.model || 'mock-chat-v1',
          choices: [{ index: 0, delta: {}, finish_reason: 'stop' }]
        }
        res.write(`data: ${JSON.stringify(chunkPayload)}\n\n`)
        res.write(`data: ${JSON.stringify(donePayload)}\n\n`)
        res.write('data: [DONE]\n\n')
        res.end()
        return
      }
      return sendJson(res, 200, {
        id: 'chatcmpl-e2e-mock',
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        model: body.model || 'mock-chat-v1',
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: replyContent },
            finish_reason: 'stop'
          }
        ],
        usage: { prompt_tokens: 24, completion_tokens: 24, total_tokens: 48 }
      })
    }
    return sendJson(res, 200, {})
  })

  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen)
    server.listen(0, '127.0.0.1', resolveListen)
  })

  const addr = server.address()
  const port = typeof addr === 'object' && addr ? addr.port : 0

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    setScenario(nextScenario) {
      scenario = nextScenario
    },
    close() {
      return new Promise((resolveClose) => server.close(() => resolveClose()))
    }
  }
}
