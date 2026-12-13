import type { IFileSystem } from '@baishou/core-mobile'
import {
  BaiShouCloudApiError,
  canRetryBaiShouCloudTokenRefresh,
  computeProactiveRefreshDelayMs,
  createBaiShouCloudSseParser,
  isBaiShouCloudTerminalAuthCode,
  shouldRevokeBaiShouCloudAuth,
  shouldRotateSseXhrBuffer,
  shouldTriggerPullForRemoteHead,
  SYNC_REMOTE_SNAPSHOT_FILENAME,
  type BaiShouCloudSseMessage,
  type BaiShouCloudSubscriptionStatus
} from '@baishou/shared'
import { mobileBaiShouCloudSessionStore } from './mobile-baishou-cloud-session.store'
import { emitMobileCloudAuthRevoked } from './mobile-baishou-cloud-session.events'

const MIN_MOBILE_SSE_PROACTIVE_RETRY_FLOOR_MS = 30_000

export interface MobileSseXhrLike {
  readyState: number
  status: number
  responseText: string
  onprogress: (() => void) | null
  onreadystatechange: (() => void) | null
  onerror: (() => void) | null
  onload: (() => void) | null
  open: (method: string, url: string, async?: boolean) => void
  setRequestHeader: (name: string, value: string) => void
  send: () => void
  abort: () => void
}

export function disposeSseXhr(xhr: MobileSseXhrLike): void {
  xhr.onprogress = null
  xhr.onreadystatechange = null
  xhr.onerror = null
  xhr.onload = null
  try {
    xhr.abort()
  } catch {
    // ignore
  }
}

export function openMobileSseXhrRequest(
  xhr: MobileSseXhrLike,
  params: {
    baseUrl: string
    token: string
    deviceId: string
    platform: string
    appVersion: string
  }
): void {
  xhr.open('GET', `${params.baseUrl}/v1/sync/events`, true)
  xhr.setRequestHeader('Authorization', `Bearer ${params.token}`)
  xhr.setRequestHeader('Accept', 'text/event-stream')
  xhr.setRequestHeader('Cache-Control', 'no-cache')
  xhr.setRequestHeader('X-Device-Id', params.deviceId)
  xhr.setRequestHeader('X-Client-Platform', params.platform)
  xhr.setRequestHeader('X-Client-Version', params.appVersion)
}

export function resolveMobileSseProactiveRefreshTimerMs(
  accessToken: string,
  persistedExpiresAtMs?: number | null
): number | null {
  const rawDelay = computeProactiveRefreshDelayMs(accessToken, persistedExpiresAtMs)
  if (rawDelay === null) return null
  return rawDelay > 0 ? rawDelay : MIN_MOBILE_SSE_PROACTIVE_RETRY_FLOOR_MS
}

export function evaluateMobileSseUnauthorized(
  responseText: string,
  allowRefresh: boolean
): {
  action: 'revoke' | 'refresh' | 'retry'
  code: string
  message: string
} {
  let code = ''
  let message = 'AUTH_REVOKED'
  try {
    const parsed = JSON.parse(responseText || '{}') as {
      error?: { code?: string; message?: string }
    }
    code = parsed?.error?.code ?? ''
    message = parsed?.error?.message || code || 'AUTH_REVOKED'
  } catch {
    // ignore non-json 401 body
  }

  if (isBaiShouCloudTerminalAuthCode(code)) {
    return { action: 'revoke', code, message }
  }
  if (allowRefresh && canRetryBaiShouCloudTokenRefresh(401, code)) {
    return { action: 'refresh', code: code || 'AUTH_UNAUTHORIZED', message }
  }
  if (!allowRefresh && shouldRevokeBaiShouCloudAuth(401, code)) {
    return { action: 'revoke', code, message }
  }
  return { action: 'retry', code, message }
}

export function revokeMobileRealtimeAuthSession(code: string, message: string): void {
  const normalizedCode = code || 'AUTH_UNAUTHORIZED'
  const normalizedMsg = message || normalizedCode || 'AUTH_REVOKED'
  const isDeviceRevoked = normalizedCode.trim().toUpperCase() === 'DEVICE_REVOKED'
  void mobileBaiShouCloudSessionStore.clearAuth({ purgeBoundDek: isDeviceRevoked }).then(() => {
    emitMobileCloudAuthRevoked({ code: normalizedCode, message: normalizedMsg })
  })
}

export interface MobileSyncRootPathProvider {
  getRootDirectory(): Promise<string>
}

export interface MobileRemoteHeadCheckResult {
  headRevision: number
  localHeadRevision: number | null
  hasRemoteChanges: boolean
  subscriptionStatus: BaiShouCloudSubscriptionStatus
}

const VALID_SUBSCRIPTION_STATUSES = new Set<BaiShouCloudSubscriptionStatus>([
  'inactive',
  'active',
  'expired_readonly',
  'expired_frozen',
  'expired_purged'
])

export function asMobileCloudSubscriptionStatus(
  raw: string | undefined
): BaiShouCloudSubscriptionStatus | null {
  if (!raw) return null
  return VALID_SUBSCRIPTION_STATUSES.has(raw as BaiShouCloudSubscriptionStatus)
    ? (raw as BaiShouCloudSubscriptionStatus)
    : null
}

function joinPosixPath(base: string, child: string): string {
  return `${base.replace(/\/+$/, '')}/${child.replace(/^\/+/, '')}`
}

export async function readMobileLocalKnownHeadRevision(params: {
  pathService: MobileSyncRootPathProvider
  fileSystem: IFileSystem
}): Promise<number | null> {
  try {
    const syncRoot = await params.pathService.getRootDirectory()
    const snapshotPath = joinPosixPath(
      joinPosixPath(syncRoot, '.baishou'),
      SYNC_REMOTE_SNAPSHOT_FILENAME
    )
    if (!(await params.fileSystem.exists(snapshotPath))) return null
    const raw = await params.fileSystem.readFile(snapshotPath)
    const parsed = JSON.parse(raw) as { headRevision?: unknown }
    return typeof parsed?.headRevision === 'number' && Number.isFinite(parsed.headRevision)
      ? Math.trunc(parsed.headRevision)
      : null
  } catch {
    return null
  }
}

export async function runMobileOfficialCloudRemoteHeadCheck(params: {
  pathService: MobileSyncRootPathProvider
  fileSystem: IFileSystem
  apiBaseUrl?: string
  onObservedRemoteHead?: (headRevision: number) => void
  onServerReachable?: () => void
}): Promise<MobileRemoteHeadCheckResult> {
  await mobileBaiShouCloudSessionStore.ensureLoaded()
  const apiClient = mobileBaiShouCloudSessionStore.createApiClient(params.apiBaseUrl)
  const [head, localHeadRevision] = await Promise.all([
    apiClient.getSyncHead(),
    readMobileLocalKnownHeadRevision(params)
  ])
  const parsedStatus = asMobileCloudSubscriptionStatus(head.subscriptionStatus)
  if (parsedStatus) {
    await mobileBaiShouCloudSessionStore.setSubscriptionStatus(parsedStatus)
  }
  params.onObservedRemoteHead?.(head.headRevision)
  params.onServerReachable?.()
  return {
    headRevision: head.headRevision,
    localHeadRevision,
    hasRemoteChanges: shouldTriggerPullForRemoteHead(head.headRevision, localHeadRevision),
    subscriptionStatus:
      parsedStatus ?? mobileBaiShouCloudSessionStore.getSubscriptionStatus() ?? 'inactive'
  }
}

export function attachMobileSseXhrStream(params: {
  xhr: MobileSseXhrLike
  baseUrl: string
  token: string
  allowRefresh: boolean
  deviceMeta: { deviceId: string; platform: string; appVersion: string }
  isStillCurrent: () => boolean
  armWatchdog: () => void
  onOpened: () => void
  onMessage: (msg: BaiShouCloudSseMessage) => void
  onProactiveTimerCreated: (timer: ReturnType<typeof setTimeout> | null) => void
  onEndpointUpdated: () => void
  onFinish: (
    outcome: 'retry' | 'stop' | 'stop-legacy' | 'refresh' | 'rotate',
    refreshFailureFallback?: { code: string; message: string }
  ) => void
}): void {
  const { xhr } = params
  const parser = createBaiShouCloudSseParser(params.onMessage)
  let readOffset = 0
  let connectedAtMs = Date.now()
  let settled = false
  let proactiveArmed = false

  const settleOnce = (
    outcome: 'retry' | 'stop' | 'stop-legacy' | 'refresh' | 'rotate',
    fallback?: { code: string; message: string }
  ): void => {
    if (settled) return
    settled = true
    params.onFinish(outcome, fallback)
  }

  const armProactiveRotationIfNeeded = (): void => {
    if (proactiveArmed || settled) return
    proactiveArmed = true
    const scheduleNext = (): void => {
      params.onProactiveTimerCreated(null)
      const delayMs = resolveMobileSseProactiveRefreshTimerMs(
        params.token,
        mobileBaiShouCloudSessionStore.peekCached().accessTokenExpiresAt
      )
      if (delayMs === null) return
      const timer = setTimeout(() => {
        params.onProactiveTimerCreated(null)
        if (settled || !params.isStillCurrent()) return
        void mobileBaiShouCloudSessionStore
          .ensureFreshAccessToken(params.baseUrl)
          .then((nextToken) => {
            if (settled || !params.isStillCurrent()) return
            if (nextToken && nextToken !== params.token) {
              params.onEndpointUpdated()
              settleOnce('rotate')
            } else if (nextToken === params.token) {
              scheduleNext()
            }
          })
          .catch((err: unknown) => {
            if (settled || !params.isStillCurrent()) return
            if (
              err instanceof BaiShouCloudApiError &&
              shouldRevokeBaiShouCloudAuth(err.status, err.code)
            ) {
              settleOnce('stop')
            }
          })
      }, delayMs)
      params.onProactiveTimerCreated(timer)
    }
    scheduleNext()
  }

  const drainIncrementalText = (): void => {
    const fullText = typeof xhr.responseText === 'string' ? xhr.responseText : ''
    if (fullText.length > readOffset) {
      const delta = fullText.slice(readOffset)
      readOffset = fullText.length
      parser.feed(delta)
    }
    if (
      !settled &&
      shouldRotateSseXhrBuffer({
        bytesRead: readOffset,
        connectedDurationMs: Date.now() - connectedAtMs
      })
    ) {
      settleOnce('rotate')
    }
  }

  openMobileSseXhrRequest(xhr, {
    baseUrl: params.baseUrl,
    token: params.token,
    deviceId: params.deviceMeta.deviceId,
    platform: params.deviceMeta.platform,
    appVersion: params.deviceMeta.appVersion
  })

  xhr.onprogress = () => {
    if (settled || !params.isStillCurrent()) return
    params.armWatchdog()
    if (xhr.status >= 200 && xhr.status < 300) {
      params.onOpened()
      armProactiveRotationIfNeeded()
      drainIncrementalText()
    }
  }

  xhr.onreadystatechange = () => {
    if (settled || !params.isStillCurrent()) return
    if (xhr.readyState === 2) {
      if (xhr.status >= 200 && xhr.status < 300) {
        connectedAtMs = Date.now()
        params.onOpened()
        params.armWatchdog()
        armProactiveRotationIfNeeded()
      }
      return
    }
    if (xhr.readyState !== 4) return

    if (xhr.status === 401) {
      const decision = evaluateMobileSseUnauthorized(xhr.responseText || '', params.allowRefresh)
      if (decision.action === 'revoke') {
        revokeMobileRealtimeAuthSession(decision.code, decision.message)
        settleOnce('stop')
        return
      }
      if (decision.action === 'refresh') {
        settleOnce('refresh', { code: decision.code, message: decision.message })
        return
      }
      settleOnce('retry')
      return
    }

    if (xhr.status === 403 || xhr.status === 404) {
      settleOnce(xhr.status === 404 ? 'stop-legacy' : 'stop')
      return
    }

    if (xhr.status >= 200 && xhr.status < 300) {
      params.onOpened()
      drainIncrementalText()
    }
    settleOnce('retry')
  }

  xhr.onerror = () => {
    if (settled || !params.isStillCurrent()) return
    settleOnce('retry')
  }

  params.armWatchdog()
  xhr.send()
}
