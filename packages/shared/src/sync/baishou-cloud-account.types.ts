/**
 * 白守官方云同步（BaiShou Cloud）账户、零知识密钥信封、设备与计费共享契约。
 * 严格对齐后端 `src/schemas/*.schema.ts` 与 `src/services/*.service.ts`。
 */

export const DEFAULT_BAISHOU_CLOUD_API_URL = 'https://sync.foxletters.com'
export const LOCAL_DEV_BAISHOU_CLOUD_API_URL = 'http://127.0.0.1:3100'
export const DEFAULT_BAISHOU_CLOUD_USER_AGREEMENT_VERSION = '2026-12-01'

export type BaiShouCloudPlatform = 'windows' | 'macos' | 'linux' | 'android' | 'ios'

export type BaiShouCloudSendCodePurpose =
  | 'login_or_register'
  | 'reset_password'
  | 'delete_account'
  | 'verify_identity'

export type BaiShouCloudVerifyIdentityInput =
  | { mode: 'password'; password: string }
  | { mode: 'code'; code: string }

export interface BaiShouCloudVerifyIdentityResultDto {
  verified: boolean
  verifiedAt: string
}

export type BaiShouCloudUpdateAccountPasswordInput =
  | { mode: 'current_password'; currentPassword: string; newPassword: string }
  | { mode: 'code'; code: string; newPassword: string }

export interface BaiShouCloudUpdateAccountPasswordResultDto {
  passwordUpdated: boolean
  hasPassword: boolean
  revokedOtherSessions: number
}

export type BaiShouCloudRecoveryKeyVerifyPayload =
  | { mode: 'account_password'; password: string }
  | { mode: 'email_code'; code: string }
  | { mode: 'master_password'; masterPassword: string }

export interface BaiShouCloudDeviceMetadata {
  deviceId: string
  deviceName: string
  platform: BaiShouCloudPlatform
  appVersion: string
}

import type { BaiShouCloudUserTitleDto } from './baishou-cloud-keepsakes.types'

export * from './baishou-cloud-keepsakes.types'

export interface BaiShouCloudUserDto {
  id: string
  email: string
  nickname: string | null
  avatarUrl: string | null
  hasE2eeMasterKey: boolean
  hasPassword?: boolean
  equippedTitle?: BaiShouCloudUserTitleDto | null
  createdAt?: string
  deletionRequestedAt?: string | null
  deletionScheduledAt?: string | null
}

export interface BaiShouCloudAccountDeletionStateDto {
  deletionRequestedAt: string | null
  deletionScheduledAt: string | null
}

export interface BaiShouCloudLegalAgreementDto {
  version: string
  updatedAt?: string
  title?: string
  markdown: string
}

export interface BaiShouCloudAuthTokenDto {
  accessToken: string
  refreshToken: string
  expiresInSeconds: number
  user: BaiShouCloudUserDto
}

export type BaiShouCloudSubscriptionStatus =
  | 'inactive'
  | 'active'
  | 'expired_readonly'
  | 'expired_frozen'
  | 'expired_purged'

export type BaiShouCloudPlanId =
  | 'sakura_monthly'
  | 'sakura_quarterly'
  | 'sakura_yearly'
  | 'breeze_monthly'
  | 'breeze_quarterly'
  | 'breeze_yearly'
  | 'amber_monthly'
  | 'amber_quarterly'
  | 'amber_yearly'
  | 'serene_monthly'
  | 'serene_quarterly'
  | 'serene_yearly'
  | 'addon_download_10gb'

export type BaiShouCloudPlanTier = 'sakura' | 'breeze' | 'amber' | 'serene' | 'addon'

export type BaiShouCloudBillingCycle = 'monthly' | 'quarterly' | 'yearly' | 'one_time'

export type BaiShouCloudPlanBadge = 'Lite' | 'Standard' | 'Pro' | 'Ultra' | 'Addon'

export interface BaiShouCloudPlanSpecDto {
  planId: BaiShouCloudPlanId
  tier: BaiShouCloudPlanTier
  icon: string
  badge: BaiShouCloudPlanBadge
  name: string
  priceCents: number
  monthlyAnchorCents: number
  currency: 'CNY'
  billingCycle: BaiShouCloudBillingCycle
  durationDays: number
  storageQuotaBytes: number
  historyQuotaBytes: number
  historyRetentionDays: number
  maxHistoryVersionsPerFile: number
  monthlyDownloadQuotaBytes: number
  maxSingleFileSizeBytes: number
  maxDevices: number
  description: string
}

export interface BaiShouCloudSubscriptionDto {
  planId: string | null
  status: BaiShouCloudSubscriptionStatus
  storageQuotaBytes: number
  storageUsedBytes: number
  historyQuotaBytes: number
  historyUsedBytes: number
  historyRetentionDays: number
  historyMaxVersions?: number
  monthlyDownloadQuotaBytes: number
  monthlyDownloadUsedBytes: number
  downloadQuotaResetAt?: string | null
  addonDownloadQuotaBytes?: number
  addonDownloadUsedBytes?: number
  addonDownloadRemainingBytes?: number
  addonDownloadExpiresAt?: string | null
  maxDevices: number
  maxSingleFileSizeBytes: number
  headRevision: number
  currentPeriodEnd: string | null
  readonlyPeriodEnd: string | null
  frozenPeriodEnd: string | null
}

export interface BaiShouCloudAccountOverviewDto {
  user: BaiShouCloudUserDto & {
    createdAt: string
    equippedTitle?: BaiShouCloudUserTitleDto | null
  }
  subscription: BaiShouCloudSubscriptionDto | null
  activeDeviceCount: number
}

export interface BaiShouCloudDeviceItemDto {
  deviceId: string
  deviceName: string
  platform: BaiShouCloudPlatform
  appVersion: string
  lastIp: string | null
  lastActiveAt: string
  isCurrentDevice: boolean
}

export type BaiShouCloudKdfAlgorithm = 'argon2id' | 'pbkdf2-sha256'

export interface BaiShouCloudKeyEnvelopeDto {
  kdfAlgorithm: string
  kdfSaltHex: string
  kdfParams: { memoryKb?: number; iterations: number; parallelism?: number }
  encryptedMasterKeyBase64: string
  masterKeyNonceHex: string
  keyVerifyHash: string
  keyVersion: number
  updatedAt: string
}

export interface BaiShouCloudUpsertKeyEnvelopeInput {
  kdfAlgorithm: BaiShouCloudKdfAlgorithm
  kdfSaltHex: string
  kdfParams: { memoryKb?: number; iterations: number; parallelism?: number }
  encryptedMasterKeyBase64: string
  masterKeyNonceHex: string
  keyVerifyHash: string
  expectedKeyVersion?: number
}

export interface BaiShouCloudKeyEnvelopeStatusDto {
  hasRemoteEnvelope: boolean
  unlocked: boolean
  keyVersion: number | null
  kdfAlgorithm: string | null
  updatedAt: string | null
}

export type BaiShouCloudPayChannel = 'wechat' | 'alipay'

export interface BaiShouCloudCreateCheckoutInput {
  planId: BaiShouCloudPlanId | string
  channel?: BaiShouCloudPayChannel
  outTradeNo?: string
  idempotencyKey?: string
}

export interface BaiShouCloudCheckoutResultDto {
  outTradeNo: string
  planId: BaiShouCloudPlanId
  channel: BaiShouCloudPayChannel | 'redeem_code' | null
  requestedChannel?: BaiShouCloudPayChannel | null
  amountCents: number
  currency?: 'CNY'
  status?: BaiShouCloudOrderStatus
  payUrlOrQrCode: string | null
  channelPayUrls?: Partial<Record<BaiShouCloudPayChannel, string>>
  expiresAt: string
}

export type BaiShouCloudOrderStatus = 'pending' | 'paid' | 'closed' | 'refunded'

export interface BaiShouCloudOrderStatusDto {
  outTradeNo: string
  planId: BaiShouCloudPlanId
  channel: BaiShouCloudPayChannel | 'redeem' | 'redeem_code' | null
  requestedChannel?: BaiShouCloudPayChannel | null
  amountCents: number
  status: BaiShouCloudOrderStatus
  paidAt: string | null
  createdAt: string
}

export interface BaiShouCloudOrderRecordDto {
  outTradeNo: string
  planId: BaiShouCloudPlanId
  planName?: string
  channel: BaiShouCloudPayChannel | 'redeem' | 'redeem_code' | null
  requestedChannel?: BaiShouCloudPayChannel | null
  amountCents: number
  status: BaiShouCloudOrderStatus
  paidAt: string | null
  createdAt: string
}

export interface BaiShouCloudRedeemResultDto {
  planId: BaiShouCloudPlanId
  status: BaiShouCloudSubscriptionStatus
  currentPeriodEnd: string | null
  readonlyPeriodEnd?: string | null
  frozenPeriodEnd?: string | null
  storageQuotaBytes: number
  historyQuotaBytes: number
  monthlyDownloadQuotaBytes: number
  addonDownloadQuotaBytes?: number
  addonDownloadUsedBytes?: number
  addonDownloadExpiresAt?: string | null
  convertedBonusMs?: number
  addonBytesApplied?: number
  maxDevices: number
}

export interface BaiShouCloudUpdateProfileInput {
  nickname?: string | null
  avatarUrl?: string | null
}

export interface BaiShouCloudUpdateProfileResultDto {
  nickname: string | null
  avatarUrl: string | null
  equippedTitle?: BaiShouCloudUserTitleDto | null
  user?: BaiShouCloudUserDto
}

export interface BaiShouCloudSessionStateDto {
  apiBaseUrl: string
  loggedIn: boolean
  unlocked: boolean
  deviceId: string
  user: BaiShouCloudUserDto | null
  subscriptionStatus?: BaiShouCloudSubscriptionStatus | null
  userExplicitlyDisabledSync?: boolean
  lastSyncedAt?: string | null
}

const GB = 1024 * 1024 * 1024
const MB = 1024 * 1024

function makeSeasonalSkus(
  tier: 'sakura' | 'breeze' | 'amber' | 'serene',
  icon: '🌸' | '🎐' | '🍂' | '⛄',
  badge: 'Lite' | 'Standard' | 'Pro' | 'Ultra',
  titlePrefix: string,
  monthlyPriceCents: number,
  storageQuotaBytes: number,
  historyQuotaBytes: number,
  monthlyDownloadQuotaBytes: number,
  singleFileMb: number,
  maxDevices: number,
  description: string
): BaiShouCloudPlanSpecDto[] {
  const cycles: Array<{
    cycle: 'monthly' | 'quarterly' | 'yearly'
    suffix: string
    mult: number
    days: number
  }> = [
    { cycle: 'monthly', suffix: '月付', mult: 1, days: 31 },
    { cycle: 'quarterly', suffix: '季付', mult: 3, days: 93 },
    { cycle: 'yearly', suffix: '年付', mult: 10, days: 366 }
  ]
  return cycles.map((c) => ({
    planId: `${tier}_${c.cycle}` as BaiShouCloudPlanId,
    tier,
    icon,
    badge,
    name: `${titlePrefix}（${c.suffix}）`,
    priceCents: monthlyPriceCents * c.mult,
    monthlyAnchorCents: monthlyPriceCents,
    currency: 'CNY',
    billingCycle: c.cycle,
    durationDays: c.days,
    storageQuotaBytes,
    historyQuotaBytes,
    historyRetentionDays: 30,
    maxHistoryVersionsPerFile: 5,
    monthlyDownloadQuotaBytes,
    maxSingleFileSizeBytes: singleFileMb * MB,
    maxDevices,
    description
  }))
}

/**
 * 与后端 `SUBSCRIPTION_PLANS` 字节级一致的兜底套餐列表（优先消费 `GET /v1/billing/plans` 实时数据）。
 * 四季套餐：🌸 春樱 · Sakura / 🎐 夏风 · Breeze / 🍂 秋晓 · Amber / ⛄ 冬晴 · Serene + 下载流量加油包。
 */
export const BAISHOU_CLOUD_FALLBACK_PLANS: BaiShouCloudPlanSpecDto[] = [
  ...makeSeasonalSkus(
    'sakura',
    '🌸',
    'Lite',
    '春樱 · Sakura',
    520,
    200 * MB,
    200 * MB,
    1 * GB,
    50,
    2,
    '春日樱绽：200MB 云端加密存储空间（纯文本可容纳约两千万字记忆，或约 200 张高清压缩插图），当月下载流量 1GB，支持 2 台设备互通与 30 天历史版本回退'
  ),
  ...makeSeasonalSkus(
    'breeze',
    '🎐',
    'Standard',
    '夏风 · Breeze',
    1200,
    2 * GB,
    2 * GB,
    5 * GB,
    100,
    4,
    '仲夏凉风：2GB 云端加密存储空间（约可容纳 2,000+ 张高清压缩插图与数亿字文本，日常图文多年无忧），当月下载流量 5GB，支持 4 台设备互通与 30 天历史版本回退'
  ),
  ...makeSeasonalSkus(
    'amber',
    '🍂',
    'Pro',
    '秋晓 · Amber',
    1800,
    6 * GB,
    6 * GB,
    15 * GB,
    200,
    6,
    '秋日琥珀天光：6GB 云端加密存储空间（约可容纳 6,000+ 张高清压缩插图，适合多小窝与高频晒图记录），当月下载流量 15GB，支持 6 台设备互通与 30 天历史版本回退'
  ),
  ...makeSeasonalSkus(
    'serene',
    '⛄',
    'Ultra',
    '冬晴 · Serene',
    3200,
    20 * GB,
    15 * GB,
    40 * GB,
    500,
    10,
    '冬雪初晴：20GB 云端加密存储空间（约可容纳 20,000+ 张高清压缩插图，海量记忆珍藏与深度支持），当月下载流量 40GB，支持 10 台设备互通与 30 天历史版本回退'
  ),
  {
    planId: 'addon_download_10gb',
    tier: 'addon',
    icon: '',
    badge: 'Addon',
    name: '下载流量加油包 · 10GB',
    priceCents: 500,
    monthlyAnchorCents: 500,
    currency: 'CNY',
    billingCycle: 'one_time',
    durationDays: 0,
    storageQuotaBytes: 0,
    historyQuotaBytes: 0,
    historyRetentionDays: 0,
    maxHistoryVersionsPerFile: 0,
    monthlyDownloadQuotaBytes: 10 * GB,
    maxSingleFileSizeBytes: 0,
    maxDevices: 0,
    description:
      '独立下载流量加油包：¥5.00 独立补充 10GB 下载流量（账面 30 天有效，跨月不随基础流量重置清零）；实际下载须处于会员有效期内或到期 30 天只读宽限期内，不改变会员档位，不延长会员期与只读宽限期（宽限期届满停止访问，加油包有效期内续费可恢复剩余额度）'
  }
]

/** 统一解析月度基础下载流量与 30 天独立流量加油包配额状态 */
export interface BaiShouCloudDownloadQuotaState {
  hasIndependentAddon: boolean
  addonQuotaBytes: number
  addonUsedBytes: number
  addonRemainingBytes: number
  addonExpiresAt: string | null
  /** 旧版服务端将加油包并入 monthlyDownloadQuotaBytes 时的兼容推导值 */
  legacyExtraAddonBytes: number
}

/** 从账户订阅状态解析独立流量加油包与兼容月度附加额度 */
export function resolveBaiShouCloudDownloadQuotaState(
  sub: BaiShouCloudSubscriptionDto | null | undefined,
  plans: readonly BaiShouCloudPlanSpecDto[],
  fallbackTier?: BaiShouCloudPlanTier | null
): BaiShouCloudDownloadQuotaState {
  if (!sub) {
    return {
      hasIndependentAddon: false,
      addonQuotaBytes: 0,
      addonUsedBytes: 0,
      addonRemainingBytes: 0,
      addonExpiresAt: null,
      legacyExtraAddonBytes: 0
    }
  }
  const catalog = plans.length > 0 ? plans : BAISHOU_CLOUD_FALLBACK_PLANS
  const matchedPlan =
    (sub.planId ? catalog.find((p) => p.planId === sub.planId) : undefined) ??
    (fallbackTier ? catalog.find((p) => p.tier === fallbackTier) : undefined)
  const baseDownloadQuota = matchedPlan?.monthlyDownloadQuotaBytes ?? 0
  const hasIndependentAddon =
    typeof sub.addonDownloadQuotaBytes === 'number' && sub.addonDownloadQuotaBytes > 0
  const addonQuotaBytes = hasIndependentAddon ? (sub.addonDownloadQuotaBytes ?? 0) : 0
  const addonUsedBytes = hasIndependentAddon ? (sub.addonDownloadUsedBytes ?? 0) : 0
  const addonRemainingBytes = hasIndependentAddon
    ? (sub.addonDownloadRemainingBytes ?? Math.max(0, addonQuotaBytes - addonUsedBytes))
    : 0
  const legacyExtraAddonBytes =
    !hasIndependentAddon &&
    baseDownloadQuota > 0 &&
    sub.monthlyDownloadQuotaBytes > baseDownloadQuota
      ? sub.monthlyDownloadQuotaBytes - baseDownloadQuota
      : 0

  return {
    hasIndependentAddon,
    addonQuotaBytes,
    addonUsedBytes,
    addonRemainingBytes,
    addonExpiresAt: sub.addonDownloadExpiresAt ?? null,
    legacyExtraAddonBytes
  }
}

/** 判断 planId 是否属于独立下载流量加油包（不改变会员档位与订阅到期状态） */
export function isBaiShouCloudAddonPlanId(planId: string | null | undefined): boolean {
  const normalized = (planId ?? '').trim().toLowerCase()
  return (
    normalized === 'addon' || normalized.startsWith('addon_') || normalized.startsWith('addon-')
  )
}

/** 根据 planId 解析套餐季节档位可读标题 */
export function resolveBaiShouCloudTierLabel(planId: string | null | undefined): string {
  if (!planId) return '未开通'
  if (planId.startsWith('sakura')) return '🌸 春樱 · Sakura'
  if (planId.startsWith('breeze')) return '🎐 夏风 · Breeze'
  if (planId.startsWith('amber')) return '🍂 秋晓 · Amber'
  if (planId.startsWith('serene')) return '⛄ 冬晴 · Serene'
  if (planId === 'addon_download_10gb') return '下载流量加油包 · 10GB'
  return planId
}

/**
 * 格式化白守云存储与流量字节数为易读单位（支持 B / KB / MB / GB / TB）。
 * 自动去除整数多余尾零（如 `100 MB`、`2 GB`），同时精准保留小数进度（如 `12.5 MB`、`1.25 GB`）。
 */
export function formatBaiShouCloudBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB'] as const
  let value = bytes
  let idx = 0
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024
    idx += 1
  }
  const resolveDecimals = (unitIdx: number, val: number): number => {
    if (unitIdx === 0) return 0
    if (unitIdx === 1) return val >= 10 ? 0 : 1
    if (unitIdx === 2) return 1
    return val >= 10 ? 1 : 2
  }
  let decimals = resolveDecimals(idx, value)
  let rounded = Number(value.toFixed(decimals))
  if (rounded >= 1024 && idx < units.length - 1) {
    value = rounded / 1024
    idx += 1
    decimals = resolveDecimals(idx, value)
    rounded = Number(value.toFixed(decimals))
  }
  return `${rounded} ${units[idx]}`
}

/** 提取设备 ID 短后缀（最多 8 位，如 `mobile-android-a1b2c3d4e5f60708` → `e5f60708`），便于区分同名设备 */
export function formatBaiShouCloudDeviceIdShort(deviceId: string | null | undefined): string {
  const clean = (deviceId ?? '').trim()
  if (!clean) return ''
  const tail = clean.split(/[-_]/).filter(Boolean).pop() ?? clean
  return tail.length > 8 ? tail.slice(-8) : tail
}
