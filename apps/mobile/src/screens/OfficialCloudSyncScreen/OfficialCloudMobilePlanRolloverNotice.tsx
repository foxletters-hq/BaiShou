import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { Check } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import type { useNativeTheme } from '@baishou/ui/native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'

type ThemeColors = ReturnType<typeof useNativeTheme>['colors']

export interface OfficialCloudMobilePlanRolloverNoticeProps {
  isActive: boolean
  colors: ThemeColors
}

export const OfficialCloudMobilePlanRolloverNotice: React.FC<
  OfficialCloudMobilePlanRolloverNoticeProps
> = ({ isActive, colors }) => {
  const { t } = useTranslation()

  const title = isActive
    ? t('official_cloud.plan_rollover_active_title', '当前会员续费顺延与升级折算说明')
    : t('official_cloud.plan_rollover_general_title', '续费顺延与升级折算说明')

  return (
    <View
      testID="official-cloud-mobile-plan-rollover-notice"
      style={[
        styles.noticeCard,
        {
          backgroundColor: isActive ? colors.primaryLight : colors.bgSurface,
          borderColor: isActive ? colors.primary : colors.borderCard
        }
      ]}
    >
      <View style={styles.headerRow}>
        <View style={[styles.accentBar, { backgroundColor: colors.primary }]} />
        <Text style={[styles.titleText, { color: colors.textPrimary }]}>{title}</Text>
      </View>

      <View style={styles.rulesList}>
        <View style={styles.ruleRow}>
          <Check size={13} color={colors.primary} strokeWidth={2.2} style={styles.ruleIcon} />
          <Text style={[styles.ruleText, { color: colors.textSecondary }]}>
            {t(
              'official_cloud.plan_rollover_renew_rule',
              '同档续费（含切换月/季/年周期）：新购时长在原到期时间基础上直接往后顺延；'
            )}
          </Text>
        </View>
        <View style={styles.ruleRow}>
          <Check size={13} color={colors.primary} strokeWidth={2.2} style={styles.ruleIcon} />
          <Text style={[styles.ruleText, { color: colors.textSecondary }]}>
            {t(
              'official_cloud.plan_rollover_upgrade_rule',
              '升级更高方案：之前已充值、尚未用完的剩余会员额度/时长不会作废，系统会自动按档位价格比例将其等值折算为新方案的有效时长并往后延续累加，新空间与设备配额立即生效。'
            )}
          </Text>
        </View>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  noticeCard: {
    borderRadius: sharedTokens.radius.card,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: sharedTokens.spacing.md,
    paddingVertical: sharedTokens.spacing.mdTight,
    gap: sharedTokens.spacing.xsPlus
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus
  },
  accentBar: {
    width: sharedTokens.spacing.xs,
    height: sharedTokens.spacing.mdSnug,
    borderRadius: sharedTokens.radius.full,
    flexShrink: 0
  },
  titleText: {
    flex: 1,
    minWidth: 0,
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '600',
    lineHeight: 19
  },
  rulesList: {
    gap: sharedTokens.spacing.xs
  },
  ruleRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: sharedTokens.spacing.xsPlus
  },
  ruleIcon: {
    marginTop: sharedTokens.spacing.xxs,
    flexShrink: 0
  },
  ruleText: {
    flex: 1,
    minWidth: 0,
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '400',
    lineHeight: 18
  }
})
