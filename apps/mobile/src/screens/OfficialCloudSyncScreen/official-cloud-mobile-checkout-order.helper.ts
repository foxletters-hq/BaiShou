import type { TFunction } from 'i18next'
import type {
  BaiShouCloudOrderRecordDto,
  BaiShouCloudPayChannel,
  BaiShouCloudPlanSpecDto
} from '@baishou/shared'
import {
  isGlobalMobileCelebrationHostMounted,
  registerMobileCloudPendingOrder,
  settleMobileCloudPaidOrder
} from '../../services/mobile-baishou-cloud-order-poller.service'
import { mobileBaiShouCloudSessionStore } from '../../services/mobile-baishou-cloud-session.store'
import { buildPendingCheckoutOrderRecord } from './official-cloud-checkout.util'

export async function trackAndPersistPendingCheckoutOrder(params: {
  outTradeNo: string
  apiBaseUrl: string
  plan: BaiShouCloudPlanSpecDto
  channel: BaiShouCloudPayChannel
  recordChannel: BaiShouCloudOrderRecordDto['channel']
  requestedChannel: BaiShouCloudPayChannel | null
  amountCents: number
  isRenewal: boolean
  expiresAt: string
  mergeExisting?: boolean
  shouldAbort?: () => boolean
}): Promise<void> {
  registerMobileCloudPendingOrder({
    outTradeNo: params.outTradeNo,
    apiBaseUrl: params.apiBaseUrl,
    plan: params.plan,
    channel: params.channel,
    isRenewal: params.isRenewal,
    expiresAt: params.expiresAt
  })
  const existing = params.mergeExisting
    ? (await mobileBaiShouCloudSessionStore.listOrderRecords()).find(
        (o) => o.outTradeNo === params.outTradeNo
      )
    : undefined
  if (params.shouldAbort?.()) return
  await mobileBaiShouCloudSessionStore.upsertOrderRecord(
    buildPendingCheckoutOrderRecord({
      outTradeNo: params.outTradeNo,
      plan: params.plan,
      amountCents: params.amountCents,
      channel: params.recordChannel,
      requestedChannel: params.requestedChannel,
      existing
    })
  )
}

export async function settleMobileCheckoutPaidWithToast(params: {
  outTradeNo: string
  apiBaseUrl: string
  plan: BaiShouCloudPlanSpecDto
  channel: BaiShouCloudPayChannel
  isRenewal: boolean
  orderStatus: Parameters<typeof settleMobileCloudPaidOrder>[0]['orderStatus']
  shouldAbort?: () => boolean
  showSuccess: (message: string) => void
  t: TFunction
  onPaid: (paidPlan: BaiShouCloudPlanSpecDto) => void
}): Promise<void> {
  const newlySettled = await settleMobileCloudPaidOrder({
    outTradeNo: params.outTradeNo,
    apiBaseUrl: params.apiBaseUrl,
    plan: params.plan,
    channel: params.channel,
    isRenewal: params.isRenewal,
    orderStatus: params.orderStatus
  })
  if (params.shouldAbort?.()) return
  if (newlySettled && !isGlobalMobileCelebrationHostMounted()) {
    params.showSuccess(
      params.t('official_cloud.checkout_paid_toast', '支付成功！云端会员与存储配额已生效')
    )
  }
  params.onPaid(params.plan)
}
