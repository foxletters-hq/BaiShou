import type {
  BaiShouCloudAccountOverviewDto,
  BaiShouCloudOrderRecordDto,
  BaiShouCloudOrderStatusDto,
  BaiShouCloudPayChannel,
  BaiShouCloudPlanSpecDto
} from '@baishou/shared'

export const FAST_POLL_WINDOW_MS = 3 * 60 * 1000
export const FAST_POLL_INTERVAL_MS = 3_000
export const SLOW_POLL_INTERVAL_MS = 8_000
export const SUPERSEDED_POLL_INTERVAL_MS = 6_000
export const SUPERSEDED_RETENTION_MS = 90 * 1000
export const DEFAULT_ORDER_TTL_MS = 30 * 60 * 1000
export const EXPIRY_GRACE_MS = 60 * 1000

export interface TrackedMobileCloudOrder {
  outTradeNo: string
  apiBaseUrl: string
  userId: string | null
  plan: BaiShouCloudPlanSpecDto
  channel: BaiShouCloudPayChannel
  isRenewal: boolean
  createdAtMs: number
  expiresAtMs: number
  lastPolledAtMs: number
  launchedExternalPay: boolean
  supersededAtMs: number | null
}

export interface RegisterMobilePendingOrderInput {
  outTradeNo: string
  apiBaseUrl: string
  plan: BaiShouCloudPlanSpecDto
  channel: BaiShouCloudPayChannel
  isRenewal?: boolean
  expiresAt?: string | null
  launchedExternalPay?: boolean
}

export interface SettleMobilePaidOrderInput {
  outTradeNo: string
  apiBaseUrl: string
  plan: BaiShouCloudPlanSpecDto
  channel: BaiShouCloudPayChannel
  isRenewal?: boolean
  orderStatus?: Pick<BaiShouCloudOrderStatusDto, 'channel' | 'requestedChannel' | 'amountCents'> & {
    paidAt?: string | null
  }
}

export type MobileCloudOrderLifecycleEvent =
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

export function resolveMobileOrderPollIntervalMs(
  entry: TrackedMobileCloudOrder,
  nowMs: number
): number {
  if (entry.supersededAtMs !== null) {
    return SUPERSEDED_POLL_INTERVAL_MS
  }
  return nowMs - entry.createdAtMs < FAST_POLL_WINDOW_MS
    ? FAST_POLL_INTERVAL_MS
    : SLOW_POLL_INTERVAL_MS
}

export function buildMobilePollerSettledRecord(
  outTradeNo: string,
  plan: BaiShouCloudPlanSpecDto,
  fallbackChannel: BaiShouCloudPayChannel,
  settledStatus: 'paid' | 'closed',
  st?: Pick<BaiShouCloudOrderStatusDto, 'channel' | 'requestedChannel' | 'amountCents'> & {
    paidAt?: string | null
  },
  existingCreatedAt?: string
): BaiShouCloudOrderRecordDto {
  const nowIso =
    settledStatus === 'paid' ? (st?.paidAt ?? new Date().toISOString()) : new Date().toISOString()
  return {
    outTradeNo,
    planId: plan.planId,
    planName: plan.name,
    channel: settledStatus === 'paid' ? (st?.channel ?? fallbackChannel) : null,
    ...(settledStatus === 'paid'
      ? { requestedChannel: st?.requestedChannel ?? fallbackChannel }
      : {}),
    amountCents: st?.amountCents || plan.priceCents,
    status: settledStatus,
    createdAt: existingCreatedAt ?? nowIso,
    paidAt: settledStatus === 'paid' ? nowIso : null
  }
}
