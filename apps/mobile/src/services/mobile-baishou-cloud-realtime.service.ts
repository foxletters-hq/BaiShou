import type { IFileSystem } from '@baishou/core-mobile'
import {
  BaiShouCloudApiError,
  computeSseReconnectDelayMs,
  evaluateSseConnectFailure,
  logger,
  normalizeBaiShouCloudApiBaseUrl,
  resolvePendingRemoteHeadRevision,
  shouldRevokeBaiShouCloudAuth,
  SSE_MAX_CONNECT_ATTEMPTS,
  type BaiShouCloudRealtimeConnectionStatus,
  type BaiShouCloudSseMessage
} from '@baishou/shared'
import {
  asMobileCloudSubscriptionStatus,
  attachMobileSseXhrStream,
  disposeSseXhr,
  readMobileLocalKnownHeadRevision,
  revokeMobileRealtimeAuthSession,
  runMobileOfficialCloudRemoteHeadCheck,
  type MobileRemoteHeadCheckResult,
  type MobileSseXhrLike,
  type MobileSyncRootPathProvider
} from './mobile-baishou-cloud-head-check.util'
import { mobileBaiShouCloudSessionStore } from './mobile-baishou-cloud-session.store'

export {
  readMobileLocalKnownHeadRevision,
  type MobileRemoteHeadCheckResult,
  type MobileSseXhrLike,
  type MobileSyncRootPathProvider
}

export interface MobileRealtimeHeadEvent {
  type: 'connected' | 'head'
  headRevision: number
  sourceDeviceId?: string
  subscriptionStatus?: string
}

const STREAM_IDLE_WATCHDOG_MS = 75_000

export async function checkMobileOfficialCloudRemoteHead(params: {
  pathService: MobileSyncRootPathProvider
  fileSystem: IFileSystem
  apiBaseUrl?: string
}): Promise<MobileRemoteHeadCheckResult> {
  return runMobileOfficialCloudRemoteHeadCheck({
    ...params,
    onObservedRemoteHead: (headRevision) =>
      mobileBaiShouCloudRealtimeClient.recordObservedRemoteHead(headRevision),
    onServerReachable: () => mobileBaiShouCloudRealtimeClient.notifyServerReachable()
  })
}

export type MobileRealtimeHeadListener = (event: MobileRealtimeHeadEvent) => void
export type MobileRealtimeStatusListener = (status: BaiShouCloudRealtimeConnectionStatus) => void

export class MobileBaiShouCloudRealtimeClient {
  private desiredActive = false
  private running = false
  private generation = 0
  private failedAttempts = 0
  private activeEndpointKey = ''
  private connectionStatus: BaiShouCloudRealtimeConnectionStatus = 'idle'
  private latestObservedRemoteHeadRevision: number | null = null
  private apiBaseUrlOverride: string | undefined
  private activeXhr: MobileSseXhrLike | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private proactiveRefreshTimer: ReturnType<typeof setTimeout> | null = null
  private idleWatchdog: ReturnType<typeof setTimeout> | null = null
  private readonly listeners = new Set<MobileRealtimeHeadListener>()
  private readonly statusListeners = new Set<MobileRealtimeStatusListener>()
  private readonly createXhr: () => MobileSseXhrLike | null

  constructor(createXhr?: () => MobileSseXhrLike | null) {
    this.createXhr =
      createXhr ??
      (() => {
        const Ctor = (globalThis as { XMLHttpRequest?: new () => MobileSseXhrLike }).XMLHttpRequest
        return typeof Ctor === 'function' ? new Ctor() : null
      })
  }

  getConnectionStatus(): BaiShouCloudRealtimeConnectionStatus {
    return this.connectionStatus
  }

  recordObservedRemoteHead(headRevision: number): void {
    if (typeof headRevision !== 'number' || !Number.isFinite(headRevision) || headRevision <= 0) {
      return
    }
    const normalized = Math.trunc(headRevision)
    if (
      this.latestObservedRemoteHeadRevision === null ||
      normalized > this.latestObservedRemoteHeadRevision
    ) {
      this.latestObservedRemoteHeadRevision = normalized
    }
  }

  getLatestObservedRemoteHeadRevision(): number | null {
    return this.latestObservedRemoteHeadRevision
  }

  getPendingRemoteHeadRevision(localKnownHeadRevision: number | null | undefined): number | null {
    return resolvePendingRemoteHeadRevision(
      this.latestObservedRemoteHeadRevision,
      localKnownHeadRevision
    )
  }

  resetObservedRemoteHeadForTesting(): void {
    this.latestObservedRemoteHeadRevision = null
  }

  subscribe(listener: MobileRealtimeHeadListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  subscribeStatus(listener: MobileRealtimeStatusListener): () => void {
    this.statusListeners.add(listener)
    return () => {
      this.statusListeners.delete(listener)
    }
  }

  private setConnectionStatus(next: BaiShouCloudRealtimeConnectionStatus): void {
    if (this.connectionStatus === next) return
    this.connectionStatus = next
    for (const listener of this.statusListeners) {
      try {
        listener(next)
      } catch {
        // ignore listener error
      }
    }
  }

  private readCachedEndpointKey(): string {
    const cur = mobileBaiShouCloudSessionStore.peekCached()
    const baseUrl = normalizeBaiShouCloudApiBaseUrl(this.apiBaseUrlOverride || cur.apiBaseUrl)
    return `${baseUrl}::${(cur.accessToken || '').trim()}`
  }

  setForegroundActive(
    active: boolean,
    apiBaseUrl?: string,
    options?: { forceRetry?: boolean }
  ): void {
    if (!active) {
      this.apiBaseUrlOverride = apiBaseUrl
      this.stop()
      return
    }
    const wasDesiredActive = this.desiredActive
    this.apiBaseUrlOverride = apiBaseUrl
    this.desiredActive = true

    if (options?.forceRetry) {
      this.retryConnection()
      return
    }

    const nextEndpointKey = this.readCachedEndpointKey()
    if (
      Boolean(this.activeEndpointKey) &&
      Boolean(nextEndpointKey) &&
      nextEndpointKey !== this.activeEndpointKey
    ) {
      this.latestObservedRemoteHeadRevision = null
      this.retryConnection()
      return
    }

    if (!this.running && (!wasDesiredActive || this.connectionStatus !== 'disconnected')) {
      this.failedAttempts = 0
      void this.startLoop()
    }
  }

  retryConnection(): void {
    if (!this.desiredActive) return
    this.stopConnectionOnly()
    this.failedAttempts = 0
    void this.startLoop()
  }

  notifyServerReachable(): void {
    if (!this.desiredActive) {
      if (this.connectionStatus === 'disconnected') {
        this.failedAttempts = 0
        this.setConnectionStatus('idle')
      }
      return
    }
    if (
      !this.running &&
      (this.connectionStatus === 'disconnected' || this.connectionStatus === 'idle')
    ) {
      this.retryConnection()
    }
  }

  stop(): void {
    this.desiredActive = false
    this.stopConnectionOnly()
    this.failedAttempts = 0
    this.activeEndpointKey = ''
    this.latestObservedRemoteHeadRevision = null
    this.setConnectionStatus('idle')
  }

  private clearProactiveRefreshTimer(): void {
    if (this.proactiveRefreshTimer) {
      clearTimeout(this.proactiveRefreshTimer)
      this.proactiveRefreshTimer = null
    }
  }

  private stopConnectionOnly(): void {
    this.generation += 1
    this.running = false
    this.clearProactiveRefreshTimer()
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    if (this.idleWatchdog) {
      clearTimeout(this.idleWatchdog)
      this.idleWatchdog = null
    }
    if (this.activeXhr) {
      const xhr = this.activeXhr
      this.activeXhr = null
      disposeSseXhr(xhr)
    }
  }

  private emit(msg: BaiShouCloudSseMessage): void {
    this.recordObservedRemoteHead(msg.payload.headRevision)
    if (msg.type === 'connected') {
      const nextStatus = asMobileCloudSubscriptionStatus(msg.payload.subscriptionStatus)
      if (nextStatus) {
        void mobileBaiShouCloudSessionStore.setSubscriptionStatus(nextStatus).catch(() => {})
      }
    }
    const payload: MobileRealtimeHeadEvent =
      msg.type === 'connected'
        ? {
            type: 'connected',
            headRevision: msg.payload.headRevision,
            subscriptionStatus: msg.payload.subscriptionStatus
          }
        : {
            type: 'head',
            headRevision: msg.payload.headRevision,
            sourceDeviceId: msg.payload.sourceDeviceId
          }

    for (const listener of this.listeners) {
      try {
        listener(payload)
      } catch {
        // ignore listener error
      }
    }
  }

  private scheduleDelayedConnect(runGen: number, delayMs: number): void {
    if (!this.desiredActive || runGen !== this.generation) return
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      if (!this.desiredActive || runGen !== this.generation) return
      void this.connectOnce(runGen)
    }, delayMs)
  }

  private handleAttemptFailure(runGen: number): void {
    if (!this.desiredActive || runGen !== this.generation) return
    const outcome = evaluateSseConnectFailure({
      previousFailedAttempts: this.failedAttempts,
      previousStatus: this.connectionStatus
    })
    this.failedAttempts = outcome.failedAttempts
    this.setConnectionStatus(outcome.nextStatus)

    if (!outcome.shouldRetry) {
      this.running = false
      logger.debug('[MobileBaiShouCloudRealtime] SSE connection failed after max attempts', {
        attempts: outcome.failedAttempts,
        maxAttempts: SSE_MAX_CONNECT_ATTEMPTS
      })
      return
    }
    this.scheduleDelayedConnect(runGen, outcome.delayMs)
  }

  private async startLoop(): Promise<void> {
    const loopGen = ++this.generation
    this.running = true
    if (!this.desiredActive) {
      this.running = false
      return
    }
    await mobileBaiShouCloudSessionStore.ensureLoaded()
    if (!this.desiredActive || loopGen !== this.generation) return

    const session = mobileBaiShouCloudSessionStore.peekCached()
    const subStatus = mobileBaiShouCloudSessionStore.getSubscriptionStatus()
    const subOk = subStatus === null || subStatus === 'active' || subStatus === 'expired_readonly'
    if (
      !session.accessToken ||
      session.dekHex.length !== 64 ||
      mobileBaiShouCloudSessionStore.hasUserExplicitlyDisabledSync() ||
      !subOk
    ) {
      this.running = false
      this.setConnectionStatus('idle')
      return
    }

    this.activeEndpointKey = this.readCachedEndpointKey()
    if (this.connectionStatus !== 'disconnected') this.setConnectionStatus('connecting')
    await this.connectOnce(loopGen)
  }

  private async connectOnce(runGen: number, allowRefresh = true): Promise<void> {
    if (!this.desiredActive || runGen !== this.generation) return
    const xhr = this.createXhr()
    if (!xhr) {
      this.running = false
      this.setConnectionStatus('idle')
      return
    }

    await mobileBaiShouCloudSessionStore.ensureLoaded()
    if (!this.desiredActive || runGen !== this.generation) return

    const cur = mobileBaiShouCloudSessionStore.peekCached()
    const baseUrl = normalizeBaiShouCloudApiBaseUrl(this.apiBaseUrlOverride || cur.apiBaseUrl)
    if (!baseUrl || !cur.accessToken || cur.dekHex.length !== 64) {
      this.running = false
      this.setConnectionStatus('idle')
      return
    }

    let token = cur.accessToken.trim()
    if (allowRefresh) {
      try {
        token = (await mobileBaiShouCloudSessionStore.ensureFreshAccessToken(baseUrl)).trim()
      } catch (prepErr) {
        if (!this.desiredActive || runGen !== this.generation) return
        if (
          prepErr instanceof BaiShouCloudApiError &&
          shouldRevokeBaiShouCloudAuth(prepErr.status, prepErr.code)
        ) {
          this.running = false
          this.setConnectionStatus('idle')
          return
        }
        this.handleAttemptFailure(runGen)
        return
      }
      if (!this.desiredActive || runGen !== this.generation) return
      if (!token) {
        this.running = false
        this.setConnectionStatus('idle')
        return
      }
      this.activeEndpointKey = this.readCachedEndpointKey()
    }

    let openedOk = false
    const clearWatchdog = (): void => {
      if (this.idleWatchdog) {
        clearTimeout(this.idleWatchdog)
        this.idleWatchdog = null
      }
    }

    this.activeXhr = xhr
    attachMobileSseXhrStream({
      xhr,
      baseUrl,
      token,
      allowRefresh,
      deviceMeta: mobileBaiShouCloudSessionStore.getDeviceMetadata(),
      isStillCurrent: () => this.desiredActive && runGen === this.generation,
      armWatchdog: () => {
        clearWatchdog()
        this.idleWatchdog = setTimeout(() => {
          if (this.activeXhr === xhr) {
            try {
              xhr.abort()
            } catch {
              // ignore
            }
          }
        }, STREAM_IDLE_WATCHDOG_MS)
      },
      onOpened: () => {
        openedOk = true
        this.failedAttempts = 0
        this.setConnectionStatus('connected')
      },
      onMessage: (msg) => this.emit(msg),
      onProactiveTimerCreated: (timer) => {
        this.clearProactiveRefreshTimer()
        this.proactiveRefreshTimer = timer
      },
      onEndpointUpdated: () => {
        this.activeEndpointKey = this.readCachedEndpointKey()
      },
      onFinish: (outcome, refreshFailureFallback) => {
        clearWatchdog()
        this.clearProactiveRefreshTimer()
        if (this.activeXhr === xhr) this.activeXhr = null
        if (!this.desiredActive || runGen !== this.generation) return

        if (outcome === 'stop' || outcome === 'stop-legacy') {
          this.running = false
          this.failedAttempts = 0
          this.setConnectionStatus(outcome === 'stop-legacy' ? 'connected' : 'idle')
          return
        }
        if (outcome === 'rotate') {
          disposeSseXhr(xhr)
          this.failedAttempts = 0
          void this.connectOnce(runGen, true)
          return
        }
        if (outcome === 'refresh' && allowRefresh) {
          void mobileBaiShouCloudSessionStore
            .refreshAccessTokenViaServer(baseUrl, token)
            .then((newToken) => {
              if (!this.desiredActive || runGen !== this.generation) return
              if (newToken) {
                this.activeEndpointKey = this.readCachedEndpointKey()
                void this.connectOnce(runGen, false)
              } else {
                const fb = refreshFailureFallback ?? {
                  code: 'AUTH_UNAUTHORIZED',
                  message: 'AUTH_REVOKED'
                }
                revokeMobileRealtimeAuthSession(fb.code, fb.message)
                this.running = false
                this.setConnectionStatus('idle')
              }
            })
            .catch((refreshErr: unknown) => {
              if (!this.desiredActive || runGen !== this.generation) return
              if (
                refreshErr instanceof BaiShouCloudApiError &&
                shouldRevokeBaiShouCloudAuth(refreshErr.status, refreshErr.code)
              ) {
                revokeMobileRealtimeAuthSession(refreshErr.code, refreshErr.message)
                this.running = false
                this.setConnectionStatus('idle')
                return
              }
              this.handleAttemptFailure(runGen)
            })
          return
        }
        if (openedOk) {
          this.scheduleDelayedConnect(runGen, computeSseReconnectDelayMs())
          return
        }
        this.handleAttemptFailure(runGen)
      }
    })
  }
}

export const mobileBaiShouCloudRealtimeClient = new MobileBaiShouCloudRealtimeClient()
