import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { AlertOctagon, AlertTriangle } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import {
  resolveAddonCheckoutGraceAlert,
  type BaiShouCloudPlanSpecDto,
  type BaiShouCloudSubscriptionDto
} from '@baishou/shared'
import type { useNativeTheme } from '@baishou/ui/native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'
import { formatCheckoutOrderNoLine } from './official-cloud-checkout.util'
import { styles as checkoutStyles } from './official-cloud-mobile-checkout.styles'
import {
  formatOfficialCloudLocalDateTime,
  formatOfficialCloudTierLabel
} from './official-cloud-mobile.utils'

type ThemeColors = ReturnType<typeof useNativeTheme>['colors']

export interface OfficialCloudMobileOrderHeaderCardProps {
  selectedPlan: BaiShouCloudPlanSpecDto
  actionKind?: 'renew' | 'upgrade' | 'switch' | 'subscribe'
  displayAmountCents: number
  activeOutTradeNo: string
  createError: string | null
  creatingOrder: boolean
  colors: ThemeColors
}

export const OfficialCloudMobileOrderHeaderCard: React.FC<
  OfficialCloudMobileOrderHeaderCardProps
> = ({
  selectedPlan,
  actionKind,
  displayAmountCents,
  activeOutTradeNo,
  createError,
  creatingOrder,
  colors
}) => {
  const { t } = useTranslation()
  const rolloverText =
    selectedPlan.tier === 'addon'
      ? null
      : actionKind === 'upgrade'
        ? t(
            'official_cloud.checkout_upgrade_rollover_notice',
            '升级无损折算：当前尚未用完的剩余会员额度/时长不会作废，支付后将自动按比例等值折算为新方案时长并往后延续累加，新空间与设备配额立即生效。'
          )
        : actionKind === 'renew'
          ? t(
              'official_cloud.checkout_renew_rollover_notice',
              '同档续费顺延：支付后新购时长将在当前到期时间基础上直接往后顺延累加。'
            )
          : null

  return (
    <View
      style={[
        checkoutStyles.orderHeaderCard,
        { backgroundColor: colors.bgSurface, borderColor: colors.borderSubtle }
      ]}
    >
      <View style={checkoutStyles.orderHeaderRow}>
        <Text style={[checkoutStyles.planTitle, { color: colors.textPrimary }]} numberOfLines={1}>
          {formatOfficialCloudTierLabel(selectedPlan.tier, t)}
        </Text>
        <Text style={[checkoutStyles.priceText, { color: colors.primary }]}>
          ¥{(displayAmountCents / 100).toFixed(2)}
        </Text>
      </View>
      <Text style={[checkoutStyles.tradeNoText, { color: colors.textSecondary }]} selectable>
        {formatCheckoutOrderNoLine(activeOutTradeNo, createError, creatingOrder, t)}
      </Text>
      {rolloverText ? (
        <View
          testID="official-cloud-mobile-checkout-rollover-notice"
          style={[localStyles.rolloverNoteWrap, { borderTopColor: colors.borderSubtle }]}
        >
          <Text style={[localStyles.rolloverNoteText, { color: colors.textSecondary }]}>
            {rolloverText}
          </Text>
        </View>
      ) : null}
    </View>
  )
}

export interface OfficialCloudMobileAddonGraceAlertProps {
  selectedPlan: BaiShouCloudPlanSpecDto | null
  subscription?: BaiShouCloudSubscriptionDto | null
  colors: ThemeColors
  nowMs?: number
}

export const OfficialCloudMobileAddonGraceAlert: React.FC<
  OfficialCloudMobileAddonGraceAlertProps
> = ({ selectedPlan, subscription, colors, nowMs }) => {
  const { t } = useTranslation()
  const alertModel = resolveAddonCheckoutGraceAlert({
    plan: selectedPlan,
    sub: subscription,
    t,
    formatDeadline: (iso) => formatOfficialCloudLocalDateTime(iso, false),
    ...(nowMs !== undefined ? { nowMs } : {})
  })

  if (!alertModel) {
    return null
  }

  const isCritical = alertModel.level === 'critical'
  const iconColor = isCritical ? colors.error : colors.warning
  const textColor = isCritical ? colors.onErrorContainer : colors.textPrimary

  return (
    <View
      accessibilityRole="alert"
      testID="official-cloud-mobile-addon-grace-alert"
      style={[
        localStyles.alertCard,
        {
          backgroundColor: isCritical ? colors.errorContainer : colors.warningContainer,
          borderColor: isCritical ? colors.error : colors.warning
        }
      ]}
    >
      {isCritical ? (
        <AlertOctagon size={16} color={iconColor} strokeWidth={2.2} style={localStyles.alertIcon} />
      ) : (
        <AlertTriangle
          size={16}
          color={iconColor}
          strokeWidth={2.2}
          style={localStyles.alertIcon}
        />
      )}
      <Text
        style={[
          localStyles.alertText,
          { color: textColor, fontWeight: isCritical ? '600' : '500' }
        ]}
      >
        {alertModel.message}
      </Text>
    </View>
  )
}

const localStyles = StyleSheet.create({
  alertCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: sharedTokens.spacing.sm,
    paddingHorizontal: sharedTokens.spacing.smPlus,
    paddingVertical: sharedTokens.spacing.sm,
    borderRadius: sharedTokens.radius.md,
    borderWidth: 1
  },
  alertIcon: {
    marginTop: 2
  },
  alertText: {
    flex: 1,
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: 18,
    fontVariant: ['tabular-nums']
  },
  rolloverNoteWrap: {
    marginTop: sharedTokens.spacing.xsPlus,
    paddingTop: sharedTokens.spacing.xsPlus,
    borderTopWidth: StyleSheet.hairlineWidth
  },
  rolloverNoteText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '400',
    lineHeight: 18
  }
})
