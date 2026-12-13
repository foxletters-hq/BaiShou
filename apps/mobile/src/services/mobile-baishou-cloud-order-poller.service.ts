import { AppState, type AppStateStatus, type NativeEventSubscription } from 'react-native'
import {
  isBaiShouCloudAddonPlanId,
  resolveBaiShouCloudReadonlyGraceState,
  type BaiShouCloudAccountOverviewDto
} from '@baishou/shared'
import {
  dismissActiveMobileCloudCelebration,
  enqueueMobileCloudCelebration,
  getActiveMobileCloudCelebration,
  isGlobalMobileCelebrationHostMounted,
  markGlobalMobileCelebrationHostMounted,
  resetMobileCloudCelebrationStoreForTesting,
  setMobileCloudLocalCelebrationVisible,
  subscribeMobileCloudCelebration,
  type MobileCloudCelebrationItem
} from './mobile-baishou-cloud-celebration.store'
import {
  buildMobilePollerSettledRecord,
  DEFAULT_ORDER_TTL_MS,
  EXPIRY_GRACE_MS,
  resolveMobileOrderPollIntervalMs,
  SLOW_POLL_INTERVAL_MS,
  SUPERSEDED_RETENTION_MS,
  type MobileCloudOrderLifecycleEvent,
  type RegisterMobilePendingOrderInput,
  type SettleMobilePaidOrderInput,
  type TrackedMobileCloudOrder
} from './mobile-baishou-cloud-order-poller.helper'
import {
  emitMobileCloudAutoSyncTrigger,
  mobileBaiShouCloudSessionStore,
  subscribeMobileCloudAuthRevoked,
  subscribeMobileCloudSessionChange
} from './mobile-baishou-cloud-session.store'

export {
  dismissActiveMobileCloudCelebration,
  enqueueMobileCloudCelebration,
  getActiveMobileCloudCelebration,
  isGlobalMobileCelebrationHostMounted,
  markGlobalMobileCelebrationHostMounted,
  setMobileCloudLocalCelebrationVisible,
  subscribeMobileCloudCelebration,
  type MobileCloudCelebrationItem,
  type MobileCloudOrderLifecycleEvent,
  type RegisterMobilePendingOrderInput,
  type SettleMobilePaidOrderInput,
  type TrackedMobileCloudOrder
}

type OrderLifecycleListener = (event: MobileCloudOrderLifecycleEvent) => void

const trackedOrders = new Map<string, TrackedMobileCloudOrder>()
const inFlightOutTradeNos = new Set<string>()
const settledOutTradeNos = new Set<string>()
const launchedOutTradeNos = new Set<string>()
const orderLifecycleListeners = new Set<OrderLifecycleListener>()

let pollTimer: ReturnType<typeof setTimeout> | null = null
let appStateSubscription: NativeEventSubscription | null = null
let lastAppState: AppStateStatus = 'active'
let sessionGuardBound = false
let unsubSessionChange: (() => void) | null = null
let unsubAuthRevoked: (() => void) | null = null

function emitOrderLifecycleEvent(event: MobileCloudOrderLifecycleEvent): void {
  for (const listener of orderLifecycleListeners) {
    try {
      listener(event)
    } catch {
      // ignore listener errors
    }
  }
}

export function subscribeMobileCloudOrderLifecycle(listener: OrderLifecycleListener): () => void {
  orderLifecycleListeners.add(listener)
  return () => {
    orderLifecycleListeners.delete(listener)
  }
}

function clearPollTimer(): void {
  if (pollTimer !== null) {
    clearTimeout(pollTimer)
    pollTimer = null
  }
}

function stopBackgroundWatchersIfIdle(): void {
  if (trackedOrders.size > 0) return
  clearPollTimer()
  if (appStateSubscription) {
    appStateSubscription.remove()
    appStateSubscription = null
  }
}

function clearAllTrackedOrders(): void {
  trackedOrders.clear()
  inFlightOutTradeNos.clear()
  stopBackgroundWatchersIfIdle()
}

function ensureSessionGuardsBound(): void {
  if (sessionGuardBound) return
  sessionGuardBound = true
  unsubAuthRevoked = subscribeMobileCloudAuthRevoked(() => {
    clearAllTrackedOrders()
  })
  unsubSessionChange = subscribeMobileCloudSessionChange(() => {
    const peeked = mobileBaiShouCloudSessionStore.peekSessionState()
    if (!peeked) return
    if (!peeked.loggedIn) {
      clearAllTrackedOrders()
      return
    }
    const activeUid = peeked.user?.id ?? null
    if (!activeUid) return
    let changed = false
    for (const [outTradeNo, entry] of trackedOrders.entries()) {
      if (entry.userId && entry.userId !== activeUid) {
        trackedOrders.delete(outTradeNo)
        changed = true
      }
    }
    if (changed) {
      stopBackgroundWatchersIfIdle()
    }
  })
}

/**
 * 统一幂等结算已支付订单（按 `outTradeNo` 全局去重：无论来自收银台即时响应、二次唤起前核验或后台轮询，同一单号严格只入账并庆祝 1 次）。
 */
export async function settleMobileCloudPaidOrder(
  input: SettleMobilePaidOrderInput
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
  stopBackgroundWatchersIfIdle()

  const isAddon = isBaiShouCloudAddonPlanId(input.plan.planId)
  if (!isAddon) {
    await mobileBaiShouCloudSessionStore.setSubscriptionStatus('active')
  }

  const existingRecord = (await mobileBaiShouCloudSessionStore.listOrderRecords()).find(
    (item) => item.outTradeNo === outTradeNo
  )
  await mobileBaiShouCloudSessionStore.upsertOrderRecord(
    buildMobilePollerSettledRecord(
      outTradeNo,
      input.plan,
      input.channel,
      'paid',
      input.orderStatus,
      existingRecord?.createdAt
    )
  )

  let latestOverview: BaiShouCloudAccountOverviewDto | null = null
  try {
    const client = mobileBaiShouCloudSessionStore.createApiClient(input.apiBaseUrl)
    latestOverview = await client.getAccountOverview()
    await mobileBaiShouCloudSessionStore.updateCachedUser(latestOverview.user)
    await mobileBaiShouCloudSessionStore.setSubscriptionStatus(
      latestOverview.subscription?.status ?? (isAddon ? null : 'active')
    )
  } catch {
    // 网络瞬断时保留已激活的订阅状态，不阻断到账庆祝提示
  }

  emitMobileCloudAutoSyncTrigger('subscription-renewed')

  const postGrace = isAddon
    ? resolveBaiShouCloudReadonlyGraceState(latestOverview?.subscription)
    : null
  const expiresAt = isAddon
    ? (latestOverview?.subscription?.addonDownloadExpiresAt ?? null)
    : (latestOverview?.subscription?.currentPeriodEnd ?? null)

  emitOrderLifecycleEvent({
    type: 'paid',
    outTradeNo,
    plan: input.plan,
    overview: latestOverview
  })

  enqueueMobileCloudCelebration({
    id: outTradeNo,
    planId: input.plan.planId,
    planName: input.plan.name,
    tier: input.plan.tier,
    expiresAt,
    readonlyDeadline: postGrace?.isReadonlyGrace ? postGrace.readonlyPeriodEnd : null,
    isRenewal: effectiveIsRenewal,
    source: 'payment'
  })

  return true
}

async function pollSingleOrder(entry: TrackedMobileCloudOrder): Promise<void> {
  const { outTradeNo } = entry
  if (settledOutTradeNos.has(outTradeNo) || inFlightOutTradeNos.has(outTradeNo)) {
    return
  }

  const nowMs = Date.now()
  if (nowMs > entry.expiresAtMs + EXPIRY_GRACE_MS) {
    trackedOrders.delete(outTradeNo)
    stopBackgroundWatchersIfIdle()
    return
  }
  if (entry.supersededAtMs !== null && nowMs - entry.supersededAtMs > SUPERSEDED_RETENTION_MS) {
    trackedOrders.delete(outTradeNo)
    stopBackgroundWatchersIfIdle()
    return
  }

  inFlightOutTradeNos.add(outTradeNo)
  entry.lastPolledAtMs = nowMs

  try {
    const session = await mobileBaiShouCloudSessionStore.getSessionState()
    if (
      !session.loggedIn ||
      (entry.userId && session.user?.id && entry.userId !== session.user.id)
    ) {
      trackedOrders.delete(outTradeNo)
      stopBackgroundWatchersIfIdle()
      return
    }

    const client = mobileBaiShouCloudSessionStore.createApiClient(
      entry.apiBaseUrl || session.apiBaseUrl
    )
    const st = await client.getOrderStatus(outTradeNo, entry.channel)

    if (st.status === 'paid') {
      await settleMobileCloudPaidOrder({
        outTradeNo,
        apiBaseUrl: entry.apiBaseUrl || session.apiBaseUrl,
        plan: entry.plan,
        channel: entry.channel,
        isRenewal: entry.isRenewal,
        orderStatus: st
      })
      return
    }

    if (st.status === 'closed' || st.status === 'refunded') {
      if (
        st.status === 'closed' &&
        entry.supersededAtMs !== null &&
        entry.launchedExternalPay &&
        Date.now() - entry.supersededAtMs <= SUPERSEDED_RETENTION_MS
      ) {
        return
      }

      trackedOrders.delete(outTradeNo)
      stopBackgroundWatchersIfIdle()

      if (st.status === 'closed' && entry.supersededAtMs === null) {
        const existingRecord = (await mobileBaiShouCloudSessionStore.listOrderRecords()).find(
          (item) => item.outTradeNo === outTradeNo
        )
        await mobileBaiShouCloudSessionStore.upsertOrderRecord(
          buildMobilePollerSettledRecord(
            outTradeNo,
            entry.plan,
            entry.channel,
            'closed',
            st,
            existingRecord?.createdAt
          )
        )
        emitOrderLifecycleEvent({ type: 'closed', outTradeNo, plan: entry.plan })
      }
    }
  } catch {
    // 弱网或切后台短暂断连静默容错，等待下一轮或回到前台即时重试
  } finally {
    inFlightOutTradeNos.delete(outTradeNo)
  }
}

function scheduleNextPollTick(): void {
  clearPollTimer()
  if (trackedOrders.size === 0) {
    stopBackgroundWatchersIfIdle()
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
    const interval = resolveMobileOrderPollIntervalMs(entry, nowMs)
    const elapsed = entry.lastPolledAtMs > 0 ? nowMs - entry.lastPolledAtMs : 0
    const remaining = Math.max(200, interval - elapsed)
    if (remaining < minDelayMs) minDelayMs = remaining
  }

  if (trackedOrders.size === 0) {
    stopBackgroundWatchersIfIdle()
    return
  }

  pollTimer = setTimeout(() => {
    pollTimer = null
    void runDuePolls()
  }, minDelayMs)
}

async function runDuePolls(forceAll = false): Promise<void> {
  if (trackedOrders.size === 0) {
    stopBackgroundWatchersIfIdle()
    return
  }

  const nowMs = Date.now()
  const dueEntries: TrackedMobileCloudOrder[] = []
  for (const entry of trackedOrders.values()) {
    const interval = resolveMobileOrderPollIntervalMs(entry, nowMs)
    if (forceAll || entry.lastPolledAtMs === 0 || nowMs - entry.lastPolledAtMs >= interval - 100) {
      dueEntries.push(entry)
    }
  }

  if (dueEntries.length > 0) {
    await Promise.allSettled(dueEntries.map((entry) => pollSingleOrder(entry)))
  }

  scheduleNextPollTick()
}

function ensureAppStateListenerBound(): void {
  if (appStateSubscription) return
  try {
    if (!AppState?.addEventListener) return
    lastAppState = AppState.currentState ?? 'active'
    appStateSubscription =
      AppState.addEventListener('change', (nextState: AppStateStatus) => {
        const wasBackground = lastAppState === 'background' || lastAppState === 'inactive'
        lastAppState = nextState
        if (wasBackground && nextState === 'active' && trackedOrders.size > 0) {
          void runDuePolls(true)
        }
      }) ?? null
  } catch {
    // partial test mocks of react-native may omit AppState
  }
}

export function registerMobileCloudPendingOrder(input: RegisterMobilePendingOrderInput): void {
  const outTradeNo = input.outTradeNo.trim()
  if (!outTradeNo || settledOutTradeNos.has(outTradeNo)) {
    return
  }

  ensureSessionGuardsBound()
  const nowMs = Date.now()
  const parsedExp = input.expiresAt ? Date.parse(input.expiresAt) : NaN
  const expiresAtMs =
    Number.isFinite(parsedExp) && parsedExp > nowMs ? parsedExp : nowMs + DEFAULT_ORDER_TTL_MS
  const userId = mobileBaiShouCloudSessionStore.peekSessionState()?.user?.id ?? null

  for (const [existingNo, existingEntry] of trackedOrders.entries()) {
    if (existingNo === outTradeNo) continue
    if (existingEntry.plan.planId === input.plan.planId && existingEntry.supersededAtMs === null) {
      if (existingEntry.launchedExternalPay) {
        existingEntry.supersededAtMs = nowMs
      } else {
        trackedOrders.delete(existingNo)
      }
    }
  }

  const prev = trackedOrders.get(outTradeNo)
  const launched =
    Boolean(input.launchedExternalPay) ||
    Boolean(prev?.launchedExternalPay) ||
    launchedOutTradeNos.has(outTradeNo)
  if (launched) launchedOutTradeNos.add(outTradeNo)

  trackedOrders.set(outTradeNo, {
    outTradeNo,
    apiBaseUrl: input.apiBaseUrl,
    userId: userId ?? prev?.userId ?? null,
    plan: input.plan,
    channel: input.channel,
    isRenewal: input.isRenewal ?? prev?.isRenewal ?? false,
    createdAtMs: prev?.createdAtMs ?? nowMs,
    expiresAtMs,
    lastPolledAtMs: prev?.lastPolledAtMs ?? nowMs,
    launchedExternalPay: launched,
    supersededAtMs: null
  })

  ensureAppStateListenerBound()
  scheduleNextPollTick()
}

export function markMobileCloudOrderLaunched(outTradeNo: string): void {
  const clean = outTradeNo.trim()
  if (!clean) return
  launchedOutTradeNos.add(clean)
  const tracked = trackedOrders.get(clean)
  if (tracked) tracked.launchedExternalPay = true
}

export function hasMobileCloudOrderLaunched(outTradeNo: string): boolean {
  const clean = outTradeNo.trim()
  return clean ? launchedOutTradeNos.has(clean) : false
}

export async function pollTrackedMobileCloudOrdersNow(): Promise<void> {
  await runDuePolls(true)
}

export function getTrackedMobileCloudOrderCount(): number {
  return trackedOrders.size
}

export function resetMobileCloudOrderPollerForTesting(): void {
  clearAllTrackedOrders()
  settledOutTradeNos.clear()
  launchedOutTradeNos.clear()
  resetMobileCloudCelebrationStoreForTesting()
  if (unsubSessionChange) {
    unsubSessionChange()
    unsubSessionChange = null
  }
  if (unsubAuthRevoked) {
    unsubAuthRevoked()
    unsubAuthRevoked = null
  }
  sessionGuardBound = false
}
