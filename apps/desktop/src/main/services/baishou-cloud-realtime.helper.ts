import * as fs from 'fs'
import * as path from 'path'
import { BrowserWindow } from 'electron'
import {
  BaiShouCloudApiError,
  canRetryBaiShouCloudTokenRefresh,
  computeProactiveRefreshDelayMs,
  isBaiShouCloudTerminalAuthCode,
  shouldRevokeBaiShouCloudAuth,
  shouldTriggerPullForRemoteHead,
  SYNC_REMOTE_SNAPSHOT_FILENAME,
  type BaiShouCloudSseMessage,
  type BaiShouCloudSubscriptionStatus
} from '@baishou/shared'
import { baishouCloudSessionStore } from './baishou-cloud-session.store'
import { pathService } from '../ipc/vault.ipc'

export interface DesktopRealtimeHeadEvent {
  type: 'connected' | 'head'
  headRevision: number
  sourceDeviceId?: string
  subscriptionStatus?: string
  hasRemoteChanges: boolean
}

const MIN_SSE_PROACTIVE_RETRY_FLOOR_MS = 30_000

const VALID_SUBSCRIPTION_STATUSES = new Set<BaiShouCloudSubscriptionStatus>([
  'inactive',
  'active',
  'expired_readonly',
  'expired_frozen',
  'expired_purged'
])

export function asDesktopSubscriptionStatus(
  raw: string | undefined
): BaiShouCloudSubscriptionStatus | null {
  if (!raw) return null
  return VALID_SUBSCRIPTION_STATUSES.has(raw as BaiShouCloudSubscriptionStatus)
    ? (raw as BaiShouCloudSubscriptionStatus)
    : null
}

export async function readDesktopLocalKnownHeadRevision(): Promise<number | null> {
  try {
    const syncRoot = await pathService.getRootDirectory()
    const snapshotPath = path.join(syncRoot, '.baishou', SYNC_REMOTE_SNAPSHOT_FILENAME)
    if (!fs.existsSync(snapshotPath)) return null
    const raw = await fs.promises.readFile(snapshotPath, 'utf8')
    const parsed = JSON.parse(raw) as { headRevision?: unknown }
    return typeof parsed?.headRevision === 'number' && Number.isFinite(parsed.headRevision)
      ? Math.trunc(parsed.headRevision)
      : null
  } catch {
    return null
  }
}

export async function broadcastDesktopSseMessage(params: {
  msg: BaiShouCloudSseMessage
  isStillCurrent: () => boolean
}): Promise<void> {
  if (!params.isStillCurrent()) return
  const { msg } = params
  if (msg.type === 'connected') {
    const nextSub = asDesktopSubscriptionStatus(msg.payload.subscriptionStatus)
    if (nextSub) baishouCloudSessionStore.setSubscriptionStatus(nextSub)
  }

  const localHead = await readDesktopLocalKnownHeadRevision()
  if (!params.isStillCurrent()) return
  const hasRemoteChanges = shouldTriggerPullForRemoteHead(msg.payload.headRevision, localHead)

  const eventPayload: DesktopRealtimeHeadEvent =
    msg.type === 'connected'
      ? {
          type: 'connected',
          headRevision: msg.payload.headRevision,
          subscriptionStatus: msg.payload.subscriptionStatus,
          hasRemoteChanges
        }
      : {
          type: 'head',
          headRevision: msg.payload.headRevision,
          sourceDeviceId: msg.payload.sourceDeviceId,
          hasRemoteChanges
        }

  try {
    for (const win of BrowserWindow.getAllWindows?.() ?? []) {
      if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
        win.webContents.send('baishouCloud:realtime-head', eventPayload)
      }
    }
  } catch {
    // ignore in headless tests
  }
}

export function resolveSseProactiveRefreshTimerMs(
  accessToken: string,
  persistedExpiresAtMs?: number | null
): number | null {
  const rawDelay = computeProactiveRefreshDelayMs(accessToken, persistedExpiresAtMs)
  if (rawDelay === null) return null
  return rawDelay > 0 ? rawDelay : MIN_SSE_PROACTIVE_RETRY_FLOOR_MS
}

export async function handleDesktopSseUnauthorizedResponse(params: {
  response: Response
  allowRefresh: boolean
  baseUrl: string
  token: string
  fetchImpl: typeof fetch
  isStillCurrent: () => boolean
}): Promise<'reconnected' | 'revoked' | 'retry'> {
  let errCode = ''
  let errMsg = 'AUTH_REVOKED'
  try {
    const body = (await params.response.json()) as { error?: { code?: string; message?: string } }
    errCode = body?.error?.code ?? ''
    errMsg = body?.error?.message || errCode || 'AUTH_REVOKED'
  } catch {
    // ignore parse error
  }

  if (isBaiShouCloudTerminalAuthCode(errCode)) {
    baishouCloudSessionStore.broadcastAuthRevoked({ status: 401, code: errCode, message: errMsg })
    return 'revoked'
  }

  if (params.allowRefresh && canRetryBaiShouCloudTokenRefresh(401, errCode)) {
    try {
      const refreshed = await baishouCloudSessionStore.refreshAccessTokenViaServer(
        params.baseUrl,
        params.token,
        params.fetchImpl
      )
      if (!params.isStillCurrent()) return 'revoked'
      if (refreshed) return 'reconnected'
      baishouCloudSessionStore.broadcastAuthRevoked({
        status: 401,
        code: errCode || 'AUTH_UNAUTHORIZED',
        message: errMsg
      })
      return 'revoked'
    } catch (refreshErr) {
      if (
        refreshErr instanceof BaiShouCloudApiError &&
        shouldRevokeBaiShouCloudAuth(refreshErr.status, refreshErr.code)
      ) {
        baishouCloudSessionStore.broadcastAuthRevoked({
          status: refreshErr.status,
          code: refreshErr.code,
          message: refreshErr.message
        })
        return 'revoked'
      }
      return 'retry'
    }
  }

  if (!params.allowRefresh && shouldRevokeBaiShouCloudAuth(401, errCode)) {
    baishouCloudSessionStore.broadcastAuthRevoked({
      status: 401,
      code: errCode || 'AUTH_UNAUTHORIZED',
      message: errMsg
    })
    return 'revoked'
  }

  return 'retry'
}
