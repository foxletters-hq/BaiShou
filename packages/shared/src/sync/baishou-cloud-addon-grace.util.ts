import type { TFunction } from 'i18next'
import {
  isBaiShouCloudAddonPlanId,
  type BaiShouCloudDownloadQuotaState,
  type BaiShouCloudPlanSpecDto,
  type BaiShouCloudSubscriptionStatus
} from './baishou-cloud-account.types'

/** 只读宽限期临期购买加油包升级为红色强警告的剩余时长阈值（24 小时） */
export const ADDON_READONLY_CRITICAL_THRESHOLD_MS = 24 * 60 * 60 * 1000

const MS_PER_MINUTE = 60 * 1000
const MS_PER_HOUR = 60 * MS_PER_MINUTE
const MS_PER_DAY = 24 * MS_PER_HOUR

export interface BaiShouCloudSubscriptionTimingLike {
  status?: BaiShouCloudSubscriptionStatus | string | null
  currentPeriodEnd?: string | null
  readonlyPeriodEnd?: string | null
  frozenPeriodEnd?: string | null
  addonDownloadQuotaBytes?: number | null
  addonDownloadUsedBytes?: number | null
  addonDownloadRemainingBytes?: number | null
  addonDownloadExpiresAt?: string | null
}

export interface BaiShouCloudReadonlyGraceState {
  effectiveStatus: BaiShouCloudSubscriptionStatus
  isReadonlyGrace: boolean
  readonlyPeriodEnd: string | null
  remainingMs: number | null
  isCriticalUnder24h: boolean
}

export type AddonCheckoutGraceAlertLevel = 'critical' | 'warning'

export interface AddonCheckoutGraceAlertModel {
  level: AddonCheckoutGraceAlertLevel
  remainingMs: number
  readonlyDeadlineIso: string
  remainingDays: number
  remainingLabel: string
  message: string
}

export type IndependentAddonLifecycleKind =
  | 'none'
  | 'active_normal'
  | 'readonly_capped'
  | 'frozen_paused'

function parseIsoEpochMs(iso: string | null | undefined): number | null {
  if (typeof iso !== 'string' || iso.trim().length === 0) return null
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? ms : null
}

function normalizeRawSubscriptionStatus(
  raw: BaiShouCloudSubscriptionStatus | string | null | undefined
): BaiShouCloudSubscriptionStatus {
  if (
    raw === 'active' ||
    raw === 'expired_readonly' ||
    raw === 'expired_frozen' ||
    raw === 'expired_purged' ||
    raw === 'inactive'
  ) {
    return raw
  }
  return 'inactive'
}

/**
 * 解析账户订阅在当前时刻的实时有效状态与 30 天只读宽限期剩余窗口：
 * - 支持服务端已标记 `expired_readonly`；
 * - 支持本地实时判定 `status === 'active' && currentPeriodEnd <= now < readonlyPeriodEnd`；
 * - 当 `readonlyPeriodEnd <= now` 时，本地实时演进为 `expired_frozen`，避免宽限期已过仍误判可下载。
 */
export function resolveBaiShouCloudReadonlyGraceState(
  sub: BaiShouCloudSubscriptionTimingLike | null | undefined,
  fallbackStatus?: BaiShouCloudSubscriptionStatus | string | null,
  nowMs = Date.now()
): BaiShouCloudReadonlyGraceState {
  const rawStatus = normalizeRawSubscriptionStatus(sub?.status ?? fallbackStatus)
  const currentEndMs = parseIsoEpochMs(sub?.currentPeriodEnd)
  const readonlyEndMs = parseIsoEpochMs(sub?.readonlyPeriodEnd)
  const cleanReadonlyIso = sub?.readonlyPeriodEnd?.trim() || null

  if (
    rawStatus === 'inactive' ||
    rawStatus === 'expired_purged' ||
    rawStatus === 'expired_frozen'
  ) {
    return {
      effectiveStatus: rawStatus,
      isReadonlyGrace: false,
      readonlyPeriodEnd: cleanReadonlyIso,
      remainingMs: null,
      isCriticalUnder24h: false
    }
  }

  let effectiveStatus: BaiShouCloudSubscriptionStatus = rawStatus
  if (rawStatus === 'active') {
    if (currentEndMs !== null && currentEndMs <= nowMs) {
      effectiveStatus =
        readonlyEndMs !== null && nowMs >= readonlyEndMs ? 'expired_frozen' : 'expired_readonly'
    }
  } else if (rawStatus === 'expired_readonly') {
    if (readonlyEndMs !== null && nowMs >= readonlyEndMs) {
      effectiveStatus = 'expired_frozen'
    }
  }

  if (effectiveStatus !== 'expired_readonly') {
    return {
      effectiveStatus,
      isReadonlyGrace: false,
      readonlyPeriodEnd: cleanReadonlyIso,
      remainingMs: null,
      isCriticalUnder24h: false
    }
  }

  const remainingMs = readonlyEndMs !== null ? Math.max(0, readonlyEndMs - nowMs) : null
  return {
    effectiveStatus: 'expired_readonly',
    isReadonlyGrace: true,
    readonlyPeriodEnd: cleanReadonlyIso,
    remainingMs,
    isCriticalUnder24h: remainingMs !== null && remainingMs <= ADDON_READONLY_CRITICAL_THRESHOLD_MS
  }
}

/**
 * 判断当前账户是否允许购买 10GB 下载流量加油包：
 * 会员有效期内或 30 天只读宽限期内（哪怕距 `readonlyPeriodEnd` 仅剩不足 1 小时）均允许购买，不拦截临期抢救备份。
 */
export function canPurchaseBaiShouCloudAddon(
  sub: BaiShouCloudSubscriptionTimingLike | null | undefined,
  fallbackStatus?: BaiShouCloudSubscriptionStatus | string | null,
  nowMs = Date.now()
): boolean {
  const grace = resolveBaiShouCloudReadonlyGraceState(sub, fallbackStatus, nowMs)
  return grace.effectiveStatus === 'active' || grace.effectiveStatus === 'expired_readonly'
}

/**
 * 格式化只读宽限期不足/等于 24 小时时的精确剩余时长（如“45 分钟”、“5 小时”或“5 小时 20 分钟”）。
 */
export function formatReadonlyGraceRemainingShort(remainingMs: number, t: TFunction): string {
  const totalMinutes = Math.max(1, Math.ceil(remainingMs / MS_PER_MINUTE))
  if (totalMinutes < 60) {
    return t('official_cloud.addon_grace_remaining_minutes', '{{minutes}} 分钟', {
      minutes: totalMinutes
    })
  }
  const hours = Math.floor(totalMinutes / 60)
  const mins = totalMinutes % 60
  if (mins === 0) {
    return t('official_cloud.addon_grace_remaining_hours', '{{hours}} 小时', { hours })
  }
  return t(
    'official_cloud.addon_grace_remaining_hours_minutes',
    '{{hours}} 小时 {{minutes}} 分钟',
    {
      hours,
      minutes: mins
    }
  )
}

/**
 * 为桌面端与移动端结账弹窗生成「只读宽限期购买流量加油包」分级强预警模型：
 * - `remainingMs <= 24h`：返回 `critical`（红色强警告，精确到小时/分钟）
 * - `remainingMs > 24h`：返回 `warning`（琥珀色警告，展示剩余约 N 天与截止时刻）
 * - 非加油包或非只读宽限期：返回 `null`
 */
export function resolveAddonCheckoutGraceAlert(params: {
  plan: Pick<BaiShouCloudPlanSpecDto, 'planId' | 'tier'> | null | undefined
  sub: BaiShouCloudSubscriptionTimingLike | null | undefined
  t: TFunction
  formatDeadline: (iso: string) => string
  nowMs?: number
}): AddonCheckoutGraceAlertModel | null {
  const { plan, sub, t, formatDeadline, nowMs = Date.now() } = params
  if (!plan || !(plan.tier === 'addon' || isBaiShouCloudAddonPlanId(plan.planId))) {
    return null
  }

  const grace = resolveBaiShouCloudReadonlyGraceState(sub, undefined, nowMs)
  if (
    !grace.isReadonlyGrace ||
    !grace.readonlyPeriodEnd ||
    grace.remainingMs === null ||
    grace.remainingMs <= 0
  ) {
    return null
  }

  const deadline = formatDeadline(grace.readonlyPeriodEnd)
  const remainingLabel = formatReadonlyGraceRemainingShort(grace.remainingMs, t)
  const remainingDays = Math.max(1, Math.ceil(grace.remainingMs / MS_PER_DAY))

  if (grace.remainingMs <= ADDON_READONLY_CRITICAL_THRESHOLD_MS) {
    return {
      level: 'critical',
      remainingMs: grace.remainingMs,
      readonlyDeadlineIso: grace.readonlyPeriodEnd,
      remainingDays,
      remainingLabel,
      message: t(
        'official_cloud.checkout_addon_grace_critical_alert',
        '紧急提示：您的 30 天只读宽限期仅剩 {{remaining}}（将于 {{deadline}} 结束）！流量加油包不会延长只读宽限期与数据清理时间，购买后请立即完成下载备份；宽限期届满将立即停止云端访问（30 天内续费会员可恢复剩余加油包额度）。',
        { remaining: remainingLabel, deadline }
      )
    }
  }

  return {
    level: 'warning',
    remainingMs: grace.remainingMs,
    readonlyDeadlineIso: grace.readonlyPeriodEnd,
    remainingDays,
    remainingLabel,
    message: t(
      'official_cloud.checkout_addon_grace_warning_alert',
      '温馨提示：当前处于只读宽限期（剩余约 {{days}} 天，至 {{deadline}} 截止）。流量加油包不会延长只读宽限期与数据保留时间，请在宽限期结束前完成下载备份；逾期未续费将停止云端访问（30 天内续费会员可继续使用剩余额度）。',
      { days: remainingDays, deadline }
    )
  }
}

/**
 * 解析未过期独立加油包在当前订阅生命周期下的展示分类：
 * - `readonly_capped`：处于只读宽限期且 `readonlyPeriodEnd` 早于加油包账面到期时间；
 * - `frozen_paused`：已进入 `expired_frozen`（宽限期已届满），但加油包账面 30 天尚未到期；
 * - `active_normal`：常规可用状态；
 * - `none`：无独立加油包。
 */
export function resolveIndependentAddonLifecycleKind(params: {
  sub: BaiShouCloudSubscriptionTimingLike | null | undefined
  quotaState: Pick<BaiShouCloudDownloadQuotaState, 'hasIndependentAddon' | 'addonExpiresAt'>
  nowMs?: number
}): IndependentAddonLifecycleKind {
  const { sub, quotaState, nowMs = Date.now() } = params
  if (!quotaState.hasIndependentAddon) {
    return 'none'
  }

  const grace = resolveBaiShouCloudReadonlyGraceState(sub, undefined, nowMs)
  const readonlyEndMs = parseIsoEpochMs(sub?.readonlyPeriodEnd)
  const addonEndMs = parseIsoEpochMs(quotaState.addonExpiresAt)

  if (grace.effectiveStatus === 'expired_frozen') {
    const isBookStillValid =
      addonEndMs === null ||
      addonEndMs > nowMs ||
      (readonlyEndMs !== null && addonEndMs > readonlyEndMs)
    return isBookStillValid ? 'frozen_paused' : 'none'
  }

  if (grace.effectiveStatus === 'expired_readonly') {
    if (readonlyEndMs !== null && (addonEndMs === null || readonlyEndMs < addonEndMs)) {
      return 'readonly_capped'
    }
  }

  return 'active_normal'
}
