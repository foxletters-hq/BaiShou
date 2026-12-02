import React from 'react'
import { AlertCircle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { buildQrCodeSvgData, type BaiShouCloudPlanSpecDto } from '@baishou/shared'
import { Button } from '@baishou/ui'
import modalStyles from './OfficialCloudModals.module.css'
import styles from './OfficialCloudSync.module.css'

export interface OfficialCloudCheckoutQrBoxProps {
  plan: BaiShouCloudPlanSpecDto | null
  activePayUrl: string | null
  channelLabel: string
  creating: boolean
  orderClosed: boolean
  createError: string | null
  onRefreshOrder: () => void
}

export const OfficialCloudCheckoutQrBox: React.FC<OfficialCloudCheckoutQrBoxProps> = ({
  plan,
  activePayUrl,
  channelLabel,
  creating,
  orderClosed,
  createError,
  onRefreshOrder
}) => {
  const { t } = useTranslation()

  let qrData: ReturnType<typeof buildQrCodeSvgData> | null = null
  if (activePayUrl) {
    try {
      qrData = buildQrCodeSvgData(activePayUrl, { pixelSize: 184 })
    } catch {
      qrData = null
    }
  }

  return (
    <div className={modalStyles.qrBox}>
      {creating && !qrData ? (
        <div className={styles.metaText}>
          {t('official_cloud.checkout_creating_qr', '正在获取支付二维码…')}
        </div>
      ) : qrData ? (
        <>
          <div className={modalStyles.qrSvgWrap}>
            <svg viewBox={`0 0 ${qrData.viewSize} ${qrData.viewSize}`} shapeRendering="crispEdges">
              <rect width={qrData.viewSize} height={qrData.viewSize} fill={qrData.lightColor} />
              <path d={qrData.pathData} fill={qrData.darkColor} />
            </svg>
          </div>
          <div className={styles.metaText}>
            {orderClosed
              ? t(
                  'official_cloud.checkout_order_closed',
                  '当前订单已超时关闭，点击下方按钮可重新生成订单二维码'
                )
              : t(
                  'official_cloud.checkout_scan_hint',
                  '请使用{{channel}}扫描上方二维码完成支付，页面每 3 秒自动检测支付结果',
                  { channel: channelLabel }
                )}
          </div>
          {orderClosed && plan && (
            <Button type="button" variant="outlined" size="small" onClick={onRefreshOrder}>
              {t('official_cloud.checkout_refresh_qr', '重新获取二维码')}
            </Button>
          )}
        </>
      ) : createError ? (
        <div className={`${styles.alertBox} ${styles.alertBoxWarn}`} role="alert">
          <div className={styles.alertTextCol}>
            <span className={styles.alertTitle}>
              <AlertCircle size={14} />
              {t('official_cloud.checkout_create_blocked_title', '暂时无法创建订阅订单')}
            </span>
            <span className={styles.metaText}>{createError}</span>
          </div>
          {plan && (
            <Button type="button" variant="outlined" size="small" onClick={onRefreshOrder}>
              {t('official_cloud.checkout_retry_btn', '重新尝试')}
            </Button>
          )}
        </div>
      ) : null}
    </div>
  )
}
