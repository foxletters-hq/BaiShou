import {
  DEFAULT_BAISHOU_CLOUD_API_URL,
  type BaiShouCloudKeyEnvelopeDto,
  type BaiShouCloudUpsertKeyEnvelopeInput
} from './baishou-cloud-account.types'
import {
  aes256GcmDecryptCrossPlatform,
  aes256GcmEncryptCrossPlatform,
  base64ToBytes,
  bytesToBase64,
  bytesToHex,
  hexToBytes,
  pbkdf2Sha256CrossPlatform,
  randomBytesCrossPlatform,
  sha256HexAsyncCrossPlatform,
  sha256HexCrossPlatform
} from './baishou-cloud-aes-gcm.util'

/**
 * 默认 PBKDF2-SHA256 迭代次数（210,000 次，符合 OWASP SHA-256 推荐基线且跨桌面/移动/Web 完全互通）。
 */
export const DEFAULT_BAISHOU_CLOUD_PBKDF2_ITERATIONS = 210_000
export const MIN_MASTER_PASSWORD_LENGTH = 8

export class BaiShouCloudE2eeError extends Error {
  public readonly code:
    | 'E2EE_INVALID_MASTER_PASSWORD'
    | 'E2EE_INVALID_RECOVERY_KEY'
    | 'E2EE_UNSUPPORTED_KDF'
    | 'E2EE_WEAK_PASSWORD'

  constructor(
    code:
      | 'E2EE_INVALID_MASTER_PASSWORD'
      | 'E2EE_INVALID_RECOVERY_KEY'
      | 'E2EE_UNSUPPORTED_KDF'
      | 'E2EE_WEAK_PASSWORD',
    message: string
  ) {
    super(message)
    this.name = 'BaiShouCloudE2eeError'
    this.code = code
  }
}

/** 将 64 位十六进制 DEK 格式化为易读分组恢复密钥（`XXXX-XXXX-...` 共 8 组 * 8 字符） */
export function formatRecoveryKey(dekHex: string): string {
  const clean = parseRecoveryKeyToDekHex(dekHex)
  const upper = clean.toUpperCase()
  const groups: string[] = []
  for (let i = 0; i < 64; i += 8) {
    groups.push(upper.slice(i, i + 8))
  }
  return groups.join('-')
}

/** 解析用户输入的 64 位恢复密钥（自动忽略连字符、空白与大小写）并校验 32 字节长度 */
export function parseRecoveryKeyToDekHex(input: string): string {
  const clean = (input || '').replace(/[-\s_]/g, '').toLowerCase()
  if (clean.length !== 64 || !/^[0-9a-f]{64}$/.test(clean)) {
    throw new BaiShouCloudE2eeError(
      'E2EE_INVALID_RECOVERY_KEY',
      '应急恢复密钥格式无效：必须为 64 位十六进制字符（32 字节主密钥）'
    )
  }
  return clean
}

function assertMasterPasswordStrength(masterPassword: string): string {
  const normalized = masterPassword ?? ''
  if (normalized.length < MIN_MASTER_PASSWORD_LENGTH) {
    throw new BaiShouCloudE2eeError(
      'E2EE_WEAK_PASSWORD',
      `同步主密码长度至少需要 ${MIN_MASTER_PASSWORD_LENGTH} 个字符`
    )
  }
  return normalized
}

/**
 * 首次初始化零知识同步主密码（或封装指定 DEK）：
 * 本地随机生成 32 字节 DEK 与 32 字节盐值，派生 KEK 后用 AES-256-GCM 封装为云端信封。
 */
export async function createMasterKeyEnvelope(options: {
  masterPassword: string
  existingDekHex?: string
  expectedKeyVersion?: number
  iterations?: number
}): Promise<{
  request: BaiShouCloudUpsertKeyEnvelopeInput
  dekHex: string
  recoveryKey: string
}> {
  const password = assertMasterPasswordStrength(options.masterPassword)
  const iterations = Math.max(
    10_000,
    Math.trunc(options.iterations ?? DEFAULT_BAISHOU_CLOUD_PBKDF2_ITERATIONS)
  )

  const dekBytes = options.existingDekHex
    ? hexToBytes(parseRecoveryKeyToDekHex(options.existingDekHex))
    : randomBytesCrossPlatform(32)
  const dekHex = bytesToHex(dekBytes)
  const saltBytes = randomBytesCrossPlatform(32)
  const nonceBytes = randomBytesCrossPlatform(12)

  const kekBytes = await pbkdf2Sha256CrossPlatform(password, saltBytes, iterations, 32)
  const ciphertextWithTag = await aes256GcmEncryptCrossPlatform(kekBytes, nonceBytes, dekBytes)
  const keyVerifyHash = sha256HexCrossPlatform(dekBytes)

  const request: BaiShouCloudUpsertKeyEnvelopeInput = {
    kdfAlgorithm: 'pbkdf2-sha256',
    kdfSaltHex: bytesToHex(saltBytes),
    kdfParams: { iterations },
    encryptedMasterKeyBase64: bytesToBase64(ciphertextWithTag),
    masterKeyNonceHex: bytesToHex(nonceBytes),
    keyVerifyHash,
    ...(options.expectedKeyVersion !== undefined
      ? { expectedKeyVersion: options.expectedKeyVersion }
      : {})
  }

  return {
    request,
    dekHex,
    recoveryKey: formatRecoveryKey(dekHex)
  }
}

/**
 * 新设备使用「同步主密码」本地解封云端密钥信封并校验 `keyVerifyHash`。
 */
export async function unlockEnvelopeWithMasterPassword(
  envelope: BaiShouCloudKeyEnvelopeDto,
  masterPassword: string
): Promise<{ dekHex: string; recoveryKey: string }> {
  if (envelope.kdfAlgorithm !== 'pbkdf2-sha256') {
    throw new BaiShouCloudE2eeError(
      'E2EE_UNSUPPORTED_KDF',
      `当前客户端暂不支持解封 ${envelope.kdfAlgorithm} 密钥信封，请使用 64 位应急恢复密钥解锁`
    )
  }

  const saltBytes = hexToBytes(envelope.kdfSaltHex)
  const nonceBytes = hexToBytes(envelope.masterKeyNonceHex)
  const ciphertextWithTag = base64ToBytes(envelope.encryptedMasterKeyBase64)
  const iterations = Math.max(
    1,
    Math.trunc(envelope.kdfParams?.iterations || DEFAULT_BAISHOU_CLOUD_PBKDF2_ITERATIONS)
  )

  const kekBytes = await pbkdf2Sha256CrossPlatform(masterPassword ?? '', saltBytes, iterations, 32)

  let dekBytes: Uint8Array
  try {
    dekBytes = await aes256GcmDecryptCrossPlatform(kekBytes, nonceBytes, ciphertextWithTag)
  } catch {
    throw new BaiShouCloudE2eeError(
      'E2EE_INVALID_MASTER_PASSWORD',
      '同步主密码错误，无法解封端到端加密主密钥'
    )
  }

  if (dekBytes.byteLength !== 32) {
    throw new BaiShouCloudE2eeError('E2EE_INVALID_MASTER_PASSWORD', '解封出的主密钥长度异常')
  }

  const actualHash = sha256HexCrossPlatform(dekBytes)
  if (actualHash.toLowerCase() !== envelope.keyVerifyHash.toLowerCase()) {
    throw new BaiShouCloudE2eeError(
      'E2EE_INVALID_MASTER_PASSWORD',
      '同步主密钥校验指纹不匹配，请确认同步主密码是否正确'
    )
  }

  const dekHex = bytesToHex(dekBytes)
  return {
    dekHex,
    recoveryKey: formatRecoveryKey(dekHex)
  }
}

/**
 * 使用「64 位应急恢复密钥」直接校验云端 `keyVerifyHash` 并解锁本设备 DEK。
 */
export function unlockEnvelopeWithRecoveryKey(
  envelope: BaiShouCloudKeyEnvelopeDto | null,
  recoveryKeyInput: string
): { dekHex: string; recoveryKey: string } {
  const dekHex = parseRecoveryKeyToDekHex(recoveryKeyInput)
  const dekBytes = hexToBytes(dekHex)
  const actualHash = sha256HexCrossPlatform(dekBytes)

  if (envelope && actualHash.toLowerCase() !== envelope.keyVerifyHash.toLowerCase()) {
    throw new BaiShouCloudE2eeError(
      'E2EE_INVALID_RECOVERY_KEY',
      '应急恢复密钥与云端加密信封指纹不匹配，请核对是否粘贴完整'
    )
  }

  return {
    dekHex,
    recoveryKey: formatRecoveryKey(dekHex)
  }
}

/**
 * 校验本地已绑定设备缓存的 64 位十六进制 DEK 是否与远端密钥信封的 `keyVerifyHash` 一致。
 * 修改云同步加密密码不会改变底层 DEK 与 `keyVerifyHash`；仅当远端无信封或信封指纹变更时返回 `false`。
 */
export function doesDekMatchKeyEnvelope(
  dekHex: string,
  envelope: Pick<BaiShouCloudKeyEnvelopeDto, 'keyVerifyHash'> | null | undefined
): boolean {
  if (!envelope?.keyVerifyHash) return false
  try {
    const cleanDekHex = parseRecoveryKeyToDekHex(dekHex)
    const actualHash = sha256HexCrossPlatform(hexToBytes(cleanDekHex))
    return actualHash.toLowerCase() === envelope.keyVerifyHash.trim().toLowerCase()
  } catch {
    return false
  }
}

/**
 * 规范化用于本地 DEK 作用域隔离的云端 URL：
 * 统一小写协议与主机名、移除默认端口与末尾斜杠，并将 `localhost` / `[::1]` 归一为 `127.0.0.1`，
 * 避免本地联调或回环别名切换导致同一设备重登找不到已保存的 DEK。
 */
export function canonicalizeBaiShouCloudScopeUrl(rawUrl: string | null | undefined): string {
  const trimmed = (rawUrl || '').trim().replace(/\/+$/, '') || DEFAULT_BAISHOU_CLOUD_API_URL
  try {
    const parsed = new URL(trimmed)
    const protocol = parsed.protocol.toLowerCase()
    let hostname = parsed.hostname.toLowerCase()
    if (hostname === 'localhost' || hostname === '[::1]' || hostname === '::1') {
      hostname = '127.0.0.1'
    }
    const isDefaultPort =
      (protocol === 'http:' && parsed.port === '80') ||
      (protocol === 'https:' && parsed.port === '443')
    const portPart = parsed.port && !isDefaultPort ? `:${parsed.port}` : ''
    const cleanPath = parsed.pathname.replace(/\/+$/, '')
    return `${protocol}//${hostname}${portPart}${cleanPath}`
  } catch {
    return trimmed.toLowerCase()
  }
}

/** 生成已绑定设备本地按 `(apiBaseUrl, userId)` 强隔离的 DEK 缓存键 */
export function buildBaiShouCloudDekScopeKey(
  apiBaseUrl: string | null | undefined,
  userId: string | null | undefined
): string | null {
  const uid = (userId || '').trim()
  if (!uid) return null
  return `${canonicalizeBaiShouCloudScopeUrl(apiBaseUrl)}::${uid}`
}

/** 归一化持久化中的已绑设备 DEK 映射，并无损迁移旧版单字段 `dekHex` 与回环别名键 */
export function normalizePersistedDekByScope(
  rawMap: Record<string, string> | null | undefined,
  legacyScope?: { apiBaseUrl?: string | null; userId?: string | null; dekHex?: string | null }
): Record<string, string> {
  const out: Record<string, string> = {}
  if (rawMap && typeof rawMap === 'object') {
    for (const [k, v] of Object.entries(rawMap)) {
      const clean = typeof v === 'string' ? v.trim().toLowerCase() : ''
      if (!k || !/^[0-9a-f]{64}$/.test(clean)) continue
      const sepIdx = k.lastIndexOf('::')
      if (sepIdx > 0) {
        const canonKey = buildBaiShouCloudDekScopeKey(k.slice(0, sepIdx), k.slice(sepIdx + 2))
        if (canonKey) {
          out[canonKey] = clean
          continue
        }
      }
      out[k] = clean
    }
  }
  const legacyKey = buildBaiShouCloudDekScopeKey(legacyScope?.apiBaseUrl, legacyScope?.userId)
  const legacyDek = (legacyScope?.dekHex || '').trim().toLowerCase()
  if (legacyKey && /^[0-9a-f]{64}$/.test(legacyDek) && !out[legacyKey]) {
    out[legacyKey] = legacyDek
  }
  return out
}

/**
 * 为已绑定设备查找当前登录用户可复用的本地 64 位十六进制 DEK：
 * 1. 优先匹配规范化 `(apiBaseUrl, userId)` 精确作用域；
 * 2. 若提供远端密钥信封 `envelope`，则用 `keyVerifyHash` 密码学指纹二次校验，并允许从同一 `userId` 的历史节点记录自愈恢复。
 */
export function resolvePersistedDekForUser(
  dekHexByScope: Record<string, string> | null | undefined,
  apiBaseUrl: string | null | undefined,
  userId: string | null | undefined,
  envelope?: Pick<BaiShouCloudKeyEnvelopeDto, 'keyVerifyHash'> | null
): string {
  const uid = (userId || '').trim()
  if (!uid || !dekHexByScope || typeof dekHexByScope !== 'object') return ''
  if (envelope === null) return ''

  const normalizedMap = normalizePersistedDekByScope(dekHexByScope)
  const primaryKey = buildBaiShouCloudDekScopeKey(apiBaseUrl, uid)
  const primaryCandidate = primaryKey ? normalizedMap[primaryKey] || '' : ''

  if (envelope === undefined) {
    return /^[0-9a-f]{64}$/.test(primaryCandidate) ? primaryCandidate : ''
  }

  if (primaryCandidate && doesDekMatchKeyEnvelope(primaryCandidate, envelope)) {
    return primaryCandidate
  }

  const suffix = `::${uid}`
  for (const [key, candidate] of Object.entries(normalizedMap)) {
    if (key.endsWith(suffix) && doesDekMatchKeyEnvelope(candidate, envelope)) {
      return candidate
    }
  }
  return ''
}

/**
 * 在已解锁 `dekHex` 的状态下修改同步主密码：
 * 保持同一个底层 32 字节 `DEK` 不变（无需重新上传任何云端密文文件），仅重新封装信封并递增 `expectedKeyVersion`。
 */
export async function reencryptEnvelopeWithNewMasterPassword(options: {
  envelope: BaiShouCloudKeyEnvelopeDto
  dekHex: string
  newMasterPassword: string
  iterations?: number
}): Promise<{
  request: BaiShouCloudUpsertKeyEnvelopeInput
  dekHex: string
  recoveryKey: string
}> {
  const cleanDekHex = parseRecoveryKeyToDekHex(options.dekHex)
  const dekBytes = hexToBytes(cleanDekHex)
  const verifyHash = sha256HexCrossPlatform(dekBytes)
  if (verifyHash.toLowerCase() !== options.envelope.keyVerifyHash.toLowerCase()) {
    throw new BaiShouCloudE2eeError(
      'E2EE_INVALID_RECOVERY_KEY',
      '当前本地主密钥与云端最新密钥信封不一致，请先重新解锁后再修改主密码'
    )
  }

  return createMasterKeyEnvelope({
    masterPassword: options.newMasterPassword,
    existingDekHex: cleanDekHex,
    expectedKeyVersion: options.envelope.keyVersion,
    iterations: options.iterations
  })
}

/** 跨平台文件加密（与桌面端 `IncrementalBaiShouCloudClient.encryptBuffer` 密文结构字节级一致） */
export async function encryptPayloadWithDekHex(
  plaintext: Uint8Array,
  dekHex: string
): Promise<{ ciphertextWithTag: Uint8Array; ivHex: string; sha256Hex: string }> {
  const dekBytes = hexToBytes(parseRecoveryKeyToDekHex(dekHex))
  const ivBytes = randomBytesCrossPlatform(12)
  const ciphertextWithTag = await aes256GcmEncryptCrossPlatform(dekBytes, ivBytes, plaintext)
  return {
    ciphertextWithTag,
    ivHex: bytesToHex(ivBytes),
    sha256Hex: await sha256HexAsyncCrossPlatform(ciphertextWithTag)
  }
}

export {
  areSyncContentHashesEqual,
  bindBaiShouCloudManifestDek,
  computeBaiShouCloudKeyedContentHash,
  getBoundBaiShouCloudManifestDek,
  isKeyedContentHashHex,
  isPlaintextMd5Hex,
  normalizeBaiShouCloudContentHash,
  projectSyncManifestToBaiShouCloudKeyedHashes
} from './baishou-cloud-e2ee'

/** 跨平台文件解密（与桌面端 `IncrementalBaiShouCloudClient.decryptBuffer` 密文结构字节级一致） */
export async function decryptPayloadWithDekHex(
  ciphertextWithTag: Uint8Array,
  dekHex: string,
  ivHex: string
): Promise<Uint8Array> {
  const dekBytes = hexToBytes(parseRecoveryKeyToDekHex(dekHex))
  const ivBytes = hexToBytes(ivHex)
  return aes256GcmDecryptCrossPlatform(dekBytes, ivBytes, ciphertextWithTag)
}
