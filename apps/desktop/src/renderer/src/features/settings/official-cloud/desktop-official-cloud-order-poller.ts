import {
  BAISHOU_CLOUD_FALLBACK_PLANS,
  isBaiShouCloudAddonPlanId,
  resolveBaiShouCloudReadonlyGraceState,
  type BaiShouCloudAccountOverviewDto,
  type BaiShouCloudPayChannel,
  type BaiShouCloudPlanSpecDto
} from '@baishou/shared'
import {
  notifyIncrementalSyncConfigChanged,
  notifyOfficialCloudStatusChanged
} from '../../../lib/incremental-sync-config-events'
import type { CelebrationPayload } from './OfficialCloudCelebrationModal'
import {
  enqueueDesktopCloudCelebration,
  resetDesktopCloudCelebrationStoreForTesting,
  tryAutoEnableDesktopSyncAfterPaid
} from './desktop-official-cloud-celebration.store'
import { resolveTierFromPlanId } from './official-cloud-format.util'

export {
  dismissActiveDesktopCloudCelebration,
  enqueueDesktopCloudCelebration,
  getActiveDesktopCloudCelebration,
  isGlobalDesktopCelebrationHostMounted,
  markGlobalDesktopCelebrationHostMounted,
  setDesktopCloudLocalCelebrationVisible,
  subscribeDesktopCloudCelebration,
  type DesktopCloudCelebrationItem
} from './desktop-official-cloud-celebration.store'

const FAST_POLL_WINDOW_MS = 3 * 60 * 1000
const FAST_POLL_INTERVAL_MS = 3000
const SLOW_POLL_INTERVAL_MS = 8000
const SUPERSEDED_POLL_INTERVAL_MS = 6000
const SUPERSEDED_RETENTION_MS = 90 * 1000
const DEFAULT_ORDER_TTL_MS = 30 * 60 * 1000
const EXPIRY_GRACE_MS = 60 * 1000
const ORDER_NOT_FOUND_PATTERN = /BILLING_ORDER_NOT_FOUND|\b404\b|订单不存在|未找到.*订单/i

export interface TrackedDesktopCloudOrder {
  outTradeNo: string
  userId: string | null
  plan: BaiShouCloudPlanSpecDto
  channel: BaiShouCloudPayChannel
  isRenewal: boolean
  createdAtMs: number
  expiresAtMs: number
  lastPolledAtMs: number
  supersededAtMs: number | null
}

export interface RegisterDesktopPendingOrderInput {
  outTradeNo: string
  userId?: string | null
  plan: BaiShouCloudPlanSpecDto
  channel: BaiShouCloudPayChannel
  isRenewal?: boolean
  expiresAt?: string | null
}

export interface SettleDesktopPaidOrderInput {
  outTradeNo: string
  plan: BaiShouCloudPlanSpecDto
  channel: BaiShouCloudPayChannel
  isRenewal?: boolean
}

export type DesktopCloudOrderLifecycleEvent =
  | {
      type: 'paid'
      outTradeNo: string
      plan: BaiShouCloudPlanSpecDto
      overview: BaiShouCloudAccountOverviewDto | null
    }
  | {
      type: 'closed'
      outTradeNo: string
      plan: BaiShouCloudPlanSpecDto
    }

type OrderLifecycleListener = (event: DesktopCloudOrderLifecycleEvent) => void

const trackedOrders = new Map<string, TrackedDesktopCloudOrder>()
const inFlightOutTradeNos = new Set<string>()
const settledOutTradeNos = new Set<string>()
const launchedExternalOutTradeNos = new Set<string>()
const orderLifecycleListeners = new Set<OrderLifecycleListener>()

let pollTimerId: ReturnType<typeof setTimeout> | null = null
let windowListenersBound = false
let authRevokedUnsub: (() => void) | null = null

function emitOrderLifecycleEvent(event: DesktopCloudOrderLifecycleEvent): void {
  for (const listener of orderLifecycleListeners) {
    try {
      listener(event)
    } catch {
      // ignore listener errors
    }
  }
}

export function subscribeDesktopCloudOrderLifecycle(listener: OrderLifecycleListener): () => void {
  orderLifecycleListeners.add(listener)
  return () => {
    orderLifecycleListeners.delete(listener)
  }
}

function clearPollTimer(): void {
  if (pollTimerId !== null) {
    clearTimeout(pollTimerId)
    pollTimerId = null
  }
}

const handleWindowForeground = () => {
  if (typeof document !== 'undefined' && document.hidden) return
  if (trackedOrders.size > 0) {
    void runDuePolls(true)
  }
}

function stopWatchersIfIdle(): void {
  if (trackedOrders.size > 0) return
  clearPollTimer()
  if (windowListenersBound && typeof window !== 'undefined') {
    window.removeEventListener('focus', handleWindowForeground)
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleWindowForeground)
    }
    windowListenersBound = false
  }
}

export function clearTrackedDesktopCloudOrders(): void {
  trackedOrders.clear()
  inFlightOutTradeNos.clear()
  stopWatchersIfIdle()
}

function pruneMismatchedUserOrders(activeUserId: string): void {
  for (const [otherNo, item] of trackedOrders.entries()) {
    if (item.userId && item.userId !== activeUserId) {
      trackedOrders.delete(otherNo)
      inFlightOutTradeNos.delete(otherNo)
    }
  }
  stopWatchersIfIdle()
}

function ensureGuardsBound(): void {
  if (!windowListenersBound && typeof window !== 'undefined') {
    windowListenersBound = true
    window.addEventListener('focus', handleWindowForeground)
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleWindowForeground)
    }
  }
  if (!authRevokedUnsub && typeof window !== 'undefined') {
    authRevokedUnsub =
      window.api?.baishouCloud?.onAuthRevoked?.(() => {
        clearTrackedDesktopCloudOrders()
      }) ?? null
  }
}

function resolvePollIntervalMs(entry: TrackedDesktopCloudOrder, nowMs: number): number {
  if (entry.supersededAtMs !== null) {
    return SUPERSEDED_POLL_INTERVAL_MS
  }
  return nowMs - entry.createdAtMs < FAST_POLL_WINDOW_MS
    ? FAST_POLL_INTERVAL_MS
    : SLOW_POLL_INTERVAL_MS
}

/**
 * 桌面端渲染进程统一幂等结算入口（按 `outTradeNo` 严格单次去重，无论收银台是否关闭均只结算并庆祝 1 次）。
 */
export async function settleDesktopCloudPaidOrder(
  input: SettleDesktopPaidOrderInput
): Promise<boolean> {
  const outTradeNo = input.outTradeNo.trim()
  if (!outTradeNo || settledOutTradeNos.has(outTradeNo)) {
    return false
  }
  settledOutTradeNos.add(outTradeNo)

  const existingTracked = trackedOrders.get(outTradeNo)
  const effectiveIsRenewal = input.isRenewal ?? existingTracked?.isRenewal ?? false
  trackedOrders.delete(outTradeNo)
  for (const [otherNo, entry] of trackedOrders.entries()) {
    if (entry.plan.planId === input.plan.planId) {
      trackedOrders.delete(otherNo)
    }
  }
  stopWatchersIfIdle()

  const isAddon = isBaiShouCloudAddonPlanId(input.plan.planId) || input.plan.tier === 'addon'
  let overview: BaiShouCloudAccountOverviewDto | null = null
  let isKeyUnlocked = false

  try {
    const cloudApi = window.api?.baishouCloud
    const [ovRes, keyRes, sessRes] = await Promise.allSettled([
      cloudApi?.getAccountOverview ? cloudApi.getAccountOverview() : Promise.resolve(null),
      cloudApi?.getKeyEnvelopeStatus ? cloudApi.getKeyEnvelopeStatus() : Promise.resolve(null),
      cloudApi?.getSessionState ? cloudApi.getSessionState() : Promise.resolve(null)
    ])
    if (ovRes.status === 'fulfilled' && ovRes.value) {
      overview = ovRes.value
    }
    const keyUnlocked = keyRes.status === 'fulfilled' && Boolean(keyRes.value?.unlocked)
    const sessUnlocked = sessRes.status === 'fulfilled' && Boolean(sessRes.value?.unlocked)
    isKeyUnlocked = keyUnlocked || sessUnlocked
  } catch {
    // fallback to plan metadata when overview fetch fails transiently
  }

  await tryAutoEnableDesktopSyncAfterPaid(overview, isKeyUnlocked)
  notifyIncrementalSyncConfigChanged()
  notifyOfficialCloudStatusChanged()

  const freshSub = overview?.subscription
  const postGrace = isAddon ? resolveBaiShouCloudReadonlyGraceState(freshSub) : null
  const resolvedTier = isAddon
    ? 'addon'
    : (resolveTierFromPlanId(freshSub?.planId, BAISHOU_CLOUD_FALLBACK_PLANS) ?? input.plan.tier)
  const expiresAt = isAddon
    ? (freshSub?.addonDownloadExpiresAt ?? null)
    : (freshSub?.currentPeriodEnd ?? null)
  const kind: CelebrationPayload['kind'] = isAddon
    ? 'addon'
    : effectiveIsRenewal
      ? 'renewed'
      : 'activated'

  emitOrderLifecycleEvent({
    type: 'paid',
    outTradeNo,
    plan: input.plan,
    overview
  })

  enqueueDesktopCloudCelebration({
    id: outTradeNo,
    payload: {
      kind,
      tier: resolvedTier,
      expiresAt,
      readonlyDeadline: postGrace?.isReadonlyGrace ? postGrace.readonlyPeriodEnd : null
    },
    isKeyUnlocked,
    source: 'payment'
  })

  return true
}

async function pollSingleOrder(entry: TrackedDesktopCloudOrder): Promise<void> {
  const { outTradeNo } = entry
  if (settledOutTradeNos.has(outTradeNo) || inFlightOutTradeNos.has(outTradeNo)) {
    return
  }

  const nowMs = Date.now()
  if (nowMs > entry.expiresAtMs + EXPIRY_GRACE_MS) {
    trackedOrders.delete(outTradeNo)
    stopWatchersIfIdle()
    return
  }
  if (entry.supersededAtMs !== null && nowMs - entry.supersededAtMs > SUPERSEDED_RETENTION_MS) {
    trackedOrders.delete(outTradeNo)
    stopWatchersIfIdle()
    return
  }

  const cloudApi = window.api?.baishouCloud
  if (!cloudApi?.getOrderStatus) return

  inFlightOutTradeNos.add(outTradeNo)
  entry.lastPolledAtMs = nowMs

  try {
    if (cloudApi.getSessionState) {
      const session = await cloudApi.getSessionState()
      if (session && !session.loggedIn) {
        clearTrackedDesktopCloudOrders()
        return
      }
      const sessionUserId = session?.user?.id ?? null
      if (sessionUserId) {
        if (entry.userId && entry.userId !== sessionUserId) {
          pruneMismatchedUserOrders(sessionUserId)
          return
        }
        if (!entry.userId) {
          entry.userId = sessionUserId
        }
      }
    }

    const status = await cloudApi.getOrderStatus(outTradeNo, entry.channel)
    if (status.status === 'paid') {
      await settleDesktopCloudPaidOrder({
        outTradeNo,
        plan: entry.plan,
        channel: entry.channel,
        isRenewal: entry.isRenewal
      })
      return
    }

    if (status.status === 'closed' || status.status === 'refunded') {
      if (
        status.status === 'closed' &&
        entry.supersededAtMs !== null &&
        Date.now() - entry.supersededAtMs <= SUPERSEDED_RETENTION_MS
      ) {
        return
      }
      trackedOrders.delete(outTradeNo)
      stopWatchersIfIdle()
      if (status.status === 'closed' && entry.supersededAtMs === null) {
        emitOrderLifecycleEvent({
          type: 'closed',
          outTradeNo,
          plan: entry.plan
        })
      }
    }
  } catch (err: unknown) {
    const errMsg = err instanceof Error ? err.message : String(err)
    if (ORDER_NOT_FOUND_PATTERN.test(errMsg)) {
      trackedOrders.delete(outTradeNo)
      stopWatchersIfIdle()
    }
  } finally {
    inFlightOutTradeNos.delete(outTradeNo)
  }
}

function scheduleNextPollTick(): void {
  clearPollTimer()
  if (trackedOrders.size === 0) {
    stopWatchersIfIdle()
    return
  }

  const nowMs = Date.now()
  let minDelayMs = SLOW_POLL_INTERVAL_MS

  for (const [outTradeNo, entry] of trackedOrders.entries()) {
    if (
      nowMs > entry.expiresAtMs + EXPIRY_GRACE_MS ||
      (entry.supersededAtMs !== null && nowMs - entry.supersededAtMs > SUPERSEDED_RETENTION_MS)
    ) {
      trackedOrders.delete(outTradeNo)
      continue
    }
    const interval = resolvePollIntervalMs(entry, nowMs)
    const elapsed = entry.lastPolledAtMs > 0 ? nowMs - entry.lastPolledAtMs : 0
    const remaining = Math.max(200, interval - elapsed)
    if (remaining < minDelayMs) {
      minDelayMs = remaining
    }
  }

  if (trackedOrders.size === 0) {
    stopWatchersIfIdle()
    return
  }

  pollTimerId = setTimeout(() => {
    pollTimerId = null
    void runDuePolls()
  }, minDelayMs)
}

async function runDuePolls(forceAll = false): Promise<void> {
  if (trackedOrders.size === 0) {
    stopWatchersIfIdle()
    return
  }

  const nowMs = Date.now()
  const due: TrackedDesktopCloudOrder[] = []
  for (const entry of trackedOrders.values()) {
    const interval = resolvePollIntervalMs(entry, nowMs)
    if (forceAll || entry.lastPolledAtMs === 0 || nowMs - entry.lastPolledAtMs >= interval - 100) {
      due.push(entry)
    }
  }

  if (due.length > 0) {
    await Promise.allSettled(due.map((entry) => pollSingleOrder(entry)))
  }

  scheduleNextPollTick()
}

export function registerDesktopCloudPendingOrder(input: RegisterDesktopPendingOrderInput): void {
  const outTradeNo = input.outTradeNo.trim()
  if (!outTradeNo || settledOutTradeNos.has(outTradeNo)) {
    return
  }

  ensureGuardsBound()
  const nowMs = Date.now()
  const parsedExp = input.expiresAt ? Date.parse(input.expiresAt) : NaN
  const expiresAtMs =
    Number.isFinite(parsedExp) && parsedExp > nowMs ? parsedExp : nowMs + DEFAULT_ORDER_TTL_MS

  for (const [existingNo, existingEntry] of trackedOrders.entries()) {
    if (existingNo === outTradeNo) continue
    if (existingEntry.plan.planId === input.plan.planId && existingEntry.supersededAtMs === null) {
      existingEntry.supersededAtMs = nowMs
    }
  }

  const prev = trackedOrders.get(outTradeNo)
  const resolvedUserId = input.userId ?? prev?.userId ?? null
  const createdEntry: TrackedDesktopCloudOrder = {
    outTradeNo,
    userId: resolvedUserId,
    plan: input.plan,
    channel: input.channel,
    isRenewal: input.isRenewal ?? prev?.isRenewal ?? false,
    createdAtMs: prev?.createdAtMs ?? nowMs,
    expiresAtMs,
    lastPolledAtMs: prev?.lastPolledAtMs ?? nowMs,
    supersededAtMs: null
  }
  trackedOrders.set(outTradeNo, createdEntry)

  if (!resolvedUserId && typeof window !== 'undefined') {
    void window.api?.baishouCloud
      ?.getSessionState?.()
      .then((session) => {
        const sid = session?.user?.id ?? null
        if (!sid) return
        pruneMismatchedUserOrders(sid)
        const current = trackedOrders.get(outTradeNo)
        if (current && !current.userId) {
          current.userId = sid
        }
      })
      .catch(() => {})
  }

  scheduleNextPollTick()
}

export function markDesktopCloudOrderLaunched(outTradeNo: string): void {
  const clean = outTradeNo.trim()
  if (clean) launchedExternalOutTradeNos.add(clean)
}

export function hasDesktopCloudOrderLaunched(outTradeNo: string): boolean {
  const clean = outTradeNo.trim()
  return clean ? launchedExternalOutTradeNos.has(clean) : false
}

export async function pollTrackedDesktopCloudOrdersNow(): Promise<void> {
  await runDuePolls(true)
}

export function getTrackedDesktopCloudOrderCount(): number {
  return trackedOrders.size
}

export function resetDesktopCloudOrderPollerForTesting(): void {
  clearTrackedDesktopCloudOrders()
  settledOutTradeNos.clear()
  launchedExternalOutTradeNos.clear()
  resetDesktopCloudCelebrationStoreForTesting()
  if (authRevokedUnsub) {
    authRevokedUnsub()
    authRevokedUnsub = null
  }
}
