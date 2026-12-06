import { Platform } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { APP_VERSION_NUMBER } from '../app-version'
import {
  BaiShouCloudApiClient,
  BaiShouCloudApiError,
  buildBaiShouCloudDekScopeKey,
  clearCachedKeepsakes,
  isAccessTokenExpired,
  isAccessTokenExpiringSoon,
  normalizeBaiShouCloudApiBaseUrl,
  resolveAccessTokenExpiresAtMs,
  resolvePersistedDekForUser,
  shouldRevokeBaiShouCloudAuth,
  type BaiShouCloudDeviceMetadata,
  type BaiShouCloudKeyEnvelopeDto,
  type BaiShouCloudOrderRecordDto,
  type BaiShouCloudPlatform,
  type BaiShouCloudSessionStateDto,
  type BaiShouCloudSubscriptionStatus,
  type BaiShouCloudUserDto
} from '@baishou/shared'
import {
  buildMobileCloudApiClient,
  buildMobileDetachedLogoutClient,
  createDefaultMobileSession,
  decodeMobileCloudSessionRaw,
  encodeMobileCloudSessionEnvelope,
  MOBILE_CLOUD_SESSION_STORAGE_KEY,
  requestMobileTokenRefresh,
  resetWrapKeyCacheForTesting,
  resolveMobileCloudApiUrl,
  type MobileCloudSyncSummary,
  type MobilePersistedCloudSession
} from './mobile-baishou-cloud-session.cipher'
import {
  applyMobileCachedKeyEnvelope,
  applyMobileWorkspaceBinding,
  buildMobileSessionStateDto,
  evaluateMobileDekReconcile,
  readMobileCachedKeyEnvelope,
  resolveReusableMobileAccessToken
} from './mobile-baishou-cloud-session.helper'
import {
  clearPendingMobileCloudAutoSyncTrigger,
  consumePendingMobileCloudAutoSyncTrigger,
  emitMobileCloudAuthRevoked,
  emitMobileCloudAutoSyncTrigger,
  emitMobileCloudSessionStateChange,
  MOBILE_CLOUD_AUTO_SYNC_PENDING_TTL_MS,
  subscribeMobileCloudAuthRevoked,
  subscribeMobileCloudAutoSyncTrigger,
  subscribeMobileCloudSessionChange
} from './mobile-baishou-cloud-session.events'
import { resolveMobileCloudDeviceName } from './mobile-baishou-cloud-device.util'

export type { MobileCloudSyncSummary, MobilePersistedCloudSession }
export {
  clearPendingMobileCloudAutoSyncTrigger,
  consumePendingMobileCloudAutoSyncTrigger,
  emitMobileCloudAutoSyncTrigger,
  MOBILE_CLOUD_AUTO_SYNC_PENDING_TTL_MS,
  subscribeMobileCloudAuthRevoked,
  subscribeMobileCloudAutoSyncTrigger,
  subscribeMobileCloudSessionChange
}

const MAX_LOCAL_ORDER_RECORDS = 50

class MobileBaiShouCloudSessionStore {
  private cache: MobilePersistedCloudSession | null = null
  private loadingPromise: Promise<MobilePersistedCloudSession> | null = null
  private refreshInFlight: Promise<string | null> | null = null

  resetCacheForTesting(): void {
    this.cache = null
    this.loadingPromise = null
    this.refreshInFlight = null
    clearCachedKeepsakes()
    clearPendingMobileCloudAutoSyncTrigger()
    resetWrapKeyCacheForTesting()
  }

  async ensureLoaded(): Promise<MobilePersistedCloudSession> {
    if (this.cache) return this.cache
    if (!this.loadingPromise) {
      this.loadingPromise = (async () => {
        try {
          const raw = await AsyncStorage.getItem(MOBILE_CLOUD_SESSION_STORAGE_KEY)
          if (raw) {
            const { session, migrated } = await decodeMobileCloudSessionRaw(raw)
            this.cache = session
            if (migrated) {
              const encoded = await encodeMobileCloudSessionEnvelope(session)
              await AsyncStorage.setItem(MOBILE_CLOUD_SESSION_STORAGE_KEY, encoded).catch(() => {})
            }
            return session
          }
        } catch {
          // ignore storage parse failure
        }
        const initial = createDefaultMobileSession()
        this.cache = initial
        const encoded = await encodeMobileCloudSessionEnvelope(initial).catch(() => '')
        if (encoded) {
          await AsyncStorage.setItem(MOBILE_CLOUD_SESSION_STORAGE_KEY, encoded).catch(() => {})
        }
        return initial
      })().finally(() => {
        this.loadingPromise = null
      })
    }
    return this.loadingPromise
  }

  peekCached(): MobilePersistedCloudSession {
    return this.cache ?? createDefaultMobileSession()
  }

  private async persist(next: MobilePersistedCloudSession): Promise<void> {
    const cleanDek = (next.dekHex || '').trim().toLowerCase()
    const scopeKey = buildBaiShouCloudDekScopeKey(next.apiBaseUrl, next.user?.id)
    const synced: MobilePersistedCloudSession =
      scopeKey && /^[0-9a-f]{64}$/.test(cleanDek)
        ? {
            ...next,
            dekHex: cleanDek,
            dekHexByScope: { ...(next.dekHexByScope ?? {}), [scopeKey]: cleanDek }
          }
        : next
    this.cache = synced
    const encoded = await encodeMobileCloudSessionEnvelope(synced).catch(() => '')
    if (encoded) {
      await AsyncStorage.setItem(MOBILE_CLOUD_SESSION_STORAGE_KEY, encoded).catch(() => {})
    }
    emitMobileCloudSessionStateChange()
  }

  getDeviceMetadata(): BaiShouCloudDeviceMetadata {
    const cur = this.peekCached()
    const platform: BaiShouCloudPlatform = Platform.OS === 'ios' ? 'ios' : 'android'
    return {
      deviceId: cur.deviceId,
      deviceName: resolveMobileCloudDeviceName({ platform }),
      platform,
      appVersion: APP_VERSION_NUMBER
    }
  }

  async setApiBaseUrl(
    apiBaseUrl: string,
    options?: { forceSwitch?: boolean }
  ): Promise<BaiShouCloudSessionStateDto> {
    const cur = await this.ensureLoaded()
    if (cur.accessToken && cur.user && !options?.forceSwitch) return this.getSessionState()
    const normalized = resolveMobileCloudApiUrl(apiBaseUrl)
    if (cur.apiBaseUrl !== normalized) {
      await this.persist({
        ...cur,
        apiBaseUrl: normalized,
        user: null,
        accessToken: '',
        refreshToken: '',
        accessTokenExpiresAt: null,
        dekHex: ''
      })
    }
    return this.getSessionState()
  }

  async saveAuthSession(params: {
    apiBaseUrl?: string
    accessToken: string
    refreshToken: string
    expiresInSeconds?: number
    user: BaiShouCloudUserDto
  }): Promise<BaiShouCloudSessionStateDto> {
    const cur = await this.ensureLoaded()
    const nextUrl = resolveMobileCloudApiUrl(params.apiBaseUrl ?? cur.apiBaseUrl)
    const sameUser = cur.user?.id === params.user.id && cur.apiBaseUrl === nextUrl
    if (!sameUser) {
      clearCachedKeepsakes()
    }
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
    const accessTokenExpiresAt = resolveAccessTokenExpiresAtMs(
      params.accessToken,
      params.expiresInSeconds
    )
    const nextUser: BaiShouCloudUserDto = {
      ...params.user,
      hasE2eeMasterKey: params.user.hasE2eeMasterKey || restoredDek.length === 64
    }
    if (resolvedEquippedTitle !== undefined) {
      nextUser.equippedTitle = resolvedEquippedTitle
    } else {
      delete nextUser.equippedTitle
    }
    await this.persist({
      ...cur,
      apiBaseUrl: nextUrl,
      user: nextUser,
      accessToken: params.accessToken,
      refreshToken: params.refreshToken,
      accessTokenExpiresAt,
      dekHex: restoredDek
    })
    if (restoredDek.length === 64) emitMobileCloudAutoSyncTrigger('dek-unlocked')
    return this.getSessionState()
  }

  async updateCachedUser(
    patch: Partial<BaiShouCloudUserDto>
  ): Promise<BaiShouCloudSessionStateDto> {
    const cur = await this.ensureLoaded()
    if (!cur.user) return this.getSessionState()
    await this.persist({ ...cur, user: { ...cur.user, ...patch } })
    return this.getSessionState()
  }

  async setDekHex(dekHex: string): Promise<void> {
    const cur = await this.ensureLoaded()
    const clean = dekHex.trim().toLowerCase()
    const scopeKey = buildBaiShouCloudDekScopeKey(cur.apiBaseUrl, cur.user?.id)
    const nextMap =
      scopeKey && /^[0-9a-f]{64}$/.test(clean)
        ? { ...(cur.dekHexByScope ?? {}), [scopeKey]: clean }
        : (cur.dekHexByScope ?? {})
    await this.persist({
      ...cur,
      dekHex: clean,
      dekHexByScope: nextMap,
      user: cur.user ? { ...cur.user, hasE2eeMasterKey: true } : null
    })
    emitMobileCloudAutoSyncTrigger('dek-unlocked')
  }

  async clearCurrentScopeDek(): Promise<void> {
    const cur = await this.ensureLoaded()
    const scopeKey = buildBaiShouCloudDekScopeKey(cur.apiBaseUrl, cur.user?.id)
    const nextMap = { ...(cur.dekHexByScope ?? {}) }
    if (scopeKey) delete nextMap[scopeKey]
    await this.persist({ ...cur, dekHex: '', dekHexByScope: nextMap })
  }

  async reconcileDekWithEnvelope(
    envelope: Pick<BaiShouCloudKeyEnvelopeDto, 'keyVerifyHash'> | null | undefined
  ): Promise<string> {
    const cur = await this.ensureLoaded()
    const decision = evaluateMobileDekReconcile(cur, envelope)
    if (decision.action === 'save-current') {
      await this.persist(cur)
      return decision.dekHex
    }
    if (decision.action === 'set') {
      await this.setDekHex(decision.dekHex)
      return decision.dekHex
    }
    if (decision.action === 'clear') {
      await this.clearCurrentScopeDek()
    }
    return ''
  }

  async setCachedKeyEnvelope(envelope: BaiShouCloudKeyEnvelopeDto | null): Promise<void> {
    const next = applyMobileCachedKeyEnvelope(await this.ensureLoaded(), envelope)
    if (next) await this.persist(next)
  }

  getCachedKeyEnvelope(): BaiShouCloudKeyEnvelopeDto | null {
    return readMobileCachedKeyEnvelope(this.peekCached())
  }

  async setUserExplicitlyDisabledSync(disabled: boolean): Promise<void> {
    const cur = await this.ensureLoaded()
    const uid = cur.user?.id
    if (!uid) return
    await this.persist({
      ...cur,
      userExplicitlyDisabledSyncByUserId: {
        ...(cur.userExplicitlyDisabledSyncByUserId ?? {}),
        [uid]: Boolean(disabled)
      }
    })
  }

  hasUserExplicitlyDisabledSync(): boolean {
    const cur = this.peekCached()
    return cur.user?.id ? Boolean(cur.userExplicitlyDisabledSyncByUserId?.[cur.user.id]) : false
  }

  async setLastAutoSyncAt(iso: string | null): Promise<void> {
    const cur = await this.ensureLoaded()
    const uid = cur.user?.id
    if (!uid) return
    const nextMap = { ...(cur.lastSyncedAtByUserId ?? {}) }
    if (iso) nextMap[uid] = iso
    else delete nextMap[uid]
    await this.persist({ ...cur, lastSyncedAtByUserId: nextMap })
  }

  getLastAutoSyncAt(): string | null {
    const cur = this.peekCached()
    return cur.user?.id ? (cur.lastSyncedAtByUserId?.[cur.user.id] ?? null) : null
  }

  async recordSyncCompleted(summary: MobileCloudSyncSummary): Promise<void> {
    const cur = await this.ensureLoaded()
    const uid = cur.user?.id
    if (!uid) return
    await this.persist({
      ...cur,
      lastSyncedAtByUserId: { ...(cur.lastSyncedAtByUserId ?? {}), [uid]: summary.syncedAt },
      lastSyncSummaryByUserId: { ...(cur.lastSyncSummaryByUserId ?? {}), [uid]: summary }
    })
  }

  getLastSyncSummary(): MobileCloudSyncSummary | null {
    const cur = this.peekCached()
    return cur.user?.id ? (cur.lastSyncSummaryByUserId?.[cur.user.id] ?? null) : null
  }

  getSubscriptionStatus(): BaiShouCloudSubscriptionStatus | null {
    const cur = this.peekCached()
    return cur.user?.id ? (cur.subscriptionStatusByUserId?.[cur.user.id] ?? null) : null
  }

  async setSubscriptionStatus(status: BaiShouCloudSubscriptionStatus | null): Promise<void> {
    const cur = await this.ensureLoaded()
    const uid = cur.user?.id
    if (!uid || (cur.subscriptionStatusByUserId?.[uid] ?? null) === status) return
    await this.persist({
      ...cur,
      subscriptionStatusByUserId: { ...(cur.subscriptionStatusByUserId ?? {}), [uid]: status }
    })
  }

  async upsertOrderRecord(record: BaiShouCloudOrderRecordDto): Promise<void> {
    const cur = await this.ensureLoaded()
    const uid = cur.user?.id || 'anonymous'
    const filtered = (cur.ordersByUserId?.[uid] ?? []).filter(
      (o) => o.outTradeNo !== record.outTradeNo
    )
    const nextOrders = [record, ...filtered].slice(0, MAX_LOCAL_ORDER_RECORDS)
    await this.persist({
      ...cur,
      ordersByUserId: { ...(cur.ordersByUserId ?? {}), [uid]: nextOrders }
    })
  }

  async listOrderRecords(): Promise<BaiShouCloudOrderRecordDto[]> {
    const cur = await this.ensureLoaded()
    return [...(cur.ordersByUserId?.[cur.user?.id || 'anonymous'] ?? [])]
  }

  async recordWorkspaceBinding(
    rootPath: string,
    user: Pick<BaiShouCloudUserDto, 'id' | 'email'>
  ): Promise<void> {
    const next = applyMobileWorkspaceBinding(await this.ensureLoaded(), rootPath, user)
    if (next) await this.persist(next)
  }

  async clearAuth(options?: { purgeBoundDek?: boolean }): Promise<BaiShouCloudSessionStateDto> {
    clearPendingMobileCloudAutoSyncTrigger()
    clearCachedKeepsakes()
    const cur = await this.ensureLoaded()
    const nextMap = { ...(cur.dekHexByScope ?? {}) }
    if (options?.purgeBoundDek) {
      const scopeKey = buildBaiShouCloudDekScopeKey(cur.apiBaseUrl, cur.user?.id)
      if (scopeKey) delete nextMap[scopeKey]
    }
    await this.persist({
      ...cur,
      user: null,
      accessToken: '',
      refreshToken: '',
      accessTokenExpiresAt: null,
      dekHex: '',
      dekHexByScope: nextMap
    })
    return this.getSessionState()
  }

  peekSessionState(): BaiShouCloudSessionStateDto | null {
    return this.cache ? buildMobileSessionStateDto(this.cache) : null
  }

  async getSessionState(): Promise<BaiShouCloudSessionStateDto> {
    return buildMobileSessionStateDto(await this.ensureLoaded())
  }

  isSyncReady(expectedApiBaseUrl?: string | null): boolean {
    const cur = this.peekCached()
    if (!cur.accessToken || cur.dekHex.length !== 64) return false
    if (expectedApiBaseUrl) {
      return normalizeBaiShouCloudApiBaseUrl(expectedApiBaseUrl) === cur.apiBaseUrl
    }
    return true
  }

  async refreshAccessTokenViaServer(
    overrideBaseUrl?: string,
    failedAccessToken?: string,
    fetchImpl?: typeof fetch
  ): Promise<string | null> {
    const cur = await this.ensureLoaded()
    const reusable = resolveReusableMobileAccessToken(cur, failedAccessToken)
    if (reusable) return reusable
    if (!cur.refreshToken) return null
    if (!this.refreshInFlight) {
      this.refreshInFlight = (async () => {
        try {
          const latest = await this.ensureLoaded()
          const latestReusable = resolveReusableMobileAccessToken(latest, failedAccessToken)
          if (latestReusable) return latestReusable
          if (!latest.refreshToken) return null
          const targetUserId = latest.user?.id ?? null
          const refreshed = await requestMobileTokenRefresh({
            apiBaseUrl: overrideBaseUrl || latest.apiBaseUrl,
            refreshToken: latest.refreshToken,
            deviceId: latest.deviceId,
            fetchImpl
          })
          // 网络请求返回后重读最新内存缓存，严禁覆盖期间并发修改的 dekHex 或复活已退登会话
          const after = this.cache
          if (!after || !after.refreshToken || (targetUserId && after.user?.id !== targetUserId)) {
            return null
          }
          const accessTokenExpiresAt = resolveAccessTokenExpiresAtMs(
            refreshed.accessToken,
            refreshed.expiresInSeconds
          )
          await this.persist({
            ...after,
            accessToken: refreshed.accessToken,
            refreshToken: refreshed.refreshToken,
            accessTokenExpiresAt
          })
          return refreshed.accessToken
        } finally {
          this.refreshInFlight = null
        }
      })()
    }
    return this.refreshInFlight
  }

  async ensureFreshAccessToken(
    overrideBaseUrl?: string,
    fetchImpl?: typeof fetch
  ): Promise<string> {
    const cur = await this.ensureLoaded()
    const currentToken = (cur.accessToken || '').trim()
    if (!currentToken && !cur.refreshToken) return ''
    if (currentToken && !isAccessTokenExpiringSoon(currentToken, cur.accessTokenExpiresAt)) {
      return currentToken
    }
    if (!cur.refreshToken) return currentToken
    try {
      const refreshed = await this.refreshAccessTokenViaServer(
        overrideBaseUrl,
        currentToken || undefined,
        fetchImpl
      )
      if (refreshed) return refreshed
      return !isAccessTokenExpired(currentToken, cur.accessTokenExpiresAt) ? currentToken : ''
    } catch (err) {
      if (
        err instanceof BaiShouCloudApiError &&
        shouldRevokeBaiShouCloudAuth(err.status, err.code)
      ) {
        const isDeviceRevoked = (err.code || '').trim().toUpperCase() === 'DEVICE_REVOKED'
        await this.clearAuth({ purgeBoundDek: isDeviceRevoked })
        emitMobileCloudAuthRevoked({ code: err.code, message: err.message })
        throw err
      }
      if (currentToken && !isAccessTokenExpired(currentToken, cur.accessTokenExpiresAt)) {
        return currentToken
      }
      throw err
    }
  }

  createDetachedLogoutClient(
    overrideBaseUrl?: string,
    options?: { fetchImpl?: typeof fetch; timeoutMs?: number }
  ): BaiShouCloudApiClient | null {
    const cur = this.peekCached()
    return buildMobileDetachedLogoutClient({
      apiBaseUrl: overrideBaseUrl || cur.apiBaseUrl,
      snapshotToken: cur.accessToken || '',
      fetchImpl: options?.fetchImpl,
      timeoutMs: options?.timeoutMs
    })
  }

  createApiClient(
    overrideBaseUrl?: string,
    options?: { fetchImpl?: typeof fetch }
  ): BaiShouCloudApiClient {
    const cur = this.peekCached()
    return buildMobileCloudApiClient({
      apiBaseUrl: overrideBaseUrl || cur.apiBaseUrl,
      getBaseUrl: async () => {
        const loaded = await this.ensureLoaded()
        return overrideBaseUrl || loaded.apiBaseUrl
      },
      getAccessToken: async () => {
        await this.ensureLoaded()
        return await this.ensureFreshAccessToken(overrideBaseUrl, options?.fetchImpl)
      },
      onTokenRefresh: (failedToken) =>
        this.refreshAccessTokenViaServer(overrideBaseUrl, failedToken, options?.fetchImpl),
      onAuthRevoked: (reason) => {
        if (!shouldRevokeBaiShouCloudAuth(401, reason.code)) return
        const isDeviceRevoked = (reason.code || '').trim().toUpperCase() === 'DEVICE_REVOKED'
        void this.clearAuth({ purgeBoundDek: isDeviceRevoked }).then(() => {
          emitMobileCloudAuthRevoked({ code: reason.code, message: reason.message })
        })
      },
      fetchImpl: options?.fetchImpl
    })
  }
}

export const mobileBaiShouCloudSessionStore = new MobileBaiShouCloudSessionStore()
