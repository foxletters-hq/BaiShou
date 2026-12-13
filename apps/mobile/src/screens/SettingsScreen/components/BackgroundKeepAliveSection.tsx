import React, { useCallback, useEffect, useState } from 'react'
import { AppState, Platform, StyleSheet, Text, View } from 'react-native'
import { Check } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import {
  Button,
  SettingsCardDivider,
  SettingsGroupCard,
  useNativeTheme,
  useNativeToast,
  useSettingsCardStyles
} from '@baishou/ui/native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'
import {
  getMobileBackgroundKeepAliveStatus,
  openMobileOemBackgroundSettings,
  requestMobileIgnoreBatteryOptimizations,
  requestMobileKeepAliveNotificationPermission,
  type BackgroundKeepAliveOemKey,
  type BackgroundKeepAliveStatus
} from '../../../services/mobile-agent-keep-alive.service'

const OEM_DESC_KEYS: Record<BackgroundKeepAliveOemKey, string> = {
  honor: 'settings.keep_alive.oem_desc_generic',
  huawei: 'settings.keep_alive.oem_desc_generic',
  xiaomi: 'settings.keep_alive.oem_desc_xiaomi',
  oppo: 'settings.keep_alive.oem_desc_oppo',
  vivo: 'settings.keep_alive.oem_desc_vivo',
  samsung: 'settings.keep_alive.oem_desc_samsung',
  generic: 'settings.keep_alive.oem_desc_generic'
}

/** Android 后台运行保活设置页（含电池白名单、通知权限与系统后台管理引导） */
export const BackgroundKeepAliveSection: React.FC = () => {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()
  const toast = useNativeToast()
  const cardStyles = useSettingsCardStyles()

  const [status, setStatus] = useState<BackgroundKeepAliveStatus>(() =>
    getMobileBackgroundKeepAliveStatus()
  )

  const refreshStatus = useCallback(() => {
    setStatus(getMobileBackgroundKeepAliveStatus())
  }, [])

  useEffect(() => {
    if (Platform.OS !== 'android') return
    refreshStatus()
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        refreshStatus()
      }
    })
    return () => sub.remove()
  }, [refreshStatus])

  const handleRequestBattery = useCallback(() => {
    if (status.ignoringBatteryOptimizations) {
      toast.showSuccess(t('settings.keep_alive.already_granted', '已允许忽略电池优化'))
      return
    }
    const opened = requestMobileIgnoreBatteryOptimizations()
    if (!opened) {
      toast.showWarning(
        t(
          'settings.keep_alive.open_failed',
          '无法直接打开该系统页面，请手动前往手机「设置 → 应用 → 白守」进行配置'
        )
      )
      return
    }
    toast.showInfo(
      t('settings.keep_alive.battery_requested_hint', '请在系统弹窗中选择「允许」以保持后台联网')
    )
  }, [status.ignoringBatteryOptimizations, t, toast])

  const handleRequestNotifications = useCallback(async () => {
    await requestMobileKeepAliveNotificationPermission()
    refreshStatus()
  }, [refreshStatus])

  const handleOpenOemSettings = useCallback(() => {
    const opened = openMobileOemBackgroundSettings()
    if (!opened) {
      toast.showWarning(
        t(
          'settings.keep_alive.open_failed',
          '无法直接打开该系统页面，请手动前往手机「设置 → 应用 → 白守」进行配置'
        )
      )
    }
  }, [t, toast])

  const handleRefreshPress = useCallback(() => {
    refreshStatus()
    toast.showInfo(t('settings.keep_alive.status_refreshed', '已刷新保活状态'))
  }, [refreshStatus, t, toast])

  const oemDescKey = OEM_DESC_KEYS[status.oemKey] ?? OEM_DESC_KEYS.generic
  const oemActionLabel = t('settings.keep_alive.oem_action_generic', '打开系统后台管理')

  const renderStatusPill = (granted: boolean) => (
    <View
      style={[
        styles.statusPill,
        {
          backgroundColor: granted ? colors.primaryContainer : colors.warningContainer,
          borderColor: granted ? colors.primaryTrackMuted : colors.borderMuted
        }
      ]}
    >
      {granted ? <Check size={12} color={colors.onPrimaryContainer} strokeWidth={2.2} /> : null}
      <Text
        style={[
          styles.statusPillText,
          { color: granted ? colors.onPrimaryContainer : colors.warning }
        ]}
      >
        {granted
          ? t('settings.keep_alive.status_granted', '已开启')
          : t('settings.keep_alive.status_pending', '未开启')}
      </Text>
    </View>
  )

  return (
    <View>
      <SettingsGroupCard>
        <Text style={[cardStyles.cardTitle, { color: colors.textPrimary }]}>
          {t('settings.keep_alive.intro_title', '防止切后台中断 AI 回复')}
        </Text>
        <Text style={[cardStyles.cardDesc, styles.introDesc, { color: colors.textSecondary }]}>
          {t(
            'settings.keep_alive.intro_desc',
            '白守仅在 AI 生成回复、记忆总结或上下文整理期间启用前台保活与网络心跳，空闲时不会额外耗电。部分系统默认限制后台联网，建议完成以下配置。'
          )}
        </Text>
      </SettingsGroupCard>

      <SettingsGroupCard>
        <View style={styles.sectionHeaderRow}>
          <Text
            style={[cardStyles.cardTitle, styles.sectionHeaderTitle, { color: colors.textPrimary }]}
          >
            {t('settings.keep_alive.checklist_title', '基础保活权限')}
          </Text>
          <Button size="sm" variant="outlined" onPress={handleRefreshPress}>
            {t('settings.keep_alive.refresh_status', '刷新状态')}
          </Button>
        </View>

        <View style={cardStyles.row}>
          <View style={cardStyles.rowText}>
            <View style={styles.titleWithBadge}>
              <Text style={[cardStyles.label, { color: colors.textPrimary }]}>
                {t('settings.keep_alive.battery_title', '忽略电池优化（无限制）')}
              </Text>
              {renderStatusPill(status.ignoringBatteryOptimizations)}
            </View>
            <Text style={[cardStyles.hint, { color: colors.textSecondary }]}>
              {t(
                'settings.keep_alive.battery_desc',
                '允许系统在息屏或切后台时保持白守的 CPU 与网络连接活跃。'
              )}
            </Text>
          </View>
          {!status.ignoringBatteryOptimizations ? (
            <Button size="sm" variant="outlined" onPress={handleRequestBattery}>
              {t('settings.keep_alive.battery_action', '去开启')}
            </Button>
          ) : null}
        </View>

        <SettingsCardDivider />

        <View style={cardStyles.row}>
          <View style={cardStyles.rowText}>
            <View style={styles.titleWithBadge}>
              <Text style={[cardStyles.label, { color: colors.textPrimary }]}>
                {t('settings.keep_alive.notif_title', '通知栏保活权限')}
              </Text>
              {renderStatusPill(status.notificationsEnabled)}
            </View>
            <Text style={[cardStyles.hint, { color: colors.textSecondary }]}>
              {t(
                'settings.keep_alive.notif_desc',
                '显示静默的「生成回复中」前台通知，防止系统将进程识别为普通后台任务而直接冻结。'
              )}
            </Text>
          </View>
          {!status.notificationsEnabled ? (
            <Button size="sm" variant="outlined" onPress={() => void handleRequestNotifications()}>
              {t('settings.keep_alive.notif_action', '去开启')}
            </Button>
          ) : null}
        </View>
      </SettingsGroupCard>

      <SettingsGroupCard>
        <Text style={[cardStyles.cardTitle, { color: colors.textPrimary }]}>
          {t('settings.keep_alive.oem_title', '厂商后台启动管理')}
        </Text>
        <Text style={[cardStyles.cardDesc, { color: colors.textSecondary }]}>{t(oemDescKey)}</Text>
        <View style={styles.actionRow}>
          <Button size="sm" variant="outlined" onPress={handleOpenOemSettings}>
            {oemActionLabel}
          </Button>
        </View>
      </SettingsGroupCard>
    </View>
  )
}

const styles = StyleSheet.create({
  introDesc: {
    marginBottom: 0
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.sm,
    marginBottom: sharedTokens.spacing.md
  },
  sectionHeaderTitle: {
    marginBottom: 0,
    flex: 1
  },
  titleWithBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: sharedTokens.spacing.sm
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xxs,
    paddingHorizontal: sharedTokens.spacing.sm,
    paddingVertical: sharedTokens.spacing.xxs,
    borderRadius: sharedTokens.radius.full,
    borderWidth: StyleSheet.hairlineWidth
  },
  statusPillText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: mobileTypography.caption.fontWeight
  },
  actionRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end'
  }
})
