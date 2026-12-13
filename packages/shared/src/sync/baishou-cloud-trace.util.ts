/**
 * 白守官方云链路追踪 ID、计费幂等键与诊断日志脱敏工具。
 * 纯 TypeScript 实现（不静态依赖 `node:crypto`），兼容 Electron Main/Renderer、React Native Hermes 与浏览器。
 */

const SAFE_IDEMPOTENCY_PLAN_RE = /[^A-Za-z0-9:._-]+/g

const BEARER_TOKEN_RE = /\b(Bearer)\s+([^\s"',;)\]\}]+)/gi

const QUOTED_HEADER_RE =
  /(["']?(?:x-admin-key|x-admin-totp|x-api-key|api-key|x-goog-api-key|anthropic-api-key|authorization|cookie|set-cookie)["']?\s*[:=]\s*)(?:"([^"\\]*(?:\\.[^"\\]*)*)"|'([^'\\]*(?:\\.[^'\\]*)*)')/gi

const UNQUOTED_KEY_TOTP_HEADER_RE =
  /(\b(?:x-admin-key|x-admin-totp|x-api-key|api-key|x-goog-api-key|anthropic-api-key)\s*[:=]\s*)([^\s"',;)\]\}]+)/gi

const UNQUOTED_AUTH_HEADER_RE =
  /(\bauthorization\s*[:=]\s*)(?:(bearer)\s+\*\*\*|(?:basic|token|digest|apikey)\s+[^\s"',;)\]\}]+|[^\s"',;)\]\}]+)/gi

const UNQUOTED_COOKIE_HEADER_RE =
  /(\b(?:cookie|set-cookie)\s*[:=]\s*)([^\r\n"'{}\[\]]+?)(?=\s*,\s*[A-Za-z0-9_-]+\s*[:=]|\s+https?:\/\/|\s*[{\[\]}"]|\r|\n|$)/gi

const QUERY_PARAM_SECRET_RE =
  /([?&](?:adminKey|admin_key|secret|secretKey|secretAccessKey|secret_access_key|accessKeyId|access_key_id|apiKey|api_key|webdavPassword|webdav_password|recoveryKey|recovery_key|key|totp|token|access_token|refresh_token|password|code)=)([^&#\s"'`<>)]+)/gi

const SENSITIVE_JSON_KEYS =
  'accessToken|refreshToken|password|newPassword|secretKey|secretAccessKey|secret_access_key|accessKeyId|access_key_id|apiKey|api_key|exaApiKey|tavilyApiKey|anysearchApiKey|deepseekApiKey|deepseek_api_key|webdavPassword|webdav_password|s3SecretKey|recoveryKey|recovery_key|adminKey|totpCode|dekHex|dek|encryptedMasterKeyBase64|verificationCode|redeemCode'

const ESCAPED_JSON_SECRET_RE = new RegExp(
  `(\\\\"(?:${SENSITIVE_JSON_KEYS})\\\\"\\s*:\\s*\\\\")([^\\\\"]*(?:\\\\\\\\.[^\\\\"]*)*)(\\\\")`,
  'g'
)

const QUOTED_JSON_STRING_SECRET_RE = new RegExp(
  `(["'](?:${SENSITIVE_JSON_KEYS})["']\\s*:\\s*)(?:"([^"\\\\]*(?:\\\\.[^"\\\\]*)*)"|'([^'\\\\]*(?:\\\\.[^'\\\\]*)*)')`,
  'g'
)

const QUOTED_JSON_NUMBER_SECRET_RE = new RegExp(
  `(["'](?:${SENSITIVE_JSON_KEYS})["']\\s*:\\s*)\\d+\\b`,
  'g'
)

const UNQUOTED_KEY_QUOTED_VAL_SECRET_RE = new RegExp(
  `(\\b(?:${SENSITIVE_JSON_KEYS})\\s*[:=]\\s*)(?:"([^"\\\\]*(?:\\\\.[^"\\\\]*)*)"|'([^'\\\\]*(?:\\\\.[^'\\\\]*)*)')`,
  'g'
)

const UNQUOTED_KV_SECRET_RE = new RegExp(
  `(\\b(?:${SENSITIVE_JSON_KEYS})\\s*=\\s*)([^\\s"',;)\\]\\}&]+)`,
  'g'
)

const CONTEXT_HEX64_SECRET_RE =
  /(\b[a-z0-9_]*(?:dek|master_?key|recovery_?key|secret|token)[a-z0-9_]*(?:\s+(?:hex|key|value|is))*\s*(?:[:=]|\s)\s*["']?)[0-9a-f]{64}\b/gi

const GROUPED_RECOVERY_KEY_RE = /\b(?:[0-9a-f]{8}-){7}[0-9a-f]{8}\b/gi

const SK_API_TOKEN_RE = /\bsk-(?:proj-|ant-[a-z0-9-]+-)?[A-Za-z0-9_-]{12,}\b/g

const TVLY_API_TOKEN_RE = /\btvly-[A-Za-z0-9_-]{12,}\b/g

const WINDOWS_USER_HOME_RE =
  /(file:\/\/\/)?[A-Za-z]:(?:\\\\|\\|\/)Users(?:\\\\|\\|\/)(?!<USER_HOME>)[^\\/"'\s<>|*?:,;)\]}]+/gi

const POSIX_USER_HOME_RE =
  /(^|file:\/\/|[\s"'=:(,\[{])\/(?:Users|home)\/(?!<USER_HOME>)[^\/"'\s<>|*?:,;)\]}]+(?=\/|\\|["'\s<>),\]}]|$)/g

const EMAIL_ADDRESS_RE =
  /(^|(?:mailto:)|[\s"'=:(,\[{<])([A-Za-z0-9._%+-]{1,64})@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,24})(?=$|[\s"'>),\]};:&?#/])/g

function randomHexCrossPlatform(byteLength: number): string {
  const bytes = new Uint8Array(byteLength)
  let filledByCrypto = false
  try {
    const cryptoObj = (
      globalThis as { crypto?: { getRandomValues?: (arr: Uint8Array) => Uint8Array } }
    ).crypto
    if (typeof cryptoObj?.getRandomValues === 'function') {
      cryptoObj.getRandomValues(bytes)
      filledByCrypto = true
    }
  } catch {
    filledByCrypto = false
  }
  if (!filledByCrypto) {
    for (let i = 0; i < byteLength; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256)
    }
  }
  let hex = ''
  for (let i = 0; i < byteLength; i += 1) {
    hex += bytes[i]!.toString(16).padStart(2, '0')
  }
  return hex
}

/** 生成短请求追踪 ID（格式 `req_<ts36>_<randHex>`），用于全链路 `X-Request-Id` 透传。 */
export function createBaiShouCloudRequestId(): string {
  const ts = Math.max(0, Date.now()).toString(36)
  return `req_${ts}_${randomHexCrossPlatform(6)}`
}

/** 生成计费下单幂等键（格式 `ck_<plan>_<ts36>_<randHex>`，仅含 `[A-Za-z0-9:._-]`，长度 16~64）。 */
export function createBillingIdempotencyKey(planId: string): string {
  const ts = Math.max(0, Date.now()).toString(36)
  const rand = randomHexCrossPlatform(6)
  const sanitized = (planId || '')
    .trim()
    .replace(SAFE_IDEMPOTENCY_PLAN_RE, '_')
    .replace(/^_+|_+$/g, '')
  const maxPlanLen = Math.max(1, 64 - 3 - 1 - ts.length - 1 - rand.length)
  const safePlan = (sanitized || 'plan').slice(0, maxPlanLen)
  let key = `ck_${safePlan}_${ts}_${rand}`
  if (key.length < 16) {
    key = `${key}_${randomHexCrossPlatform(4)}`.slice(0, 64)
  }
  return key.slice(0, 64)
}

function replaceQuotedSecret(
  match: string,
  prefix: string,
  doubleQuoted: string | undefined,
  singleQuoted: string | undefined
): string {
  const val = doubleQuoted ?? singleQuoted ?? ''
  if (!val) return match
  const q = doubleQuoted !== undefined ? '"' : "'"
  return `${prefix}${q}***${q}`
}

/** 统一脱敏诊断日志文本中的敏感凭据、零知识密钥材料、用户主目录与邮箱，不误伤时间戳、UUID、状态码与业务错误码。 */
export function redactBaiShouDiagnosticText(text: string): string {
  if (typeof text !== 'string' || text.length === 0) return text

  let out = text

  out = out.replace(WINDOWS_USER_HOME_RE, (_m: string, filePrefix?: string) => {
    return `${filePrefix ?? ''}<USER_HOME>`
  })
  out = out.replace(POSIX_USER_HOME_RE, '$1<USER_HOME>')

  out = out.replace(BEARER_TOKEN_RE, '$1 ***')

  out = out.replace(
    QUOTED_HEADER_RE,
    (
      match: string,
      prefix: string,
      doubleQuoted: string | undefined,
      singleQuoted: string | undefined
    ) => {
      const val = (doubleQuoted ?? singleQuoted ?? '').trim()
      if (!val || /^bearer\s+\*\*\*$/i.test(val) || val === '***') return match
      const q = doubleQuoted !== undefined ? '"' : "'"
      return `${prefix}${q}***${q}`
    }
  )

  out = out.replace(UNQUOTED_KEY_TOTP_HEADER_RE, '$1***')

  out = out.replace(
    UNQUOTED_AUTH_HEADER_RE,
    (match: string, prefix: string, bearerPrefix: string | undefined) => {
      if (bearerPrefix) return match
      return `${prefix}***`
    }
  )

  out = out.replace(UNQUOTED_COOKIE_HEADER_RE, (match: string, prefix: string, value: string) => {
    const trimmed = value.trim()
    if (!trimmed || trimmed === '***') return match
    return `${prefix}***`
  })

  out = out.replace(QUERY_PARAM_SECRET_RE, '$1***')

  out = out.replace(
    ESCAPED_JSON_SECRET_RE,
    (match: string, prefix: string, val: string, suffix: string) =>
      val.length > 0 ? `${prefix}***${suffix}` : match
  )

  out = out.replace(QUOTED_JSON_STRING_SECRET_RE, replaceQuotedSecret)
  out = out.replace(QUOTED_JSON_NUMBER_SECRET_RE, '$1"***"')
  out = out.replace(UNQUOTED_KEY_QUOTED_VAL_SECRET_RE, replaceQuotedSecret)
  out = out.replace(UNQUOTED_KV_SECRET_RE, '$1***')
  out = out.replace(CONTEXT_HEX64_SECRET_RE, '$1***')
  out = out.replace(GROUPED_RECOVERY_KEY_RE, '***')
  out = out.replace(SK_API_TOKEN_RE, 'sk-***')
  out = out.replace(TVLY_API_TOKEN_RE, 'tvly-***')

  out = out.replace(
    EMAIL_ADDRESS_RE,
    (match: string, leading: string, _local: string, domain: string) => {
      if (/^\d+\.\d+/.test(domain)) return match
      return `${leading}<REDACTED_EMAIL>`
    }
  )

  return out
}
