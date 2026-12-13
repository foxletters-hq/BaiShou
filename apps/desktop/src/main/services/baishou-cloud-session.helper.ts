import * as crypto from 'crypto'
import { app, BrowserWindow, safeStorage } from 'electron'
import {
  applyWorkspaceBindingSnapshot,
  BaiShouCloudApiClient,
  BaiShouCloudApiError,
  buildBaiShouCloudDekScopeKey,
  DEFAULT_BAISHOU_CLOUD_API_URL,
  doesDekMatchKeyEnvelope,
  isAccessTokenExpiringSoon,
  normalizeBaiShouCloudApiBaseUrl,
  normalizePersistedDekByScope,
  resolveEffectiveAccessTokenExpiresAtMs,
  resolvePersistedDekForUser,
  type BaiShouCloudKeyEnvelopeDto,
  type BaiShouCloudOrderRecordDto,
  type BaiShouCloudPlatform,
  type BaiShouCloudRootOwnerRecord,
  type BaiShouCloudSubscriptionStatus,
  type BaiShouCloudUserDto,
  type BaiShouCloudUserWorkspaceRecord
} from '@baishou/shared'
import { IncrementalBaiShouCloudClient } from './incremental-baishou-cloud.client'
import { appendDiagnosticLog } from './desktop-diagnostic-log.service'

export interface PersistedCloudSessionEnvelope {
  version: 1
  scheme: 'safeStorage' | 'plain-fallback'
  payloadBase64: string
}

export interface PersistedCloudSessionData {
  apiBaseUrl: string
  deviceId: string
  user: BaiShouCloudUserDto | null
  accessToken: string
  refreshToken: string
  accessTokenExpiresAt?: number | null
  dekHex: string
  dekHexByScope: Record<string, string>
  keyEnvelopeByScope: Record<string, BaiShouCloudKeyEnvelopeDto>
  ordersByUserId: Record<string, BaiShouCloudOrderRecordDto[]>
  userExplicitlyDisabledSyncByUserId: Record<string, boolean>
  lastSyncedAtByUserId: Record<string, string>
  subscriptionStatusByUserId: Record<string, BaiShouCloudSubscriptionStatus | null>
  workspacesByUserId: Record<string, BaiShouCloudUserWorkspaceRecord>
  rootOwnersByPath: Record<string, BaiShouCloudRootOwnerRecord>
}

export function resolveDesktopCloudApiUrl(rawUrl?: string | null): string {
  if (app?.isPackaged) return DEFAULT_BAISHOU_CLOUD_API_URL
  return normalizeBaiShouCloudApiBaseUrl(rawUrl)
}

export function resolveDesktopPlatform(): BaiShouCloudPlatform {
  if (process.platform === 'win32') return 'windows'
  if (process.platform === 'darwin') return 'macos'
  return 'linux'
}

export function createEmptySessionData(): PersistedCloudSessionData {
  return {
    apiBaseUrl: DEFAULT_BAISHOU_CLOUD_API_URL,
    deviceId: `desktop-${crypto.randomUUID()}`,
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
    subscriptionStatusByUserId: {},
    workspacesByUserId: {},
    rootOwnersByPath: {}
  }
}

export function encodeSessionEnvelope(
  data: PersistedCloudSessionData
): PersistedCloudSessionEnvelope {
  const rawJson = JSON.stringify(data)
  try {
    if (safeStorage?.isEncryptionAvailable?.()) {
      const encrypted = safeStorage.encryptString(rawJson)
      return { version: 1, scheme: 'safeStorage', payloadBase64: encrypted.toString('base64') }
    }
  } catch {
    // 无系统密钥环时回退
  }
  return {
    version: 1,
    scheme: 'plain-fallback',
    payloadBase64: Buffer.from(rawJson, 'utf8').toString('base64')
  }
}

export function decodeSessionEnvelope(envelope: PersistedCloudSessionEnvelope): {
  data: PersistedCloudSessionData
  migrated: boolean
} {
  const rawBuf = Buffer.from(envelope.payloadBase64, 'base64')
  const rawJson =
    envelope.scheme === 'safeStorage' ? safeStorage.decryptString(rawBuf) : rawBuf.toString('utf8')
  const parsed = JSON.parse(rawJson) as Partial<PersistedCloudSessionData>
  const fallback = createEmptySessionData()
  const apiBaseUrl = resolveDesktopCloudApiUrl(parsed.apiBaseUrl)
  const dekHexByScope = normalizePersistedDekByScope(parsed.dekHexByScope, {
    apiBaseUrl,
    userId: parsed.user?.id,
    dekHex: parsed.dekHex
  })
  const rawDek = (parsed.dekHex || '').trim().toLowerCase()
  const activeDek =
    parsed.accessToken && parsed.user?.id
      ? /^[0-9a-f]{64}$/.test(rawDek)
        ? rawDek
        : resolvePersistedDekForUser(dekHexByScope, apiBaseUrl, parsed.user.id)
      : ''

  const prevScopeJson = JSON.stringify(parsed.dekHexByScope ?? {})
  const nextScopeJson = JSON.stringify(dekHexByScope)
  const accessToken = parsed.accessToken || ''
  const accessTokenExpiresAt = resolveEffectiveAccessTokenExpiresAtMs(
    accessToken,
    parsed.accessTokenExpiresAt
  )
  const migrated = prevScopeJson !== nextScopeJson || activeDek !== (parsed.dekHex || '')

  return {
    migrated,
    data: {
      apiBaseUrl,
      deviceId: parsed.deviceId || fallback.deviceId,
      user: parsed.user ?? null,
      accessToken,
      refreshToken: parsed.refreshToken || '',
      accessTokenExpiresAt,
      dekHex: activeDek,
      dekHexByScope,
      keyEnvelopeByScope: parsed.keyEnvelopeByScope ?? {},
      ordersByUserId: parsed.ordersByUserId ?? {},
      userExplicitlyDisabledSyncByUserId: parsed.userExplicitlyDisabledSyncByUserId ?? {},
      lastSyncedAtByUserId: parsed.lastSyncedAtByUserId ?? {},
      subscriptionStatusByUserId: parsed.subscriptionStatusByUserId ?? {},
      workspacesByUserId: parsed.workspacesByUserId ?? {},
      rootOwnersByPath: parsed.rootOwnersByPath ?? {}
    }
  }
}

export function syncActiveDekIntoScopeMap(
  data: PersistedCloudSessionData
): PersistedCloudSessionData {
  const clean = (data.dekHex || '').trim().toLowerCase()
  const scopeKey = buildBaiShouCloudDekScopeKey(data.apiBaseUrl, data.user?.id)
  if (!scopeKey || !/^[0-9a-f]{64}$/.test(clean)) return data
  if (data.dekHexByScope[scopeKey] === clean && data.dekHex === clean) return data
  return {
    ...data,
    dekHex: clean,
    dekHexByScope: {
      ...data.dekHexByScope,
      [scopeKey]: clean
    }
  }
}

export function buildDesktopCloudApiClient(params: {
  apiBaseUrl: string
  getBaseUrl?: () => string
  clientVersion: string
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
    clientPlatform: process.platform,
    clientVersion: params.clientVersion,
    onRequestError: (info) => {
      appendDiagnosticLog(
        'warn',
        `[BaiShouCloud] ${info.method} ${info.path} failed status=${info.status} code=${info.code} reqId=${info.requestId ?? '-'} durationMs=${info.durationMs}`
      )
    }
  })
}

export function buildDesktopIncrementalSyncClient(params: {
  baseUrl: string
  initialToken: string
  dekHex: string
  clientVersion: string
  getAccessToken: () => string | Promise<string>
  onTokenRefresh: (failedToken?: string) => Promise<string | null>
  onAuthRevoked: (reason: { code: string; message: string }) => void
}): IncrementalBaiShouCloudClient {
  return new IncrementalBaiShouCloudClient(
    params.baseUrl,
    params.initialToken,
    params.dekHex,
    '',
    undefined,
    {
      getAccessToken: params.getAccessToken,
      onTokenRefresh: params.onTokenRefresh,
      onAuthRevoked: params.onAuthRevoked,
      clientPlatform: process.platform,
      clientVersion: params.clientVersion
    }
  )
}

export function buildDesktopDetachedLogoutClient(params: {
  apiBaseUrl: string
  snapshotToken: string
  clientVersion: string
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
    clientPlatform: process.platform,
    clientVersion: params.clientVersion
  })
}

export async function requestDesktopTokenRefresh(params: {
  apiBaseUrl: string
  refreshToken: string
  deviceId: string
  clientVersion: string
  fetchImpl?: typeof fetch
}): Promise<{ accessToken: string; refreshToken: string; expiresInSeconds: number }> {
  try {
    const baseClient = new BaiShouCloudApiClient({
      apiBaseUrl: params.apiBaseUrl,
      fetchImpl: params.fetchImpl,
      clientPlatform: process.platform,
      clientVersion: params.clientVersion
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

export function resolveReusableDesktopAccessToken(
  cur: Pick<PersistedCloudSessionData, 'accessToken' | 'accessTokenExpiresAt'>,
  failedAccessToken?: string
): string | null {
  if (failedAccessToken && cur.accessToken && cur.accessToken !== failedAccessToken) {
    return cur.accessToken
  }
  if (
    !failedAccessToken &&
    cur.accessToken &&
    !isAccessTokenExpiringSoon(cur.accessToken, cur.accessTokenExpiresAt)
  ) {
    return cur.accessToken
  }
  return null
}

export function applyDesktopWorkspaceBinding(
  cur: PersistedCloudSessionData,
  rootPath: string,
  user: Pick<BaiShouCloudUserDto, 'id' | 'email'>
): PersistedCloudSessionData | null {
  const nextBindings = applyWorkspaceBindingSnapshot(
    {
      workspacesByUserId: cur.workspacesByUserId,
      rootOwnersByPath: cur.rootOwnersByPath
    },
    rootPath,
    {
      id: user?.id ?? '',
      email: user?.email ?? ''
    }
  )
  if (!nextBindings) return null
  return {
    ...cur,
    workspacesByUserId: nextBindings.workspacesByUserId,
    rootOwnersByPath: nextBindings.rootOwnersByPath
  }
}

export function evaluateDesktopDekReconcile(
  cur: PersistedCloudSessionData,
  envelope: Pick<BaiShouCloudKeyEnvelopeDto, 'keyVerifyHash'> | null | undefined
):
  | { action: 'none'; dekHex: string; changed: boolean }
  | { action: 'save-current'; dekHex: string }
  | { action: 'set'; dekHex: string }
  | { action: 'clear' } {
  if (!cur.accessToken || !cur.user?.id) return { action: 'none', dekHex: '', changed: false }
  if (!envelope) {
    return cur.dekHex.length > 0
      ? { action: 'clear' }
      : { action: 'none', dekHex: '', changed: false }
  }
  if (cur.dekHex.length === 64 && doesDekMatchKeyEnvelope(cur.dekHex, envelope)) {
    return { action: 'save-current', dekHex: cur.dekHex }
  }
  const recovered = resolvePersistedDekForUser(
    cur.dekHexByScope,
    cur.apiBaseUrl,
    cur.user.id,
    envelope
  )
  if (recovered.length === 64) {
    return { action: 'set', dekHex: recovered }
  }
  return cur.dekHex.length > 0
    ? { action: 'clear' }
    : { action: 'none', dekHex: '', changed: false }
}

export function broadcastDesktopCloudChannel(channel: string, payload: unknown): void {
  try {
    for (const win of BrowserWindow.getAllWindows?.() ?? []) {
      if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
        win.webContents.send(channel, payload)
      }
    }
  } catch {
    // ignore in non-Electron test environments
  }
}

export function buildSavedDesktopAuthSessionData(
  cur: PersistedCloudSessionData,
  params: {
    apiBaseUrl?: string
    accessToken: string
    refreshToken: string
    accessTokenExpiresAt: number | null
    user: BaiShouCloudUserDto
  }
): PersistedCloudSessionData {
  const nextUrl = resolveDesktopCloudApiUrl(params.apiBaseUrl ?? cur.apiBaseUrl)
  const sameUser = cur.user?.id === params.user.id && cur.apiBaseUrl === nextUrl
  const restoredDek =
    sameUser && cur.dekHex.length === 64
      ? cur.dekHex
      : resolvePersistedDekForUser(cur.dekHexByScope, nextUrl, params.user.id)
  const resolvedEquippedTitle =
    params.user.equippedTitle !== undefined
      ? params.user.equippedTitle
      : sameUser
        ? cur.user?.equippedTitle
        : undefined
  const nextUser: BaiShouCloudUserDto = {
    ...params.user,
    hasE2eeMasterKey: params.user.hasE2eeMasterKey || restoredDek.length === 64
  }
  if (resolvedEquippedTitle !== undefined) {
    nextUser.equippedTitle = resolvedEquippedTitle
  } else {
    delete nextUser.equippedTitle
  }
  return {
    ...cur,
    apiBaseUrl: nextUrl,
    user: nextUser,
    accessToken: params.accessToken,
    refreshToken: params.refreshToken,
    accessTokenExpiresAt: params.accessTokenExpiresAt,
    dekHex: restoredDek
  }
}
