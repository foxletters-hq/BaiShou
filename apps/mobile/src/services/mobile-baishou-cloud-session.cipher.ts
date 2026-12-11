import { Platform } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { APP_VERSION_NUMBER } from '../app-version'
import {
  aes256GcmDecryptPure,
  aes256GcmEncryptPure,
  BaiShouCloudApiClient,
  BaiShouCloudApiError,
  base64ToBytes,
  bytesToBase64,
  bytesToHex,
  DEFAULT_BAISHOU_CLOUD_API_URL,
  normalizeBaiShouCloudApiBaseUrl,
  normalizePersistedDekByScope,
  randomBytesCrossPlatform,
  resolveEffectiveAccessTokenExpiresAtMs,
  resolvePersistedDekForUser,
  type BaiShouCloudKeyEnvelopeDto,
  type BaiShouCloudOrderRecordDto,
  type BaiShouCloudRootOwnerRecord,
  type BaiShouCloudSubscriptionStatus,
  type BaiShouCloudUserDto,
  type BaiShouCloudUserWorkspaceRecord
} from '@baishou/shared'

export const MOBILE_CLOUD_SESSION_STORAGE_KEY = '@baishou/cloud_session_v1'
export const MOBILE_CLOUD_WRAP_KEY_STORAGE_KEY = '@baishou/cloud_secret_wrap_v1'

const WRAP_MASK = new Uint8Array([
  0x42, 0x61, 0x69, 0x53, 0x68, 0x6f, 0x75, 0x2d, 0x43, 0x6c, 0x6f, 0x75, 0x64, 0x2d, 0x4d, 0x6f,
  0x62, 0x69, 0x6c, 0x65, 0x2d, 0x57, 0x72, 0x61, 0x70, 0x2d, 0x53, 0x61, 0x6c, 0x74, 0x30, 0x31
])

export interface MobileCloudSyncSummary {
  syncedAt: string
  uploaded: number
  downloaded: number
  deletedLocal: number
  deletedRemote: number
  conflicts: number
  skipped: number
  durationMs: number
}

export interface MobilePersistedCloudSession {
  apiBaseUrl: string
  deviceId: string
  user: BaiShouCloudUserDto | null
  accessToken: string
  refreshToken: string
  accessTokenExpiresAt?: number | null
  dekHex: string
  dekHexByScope?: Record<string, string>
  keyEnvelopeByScope?: Record<string, BaiShouCloudKeyEnvelopeDto>
  ordersByUserId?: Record<string, BaiShouCloudOrderRecordDto[]>
  userExplicitlyDisabledSyncByUserId?: Record<string, boolean>
  lastSyncedAtByUserId?: Record<string, string>
  lastSyncSummaryByUserId?: Record<string, MobileCloudSyncSummary>
  subscriptionStatusByUserId?: Record<string, BaiShouCloudSubscriptionStatus | null>
  workspacesByUserId?: Record<string, BaiShouCloudUserWorkspaceRecord>
  rootOwnersByPath?: Record<string, BaiShouCloudRootOwnerRecord>
}

interface SecretPayloadV2 {
  accessToken: string
  refreshToken: string
  accessTokenExpiresAt?: number | null
  dekHex: string
  dekHexByScope: Record<string, string>
}

interface DiskEnvelopeV2 {
  version: 2
  apiBaseUrl: string
  deviceId: string
  user: BaiShouCloudUserDto | null
  cipherSecrets: string
  accessTokenExpiresAt?: number | null
  keyEnvelopeByScope?: Record<string, BaiShouCloudKeyEnvelopeDto>
  ordersByUserId: Record<string, BaiShouCloudOrderRecordDto[]>
  userExplicitlyDisabledSyncByUserId: Record<string, boolean>
  lastSyncedAtByUserId: Record<string, string>
  lastSyncSummaryByUserId: Record<string, MobileCloudSyncSummary>
  subscriptionStatusByUserId: Record<string, BaiShouCloudSubscriptionStatus | null>
  workspacesByUserId?: Record<string, BaiShouCloudUserWorkspaceRecord>
  rootOwnersByPath?: Record<string, BaiShouCloudRootOwnerRecord>
}

interface LegacyDiskSessionV1 extends Partial<MobilePersistedCloudSession> {
  version?: number
  cipherSecrets?: string
  userExplicitlyDisabledSync?: boolean
  lastAutoSyncAt?: string | null
  subscriptionStatus?: BaiShouCloudSubscriptionStatus | null
  orders?: BaiShouCloudOrderRecordDto[]
}

export function resolveMobileCloudApiUrl(rawUrl?: string | null): string {
  if (typeof __DEV__ === 'boolean' && !__DEV__) {
    return DEFAULT_BAISHOU_CLOUD_API_URL
  }
  return normalizeBaiShouCloudApiBaseUrl(rawUrl)
}

export function createDefaultMobileSession(): MobilePersistedCloudSession {
  const randHex = bytesToHex(randomBytesCrossPlatform(8))
  return {
    apiBaseUrl: DEFAULT_BAISHOU_CLOUD_API_URL,
    deviceId: `mobile-${Platform.OS}-${randHex}`,
    user: null,
    accessToken: '',
    refreshToken: '',
    accessTokenExpiresAt: null,
    dekHex: '',
    dekHexByScope: {},
    keyEnvelopeByScope: {},
    ordersByUserId: {},
    userExplicitlyDisabledSyncByUserId: {},
    lastSyncedAtByUserId: {},
    lastSyncSummaryByUserId: {},
    subscriptionStatusByUserId: {},
    workspacesByUserId: {},
    rootOwnersByPath: {}
  }
}

let cachedWrapKey: Uint8Array | null = null

export function resetWrapKeyCacheForTesting(): void {
  cachedWrapKey = null
}

function xorMaskKey(bytes32: Uint8Array): Uint8Array {
  const out = new Uint8Array(32)
  for (let i = 0; i < 32; i++) {
    out[i] = bytes32[i]! ^ WRAP_MASK[i]!
  }
  return out
}

async function getOrCreateLocalWrapKey(): Promise<Uint8Array> {
  if (cachedWrapKey && cachedWrapKey.length === 32) return cachedWrapKey
  try {
    const stored = await AsyncStorage.getItem(MOBILE_CLOUD_WRAP_KEY_STORAGE_KEY)
    if (stored) {
      const masked = base64ToBytes(stored)
      if (masked.length === 32) {
        cachedWrapKey = xorMaskKey(masked)
        return cachedWrapKey
      }
    }
  } catch {
    // ignore read failure and regenerate
  }
  const fresh = randomBytesCrossPlatform(32)
  cachedWrapKey = fresh
  await AsyncStorage.setItem(
    MOBILE_CLOUD_WRAP_KEY_STORAGE_KEY,
    bytesToBase64(xorMaskKey(fresh))
  ).catch(() => {})
  return fresh
}

function encryptSecretPayload(key32: Uint8Array, payload: SecretPayloadV2): string {
  const nonce = randomBytesCrossPlatform(12)
  const plainBytes = new TextEncoder().encode(JSON.stringify(payload))
  const cipher = aes256GcmEncryptPure(key32, nonce, plainBytes)
  return `v1:${bytesToBase64(nonce)}:${bytesToBase64(cipher)}`
}

function decryptSecretPayload(key32: Uint8Array, encoded: string): SecretPayloadV2 | null {
  if (!encoded.startsWith('v1:')) return null
  const parts = encoded.split(':')
  if (parts.length !== 3) return null
  const nonce = base64ToBytes(parts[1]!)
  const cipher = base64ToBytes(parts[2]!)
  if (nonce.length !== 12 || cipher.length < 16) return null
  const plain = aes256GcmDecryptPure(key32, nonce, cipher)
  return JSON.parse(new TextDecoder().decode(plain)) as SecretPayloadV2
}

export async function encodeMobileCloudSessionEnvelope(
  session: MobilePersistedCloudSession
): Promise<string> {
  const key32 = await getOrCreateLocalWrapKey()
  const cipherSecrets = encryptSecretPayload(key32, {
    accessToken: session.accessToken,
    refreshToken: session.refreshToken,
    accessTokenExpiresAt: session.accessTokenExpiresAt ?? null,
    dekHex: session.dekHex,
    dekHexByScope: session.dekHexByScope ?? {}
  })
  const envelope: DiskEnvelopeV2 = {
    version: 2,
    apiBaseUrl: session.apiBaseUrl,
    deviceId: session.deviceId,
    user: session.user,
    cipherSecrets,
    accessTokenExpiresAt: session.accessTokenExpiresAt ?? null,
    keyEnvelopeByScope: session.keyEnvelopeByScope ?? {},
    ordersByUserId: session.ordersByUserId ?? {},
    userExplicitlyDisabledSyncByUserId: session.userExplicitlyDisabledSyncByUserId ?? {},
    lastSyncedAtByUserId: session.lastSyncedAtByUserId ?? {},
    lastSyncSummaryByUserId: session.lastSyncSummaryByUserId ?? {},
    subscriptionStatusByUserId: session.subscriptionStatusByUserId ?? {},
    workspacesByUserId: session.workspacesByUserId ?? {},
    rootOwnersByPath: session.rootOwnersByPath ?? {}
  }
  return JSON.stringify(envelope)
}

export async function decodeMobileCloudSessionRaw(raw: string): Promise<{
  session: MobilePersistedCloudSession
  migrated: boolean
}> {
  const parsed = JSON.parse(raw) as LegacyDiskSessionV1
  const fallback = createDefaultMobileSession()
  const apiBaseUrl = resolveMobileCloudApiUrl(parsed.apiBaseUrl)

  let rawAccessToken = parsed.accessToken || ''
  let rawRefreshToken = parsed.refreshToken || ''
  let rawExpiresAt = parsed.accessTokenExpiresAt ?? null
  let rawDek = parsed.dekHex || ''
  let rawDekByScope = parsed.dekHexByScope
  let isV2 = parsed.version === 2 && typeof parsed.cipherSecrets === 'string'

  if (isV2 && parsed.cipherSecrets) {
    try {
      const key32 = await getOrCreateLocalWrapKey()
      const decrypted = decryptSecretPayload(key32, parsed.cipherSecrets)
      if (decrypted) {
        rawAccessToken = decrypted.accessToken || ''
        rawRefreshToken = decrypted.refreshToken || ''
        rawExpiresAt = decrypted.accessTokenExpiresAt ?? rawExpiresAt
        rawDek = decrypted.dekHex || ''
        rawDekByScope = decrypted.dekHexByScope ?? {}
      } else {
        isV2 = false
      }
    } catch {
      rawAccessToken = ''
      rawRefreshToken = ''
      rawExpiresAt = null
      rawDek = ''
      rawDekByScope = {}
    }
  }

  const dekHexByScope = normalizePersistedDekByScope(rawDekByScope, {
    apiBaseUrl,
    userId: parsed.user?.id,
    dekHex: rawDek
  })
  const cleanDek = rawDek.trim().toLowerCase()
  const activeDek =
    rawAccessToken && parsed.user?.id
      ? /^[0-9a-f]{64}$/.test(cleanDek)
        ? cleanDek
        : resolvePersistedDekForUser(dekHexByScope, apiBaseUrl, parsed.user.id)
      : ''
  const accessTokenExpiresAt = resolveEffectiveAccessTokenExpiresAtMs(rawAccessToken, rawExpiresAt)

  const legacyUid = parsed.user?.id || ''
  const ordersByUserId: Record<string, BaiShouCloudOrderRecordDto[]> = {
    ...(parsed.ordersByUserId ?? {})
  }
  if (Array.isArray(parsed.orders) && parsed.orders.length > 0) {
    const orderBucket = legacyUid || 'anonymous'
    if (!ordersByUserId[orderBucket]) {
      ordersByUserId[orderBucket] = parsed.orders
    }
  }

  const userExplicitlyDisabledSyncByUserId: Record<string, boolean> = {
    ...(parsed.userExplicitlyDisabledSyncByUserId ?? {})
  }
  if (legacyUid && typeof parsed.userExplicitlyDisabledSync === 'boolean') {
    if (userExplicitlyDisabledSyncByUserId[legacyUid] === undefined) {
      userExplicitlyDisabledSyncByUserId[legacyUid] = parsed.userExplicitlyDisabledSync
    }
  }

  const lastSyncedAtByUserId: Record<string, string> = {
    ...(parsed.lastSyncedAtByUserId ?? {})
  }
  if (legacyUid && typeof parsed.lastAutoSyncAt === 'string' && parsed.lastAutoSyncAt) {
    if (!lastSyncedAtByUserId[legacyUid]) {
      lastSyncedAtByUserId[legacyUid] = parsed.lastAutoSyncAt
    }
  }

  const subscriptionStatusByUserId: Record<string, BaiShouCloudSubscriptionStatus | null> = {
    ...(parsed.subscriptionStatusByUserId ?? {})
  }
  if (legacyUid && parsed.subscriptionStatus !== undefined) {
    if (subscriptionStatusByUserId[legacyUid] === undefined) {
      subscriptionStatusByUserId[legacyUid] = parsed.subscriptionStatus
    }
  }

  const migrated =
    !isV2 ||
    JSON.stringify(rawDekByScope ?? {}) !== JSON.stringify(dekHexByScope) ||
    activeDek !== rawDek

  return {
    migrated,
    session: {
      apiBaseUrl,
      deviceId: parsed.deviceId || fallback.deviceId,
      user: parsed.user ?? null,
      accessToken: rawAccessToken,
      refreshToken: rawRefreshToken,
      accessTokenExpiresAt,
      dekHex: activeDek,
      dekHexByScope,
      keyEnvelopeByScope: { ...(parsed.keyEnvelopeByScope ?? {}) },
      ordersByUserId,
      userExplicitlyDisabledSyncByUserId,
      lastSyncedAtByUserId,
      lastSyncSummaryByUserId: { ...(parsed.lastSyncSummaryByUserId ?? {}) },
      subscriptionStatusByUserId,
      workspacesByUserId: { ...(parsed.workspacesByUserId ?? {}) },
      rootOwnersByPath: { ...(parsed.rootOwnersByPath ?? {}) }
    }
  }
}

export function buildMobileCloudApiClient(params: {
  apiBaseUrl: string
  getBaseUrl?: () => string | Promise<string>
  getAccessToken: () => string | Promise<string>
  onTokenRefresh: (failedToken?: string) => Promise<string | null>
  onAuthRevoked: (reason: { code: string; message: string }) => void
  fetchImpl?: typeof fetch
}): BaiShouCloudApiClient {
  return new BaiShouCloudApiClient({
    apiBaseUrl: params.apiBaseUrl,
    getBaseUrl: params.getBaseUrl,
    getAccessToken: params.getAccessToken,
    onTokenRefresh: params.onTokenRefresh,
    onAuthRevoked: params.onAuthRevoked,
    fetchImpl: params.fetchImpl,
    clientPlatform: Platform.OS,
    clientVersion: APP_VERSION_NUMBER,
    onRequestError: (info) => {
      const msg = `[BaiShouCloud] ${info.method} ${info.path} failed status=${info.status} code=${info.code} reqId=${info.requestId ?? '-'} durationMs=${info.durationMs}`
      void import('./mobile-diagnostic-log.service')
        .then(({ appendDiagnosticLog }) => {
          appendDiagnosticLog('warn', msg)
        })
        .catch(() => {})
    }
  })
}

export function buildMobileDetachedLogoutClient(params: {
  apiBaseUrl: string
  snapshotToken: string
  fetchImpl?: typeof fetch
  timeoutMs?: number
}): BaiShouCloudApiClient | null {
  const token = params.snapshotToken.trim()
  if (!token) return null
  return new BaiShouCloudApiClient({
    apiBaseUrl: params.apiBaseUrl,
    getAccessToken: () => token,
    timeoutMs: params.timeoutMs ?? 3_000,
    fetchImpl: params.fetchImpl,
    clientPlatform: Platform.OS,
    clientVersion: APP_VERSION_NUMBER
  })
}

export async function requestMobileTokenRefresh(params: {
  apiBaseUrl: string
  refreshToken: string
  deviceId: string
  fetchImpl?: typeof fetch
}): Promise<{ accessToken: string; refreshToken: string; expiresInSeconds: number }> {
  try {
    const baseClient = new BaiShouCloudApiClient({
      apiBaseUrl: params.apiBaseUrl,
      fetchImpl: params.fetchImpl,
      clientPlatform: Platform.OS,
      clientVersion: APP_VERSION_NUMBER
    })
    return await baseClient.refreshTokens(params.refreshToken, params.deviceId)
  } catch (err) {
    if (
      err instanceof BaiShouCloudApiError &&
      err.status === 403 &&
      err.code === 'AUTH_UNAUTHORIZED'
    ) {
      throw new BaiShouCloudApiError(403, 'ACCOUNT_SUSPENDED', err.message)
    }
    throw err
  }
}
