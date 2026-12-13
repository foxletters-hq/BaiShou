import { BrowserWindow } from 'electron'
import {
  BaiShouCloudApiError,
  computeSseReconnectDelayMs,
  createBaiShouCloudSseParser,
  evaluateSseConnectFailure,
  logger,
  normalizeBaiShouCloudApiBaseUrl,
  resolvePendingRemoteHeadRevision,
  shouldRevokeBaiShouCloudAuth,
  shouldTriggerPullForRemoteHead,
  SSE_MAX_CONNECT_ATTEMPTS,
  type BaiShouCloudRealtimeConnectionStatus,
  type BaiShouCloudSubscriptionStatus
} from '@baishou/shared'
import { baishouCloudSessionStore } from './baishou-cloud-session.store'
import {
  asDesktopSubscriptionStatus,
  broadcastDesktopSseMessage,
  handleDesktopSseUnauthorizedResponse,
  readDesktopLocalKnownHeadRevision,
  resolveSseProactiveRefreshTimerMs,
  type DesktopRealtimeHeadEvent
} from './baishou-cloud-realtime.helper'

export { readDesktopLocalKnownHeadRevision, type DesktopRealtimeHeadEvent }

export interface DesktopRealtimeStatusEvent {
  status: BaiShouCloudRealtimeConnectionStatus
  failedAttempts: number
}

export interface DesktopRemoteHeadCheckResult {
  headRevision: number
  localHeadRevision: number | null
  hasRemoteChanges: boolean
  subscriptionStatus: BaiShouCloudSubscriptionStatus
}

const BACKGROUND_DISCONNECT_GRACE_MS = 10_000
const STREAM_IDLE_WATCHDOG_MS = 75_000

export async function checkDesktopOfficialCloudRemoteHead(): Promise<DesktopRemoteHeadCheckResult> {
  const client = baishouCloudSessionStore.createIncrementalSyncClient()
  const [head, localHeadRevision] = await Promise.all([
    client.getSyncHead(),
    readDesktopLocalKnownHeadRevision()
  ])
  const parsedStatus = asDesktopSubscriptionStatus(head.subscriptionStatus)
  if (parsedStatus) baishouCloudSessionStore.setSubscriptionStatus(parsedStatus)
  baishouCloudRealtimeService.recordObservedRemoteHead(head.headRevision)
  baishouCloudRealtimeService.notifyServerReachable()
  return {
    headRevision: head.headRevision,
    localHeadRevision,
    hasRemoteChanges: shouldTriggerPullForRemoteHead(head.headRevision, localHeadRevision),
    subscriptionStatus:
      parsedStatus ?? baishouCloudSessionStore.getSubscriptionStatus() ?? 'inactive'
  }
}

export class DesktopBaiShouCloudRealtimeService {
  private desiredActive = false
  private running = false
  private generation = 0
  private failedAttempts = 0
  private activeEndpointKey = ''
  private connectionStatus: BaiShouCloudRealtimeConnectionStatus = 'idle'
  private latestObservedRemoteHeadRevision: number | null = null
  private broadcastChain: Promise<void> = Promise.resolve()
  private abortController: AbortController | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private proactiveRefreshTimer: ReturnType<typeof setTimeout> | null = null
  private backgroundGraceTimer: ReturnType<typeof setTimeout> | null = null
  private fetchImpl: typeof fetch

  constructor(fetchImpl?: typeof fetch) {
    this.fetchImpl = fetchImpl ?? ((input, init) => globalThis.fetch(input, init))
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

  private readCurrentEndpointKey(): string {
    const rawData = baishouCloudSessionStore.getData()
    const baseUrl = normalizeBaiShouCloudApiBaseUrl(rawData.apiBaseUrl)
    return `${baseUrl}::${(rawData.accessToken || '').trim()}`
  }

  private setConnectionStatus(next: BaiShouCloudRealtimeConnectionStatus): void {
    if (this.connectionStatus === next) return
    this.connectionStatus = next
    const payload: DesktopRealtimeStatusEvent = {
      status: next,
      failedAttempts: this.failedAttempts
    }
    try {
      for (const win of BrowserWindow.getAllWindows?.() ?? []) {
        if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
          win.webContents.send('baishouCloud:realtime-status', payload)
        }
      }
    } catch {
      // ignore in headless tests
    }
  }

  setForegroundActive(active: boolean, options?: { forceRetry?: boolean }): void {
    if (active) {
      if (this.backgroundGraceTimer) {
        clearTimeout(this.backgroundGraceTimer)
        this.backgroundGraceTimer = null
      }
      const wasDesiredActive = this.desiredActive
      this.desiredActive = true

      if (options?.forceRetry) {
        this.refreshConnection()
        return
      }

      const currentEndpointKey = this.readCurrentEndpointKey()
      if (Boolean(currentEndpointKey) && currentEndpointKey !== this.activeEndpointKey) {
        this.latestObservedRemoteHeadRevision = null
        this.refreshConnection()
        return
      }

      if (!this.running && (!wasDesiredActive || this.connectionStatus !== 'disconnected')) {
        this.failedAttempts = 0
        this.startLoop()
      }
      return
    }

    if (!this.desiredActive && !this.running) return
    if (this.backgroundGraceTimer) return
    this.backgroundGraceTimer = setTimeout(() => {
      this.backgroundGraceTimer = null
      this.desiredActive = false
      this.stopConnectionOnly()
      this.failedAttempts = 0
      this.setConnectionStatus('idle')
    }, BACKGROUND_DISCONNECT_GRACE_MS)
  }

  refreshConnection(): void {
    if (!this.desiredActive) return
    this.stopConnectionOnly()
    this.failedAttempts = 0
    this.startLoop()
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
      this.refreshConnection()
    }
  }

  stop(): void {
    this.desiredActive = false
    if (this.backgroundGraceTimer) {
      clearTimeout(this.backgroundGraceTimer)
      this.backgroundGraceTimer = null
    }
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
    if (this.abortController) {
      try {
        this.abortController.abort()
      } catch {
        // ignore
      }
      this.abortController = null
    }
  }

  private startLoop(): void {
    if (!this.desiredActive) return
    const session = baishouCloudSessionStore.getSessionState()
    const rawData = baishouCloudSessionStore.getData()
    const subOk =
      session.subscriptionStatus === 'active' || session.subscriptionStatus === 'expired_readonly'
    if (
      !session.loggedIn ||
      !session.unlocked ||
      !rawData.accessToken ||
      session.userExplicitlyDisabledSync ||
      (session.subscriptionStatus !== null && !subOk)
    ) {
      this.running = false
      this.setConnectionStatus('idle')
      return
    }

    this.activeEndpointKey = this.readCurrentEndpointKey()
    this.running = true
    if (this.connectionStatus !== 'disconnected') this.setConnectionStatus('connecting')
    void this.connectOnce(++this.generation)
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
      logger.debug('[BaiShouCloudRealtime] SSE connection failed after max attempts', {
        attempts: outcome.failedAttempts,
        maxAttempts: SSE_MAX_CONNECT_ATTEMPTS
      })
      return
    }
    this.scheduleDelayedConnect(runGen, outcome.delayMs)
  }

  private armProactiveTokenRotation(params: {
    runGen: number
    baseUrl: string
    activeToken: string
    onRotate: () => void
  }): void {
    this.clearProactiveRefreshTimer()
    const delayMs = resolveSseProactiveRefreshTimerMs(
      params.activeToken,
      baishouCloudSessionStore.getData().accessTokenExpiresAt
    )
    if (delayMs === null) return

    this.proactiveRefreshTimer = setTimeout(() => {
      this.proactiveRefreshTimer = null
      if (!this.desiredActive || params.runGen !== this.generation) return
      void baishouCloudSessionStore
        .ensureFreshAccessToken(params.baseUrl, this.fetchImpl)
        .then((nextToken) => {
          if (!this.desiredActive || params.runGen !== this.generation) return
          if (nextToken && nextToken !== params.activeToken) {
            this.activeEndpointKey = this.readCurrentEndpointKey()
            params.onRotate()
          } else if (nextToken === params.activeToken) {
            this.armProactiveTokenRotation(params)
          }
        })
        .catch((err: unknown) => {
          if (!this.desiredActive || params.runGen !== this.generation) return
          if (
            err instanceof BaiShouCloudApiError &&
            shouldRevokeBaiShouCloudAuth(err.status, err.code)
          ) {
            this.running = false
            this.setConnectionStatus('idle')
          }
        })
    }, delayMs)
  }

  private async connectOnce(runGen: number, allowRefresh = true): Promise<void> {
    if (!this.desiredActive || runGen !== this.generation) return
    const rawData = baishouCloudSessionStore.getData()
    const baseUrl = normalizeBaiShouCloudApiBaseUrl(rawData.apiBaseUrl)
    if (!baseUrl || !rawData.accessToken || baishouCloudSessionStore.getDekHex().length !== 64) {
      this.running = false
      return
    }

    let token = rawData.accessToken.trim()
    if (allowRefresh) {
      try {
        token = (
          await baishouCloudSessionStore.ensureFreshAccessToken(baseUrl, this.fetchImpl)
        ).trim()
      } catch (prepErr) {
        if (runGen !== this.generation || !this.desiredActive) return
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
      this.activeEndpointKey = this.readCurrentEndpointKey()
    }

    const deviceMeta = baishouCloudSessionStore.getDeviceMetadata()
    const controller = new AbortController()
    this.abortController = controller
    let idleWatchdog: ReturnType<typeof setTimeout> | null = null
    let openedOk = false
    let proactiveRotated = false
    const armIdleWatchdog = (): void => {
      if (idleWatchdog) clearTimeout(idleWatchdog)
      idleWatchdog = setTimeout(() => {
        try {
          controller.abort()
        } catch {
          // ignore
        }
      }, STREAM_IDLE_WATCHDOG_MS)
    }

    try {
      armIdleWatchdog()
      const response = await this.fetchImpl(`${baseUrl}/v1/sync/events`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'text/event-stream',
          'Cache-Control': 'no-cache',
          'X-Device-Id': deviceMeta.deviceId,
          'X-Client-Platform': deviceMeta.platform,
          'X-Client-Version': deviceMeta.appVersion
        },
        signal: controller.signal
      })

      if (runGen !== this.generation || !this.desiredActive) return

      if (response.status === 401) {
        const outcome = await handleDesktopSseUnauthorizedResponse({
          response,
          allowRefresh,
          baseUrl,
          token,
          fetchImpl: this.fetchImpl,
          isStillCurrent: () => runGen === this.generation && this.desiredActive
        })
        if (outcome === 'reconnected') {
          this.activeEndpointKey = this.readCurrentEndpointKey()
          await this.connectOnce(runGen, false)
          return
        }
        if (outcome === 'revoked') {
          this.running = false
          this.setConnectionStatus('idle')
          return
        }
        this.handleAttemptFailure(runGen)
        return
      }

      if (response.status === 403 || response.status === 404) {
        this.running = false
        this.failedAttempts = 0
        this.setConnectionStatus(response.status === 404 ? 'connected' : 'idle')
        return
      }

      if (!response.ok || !response.body) {
        this.handleAttemptFailure(runGen)
        return
      }

      openedOk = true
      this.failedAttempts = 0
      this.setConnectionStatus('connected')
      this.armProactiveTokenRotation({
        runGen,
        baseUrl,
        activeToken: token,
        onRotate: () => {
          proactiveRotated = true
          try {
            controller.abort()
          } catch {
            // ignore
          }
        }
      })

      const parser = createBaiShouCloudSseParser((msg) => {
        if (runGen !== this.generation || !this.desiredActive) return
        this.recordObservedRemoteHead(msg.payload.headRevision)
        this.broadcastChain = this.broadcastChain
          .then(() =>
            broadcastDesktopSseMessage({
              msg,
              isStillCurrent: () => runGen === this.generation && this.desiredActive
            })
          )
          .catch(() => {})
      })
      const reader = response.body.getReader()
      const decoder = new TextDecoder()

      while (runGen === this.generation && this.desiredActive) {
        armIdleWatchdog()
        const { value, done } = await reader.read()
        if (done) break
        if (value) parser.feed(decoder.decode(value, { stream: true }))
      }
      if (runGen === this.generation && this.desiredActive) {
        if (proactiveRotated) void this.connectOnce(runGen, true)
        else this.scheduleDelayedConnect(runGen, computeSseReconnectDelayMs())
      }
    } catch {
      if (runGen !== this.generation || !this.desiredActive) return
      if (proactiveRotated) {
        void this.connectOnce(runGen, true)
        return
      }
      if (openedOk) {
        this.scheduleDelayedConnect(runGen, computeSseReconnectDelayMs())
        return
      }
      this.handleAttemptFailure(runGen)
    } finally {
      this.clearProactiveRefreshTimer()
      if (idleWatchdog) clearTimeout(idleWatchdog)
      if (this.abortController === controller) this.abortController = null
    }
  }
}

export const baishouCloudRealtimeService = new DesktopBaiShouCloudRealtimeService()
