import {
  BAISHOU_CLOUD_FALLBACK_PLANS,
  isBaiShouCloudAddonPlanId,
  limitExecute,
  mergeCloudOrderRecord,
  type BaiShouCloudOrderRecordDto,
  type BaiShouCloudPayChannel
} from '@baishou/shared'
import { settleMobileCloudPaidOrder } from './mobile-baishou-cloud-order-poller.service'
import {
  emitMobileCloudAutoSyncTrigger,
  mobileBaiShouCloudSessionStore
} from './mobile-baishou-cloud-session.store'

const ORDER_STATUS_POLL_CONCURRENCY = 4

export interface ReconcileMobileCloudOrdersResult {
  orders: BaiShouCloudOrderRecordDto[]
  newlyPaidCount: number
}

function resolveMobileOrderPollChannel(
  item: Pick<BaiShouCloudOrderRecordDto, 'channel' | 'requestedChannel'>
): BaiShouCloudPayChannel | undefined {
  if (item.requestedChannel === 'wechat' || item.requestedChannel === 'alipay') {
    return item.requestedChannel
  }
  if (item.channel === 'wechat' || item.channel === 'alipay') {
    return item.channel
  }
  return undefined
}

/**
 * 读取本机订单历史并对所有处于 pending 的在线支付单向服务端并发对账（对齐桌面端 listDesktopCloudOrders）。
 * 若用户在支付宝/浏览器完成支付后直接关闭了收银台弹窗，打开订单记录或回到前台时仍可自动入账并刷新订阅状态。
 */
export async function listAndReconcileMobileCloudOrders(options?: {
  apiBaseUrl?: string
}): Promise<ReconcileMobileCloudOrdersResult> {
  const session = await mobileBaiShouCloudSessionStore.getSessionState()
  if (!session.loggedIn) {
    const cached = await mobileBaiShouCloudSessionStore.listOrderRecords()
    return { orders: cached, newlyPaidCount: 0 }
  }

  const client = mobileBaiShouCloudSessionStore.createApiClient(
    options?.apiBaseUrl || session.apiBaseUrl
  )
  if (typeof (client as { listOrders?: unknown }).listOrders === 'function') {
    try {
      const remoteRes = await client.listOrders()
      if (Array.isArray(remoteRes?.orders) && remoteRes.orders.length > 0) {
        const localByNo = new Map(
          (await mobileBaiShouCloudSessionStore.listOrderRecords()).map((o) => [o.outTradeNo, o])
        )
        for (const remoteItem of [...remoteRes.orders].reverse()) {
          if (!remoteItem?.outTradeNo) continue
          await mobileBaiShouCloudSessionStore.upsertOrderRecord(
            mergeCloudOrderRecord(remoteItem, localByNo.get(remoteItem.outTradeNo))
          )
        }
      }
    } catch {
      // 网络异常或离线时优雅回退本地订单缓存
    }
  }

  const records = await mobileBaiShouCloudSessionStore.listOrderRecords()
  if (records.length === 0) {
    return { orders: records, newlyPaidCount: 0 }
  }

  const pendingItems = records.filter(
    (item) =>
      item.status === 'pending' && item.channel !== 'redeem_code' && Boolean(item.outTradeNo)
  )
  if (pendingItems.length === 0) {
    return { orders: records, newlyPaidCount: 0 }
  }

  let newlyPaidCount = 0
  let newlyPaidMembershipCount = 0
  const patches: BaiShouCloudOrderRecordDto[] = []

  await limitExecute(pendingItems, ORDER_STATUS_POLL_CONCURRENCY, async (item) => {
    try {
      const ch = resolveMobileOrderPollChannel(item)
      const st = await client.getOrderStatus(item.outTradeNo, ch)
      const nextChannel = st.channel ?? item.channel
      const nextRequestedChannel = st.requestedChannel ?? item.requestedChannel ?? null
      const nextStatus = st.status
      const nextPaidAt =
        st.paidAt ?? (nextStatus === 'paid' ? new Date().toISOString() : item.paidAt)

      if (
        nextStatus !== item.status ||
        nextChannel !== item.channel ||
        nextRequestedChannel !== item.requestedChannel ||
        nextPaidAt !== item.paidAt
      ) {
        if (nextStatus === 'paid' && item.status !== 'paid') {
          newlyPaidCount += 1
          if (!isBaiShouCloudAddonPlanId(st.planId || item.planId)) {
            newlyPaidMembershipCount += 1
          }
        }
        patches.push({
          ...item,
          channel: nextChannel,
          requestedChannel: nextRequestedChannel,
          amountCents: st.amountCents || item.amountCents,
          status: nextStatus,
          paidAt: nextPaidAt
        })
      }
    } catch {
      // 网络抖动保留本地 pending 记录，下次继续对账
    }
  })

  for (const patched of patches) {
    await mobileBaiShouCloudSessionStore.upsertOrderRecord(patched)
    if (patched.status === 'paid') {
      const matchedPlan = BAISHOU_CLOUD_FALLBACK_PLANS.find((p) => p.planId === patched.planId)
      const ch = resolveMobileOrderPollChannel(patched) ?? 'alipay'
      if (matchedPlan) {
        await settleMobileCloudPaidOrder({
          outTradeNo: patched.outTradeNo,
          apiBaseUrl: options?.apiBaseUrl || session.apiBaseUrl,
          plan: matchedPlan,
          channel: ch,
          orderStatus: {
            channel: patched.channel,
            requestedChannel: patched.requestedChannel,
            amountCents: patched.amountCents,
            paidAt: patched.paidAt
          }
        })
      }
    }
  }

  if (newlyPaidMembershipCount > 0) {
    await mobileBaiShouCloudSessionStore.setSubscriptionStatus('active')
    emitMobileCloudAutoSyncTrigger('subscription-renewed')
  }

  const updated = await mobileBaiShouCloudSessionStore.listOrderRecords()
  return {
    orders: updated,
    newlyPaidCount
  }
}
