import React from 'react'
import { Text, View } from 'react-native'
import Svg, { Path, Rect } from 'react-native-svg'
import { useTranslation } from 'react-i18next'
import type { BaiShouCloudPlanSpecDto } from '@baishou/shared'
import { Button, type useNativeTheme } from '@baishou/ui/native'
import type { buildSafeCheckoutQrSvg } from './official-cloud-checkout.util'
import { styles } from './official-cloud-mobile-checkout.styles'

type ThemeColors = ReturnType<typeof useNativeTheme>['colors']

export interface OfficialCloudMobileCheckoutQrSectionProps {
  creatingOrder: boolean
  orderClosed: boolean
  createError: string | null
  selectedPlan: BaiShouCloudPlanSpecDto | null
  qr: ReturnType<typeof buildSafeCheckoutQrSvg>
  feedbackBanner: { text: string; isError: boolean } | null
  colors: ThemeColors
  onRefreshOrder: () => void
}

export const OfficialCloudMobileCheckoutQrSection: React.FC<
  OfficialCloudMobileCheckoutQrSectionProps
> = ({
  creatingOrder,
  orderClosed,
  createError,
  selectedPlan,
  qr,
  feedbackBanner,
  colors,
  onRefreshOrder
}) => {
  const { t } = useTranslation()

  if (creatingOrder) {
    return (
      <Text style={[styles.caption, { color: colors.textSecondary }]}>
        {t('official_cloud.checkout_creating_qr', '正在获取支付二维码…')}
      </Text>
    )
  }

  if (qr || orderClosed) {
    return (
      <View style={styles.qrCenter}>
        {qr ? (
          <View
            style={[
              styles.qrFrame,
              {
                borderColor: colors.borderControl,
                backgroundColor: qr.lightColor,
                opacity: orderClosed ? 0.35 : 1
              }
            ]}
          >
            <Svg width={176} height={176} viewBox={`0 0 ${qr.viewSize} ${qr.viewSize}`}>
              <Rect width={qr.viewSize} height={qr.viewSize} fill={qr.lightColor} />
              <Path d={qr.pathData} fill={qr.darkColor} />
            </Svg>
          </View>
        ) : null}
        <Text
          style={[styles.scanHint, { color: orderClosed ? colors.warning : colors.textSecondary }]}
        >
          {orderClosed
            ? t(
                'official_cloud.checkout_order_closed',
                '当前订单已关闭，可重新选择支付方式生成二维码'
              )
            : t(
                'official_cloud.checkout_mobile_alipay_hint',
                '点击下方「拉起支付宝」直接跳转支付，也可使用支付宝扫码（每 3 秒自动检测结果）'
              )}
        </Text>
        {orderClosed && selectedPlan ? (
          <Button variant="outline" size="sm" onPress={onRefreshOrder}>
            {t('official_cloud.checkout_refresh_qr', '重新获取二维码')}
          </Button>
        ) : null}
        {feedbackBanner ? (
          <Text
            style={[
              styles.launchNotice,
              {
                color: feedbackBanner.isError ? colors.error : colors.textPrimary,
                backgroundColor: feedbackBanner.isError
                  ? colors.errorContainer
                  : colors.bgSurfaceRaised,
                borderColor: feedbackBanner.isError ? colors.error : colors.borderSubtle
              }
            ]}
          >
            {feedbackBanner.text}
          </Text>
        ) : null}
      </View>
    )
  }

  if (createError) {
    return (
      <View style={styles.qrCenter}>
        <Text style={[styles.caption, { color: colors.error }]}>{createError}</Text>
        {selectedPlan ? (
          <Button variant="outline" size="sm" onPress={onRefreshOrder}>
            {t('official_cloud.checkout_retry_btn', '重新尝试')}
          </Button>
        ) : null}
      </View>
    )
  }

  return null
}
