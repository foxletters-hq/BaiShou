import type { BaiShouCloudSubscriptionStatus } from './baishou-cloud-account.types'

export interface BaiShouCloudSseConnectedEvent {
  headRevision: number
  subscriptionStatus: BaiShouCloudSubscriptionStatus | string
  serverTime?: string
}

export interface BaiShouCloudSseHeadEvent {
  headRevision: number
  sourceDeviceId: string
  changedAt?: string
}

export type BaiShouCloudSseMessage =
  | { type: 'connected'; payload: BaiShouCloudSseConnectedEvent }
  | { type: 'head'; payload: BaiShouCloudSseHeadEvent }

export type BaiShouCloudRealtimeConnectionStatus =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'disconnected'

export interface SseConnectFailureOutcome {
  failedAttempts: number
  shouldRetry: boolean
  delayMs: number
  nextStatus: 'connecting' | 'disconnected'
}

/** SSE 实时流连接失败后的固定重试间隔（ms）：每隔 5 秒尝试一次 */
export const SSE_RECONNECT_INTERVAL_MS = 5_000
/** SSE 实时流单轮最大尝试次数：连续 3 次均无法连上服务器则停止重试并切换为 disconnected */
export const SSE_MAX_CONNECT_ATTEMPTS = 3

/** 收到远端 SSE `sync-head` 推送后的防抖合并窗口（ms）：合并对端多文件批量上传产生的连续推送，避免拉到半套变更 */
export const SSE_REMOTE_HEAD_DEBOUNCE_MS = 800
/** 移动端 XHR 流式 SSE 缓冲主动轮换阈值：防止 `responseText` 长期单调增长 */
export const MOBILE_SSE_XHR_ROTATE_MAX_BYTES = 256 * 1024
export const MOBILE_SSE_XHR_ROTATE_MAX_AGE_MS = 30 * 60 * 1000

/**
 * 返回 SSE 断线重连固定等待时长（每隔 5 秒尝试一次）。
 */
export function computeSseReconnectDelayMs(_attempt = 0): number {
  return SSE_RECONNECT_INTERVAL_MS
}

/**
 * 评估一次未成功握手的 SSE 连接尝试失败后的重试与连接状态转移：
 * - 未满 `maxAttempts`（默认 3 次）时每隔 `SSE_RECONNECT_INTERVAL_MS`（5 秒）重试一次；
 *   若此前已处于 `disconnected`，在真正重连成功前保持 `disconnected`；
 * - 连续 `maxAttempts` 次尝试均未能连上服务器时停止自动重试，并切换为 `disconnected`。
 */
export function evaluateSseConnectFailure(params: {
  previousFailedAttempts: number
  previousStatus: BaiShouCloudRealtimeConnectionStatus
  maxAttempts?: number
  intervalMs?: number
}): SseConnectFailureOutcome {
  const maxAttempts = Math.max(1, Math.trunc(params.maxAttempts ?? SSE_MAX_CONNECT_ATTEMPTS))
  const intervalMs = Math.max(0, Math.trunc(params.intervalMs ?? SSE_RECONNECT_INTERVAL_MS))
  const failedAttempts = Math.max(0, Math.trunc(params.previousFailedAttempts)) + 1
  if (failedAttempts >= maxAttempts) {
    return {
      failedAttempts,
      shouldRetry: false,
      delayMs: 0,
      nextStatus: 'disconnected'
    }
  }
  return {
    failedAttempts,
    shouldRetry: true,
    delayMs: intervalMs,
    nextStatus: params.previousStatus === 'disconnected' ? 'disconnected' : 'connecting'
  }
}

/**
 * 判断远端通知的 `headRevision` 是否推进超过本地已知游标。
 */
export function shouldTriggerPullForRemoteHead(
  remoteHeadRevision: number,
  localKnownHeadRevision: number | null | undefined
): boolean {
  if (!Number.isFinite(remoteHeadRevision) || remoteHeadRevision <= 0) return false
  if (typeof localKnownHeadRevision !== 'number' || !Number.isFinite(localKnownHeadRevision)) {
    return true
  }
  return remoteHeadRevision > localKnownHeadRevision
}

/** 连续因远端新 headRevision 触发的立即跟进同步最大轮数（防止异常远端游标死循环） */
export const MAX_CONSECUTIVE_REMOTE_HEAD_FOLLOW_UPS = 3

/**
 * 对比已观测到的云端最新 `headRevision` 与本机已知游标：
 * 若云端游标领先则返回该远端版本号，否则返回 `null`。
 */
export function resolvePendingRemoteHeadRevision(
  observedRemoteHeadRevision: number | null | undefined,
  localKnownHeadRevision: number | null | undefined
): number | null {
  if (
    typeof observedRemoteHeadRevision !== 'number' ||
    !Number.isFinite(observedRemoteHeadRevision) ||
    observedRemoteHeadRevision <= 0
  ) {
    return null
  }
  const normalizedObserved = Math.trunc(observedRemoteHeadRevision)
  return shouldTriggerPullForRemoteHead(normalizedObserved, localKnownHeadRevision)
    ? normalizedObserved
    : null
}

/**
 * 判断本轮同步或规划结束后，是否应立即续跑一轮远端拉取以追平 `pendingRemoteHeadRevision`。
 */
export function shouldScheduleRemoteHeadFollowUp(params: {
  pendingRemoteHeadRevision: number | null | undefined
  consecutiveFollowUpCount: number
  maxFollowUps?: number
}): boolean {
  const {
    pendingRemoteHeadRevision,
    consecutiveFollowUpCount,
    maxFollowUps = MAX_CONSECUTIVE_REMOTE_HEAD_FOLLOW_UPS
  } = params
  if (
    typeof pendingRemoteHeadRevision !== 'number' ||
    !Number.isFinite(pendingRemoteHeadRevision) ||
    pendingRemoteHeadRevision <= 0
  ) {
    return false
  }
  return Math.max(0, Math.trunc(consecutiveFollowUpCount)) < Math.max(1, Math.trunc(maxFollowUps))
}

/**
 * 判断移动端 `XMLHttpRequest` SSE 连接是否达到主动无感轮换条件（按已读字节数或连接时长），
 * 以释放 XHR 持续累加的 `responseText` 内存。
 */
export function shouldRotateSseXhrBuffer(params: {
  bytesRead: number
  connectedDurationMs: number
  maxBytes?: number
  maxAgeMs?: number
}): boolean {
  const maxBytes = params.maxBytes ?? MOBILE_SSE_XHR_ROTATE_MAX_BYTES
  const maxAgeMs = params.maxAgeMs ?? MOBILE_SSE_XHR_ROTATE_MAX_AGE_MS
  if (Number.isFinite(params.bytesRead) && params.bytesRead >= maxBytes) return true
  if (Number.isFinite(params.connectedDurationMs) && params.connectedDurationMs >= maxAgeMs) {
    return true
  }
  return false
}

/**
 * 创建可取消的 SSE 远端头变更防抖合并触发器：
 * 连续到达的多条 `sync-head` 在防抖窗口内只触发一次拉取。
 */
export function createCoalescedSseTrigger(
  onFlush: () => void,
  delayMs: number = SSE_REMOTE_HEAD_DEBOUNCE_MS
): {
  schedule: () => void
  cancel: () => void
  isPending: () => boolean
} {
  const safeDelayMs = Math.max(0, Math.trunc(delayMs))
  let timer: ReturnType<typeof setTimeout> | null = null

  return {
    schedule(): void {
      if (timer !== null) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = null
        onFlush()
      }, safeDelayMs)
    },
    cancel(): void {
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
    },
    isPending(): boolean {
      return timer !== null
    }
  }
}

function parseSseBlock(rawBlock: string): BaiShouCloudSseMessage | null {
  const lines = rawBlock.split('\n')
  let eventName = 'message'
  const dataLines: string[] = []

  for (const rawLine of lines) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
    if (!line || line.startsWith(':')) continue
    const sep = line.indexOf(':')
    const field = sep >= 0 ? line.slice(0, sep) : line
    let value = sep >= 0 ? line.slice(sep + 1) : ''
    if (value.startsWith(' ')) value = value.slice(1)
    if (field === 'event') {
      eventName = value.trim()
    } else if (field === 'data') {
      dataLines.push(value)
    }
  }

  if (dataLines.length === 0) return null
  const jsonText = dataLines.join('\n').trim()
  if (!jsonText) return null

  let parsed: unknown
  try {
    parsed = JSON.parse(jsonText)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  const obj = parsed as Record<string, unknown>
  const headRevision =
    typeof obj.headRevision === 'number' && Number.isFinite(obj.headRevision)
      ? Math.trunc(obj.headRevision)
      : null
  if (headRevision === null || headRevision < 0) return null

  if (eventName === 'sync-connected') {
    return {
      type: 'connected',
      payload: {
        headRevision,
        subscriptionStatus:
          typeof obj.subscriptionStatus === 'string' ? obj.subscriptionStatus : 'active',
        serverTime: typeof obj.serverTime === 'string' ? obj.serverTime : undefined
      }
    }
  }

  if (eventName === 'sync-head') {
    return {
      type: 'head',
      payload: {
        headRevision,
        sourceDeviceId: typeof obj.sourceDeviceId === 'string' ? obj.sourceDeviceId : '',
        changedAt: typeof obj.changedAt === 'string' ? obj.changedAt : undefined
      }
    }
  }

  return null
}

/**
 * 跨平台增量 SSE 文本流解析器（兼容桌面端 `ReadableStream` 分块与移动端 `XMLHttpRequest.onprogress` 切片）。
 */
export function createBaiShouCloudSseParser(onMessage: (msg: BaiShouCloudSseMessage) => void) {
  let buffer = ''

  return {
    feed(chunk: string): void {
      if (!chunk) return
      buffer += chunk.replace(/\r\n/g, '\n')
      let boundary = buffer.indexOf('\n\n')
      while (boundary !== -1) {
        const block = buffer.slice(0, boundary)
        buffer = buffer.slice(boundary + 2)
        const msg = parseSseBlock(block)
        if (msg) {
          onMessage(msg)
        }
        boundary = buffer.indexOf('\n\n')
      }
    },
    reset(): void {
      buffer = ''
    }
  }
}
