import { createHash, createHmac, randomBytes, randomInt } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { REPO_ROOT } from '../desktop-e2e.config.mjs'

const GB = 1024 * 1024 * 1024
const MB = 1024 * 1024

function parseDotEnvFile(filePath) {
  if (!existsSync(filePath)) return {}
  const out = {}
  const raw = readFileSync(filePath, 'utf8')
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eqIdx = trimmed.indexOf('=')
    if (eqIdx <= 0) continue
    const key = trimmed.slice(0, eqIdx).trim()
    let val = trimmed.slice(eqIdx + 1).trim()
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1)
    }
    out[key] = val
  }
  return out
}

function sha256Hex(input) {
  return createHash('sha256').update(String(input), 'utf8').digest('hex')
}

/**
 * 本地开发态 (127.0.0.1:3100) BaiShou-Cloud 联调桥接器：
 * - 零生产路径硬编码、零敏感信息写入代码；
 * - 通过标准 /v1/dev/* 与 /v1/admin/* 接口生成测试卡密、触发标准维护物理清除；
 * - 仅针对临时测试账号模拟只读宽限期/冻结态，并提供零邮件发送的原账号静默恢复验证码能力。
 */
export async function createLocalCloudDevBridge({
  apiBaseUrl = process.env.BAISHOU_CLOUD_E2E_URL || 'http://127.0.0.1:3100',
  cloudRepoDir = process.env.BAISHOU_CLOUD_REPO_DIR || resolve(REPO_ROOT, '../BaiShou-Cloud')
} = {}) {
  if (!existsSync(join(cloudRepoDir, 'package.json'))) {
    throw new Error(`未找到同级本地云端开发仓库，可通过 BAISHOU_CLOUD_REPO_DIR 指定路径`)
  }

  const envVars = {
    ...parseDotEnvFile(join(cloudRepoDir, '.env')),
    ...parseDotEnvFile(join(cloudRepoDir, '.env.development'))
  }

  const projectHash = createHash('sha256').update(cloudRepoDir).digest('hex').slice(0, 12)
  const devStateFile = join(tmpdir(), `baishou-cloud-dev-${projectHash}.json`)
  let devStateKey = ''
  if (existsSync(devStateFile)) {
    try {
      devStateKey = JSON.parse(readFileSync(devStateFile, 'utf8'))?.adminKey || ''
    } catch {
      devStateKey = ''
    }
  }
  const adminKey = process.env.BAISHOU_CLOUD_ADMIN_KEY || envVars.ADMIN_SECRET_KEY || devStateKey
  if (!adminKey) {
    throw new Error('未解析到本地 BaiShou-Cloud 开发态管理员密钥')
  }
  const totpSecret = process.env.BAISHOU_CLOUD_ADMIN_TOTP_SECRET || envVars.ADMIN_TOTP_SECRET || ''

  function mintLocalAdminSessionToken() {
    const expiresAt = Math.floor(Date.now() / 1000) + 3600
    const nonce = randomBytes(12).toString('hex')
    const payload = `v1.${expiresAt}.${nonce}`
    const signingKey = `${adminKey}:${totpSecret}:baishou-admin-session`
    const sig = createHmac('sha256', signingKey).update(payload, 'utf8').digest('hex')
    return `${payload}.${sig}`
  }

  const dbUrl = process.env.BAISHOU_CLOUD_DATABASE_URL || envVars.DATABASE_URL
  if (!dbUrl) {
    throw new Error('未解析到本地 BaiShou-Cloud 开发态 DATABASE_URL')
  }

  const cloudRequire = createRequire(join(cloudRepoDir, 'package.json'))
  const postgres = cloudRequire('postgres')
  const sql = postgres(dbUrl, { max: 2, idle_timeout: 10 })

  const createdRedeemCodeIds = []
  const trackedOutTradeNos = new Set()

  async function adminRequest(method, path, body) {
    const res = await fetch(`${apiBaseUrl}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Key': mintLocalAdminSessionToken(),
        'X-Admin-Csrf': '1'
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {})
    })
    const json = await res.json().catch(() => ({}))
    if (!res.ok || json?.ok === false) {
      throw new Error(`Admin API ${method} ${path} failed (${res.status}): ${JSON.stringify(json)}`)
    }
    return json.data
  }

  async function fetchDevVerificationCode(email) {
    const res = await fetch(
      `${apiBaseUrl}/v1/dev/verification-code?email=${encodeURIComponent(email)}`
    )
    const json = await res.json().catch(() => ({}))
    if (res.ok && json?.data?.code) {
      return String(json.data.code)
    }
    return mintSilentVerificationCode(email, 'login_or_register')
  }

  /**
   * 直接在开发库写入一条不发任何外部邮件的一次性验证码哈希：
   * 1. 用于测试结束后免发信静默恢复宿主原本已登录的账号；
   * 2. 用于测试账号在 60 秒内连续验证登录与申请注销时免等冷却窗口。
   */
  async function mintSilentVerificationCode(email, purpose = 'login_or_register') {
    const normalizedEmail = String(email).trim().toLowerCase()
    const code = String(randomInt(100000, 999999))
    const codeHash = sha256Hex(code)
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000)
    await sql`
      INSERT INTO verification_codes (email, code_hash, purpose, attempts, expires_at)
      VALUES (${normalizedEmail}, ${codeHash}, ${purpose}, 0, ${expiresAt})
    `
    return code
  }

  async function generateSeasonRedeemCode(planId = 'amber_quarterly') {
    const data = await adminRequest('POST', '/v1/admin/redeem-codes/generate', {
      planId,
      count: 1,
      batchTag: 'E2E_DEEP_AUTO',
      note: 'Automated desktop deep E2E temporary code',
      expiresInDays: 7
    })
    const plainList = Array.isArray(data?.plainCodes)
      ? data.plainCodes
      : Array.isArray(data?.codes)
        ? data.codes
        : data?.items || []
    const item = plainList[0]
    const rawCode = typeof item === 'string' ? item : item?.code
    const codeId = typeof item === 'object' && item?.id ? item.id : null
    if (codeId) createdRedeemCodeIds.push(codeId)
    if (!rawCode) {
      throw new Error(`生成测试兑换码返回结构非预期: ${JSON.stringify(data)}`)
    }
    return rawCode
  }

  async function setTestUserSubscriptionScenario(userId, scenario) {
    const now = Date.now()
    if (scenario === 'grace_warning_6d') {
      const periodEnd = new Date(now - 24 * 86_400_000)
      const readonlyEnd = new Date(now + 6 * 86_400_000 + 2 * 3_600_000)
      const frozenEnd = new Date(now + 13 * 86_400_000)
      const addonExp = new Date(now + 25 * 86_400_000)
      await sql`
        UPDATE subscriptions
        SET status = 'expired_readonly',
            current_period_end = ${periodEnd},
            readonly_period_end = ${readonlyEnd},
            frozen_period_end = ${frozenEnd},
            monthly_download_used_bytes = monthly_download_quota_bytes,
            addon_download_quota_bytes = ${10 * GB},
            addon_download_used_bytes = ${2 * GB},
            addon_download_expires_at = ${addonExp},
            updated_at = NOW()
        WHERE user_id = ${userId}
      `
      return
    }
    if (scenario === 'grace_critical_45m') {
      const periodEnd = new Date(now - 29 * 86_400_000)
      const readonlyEnd = new Date(now + 45 * 60 * 1000)
      const frozenEnd = new Date(now + 7 * 86_400_000)
      const addonExp = new Date(now + 20 * 86_400_000)
      await sql`
        UPDATE subscriptions
        SET status = 'expired_readonly',
            current_period_end = ${periodEnd},
            readonly_period_end = ${readonlyEnd},
            frozen_period_end = ${frozenEnd},
            monthly_download_used_bytes = monthly_download_quota_bytes,
            addon_download_quota_bytes = ${10 * GB},
            addon_download_used_bytes = ${2 * GB},
            addon_download_expires_at = ${addonExp},
            updated_at = NOW()
      WHERE user_id = ${userId}
      `
      return
    }
    if (scenario === 'expired_frozen') {
      const periodEnd = new Date(now - 32 * 86_400_000)
      const readonlyEnd = new Date(now - 2 * 86_400_000)
      const frozenEnd = new Date(now + 5 * 86_400_000)
      const addonExp = new Date(now + 18 * 86_400_000)
      await sql`
        UPDATE subscriptions
        SET status = 'expired_frozen',
            current_period_end = ${periodEnd},
            readonly_period_end = ${readonlyEnd},
            frozen_period_end = ${frozenEnd},
            monthly_download_used_bytes = monthly_download_quota_bytes,
            addon_download_quota_bytes = ${10 * GB},
            addon_download_used_bytes = ${2 * GB},
            addon_download_expires_at = ${addonExp},
            updated_at = NOW()
        WHERE user_id = ${userId}
      `
      return
    }
    if (scenario === 'active_restore') {
      const periodEnd = new Date(now + 90 * 86_400_000)
      const readonlyEnd = new Date(now + 120 * 86_400_000)
      const frozenEnd = new Date(now + 127 * 86_400_000)
      await sql`
        UPDATE subscriptions
        SET status = 'active',
            current_period_end = ${periodEnd},
            readonly_period_end = ${readonlyEnd},
            frozen_period_end = ${frozenEnd},
            monthly_download_used_bytes = ${12 * MB},
            addon_download_quota_bytes = 0,
            addon_download_used_bytes = 0,
            addon_download_expires_at = NULL,
            updated_at = NOW()
        WHERE user_id = ${userId}
      `
    }
  }

  function trackTestOrder(outTradeNo) {
    if (outTradeNo) trackedOutTradeNos.add(String(outTradeNo))
  }

  /**
   * 当运行中的旧版 dev 主进程尚未热重启注册新 IPC 通道时，
   * 直接以测试账号自身凭证向真后端 :3100 发起 15 天冷静期注销与撤回请求，驱动最新 HMR 渲染层刷新。
   */
  async function callTestUserAccountDeletionApi(testEmail, action, deleteCode) {
    const loginCode = await mintSilentVerificationCode(testEmail, 'login_or_register')
    const authRes = await fetch(`${apiBaseUrl}/v1/auth/login-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: testEmail,
        code: loginCode,
        device: {
          deviceId: 'e2e-deep-helper-device',
          deviceName: 'DeepE2eBridge',
          platform: 'windows',
          appVersion: '2.0.0'
        }
      })
    })
    const authJson = await authRes.json()
    const token = authJson?.data?.accessToken
    if (!token) throw new Error(`获取测试账号临时令牌失败: ${JSON.stringify(authJson)}`)

    const endpoint =
      action === 'request' ? '/v1/account/deletion-request' : '/v1/account/deletion-cancel'
    const res = await fetch(`${apiBaseUrl}${endpoint}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify(action === 'request' ? { code: deleteCode } : {})
    })
    const json = await res.json()
    if (!res.ok || json?.ok === false) {
      throw new Error(`测试账号注销接口 ${endpoint} 失败: ${JSON.stringify(json)}`)
    }
    return json.data
  }

  async function cleanupTestArtifacts({ testUserId, testEmail }) {
    try {
      if (testUserId) {
        const orders = await sql`
          SELECT out_trade_no FROM payment_orders WHERE user_id = ${testUserId}
        `
        for (const row of orders) {
          if (row.out_trade_no) trackedOutTradeNos.add(row.out_trade_no)
        }
        const past = new Date(Date.now() - 120_000)
        await sql`
          UPDATE users
          SET deletion_requested_at = ${past},
              deletion_scheduled_at = ${past}
          WHERE id = ${testUserId}
        `
        await adminRequest('POST', '/v1/admin/maintenance/run', {}).catch(() => {})
      }

      if (trackedOutTradeNos.size > 0) {
        const nos = Array.from(trackedOutTradeNos)
        await sql`DELETE FROM redeem_codes WHERE batch_tag = 'E2E_DEEP_AUTO'`.catch(() => {})
        await sql`DELETE FROM payment_orders WHERE out_trade_no = ANY(${nos})`.catch(() => {})
      } else {
        await sql`DELETE FROM redeem_codes WHERE batch_tag = 'E2E_DEEP_AUTO'`.catch(() => {})
      }

      if (testEmail) {
        await sql`DELETE FROM verification_codes WHERE email = ${testEmail.toLowerCase()}`.catch(
          () => {}
        )
      }
      await sql`DELETE FROM verification_codes WHERE consumed_at IS NOT NULL AND created_at > NOW() - INTERVAL '15 minutes'`.catch(
        () => {}
      )
    } finally {
      await sql.end({ timeout: 3 }).catch(() => {})
    }
  }

  return {
    apiBaseUrl,
    fetchDevVerificationCode,
    mintSilentVerificationCode,
    generateSeasonRedeemCode,
    setTestUserSubscriptionScenario,
    trackTestOrder,
    callTestUserAccountDeletionApi,
    cleanupTestArtifacts
  }
}
