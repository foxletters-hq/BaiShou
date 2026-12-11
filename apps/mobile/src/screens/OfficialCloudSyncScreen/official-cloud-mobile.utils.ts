import type { TFunction } from 'i18next'
import {
  formatBaiShouCloudBytes,
  normalizeBaiShouCloudClientErrorMessage,
  type BaiShouCloudAccountOverviewDto,
  type BaiShouCloudDeviceItemDto,
  type BaiShouCloudKeyEnvelopeDto,
  type BaiShouCloudPlanSpecDto,
  type BaiShouCloudPlanTier,
  type BaiShouCloudSessionStateDto,
  type BaiShouCloudSubscriptionDto,
  type BaiShouCloudSubscriptionStatus,
  type S3SyncConfig
} from '@baishou/shared'
export { pickAndCompressOfficialCloudAvatarDataUrl } from './official-cloud-avatar.util'

export {
  buildAlipayDeepLink,
  computeOrderValidUntilMs,
  isWeChatNativePayQrUrl,
  launchMobileCheckoutPayUrl,
  mergeChannelUrls,
  resolveMobileCheckoutLaunchButtonLabel,
  resolveMobileCheckoutLaunchNotice,
  type LaunchMobileCheckoutOptions,
  type MobileCheckoutLaunchMode,
  type MobileCheckoutLaunchResult,
  type MobileCheckoutLinkingLike,
  type UnifiedMobileOrderSession
} from './official-cloud-checkout.util'

export async function loadMobileCloudDevicesList(params: {
  apiBaseUrl: string
  createApiClient: (apiBaseUrl?: string) => {
    listDevices: () => Promise<{ devices: BaiShouCloudDeviceItemDto[] }>
  }
  fallbackErrorMsg: string
}): Promise<{ devices: BaiShouCloudDeviceItemDto[]; error: string | null }> {
  try {
    const res = await params.createApiClient(params.apiBaseUrl).listDevices()
    return { devices: res.devices, error: null }
  } catch (err: unknown) {
    return {
      devices: [],
      error: normalizeBaiShouCloudClientErrorMessage(err, params.fallbackErrorMsg)
    }
  }
}

export function canAutoEnableMobileOfficialCloud(params: {
  initializing: boolean
  dbReady: boolean
  hasSyncService: boolean
  session: BaiShouCloudSessionStateDto | null
  subStatus: BaiShouCloudSubscriptionStatus | null | undefined
  explicitlyDisabled: boolean
  syncCfg: S3SyncConfig
  workspaceSwitchRequired?: boolean
}): boolean {
  const {
    initializing,
    dbReady,
    hasSyncService,
    session,
    subStatus,
    explicitlyDisabled,
    syncCfg,
    workspaceSwitchRequired
  } = params
  if (
    initializing ||
    !dbReady ||
    !hasSyncService ||
    !session?.loggedIn ||
    !session.unlocked ||
    subStatus !== 'active' ||
    explicitlyDisabled ||
    workspaceSwitchRequired
  ) {
    return false
  }
  if (syncCfg.target !== 'baishou-cloud' && syncCfg.enabled === true) return false
  if (
    syncCfg.target === 'baishou-cloud' &&
    syncCfg.enabled === true &&
    syncCfg.cloudReady === true &&
    syncCfg.cloudApiBaseUrl === session.apiBaseUrl &&
    (!session.user?.id || syncCfg.cloudUserId === session.user.id)
  ) {
    return false
  }
  return true
}

export async function finishMobileCloudAuthSession(
  store: {
    saveAuthSession: (input: {
      apiBaseUrl: string
      accessToken: string
      refreshToken: string
      expiresInSeconds?: number
      user: NonNullable<BaiShouCloudSessionStateDto['user']>
    }) => Promise<BaiShouCloudSessionStateDto>
    createApiClient: (apiBaseUrl?: string) => {
      getKeyEnvelope: () => Promise<{ envelope: BaiShouCloudKeyEnvelopeDto | null }>
      getEquippedTitle?: () => Promise<{
        equippedTitle: NonNullable<BaiShouCloudSessionStateDto['user']>['equippedTitle']
      }>
    }
    updateCachedUser?: (
      patch: Partial<NonNullable<BaiShouCloudSessionStateDto['user']>>
    ) => Promise<BaiShouCloudSessionStateDto>
    reconcileDekWithEnvelope: (
      envelope: Pick<BaiShouCloudKeyEnvelopeDto, 'keyVerifyHash'> | null | undefined
    ) => Promise<string>
    getSessionState: () => Promise<BaiShouCloudSessionStateDto>
  },
  effectiveUrl: string,
  auth: {
    accessToken: string
    refreshToken: string
    expiresInSeconds?: number
    user: NonNullable<BaiShouCloudSessionStateDto['user']>
  }
): Promise<BaiShouCloudSessionStateDto> {
  let next = await store.saveAuthSession({
    apiBaseUrl: effectiveUrl,
    accessToken: auth.accessToken,
    refreshToken: auth.refreshToken,
    expiresInSeconds: auth.expiresInSeconds,
    user: auth.user
  })
  const authedClient = store.createApiClient(effectiveUrl)
  if (!next.unlocked) {
    try {
      const envRes = await authedClient.getKeyEnvelope()
      const recovered = await store.reconcileDekWithEnvelope(envRes.envelope)
      if (recovered) next = await store.getSessionState()
    } catch {
      // fallback to refreshAll reconciliation
    }
  }
  if (
    next.user?.equippedTitle === undefined &&
    typeof authedClient.getEquippedTitle === 'function' &&
    typeof store.updateCachedUser === 'function'
  ) {
    try {
      const titleRes = await authedClient.getEquippedTitle()
      next = await store.updateCachedUser({ equippedTitle: titleRes.equippedTitle ?? null })
    } catch {
      // fallback to background SWR refresh
    }
  }
  return next
}

export function mergeMobileOverviewWithSessionUser(
  prev: BaiShouCloudAccountOverviewDto | null,
  nextUser: BaiShouCloudSessionStateDto['user']
): BaiShouCloudAccountOverviewDto | null {
  if (!prev || !nextUser || prev.user.id !== nextUser.id) return prev
  return {
    ...prev,
    user: {
      ...prev.user,
      ...nextUser,
      createdAt: nextUser.createdAt ?? prev.user.createdAt
    }
  }
}

export async function performMobileCloudLogoutCleanup(params: {
  store: {
    createApiClient: (apiBaseUrl?: string) => { logout: () => Promise<unknown> }
    createDetachedLogoutClient?: (apiBaseUrl?: string) => { logout: () => Promise<unknown> } | null
    clearAuth: (opts?: { purgeBoundDek?: boolean }) => Promise<BaiShouCloudSessionStateDto>
  }
  apiBaseUrl: string | null | undefined
  isOnline?: boolean
  syncService?: { saveConfig: (cfg: Partial<S3SyncConfig>) => Promise<void> } | null
  syncCfg: S3SyncConfig
  refreshConfigured: () => Promise<void>
  opts?: { purgeBoundDek?: boolean }
}): Promise<BaiShouCloudSessionStateDto> {
  const {
    store,
    apiBaseUrl,
    isOnline = true,
    syncService,
    syncCfg,
    refreshConfigured,
    opts
  } = params
  // 先快照远端注销客户端，再立即清理本地配置与凭据，避免断网/弱网时阻塞 10s 超时
  const remoteLogoutClient =
    isOnline && apiBaseUrl
      ? store.createDetachedLogoutClient
        ? store.createDetachedLogoutClient(apiBaseUrl)
        : store.createApiClient(apiBaseUrl)
      : null
  if (syncService && syncCfg.target === 'baishou-cloud' && syncCfg.enabled) {
    await syncService.saveConfig({ ...syncCfg, enabled: false, cloudReady: false }).catch(() => {})
    await refreshConfigured()
  }
  const cleared = await store.clearAuth({ purgeBoundDek: opts?.purgeBoundDek ?? true })
  if (remoteLogoutClient) {
    void remoteLogoutClient.logout().catch(() => {})
  }
  return cleared
}

export function buildMobileOfficialCloudConfig(
  base: S3SyncConfig,
  apiBaseUrl: string,
  enabled: boolean,
  cloudReady: boolean,
  cloudUserId?: string | null
): S3SyncConfig {
  const resolvedUid = (cloudUserId ?? base.cloudUserId ?? '').trim()
  return {
    ...base,
    enabled,
    target: 'baishou-cloud',
    cloudApiBaseUrl: apiBaseUrl,
    ...(resolvedUid ? { cloudUserId: resolvedUid } : {}),
    cloudReady,
    path: ''
  }
}

const SEASONAL_TIERS: readonly BaiShouCloudPlanTier[] = ['sakura', 'breeze', 'amber', 'serene']

const TIER_RANK: Record<string, number> = {
  sakura: 1,
  breeze: 2,
  amber: 3,
  serene: 4
}

/**
 * 根据 planId 解析套餐档位（对齐桌面端 resolveTierFromPlanId）：
 * 优先匹配套餐目录，未收录的半年卡/兑换码特殊 SKU（如 breeze_semiannual）回退前缀匹配。
 */
export function resolveOfficialCloudTierFromPlanId(
  planId: string | null | undefined,
  catalog: readonly BaiShouCloudPlanSpecDto[]
): BaiShouCloudPlanTier | null {
  if (!planId) return null
  const matched = catalog.find((p) => p.planId === planId)
  if (matched) return matched.tier
  const lower = planId.trim().toLowerCase()
  for (const tier of SEASONAL_TIERS) {
    if (lower === tier || lower.startsWith(`${tier}_`) || lower.startsWith(`${tier}-`)) {
      return tier
    }
  }
  if (lower === 'addon' || lower.startsWith('addon_') || lower.startsWith('addon-')) {
    return 'addon'
  }
  return null
}

export function resolveMobileMemberBannerTitle(params: {
  activeTier: BaiShouCloudPlanTier | null
  sub: BaiShouCloudSubscriptionDto | null
  subStatus: BaiShouCloudSubscriptionStatus | null
  t: TFunction
}): string {
  const { activeTier, sub, subStatus, t } = params
  if (subStatus === 'expired_purged') {
    return t('official_cloud.member_plaque_purged_title', '原订阅已超期且云端数据已清理')
  }
  if (activeTier && sub) {
    return `${formatOfficialCloudTierLabel(activeTier, t)} ${t('official_cloud.member_suffix', '会员')}`
  }
  if (subStatus === 'expired_readonly' || subStatus === 'expired_frozen') {
    return t('official_cloud.sync_status_expired_paused', '会员已到期 · 自动同步已暂停')
  }
  return t('official_cloud.member_plaque_active_tag', '官方云会员守护中')
}

export function resolveMobileMemberBannerDesc(params: {
  sub: BaiShouCloudSubscriptionDto | null
  subStatus: BaiShouCloudSubscriptionStatus | null
  activeDeviceCount?: number
  refreshing: boolean
  overviewError: string | null
  formatShortDate: (iso?: string | null) => string
  t: TFunction
}): string {
  const { sub, subStatus, activeDeviceCount, refreshing, overviewError, formatShortDate, t } =
    params
  if (!sub) {
    return !overviewError && refreshing
      ? t('official_cloud.member_plaque_syncing_desc', '正在从云端同步最新会员期限与配额明细…')
      : t(
          'official_cloud.member_plaque_offline_cached_desc',
          '暂时无法连接云端刷新最新配额明细，请检查网络或服务状态后点击右上角「刷新状态」重试。'
        )
  }
  if (subStatus === 'expired_readonly') {
    return t(
      'official_cloud.sub_grace_banner',
      '订阅处于 30 天只读宽限期（至 {{date}}）：可正常拉取、查看历史版本与下载备份（可用有效加油包补充流量），请及时续费恢复上传；逾期后将停止云端访问并进入自动清理队列，最晚于 7 天内清理完毕。',
      { date: formatShortDate(sub.readonlyPeriodEnd) }
    )
  }
  if (subStatus === 'expired_frozen') {
    return t(
      'official_cloud.sub_frozen_banner',
      '已超过 30 天宽限期，云端访问已停止，数据已进入自动清理队列（最晚于 {{date}} 前完成清除）：清除完成前续费可恢复。',
      { date: formatShortDate(sub.frozenPeriodEnd) }
    )
  }
  if (subStatus === 'expired_purged') {
    return t(
      'official_cloud.sub_purged_banner',
      '原订阅已超期，云端历史密文已按规则清理完毕（本地设备明文不受影响）；重新开通任意订阅方案即可恢复多端云同步。'
    )
  }
  const lines: string[] = []
  if (sub.currentPeriodEnd) {
    lines.push(
      t('official_cloud.sub_expires_at', '有效期至 {{date}}', {
        date: formatShortDate(sub.currentPeriodEnd)
      })
    )
  }
  if (sub.maxDevices) {
    lines.push(
      t('official_cloud.quota_devices_summary', '在线设备 {{used}} / {{max}} 台', {
        used: activeDeviceCount ?? 1,
        max: sub.maxDevices
      })
    )
  }
  return lines.join('\n')
}

export function formatOfficialCloudLocalDate(
  iso: string | null | undefined,
  unsetLabel: string
): string {
  if (!iso) return unsetLabel
  const dt = new Date(iso)
  if (Number.isNaN(dt.getTime())) return iso.slice(0, 10)
  const y = dt.getFullYear()
  const m = String(dt.getMonth() + 1).padStart(2, '0')
  const d = String(dt.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function formatOfficialCloudLocalDateTime(
  iso: string | null | undefined,
  withSeconds = false
): string {
  if (!iso) return ''
  const dt = new Date(iso)
  if (Number.isNaN(dt.getTime())) {
    return iso.slice(0, withSeconds ? 19 : 16).replace('T', ' ')
  }
  const y = dt.getFullYear()
  const m = String(dt.getMonth() + 1).padStart(2, '0')
  const d = String(dt.getDate()).padStart(2, '0')
  const hh = String(dt.getHours()).padStart(2, '0')
  const mm = String(dt.getMinutes()).padStart(2, '0')
  if (!withSeconds) return `${y}-${m}-${d} ${hh}:${mm}`
  const ss = String(dt.getSeconds()).padStart(2, '0')
  return `${y}-${m}-${d} ${hh}:${mm}:${ss}`
}

export function formatOfficialCloudBytes(bytes: number): string {
  return formatBaiShouCloudBytes(bytes)
}

export function resolveMobileTierCapacityHint(
  tier: BaiShouCloudPlanTier | null | undefined,
  t: TFunction
): string | null {
  switch (tier) {
    case 'sakura':
      return t(
        'official_cloud.plan_human_sakura',
        '纯文字轻量记录 · 约两千万字文本或 200 张高清压缩图片'
      )
    case 'breeze':
      return t('official_cloud.plan_human_breeze', '日常图文记录 · 约可存 2,000+ 张高清压缩图片')
    case 'amber':
      return t('official_cloud.plan_human_amber', '高频图文记录 · 约可存 6,000+ 张高清压缩图片')
    case 'serene':
      return t('official_cloud.plan_human_serene', '大容量长期归档 · 约可存 20,000+ 张高清压缩图片')
    default:
      return null
  }
}

export function formatOfficialCloudTierLabel(
  tier: BaiShouCloudPlanTier | null | undefined,
  t: TFunction
): string {
  switch (tier) {
    case 'sakura':
      return t('official_cloud.tier_sakura', '🌸 春樱 · Sakura')
    case 'breeze':
      return t('official_cloud.tier_breeze', '🎐 夏风 · Breeze')
    case 'amber':
      return t('official_cloud.tier_amber', '🍂 秋晓 · Amber')
    case 'serene':
      return t('official_cloud.tier_serene', '⛄ 冬晴 · Serene')
    case 'addon':
      return t('official_cloud.tier_addon', '下载流量加油包 · 10GB')
    default:
      return t('official_cloud.tier_none', '尚未开通官方云套餐')
  }
}

export function resolveMobileTierHeroDisplay(
  tier: BaiShouCloudPlanTier | null | undefined,
  t: TFunction
): { emblem: '🌸' | '🎐' | '🍂' | '⛄' | null; name: string } {
  if (tier === 'breeze') {
    return {
      emblem: '🎐',
      name: t('official_cloud.tier_breeze', '🎐 夏风 · Breeze').replace(/^🎐\s*/, '')
    }
  }
  if (tier === 'amber') {
    return {
      emblem: '🍂',
      name: t('official_cloud.tier_amber', '🍂 秋晓 · Amber').replace(/^🍂\s*/, '')
    }
  }
  if (tier === 'serene') {
    return {
      emblem: '⛄',
      name: t('official_cloud.tier_serene', '⛄ 冬晴 · Serene').replace(/^⛄\s*/, '')
    }
  }
  if (tier === 'addon') {
    return {
      emblem: null,
      name: t('official_cloud.addon_card_title', '下载流量加油包 · 10GB').replace(/^➕\s*/, '')
    }
  }
  return {
    emblem: '🌸',
    name: t('official_cloud.tier_sakura', '🌸 春樱 · Sakura').replace(/^🌸\s*/, '')
  }
}

export function resolvePlanActionKind(
  planTier: BaiShouCloudPlanTier,
  activeTier: BaiShouCloudPlanTier | null,
  subscriptionActive: boolean
): 'renew' | 'upgrade' | 'switch' | 'subscribe' {
  if (!subscriptionActive || !activeTier || planTier === 'addon') {
    return 'subscribe'
  }
  if (planTier === activeTier) {
    return 'renew'
  }
  const planRank = TIER_RANK[planTier] ?? 0
  const activeRank = TIER_RANK[activeTier] ?? 0
  return planRank > activeRank ? 'upgrade' : 'switch'
}

export function isLocalLoopbackIp(rawIp?: string | null): boolean {
  if (!rawIp) return false
  const trimmed = rawIp.trim().toLowerCase()
  return (
    trimmed === '127.0.0.1' ||
    trimmed === '::1' ||
    trimmed === 'localhost' ||
    trimmed === '::ffff:127.0.0.1'
  )
}

export function formatOfficialCloudDeviceIp(
  rawIp: string | null | undefined,
  t: TFunction
): string | null {
  if (!rawIp || !rawIp.trim()) return null
  if (isLocalLoopbackIp(rawIp)) {
    return t('official_cloud.device_ip_local_dev', '本机联调环境 (127.0.0.1)')
  }
  return `IP: ${rawIp.trim()}`
}
