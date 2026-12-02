import React from 'react'
import { Copy, LifeBuoy, Mail, Users } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useToast } from '@baishou/ui'
import layerStyles from './OfficialCloudLayers.module.css'
import styles from './OfficialCloudSync.module.css'

export const OFFICIAL_CLOUD_QQ_GROUP_1 = '234030411'
export const OFFICIAL_CLOUD_QQ_GROUP_2 = '618635637'
export const OFFICIAL_CLOUD_SUPPORT_EMAIL = 'ansontrio1004@gmail.com'

export const OfficialCloudSupportCard: React.FC = () => {
  const { t } = useTranslation()
  const toast = useToast()

  const handleCopyText = async (value: string, successText: string) => {
    try {
      await navigator.clipboard.writeText(value)
      toast.showSuccess(successText)
    } catch {
      toast.showError(t('common.copy_failed', '复制失败，请手动复制'))
    }
  }

  return (
    <footer className={layerStyles.supportCard}>
      <div className={layerStyles.supportHeader}>
        <div className={layerStyles.supportTitleRow}>
          <LifeBuoy size={15} className={layerStyles.supportTitleIcon} />
          <span>{t('official_cloud.support_section_title', '联系官方与帮助支持')}</span>
        </div>
        <div className={styles.metaText}>
          {t(
            'official_cloud.support_section_desc',
            '如遇订阅账单疑问、多端同步异常或加密恢复问题，推荐加入白守官方 QQ 群反馈（群内联系可获优先处理），也可复制官方邮箱联系我们。'
          )}
        </div>
      </div>

      <div className={layerStyles.supportContactRow}>
        <button
          type="button"
          className={layerStyles.supportChipBtn}
          onClick={() =>
            void handleCopyText(
              OFFICIAL_CLOUD_QQ_GROUP_1,
              t('official_cloud.toast_copied_qq_1', '已复制白守 1 群群号：234030411')
            )
          }
          title={t('official_cloud.support_click_copy', '点击复制')}
        >
          <Users size={13} className={layerStyles.supportTitleIcon} />
          <span className={layerStyles.supportChipLabel}>
            {t('official_cloud.support_qq_group_1', '白守 1 群')}
          </span>
          <span className={layerStyles.supportChipValue}>{OFFICIAL_CLOUD_QQ_GROUP_1}</span>
          <Copy size={12} className={layerStyles.supportChipCopyIcon} />
        </button>

        <button
          type="button"
          className={layerStyles.supportChipBtn}
          onClick={() =>
            void handleCopyText(
              OFFICIAL_CLOUD_QQ_GROUP_2,
              t('official_cloud.toast_copied_qq_2', '已复制白守 2 群群号：618635637')
            )
          }
          title={t('official_cloud.support_click_copy', '点击复制')}
        >
          <Users size={13} className={layerStyles.supportTitleIcon} />
          <span className={layerStyles.supportChipLabel}>
            {t('official_cloud.support_qq_group_2', '白守 2 群')}
          </span>
          <span className={layerStyles.supportChipValue}>{OFFICIAL_CLOUD_QQ_GROUP_2}</span>
          <Copy size={12} className={layerStyles.supportChipCopyIcon} />
        </button>

        <button
          type="button"
          className={layerStyles.supportChipBtn}
          onClick={() =>
            void handleCopyText(
              OFFICIAL_CLOUD_SUPPORT_EMAIL,
              t('official_cloud.toast_copied_email', '已复制官方联系邮箱：ansontrio1004@gmail.com')
            )
          }
          title={t('official_cloud.support_click_copy', '点击复制')}
        >
          <Mail size={13} className={layerStyles.supportTitleIcon} />
          <span className={layerStyles.supportChipLabel}>
            {t('official_cloud.support_email_label', '官方邮箱')}
          </span>
          <span className={layerStyles.supportChipValue}>{OFFICIAL_CLOUD_SUPPORT_EMAIL}</span>
          <Copy size={12} className={layerStyles.supportChipCopyIcon} />
        </button>
      </div>
    </footer>
  )
}
