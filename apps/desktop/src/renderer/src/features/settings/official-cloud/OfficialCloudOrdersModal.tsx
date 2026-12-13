import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BAISHOU_CLOUD_FALLBACK_PLANS, type BaiShouCloudOrderRecordDto } from '@baishou/shared'
import { Button, Modal } from '@baishou/ui'
import {
  formatCloudDate,
  formatPriceYuan,
  formatTierBadgeLabel,
  resolveTierFromPlanId
} from './official-cloud-format.util'
import styles from './OfficialCloudSync.module.css'
import modalStyles from './OfficialCloudModals.module.css'

function resolveOrderPlanTitle(
  item: BaiShouCloudOrderRecordDto,
  t: (key: string, defaultValue: string) => string
): string {
  if (item.planName && item.planName.trim()) return item.planName.trim()
  const matched = BAISHOU_CLOUD_FALLBACK_PLANS.find((p) => p.planId === item.planId)
  if (matched) return matched.name
  const tier = resolveTierFromPlanId(item.planId)
  if (tier) return formatTierBadgeLabel(tier, t as never)
  return item.planId
}

function resolveOrderChannelDisplay(
  item: BaiShouCloudOrderRecordDto,
  t: (key: string, defaultValue: string) => string
): string {
  const isSettled = item.status === 'paid' || item.status === 'refunded'
  if (!isSettled || !item.channel) return t('official_cloud.order_channel_pending', '待支付确认')
  if (item.channel === 'redeem' || item.channel === 'redeem_code') {
    return t('official_cloud.order_channel_redeem', '兑换码')
  }
  if (item.channel === 'wechat') return t('official_cloud.checkout_channel_wechat', '微信支付')
  if (item.channel === 'alipay') return t('official_cloud.checkout_channel_alipay', '支付宝')
  return t('official_cloud.order_channel_pending', '待支付确认')
}

export const OfficialCloudOrdersModal: React.FC<{
  isOpen: boolean
  onClose: () => void
}> = ({ isOpen, onClose }) => {
  const { t } = useTranslation()
  const [orders, setOrders] = useState<BaiShouCloudOrderRecordDto[]>([])

  useEffect(() => {
    if (!isOpen) return
    let cancelled = false
    void window.api.baishouCloud
      .listOrders()
      .then((list) => {
        if (!cancelled) setOrders(list)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [isOpen])

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      className={modalStyles.modalShell}
      title={t('official_cloud.orders_modal_title', '订阅与加油包订单记录')}
      animation="fade"
    >
      <div className={modalStyles.modalBodyStack}>
        {orders.length === 0 ? (
          <div className={styles.metaText}>
            {t('official_cloud.orders_empty', '暂无本机订单记录')}
          </div>
        ) : (
          <div className={modalStyles.modalScrollList}>
            {orders.map((item) => (
              <div key={item.outTradeNo} className={styles.listItem}>
                <div className={styles.accountIdentity}>
                  <span className={styles.alertTitle}>{resolveOrderPlanTitle(item, t)}</span>
                  <span className={styles.metaText}>
                    {item.outTradeNo} · {resolveOrderChannelDisplay(item, t)} ·{' '}
                    {formatCloudDate(item.createdAt, t)}
                  </span>
                </div>
                <div className={styles.actionRow}>
                  <span className={styles.metaText}>
                    {item.channel === 'redeem' || item.channel === 'redeem_code'
                      ? t('official_cloud.order_channel_redeem', '兑换码')
                      : formatPriceYuan(item.amountCents)}
                  </span>
                  <span
                    className={`${styles.statusPill} ${
                      item.status === 'paid' ? styles.statusPillSuccess : ''
                    }`}
                  >
                    {item.status === 'paid'
                      ? t('official_cloud.order_status_paid', '已支付')
                      : item.status === 'refunded'
                        ? t('official_cloud.order_status_refunded', '已退款')
                        : item.status === 'pending'
                          ? t('official_cloud.order_status_pending', '待支付')
                          : t('official_cloud.order_status_closed', '已关闭')}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
        <div className={modalStyles.modalFooter}>
          <Button type="button" variant="outlined" size="small" onClick={onClose}>
            {t('common.close', '关闭')}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
