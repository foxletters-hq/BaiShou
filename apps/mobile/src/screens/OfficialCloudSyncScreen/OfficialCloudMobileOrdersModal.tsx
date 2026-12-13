import React, { useEffect, useState } from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import type { BaiShouCloudOrderRecordDto, BaiShouCloudPlanSpecDto } from '@baishou/shared'
import {
  Button,
  Modal,
  modalActionsStyle,
  scrollIndicatorStyle,
  useNativeTheme
} from '@baishou/ui/native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'
import { listAndReconcileMobileCloudOrders } from '../../services/mobile-baishou-cloud-billing.helper'
import { mobileBaiShouCloudSessionStore } from '../../services/mobile-baishou-cloud-session.store'
import {
  formatOfficialCloudLocalDateTime,
  formatOfficialCloudTierLabel,
  resolveOfficialCloudTierFromPlanId
} from './official-cloud-mobile.utils'
import { useOfficialCloudModalMaxHeight } from './official-cloud-modal-layout.util'

type ThemeColors = ReturnType<typeof useNativeTheme>['colors']

export interface OfficialCloudMobileOrdersModalProps {
  visible: boolean
  apiBaseUrl?: string
  plans: BaiShouCloudPlanSpecDto[]
  colors: ThemeColors
  onClose: () => void
  onReconciledPaid?: () => void
}

export const OfficialCloudMobileOrdersModal: React.FC<OfficialCloudMobileOrdersModalProps> = ({
  visible,
  apiBaseUrl,
  plans,
  colors,
  onClose,
  onReconciledPaid
}) => {
  const { t } = useTranslation()
  const { isDark } = useNativeTheme()
  const modalMaxHeight = useOfficialCloudModalMaxHeight()
  const [orders, setOrders] = useState<BaiShouCloudOrderRecordDto[]>([])

  useEffect(() => {
    if (!visible) return
    let cancelled = false
    void mobileBaiShouCloudSessionStore.listOrderRecords().then((initial) => {
      if (!cancelled) setOrders(initial)
    })
    void listAndReconcileMobileCloudOrders({ apiBaseUrl }).then((reconciled) => {
      if (cancelled) return
      setOrders(reconciled.orders)
      if (reconciled.newlyPaidCount > 0) {
        onReconciledPaid?.()
      }
    })
    return () => {
      cancelled = true
    }
  }, [apiBaseUrl, onReconciledPaid, visible])

  const resolveOrderTitle = (order: BaiShouCloudOrderRecordDto): string => {
    if (order.planName) return order.planName
    const tier = resolveOfficialCloudTierFromPlanId(order.planId, plans)
    return tier ? formatOfficialCloudTierLabel(tier, t) : order.planId
  }

  return (
    <Modal
      visible={visible}
      title={t('official_cloud.orders_modal_title', '订单与兑换记录')}
      contentMaxHeight={modalMaxHeight}
      avoidKeyboard={false}
      onClose={onClose}
    >
      <View style={styles.stack}>
        <Text style={[styles.caption, { color: colors.textSecondary }]}>
          {t(
            'official_cloud.orders_modal_desc',
            '展示本设备发起的订阅购买与兑换码核销记录，方便你核对统一订单号与支付状态。'
          )}
        </Text>

        {orders.length === 0 ? (
          <View
            style={[
              styles.emptyBox,
              { backgroundColor: colors.bgSurface, borderColor: colors.borderSubtle }
            ]}
          >
            <Text style={[styles.caption, { color: colors.textSecondary }]}>
              {t('official_cloud.orders_empty', '暂无订单或兑换记录')}
            </Text>
          </View>
        ) : (
          <ScrollView
            style={styles.listScroll}
            contentContainerStyle={styles.listStack}
            showsVerticalScrollIndicator
            indicatorStyle={scrollIndicatorStyle(isDark)}
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled
          >
            {orders.map((o) => {
              const isConfirmedChannel =
                (o.status === 'paid' || o.status === 'refunded') && Boolean(o.channel)
              const channelLabel = !isConfirmedChannel
                ? t('official_cloud.order_channel_pending_confirm', '待支付确认')
                : o.channel === 'wechat'
                  ? t('official_cloud.checkout_channel_wechat', '微信支付')
                  : o.channel === 'alipay'
                    ? t('official_cloud.checkout_channel_alipay', '支付宝')
                    : t('official_cloud.order_channel_redeem', '兑换码核销')
              const statusLabel =
                o.status === 'paid'
                  ? t('official_cloud.order_status_paid', '已支付')
                  : o.status === 'closed'
                    ? t('official_cloud.order_status_closed', '已关闭')
                    : o.status === 'refunded'
                      ? t('official_cloud.order_status_refunded', '已退款')
                      : t('official_cloud.order_status_pending', '待支付')

              return (
                <View
                  key={o.outTradeNo}
                  style={[
                    styles.orderCard,
                    { backgroundColor: colors.bgSurface, borderColor: colors.borderSubtle }
                  ]}
                >
                  <View style={styles.rowBetween}>
                    <Text style={[styles.orderTitle, { color: colors.textPrimary }]}>
                      {resolveOrderTitle(o)}
                      {o.amountCents > 0 ? ` · ¥${(o.amountCents / 100).toFixed(2)}` : ''}
                    </Text>
                    <Text
                      style={[
                        styles.statusTag,
                        {
                          color: o.status === 'paid' ? colors.primary : colors.textSecondary
                        }
                      ]}
                    >
                      {statusLabel}
                    </Text>
                  </View>
                  <Text style={[styles.monoText, { color: colors.textSecondary }]} selectable>
                    {t('official_cloud.order_trade_no', '单号：{{no}}', { no: o.outTradeNo })}
                  </Text>
                  <Text style={[styles.caption, { color: colors.textTertiary }]}>
                    {channelLabel} ·{' '}
                    {formatOfficialCloudLocalDateTime(o.paidAt || o.createdAt, true)}
                  </Text>
                </View>
              )
            })}
          </ScrollView>
        )}

        <View style={modalActionsStyle}>
          <Button variant="primary" onPress={onClose}>
            {t('common.close', '关闭')}
          </Button>
        </View>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  stack: { flexGrow: 0, flexShrink: 1, minHeight: 0, gap: sharedTokens.spacing.smPlus },
  caption: { fontSize: mobileTypography.caption.fontSize, lineHeight: 18 },
  emptyBox: {
    padding: sharedTokens.spacing.md,
    borderRadius: sharedTokens.radius.md,
    borderWidth: 1,
    alignItems: 'center'
  },
  listScroll: { flexGrow: 0, flexShrink: 1, minHeight: 0 },
  listStack: {
    gap: sharedTokens.spacing.xsPlus,
    paddingRight: sharedTokens.spacing.mdTight,
    paddingBottom: sharedTokens.spacing.xs
  },
  orderCard: {
    padding: sharedTokens.spacing.smPlus,
    borderRadius: sharedTokens.radius.md,
    borderWidth: 1,
    gap: 3
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.sm
  },
  orderTitle: { flex: 1, fontSize: mobileTypography.body.fontSize, fontWeight: '600' },
  statusTag: { fontSize: mobileTypography.caption.fontSize, fontWeight: '600' },
  monoText: { fontSize: mobileTypography.caption.fontSize, fontFamily: 'monospace' }
})
