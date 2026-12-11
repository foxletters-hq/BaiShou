import React from 'react'
import { Text, View } from 'react-native'
import { Sparkles } from 'lucide-react-native'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type {
  BaiShouCloudAccountOverviewDto,
  BaiShouCloudSessionStateDto,
  BaiShouCloudUpdateProfileResultDto,
  BaiShouCloudUserTitleDto
} from '@baishou/shared'
import { Button, type useNativeTheme } from '@baishou/ui/native'
import { officialCloudAccountCardStyles as styles } from './official-cloud-account-card.styles'
import type { DownloadQuotaHelpBreakdown } from './official-cloud-quota-help.util'

type ThemeColors = ReturnType<typeof useNativeTheme>['colors']

export function buildMobileProfileCachePatch(
  updated: BaiShouCloudUpdateProfileResultDto,
  field: 'avatarUrl' | 'nickname'
): Partial<NonNullable<BaiShouCloudSessionStateDto['user']>> {
  const nextEquipped = updated.user?.equippedTitle ?? updated.equippedTitle
  const value = updated.user?.[field] !== undefined ? updated.user[field] : updated[field]
  return {
    [field]: value,
    ...(nextEquipped !== undefined ? { equippedTitle: nextEquipped } : {})
  }
}

export function resolveMobileEffectiveEquippedTitle(params: {
  optimisticTitle: {
    baseOverviewUser: unknown
    userId: string | null
    title: BaiShouCloudUserTitleDto | null
  } | null
  cloudUserId: string | null
  overviewUser: BaiShouCloudAccountOverviewDto['user'] | undefined
  sessionEquippedTitle: BaiShouCloudUserTitleDto | null | undefined
}): BaiShouCloudUserTitleDto | null {
  const { optimisticTitle, cloudUserId, overviewUser, sessionEquippedTitle } = params
  if (
    optimisticTitle !== null &&
    optimisticTitle.userId === cloudUserId &&
    optimisticTitle.baseOverviewUser === overviewUser
  ) {
    return optimisticTitle.title
  }
  return overviewUser?.equippedTitle !== undefined
    ? overviewUser.equippedTitle
    : (sessionEquippedTitle ?? null)
}

export function resolveMobileAccountSyncStatusText(params: {
  isSubActive: boolean
  isSubExpired: boolean
  isAutoSyncing: boolean
  isCloudSwitchOn: boolean
  t: TFunction
}): string {
  const { isSubActive, isSubExpired, isAutoSyncing, isCloudSwitchOn, t } = params
  if (!isSubActive) {
    return isSubExpired
      ? t('official_cloud.sync_status_expired_paused', '会员已到期 · 自动同步已暂停')
      : t('official_cloud.sync_status_unsubscribed', '未开通订阅')
  }
  if (isAutoSyncing) return t('official_cloud.auto_sync_running', '官方自动同步中…')
  return isCloudSwitchOn
    ? t('official_cloud.auto_sync_standby', '自动同步已开启')
    : t('official_cloud.auto_sync_paused', '自动云同步未开启')
}

export interface OfficialCloudMobileDownloadHelpContentProps {
  help: DownloadQuotaHelpBreakdown
  addonColor: string
  colors: ThemeColors
}

export const OfficialCloudMobileDownloadHelpContent: React.FC<
  OfficialCloudMobileDownloadHelpContentProps
> = ({ help, addonColor, colors }) => (
  <View style={styles.downloadHelpWrap}>
    <Text style={[styles.downloadHelpTitle, { color: colors.textPrimary }]}>{help.title}</Text>
    <View style={styles.downloadHelpList}>
      <Text style={[styles.downloadHelpItem, { color: colors.textPrimary }]}>{help.baseLine}</Text>
      {help.resetLine ? (
        <Text style={[styles.downloadHelpItem, { color: colors.textSecondary }]}>
          {help.resetLine}
        </Text>
      ) : null}
      <Text style={[styles.downloadHelpItem, { color: addonColor }]}>{help.addonLine}</Text>
    </View>
    <View style={[styles.downloadHelpDivider, { backgroundColor: colors.borderSubtle }]} />
    <Text style={[styles.caption, { color: colors.textSecondary }]}>{help.ruleHint}</Text>
  </View>
)

export interface OfficialCloudMobileUnsubscribedBannerProps {
  isOfflineWithoutOverview: boolean
  isSyncingInitialSub: boolean
  overviewError: string | null
  refreshing: boolean
  colors: ThemeColors
  onRefresh: () => void
  onJumpToPlans: () => void
}

export const OfficialCloudMobileUnsubscribedBanner: React.FC<
  OfficialCloudMobileUnsubscribedBannerProps
> = ({
  isOfflineWithoutOverview,
  isSyncingInitialSub,
  overviewError,
  refreshing,
  colors,
  onRefresh,
  onJumpToPlans
}) => {
  const { t } = useTranslation()

  if (isOfflineWithoutOverview) {
    return (
      <View
        style={[
          styles.unsubscribedCard,
          { backgroundColor: colors.bgSurface, borderColor: colors.warning }
        ]}
      >
        <View style={styles.flex1}>
          <Text style={[styles.unsubTitle, { color: colors.textPrimary }]}>
            {t('official_cloud.member_plaque_offline_title', '暂无法连接白守云服务')}
          </Text>
          <Text style={[styles.caption, { color: colors.textSecondary }]} numberOfLines={3}>
            {overviewError}
          </Text>
        </View>
        <Button
          variant="outline"
          size="sm"
          onPress={onRefresh}
          isLoading={refreshing}
          isDisabled={refreshing}
        >
          {t('official_cloud.btn_refresh_overview', '刷新状态')}
        </Button>
      </View>
    )
  }

  return (
    <View
      style={[
        styles.unsubscribedCard,
        { backgroundColor: colors.bgSurface, borderColor: colors.borderSubtle }
      ]}
    >
      <View style={styles.flex1}>
        <View style={styles.memberTitleRow}>
          <Sparkles size={16} color={colors.primary} strokeWidth={2} />
          <Text style={[styles.unsubTitle, { color: colors.textPrimary }]}>
            {isSyncingInitialSub
              ? t('official_cloud.member_plaque_syncing_title', '正在同步云端账户与会员状态…')
              : t('official_cloud.tier_none', '尚未开通官方云套餐')}
          </Text>
        </View>
        <Text style={[styles.caption, { color: colors.textSecondary }]}>
          {isSyncingInitialSub
            ? t(
                'official_cloud.member_plaque_syncing_desc',
                '正在从云端同步最新会员期限与配额明细…'
              )
            : t(
                'official_cloud.unsub_jump_hint',
                '开通后即可畅享无感自动云同步、端到端加密与 30 天版本回退。'
              )}
        </Text>
      </View>
      {!isSyncingInitialSub && (
        <Button variant="primary" size="sm" onPress={onJumpToPlans}>
          {t('official_cloud.btn_jump_subscribe', '开通会员')}
        </Button>
      )}
    </View>
  )
}
