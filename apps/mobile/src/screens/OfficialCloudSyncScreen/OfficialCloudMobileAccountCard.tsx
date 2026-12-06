import React, { useState } from 'react'
import { Image, Text, TouchableOpacity, View } from 'react-native'
import { BookMarked, Camera, Crown, Pencil } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import {
  normalizeBaiShouCloudClientErrorMessage,
  type BaiShouCloudAccountOverviewDto,
  type BaiShouCloudPlanSpecDto,
  type BaiShouCloudPlanTier,
  type BaiShouCloudSessionStateDto,
  type BaiShouCloudUserTitleDto
} from '@baishou/shared'
import {
  Button,
  CloudUserTitleBadge,
  HelpTooltip,
  resolveKeepsakeLeatherTheme,
  useNativeTheme,
  useNativeToast
} from '@baishou/ui/native'
import { mobileBaiShouCloudSessionStore } from '../../services/mobile-baishou-cloud-session.store'
import { OfficialCloudMobileDeletionSection } from './OfficialCloudMobileDeletionSection'
import {
  buildMobileProfileCachePatch,
  OfficialCloudMobileDownloadHelpContent,
  OfficialCloudMobileUnsubscribedBanner,
  resolveMobileAccountSyncStatusText,
  resolveMobileEffectiveEquippedTitle
} from './OfficialCloudMobileDownloadHelpContent'
import { OfficialCloudMobileAccountPasswordModal } from './OfficialCloudMobileAccountPasswordModal'
import { OfficialCloudMobileKeepsakeModal } from './OfficialCloudMobileKeepsakeModal'
import { OfficialCloudMobileNicknameModal } from './OfficialCloudMobileNicknameModal'
import { officialCloudAccountCardStyles as styles } from './official-cloud-account-card.styles'
import { buildDownloadQuotaHelpBreakdown } from './official-cloud-quota-help.util'
import {
  formatOfficialCloudBytes,
  formatOfficialCloudLocalDate,
  pickAndCompressOfficialCloudAvatarDataUrl,
  resolveMobileMemberBannerDesc,
  resolveMobileMemberBannerTitle,
  resolveOfficialCloudTierFromPlanId
} from './official-cloud-mobile.utils'

type ThemeColors = ReturnType<typeof useNativeTheme>['colors']

export interface OfficialCloudMobileAccountCardProps {
  session: BaiShouCloudSessionStateDto
  overview: BaiShouCloudAccountOverviewDto | null
  overviewError?: string | null
  plans: BaiShouCloudPlanSpecDto[]
  colors: ThemeColors
  isAutoSyncing: boolean
  isCloudSwitchOn: boolean
  refreshing?: boolean
  loggingOut?: boolean
  onRefresh: () => void
  onLogout: () => void
  onJumpToPlans: () => void
  onProfileUpdated: (nextSession: BaiShouCloudSessionStateDto) => void
}

export const OfficialCloudMobileAccountCard: React.FC<OfficialCloudMobileAccountCardProps> = ({
  session,
  overview,
  overviewError = null,
  plans,
  colors,
  isAutoSyncing,
  isCloudSwitchOn,
  refreshing = false,
  loggingOut = false,
  onRefresh,
  onLogout,
  onJumpToPlans,
  onProfileUpdated
}) => {
  const { t } = useTranslation()
  const { isDark } = useNativeTheme()
  const leatherTheme = resolveKeepsakeLeatherTheme(isDark)
  const toast = useNativeToast()

  const [uploadingAvatar, setUploadingAvatar] = useState(false)
  const [nicknameModalOpen, setNicknameModalOpen] = useState(false)
  const [nicknameDraft, setNicknameDraft] = useState('')
  const [savingNickname, setSavingNickname] = useState(false)
  const [keepsakeModalOpen, setKeepsakeModalOpen] = useState(false)
  const [passwordModalOpen, setPasswordModalOpen] = useState(false)
  const [optimisticTitle, setOptimisticTitle] = useState<{
    baseOverviewUser: unknown
    userId: string | null
    title: BaiShouCloudUserTitleDto | null
  } | null>(null)

  const cloudUser = overview?.user ?? session.user
  const equippedTitle = resolveMobileEffectiveEquippedTitle({
    optimisticTitle,
    cloudUserId: cloudUser?.id ?? null,
    overviewUser: overview?.user,
    sessionEquippedTitle: session.user?.equippedTitle
  })
  const avatarUrl = cloudUser?.avatarUrl ?? null
  const displayNickname =
    cloudUser?.nickname?.trim() ||
    cloudUser?.email?.split('@')[0] ||
    t('official_cloud.default_user_name', '白守云用户')
  const initialChar = displayNickname.slice(0, 1).toUpperCase()

  const sub = overview?.subscription ?? null
  const activeTier: BaiShouCloudPlanTier | null =
    sub && sub.status !== 'inactive' && sub.status !== 'expired_purged' && sub.planId
      ? resolveOfficialCloudTierFromPlanId(sub.planId, plans)
      : null

  const downloadHelp = buildDownloadQuotaHelpBreakdown({ sub, plans, activeTier, t })
  const addonHelpColor =
    downloadHelp.addonTone === 'paused'
      ? colors.error
      : downloadHelp.addonTone === 'warning'
        ? colors.warning
        : downloadHelp.hasActiveAddon
          ? colors.primary
          : colors.textSecondary
  const quotaRows = [
    {
      id: 'storage',
      label: t('official_cloud.quota_primary_clean_label', '云端加密存储空间'),
      used: sub?.storageUsedBytes ?? 0,
      max: sub?.storageQuotaBytes ?? 0
    },
    {
      id: 'download',
      label: t('official_cloud.quota_download_label', '当月下载流量'),
      used: sub?.monthlyDownloadUsedBytes ?? 0,
      max: sub?.monthlyDownloadQuotaBytes ?? 0
    },
    {
      id: 'history',
      label: t('official_cloud.quota_history_plain_label', '历史版本空间'),
      used: sub?.historyUsedBytes ?? 0,
      max: sub?.historyQuotaBytes ?? 0
    }
  ]

  const handlePickAvatar = async () => {
    if (uploadingAvatar) return
    setUploadingAvatar(true)
    try {
      const picked = await pickAndCompressOfficialCloudAvatarDataUrl()
      if (picked.status === 'permission_denied') {
        toast.showError(t('settings.avatar_permission_denied', '请先授予相册访问权限以更换头像'))
        return
      }
      if (picked.status !== 'ok') return

      const client = mobileBaiShouCloudSessionStore.createApiClient(session.apiBaseUrl)
      const updated = await client.updateProfile({ avatarUrl: picked.dataUrl })
      const nextSession = await mobileBaiShouCloudSessionStore.updateCachedUser(
        buildMobileProfileCachePatch(updated, 'avatarUrl')
      )
      onProfileUpdated(nextSession)
      toast.showSuccess(t('official_cloud.toast_avatar_updated', '官方云账户头像已更新'))
    } catch (err: unknown) {
      const msg = normalizeBaiShouCloudClientErrorMessage(err)
      toast.showError(msg || t('official_cloud.toast_avatar_update_failed', '更新云账户头像失败'))
    } finally {
      setUploadingAvatar(false)
    }
  }

  const handleSaveNickname = async () => {
    const trimmed = nicknameDraft.trim()
    setSavingNickname(true)
    try {
      const client = mobileBaiShouCloudSessionStore.createApiClient(session.apiBaseUrl)
      const updated = await client.updateProfile({ nickname: trimmed || null })
      const nextSession = await mobileBaiShouCloudSessionStore.updateCachedUser(
        buildMobileProfileCachePatch(updated, 'nickname')
      )
      setNicknameModalOpen(false)
      onProfileUpdated(nextSession)
      toast.showSuccess(t('official_cloud.toast_profile_updated', '云端昵称已更新'))
    } catch (err: unknown) {
      const msg = normalizeBaiShouCloudClientErrorMessage(err)
      toast.showError(msg || t('data_sync.save_failed', '保存失败'))
    } finally {
      setSavingNickname(false)
    }
  }

  const subStatus = sub?.status ?? session.subscriptionStatus ?? null
  const isSubActive = subStatus === 'active'
  const isSubExpired =
    subStatus === 'expired_readonly' ||
    subStatus === 'expired_frozen' ||
    subStatus === 'expired_purged'
  const isOfflineWithoutOverview = !sub && Boolean(overviewError)
  const isSyncingInitialSub = !sub && !overviewError && refreshing && subStatus == null
  const formatShortDate = (iso?: string | null) =>
    formatOfficialCloudLocalDate(iso, t('official_cloud.date_unset', '未设置'))
  const syncStatusText = resolveMobileAccountSyncStatusText({
    isSubActive,
    isSubExpired,
    isAutoSyncing,
    isCloudSwitchOn,
    t
  })

  return (
    <View
      style={[styles.card, { backgroundColor: colors.bgSurface, borderColor: colors.borderSubtle }]}
    >
      <View style={styles.profileRow}>
        <TouchableOpacity
          style={[
            styles.avatarWrap,
            { backgroundColor: colors.primaryLight, borderColor: colors.primary }
          ]}
          onPress={() => void handlePickAvatar()}
          disabled={uploadingAvatar}
          activeOpacity={0.8}
          accessibilityRole="button"
          accessibilityLabel={t('official_cloud.change_cloud_avatar', '更换官方云账户头像')}
        >
          {avatarUrl ? (
            <Image source={{ uri: avatarUrl }} style={styles.avatarImg} />
          ) : (
            <Text style={[styles.avatarInitial, { color: colors.primary }]}>{initialChar}</Text>
          )}
          <View
            style={[
              styles.cameraBadge,
              { backgroundColor: colors.primary, borderColor: colors.bgSurface }
            ]}
          >
            <Camera size={11} color={colors.textOnPrimary} strokeWidth={2.2} />
          </View>
        </TouchableOpacity>

        <View style={styles.flex1}>
          <View style={styles.nameRow}>
            <Text style={[styles.nickname, { color: colors.textPrimary }]} numberOfLines={1}>
              {displayNickname}
            </Text>
            {equippedTitle ? (
              <CloudUserTitleBadge
                title={equippedTitle}
                testID="official-cloud-mobile-title-badge"
              />
            ) : null}
            <TouchableOpacity
              style={[
                styles.editNickBtn,
                { backgroundColor: colors.bgSurface, borderColor: colors.borderSubtle }
              ]}
              onPress={() => {
                setNicknameDraft(cloudUser?.nickname || '')
                setNicknameModalOpen(true)
              }}
              accessibilityRole="button"
              accessibilityLabel={t('official_cloud.edit_cloud_nickname', '修改官方云昵称')}
            >
              <Pencil size={12} color={colors.textSecondary} strokeWidth={2} />
            </TouchableOpacity>
          </View>
          <Text style={[styles.emailText, { color: colors.textSecondary }]} numberOfLines={1}>
            {cloudUser?.email || '-'}
          </Text>
          <Text style={[styles.metaText, { color: colors.textTertiary }]} numberOfLines={1}>
            {syncStatusText}
          </Text>
        </View>

        {session.loggedIn ? (
          <View style={styles.topActions}>
            <Button
              testID="official-cloud-mobile-keepsake-btn"
              variant="outline"
              size="sm"
              onPress={() => setKeepsakeModalOpen(true)}
            >
              <BookMarked size={13} color={leatherTheme.accentColor} strokeWidth={2} />
              {t('official_cloud.keepsake_entry_btn', '纪念册')}
            </Button>
          </View>
        ) : null}
      </View>

      {(activeTier && sub) || isSubActive || isSubExpired ? (
        <View
          style={[
            styles.memberBadgeCard,
            { backgroundColor: colors.primaryLight, borderColor: colors.primary }
          ]}
        >
          <View style={styles.memberMainCol}>
            <View style={styles.memberHeadRow}>
              <View style={styles.memberTitleRow}>
                <Crown size={18} color={colors.primary} strokeWidth={2.2} />
                <Text style={[styles.memberTierTitle, { color: colors.primary }]}>
                  {resolveMobileMemberBannerTitle({ activeTier, sub, subStatus, t })}
                </Text>
              </View>
              {!isSubActive ? (
                <View
                  style={[
                    styles.memberStatePill,
                    { backgroundColor: colors.bgSurface, borderColor: colors.primary }
                  ]}
                >
                  <Text style={[styles.memberStateText, { color: colors.primary }]}>
                    {subStatus === 'expired_readonly'
                      ? t('official_cloud.member_state_grace', '宽限期')
                      : subStatus === 'expired_purged'
                        ? t('official_cloud.member_state_purged', '已清理')
                        : t('official_cloud.member_state_frozen', '清理队列中')}
                  </Text>
                </View>
              ) : null}
            </View>
            <Text style={[styles.memberSubText, { color: colors.textSecondary }]} numberOfLines={3}>
              {resolveMobileMemberBannerDesc({
                sub,
                subStatus,
                activeDeviceCount: overview?.activeDeviceCount,
                refreshing,
                overviewError,
                formatShortDate,
                t
              })}
            </Text>
          </View>
          <View style={styles.memberActionCol}>
            {!sub ? (
              <Button
                variant="outline"
                size="sm"
                onPress={onRefresh}
                isLoading={refreshing}
                isDisabled={refreshing}
              >
                {t('official_cloud.btn_refresh_overview', '刷新状态')}
              </Button>
            ) : (
              <Button
                variant={sub.status === 'active' ? 'outline' : 'primary'}
                size="sm"
                onPress={onJumpToPlans}
              >
                {t('official_cloud.btn_manage_plan', '管理方案')}
              </Button>
            )}
          </View>
        </View>
      ) : (
        <OfficialCloudMobileUnsubscribedBanner
          isOfflineWithoutOverview={isOfflineWithoutOverview}
          isSyncingInitialSub={isSyncingInitialSub}
          overviewError={overviewError}
          refreshing={refreshing}
          colors={colors}
          onRefresh={onRefresh}
          onJumpToPlans={onJumpToPlans}
        />
      )}

      {sub && sub.status !== 'inactive' && sub.status !== 'expired_purged' ? (
        <View style={styles.quotaSection}>
          {quotaRows.map((item) => {
            const pct = item.max > 0 ? Math.min(100, Math.round((item.used / item.max) * 100)) : 0
            const fillColor = pct >= 90 ? colors.error : pct >= 75 ? colors.warning : colors.primary
            return (
              <View key={item.id} style={styles.quotaRow}>
                <View style={styles.quotaHeaderRow}>
                  <View style={styles.quotaLabelWrap}>
                    <Text
                      style={[styles.caption, styles.quotaLabel, { color: colors.textSecondary }]}
                    >
                      {item.label}
                    </Text>
                    {item.id === 'download' ? (
                      <HelpTooltip
                        hitSlop={8}
                        content={
                          <OfficialCloudMobileDownloadHelpContent
                            help={downloadHelp}
                            addonColor={addonHelpColor}
                            colors={colors}
                          />
                        }
                      />
                    ) : null}
                  </View>
                  <Text style={[styles.caption, styles.quotaVal, { color: colors.textPrimary }]}>
                    {`${formatOfficialCloudBytes(item.used)} / ${formatOfficialCloudBytes(item.max)} (${pct}%)`}
                  </Text>
                </View>
                <View style={[styles.track, { backgroundColor: colors.borderSubtle }]}>
                  <View style={[styles.fill, { width: `${pct}%`, backgroundColor: fillColor }]} />
                </View>
                {item.id === 'download' && downloadHelp.inlineAddonRiskNote ? (
                  <Text
                    style={[
                      styles.caption,
                      {
                        color: downloadHelp.addonTone === 'paused' ? colors.error : colors.warning
                      }
                    ]}
                  >
                    {downloadHelp.inlineAddonRiskNote}
                  </Text>
                ) : null}
              </View>
            )
          })}
        </View>
      ) : null}

      <OfficialCloudMobileDeletionSection
        user={cloudUser}
        apiBaseUrl={session.apiBaseUrl}
        colors={colors}
        onStateUpdated={onProfileUpdated}
        footerAction={
          <View style={styles.topActions}>
            <Button
              testID="official-cloud-mobile-account-password-btn"
              variant="outline"
              size="sm"
              onPress={() => setPasswordModalOpen(true)}
            >
              {cloudUser?.hasPassword === false
                ? t('official_cloud.btn_set_login_password', '设置登录密码')
                : t('official_cloud.btn_change_login_password', '修改登录密码')}
            </Button>
            <Button
              testID="official-cloud-mobile-logout-btn"
              variant="outline"
              size="sm"
              onPress={onLogout}
              isLoading={loggingOut}
              isDisabled={loggingOut}
            >
              {t('official_cloud.btn_logout', '退出登录')}
            </Button>
          </View>
        }
      />

      <OfficialCloudMobileAccountPasswordModal
        visible={passwordModalOpen}
        userEmail={cloudUser?.email ?? ''}
        hasPassword={cloudUser?.hasPassword !== false}
        apiBaseUrl={session.apiBaseUrl}
        colors={colors}
        onClose={() => setPasswordModalOpen(false)}
        onUpdated={onProfileUpdated}
      />

      <OfficialCloudMobileKeepsakeModal
        visible={keepsakeModalOpen}
        userId={cloudUser?.id ?? null}
        accountNickname={displayNickname}
        createdAt={cloudUser?.createdAt ?? null}
        equippedTitle={equippedTitle}
        apiBaseUrl={session.apiBaseUrl}
        colors={colors}
        onClose={() => setKeepsakeModalOpen(false)}
        onEquippedChanged={(nextTitle) => {
          setOptimisticTitle({
            baseOverviewUser: overview?.user,
            userId: cloudUser?.id ?? null,
            title: nextTitle
          })
          void mobileBaiShouCloudSessionStore.getSessionState().then(onProfileUpdated)
        }}
      />

      <OfficialCloudMobileNicknameModal
        visible={nicknameModalOpen}
        nicknameDraft={nicknameDraft}
        savingNickname={savingNickname}
        onChangeDraft={setNicknameDraft}
        onClose={() => setNicknameModalOpen(false)}
        onSave={() => void handleSaveNickname()}
      />
    </View>
  )
}
