import React from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@baishou/ui'
import styles from './OfficialCloudSync.module.css'
import modalStyles from './OfficialCloudModals.module.css'

export const OfficialCloudKeySetupGuide: React.FC = () => {
  const { t } = useTranslation()
  return (
    <>
      <div className={styles.metaText}>
        {t(
          'official_cloud.key_setup_intro',
          '「云同步加密密码」并非软件启动锁屏密码，也不是账号登录密码；它专门用于在数据上传云端前在本机进行加密。'
        )}
      </div>
      <div className={modalStyles.guideList}>
        <div className={modalStyles.guideItem}>
          <span className={modalStyles.guideBadgeNum}>1</span>
          <div className={modalStyles.guideTextCol}>
            <span className={modalStyles.guideTitle}>
              {t('official_cloud.key_guide_1_title', '区别于登录密码与本地锁屏密码')}
            </span>
            <span className={modalStyles.guideDesc}>
              {t(
                'official_cloud.key_guide_1_desc',
                '平时打开软件写日记无需重复输入，仅在首次启用或新设备首次接入云同步时验证一次。'
              )}
            </span>
          </div>
        </div>
        <div className={modalStyles.guideItem}>
          <span className={modalStyles.guideBadgeNum}>2</span>
          <div className={modalStyles.guideTextCol}>
            <span className={modalStyles.guideTitle}>
              {t('official_cloud.key_guide_2_title', '本机先加密再上传，官方也无法查看')}
            </span>
            <span className={modalStyles.guideDesc}>
              {t(
                'official_cloud.key_guide_2_desc',
                '日记、图片和 AI 记忆在离开这台设备前即完成高强度加密，白守服务器仅保存密文。'
              )}
            </span>
          </div>
        </div>
        <div className={modalStyles.guideItem}>
          <span className={modalStyles.guideBadgeNum}>3</span>
          <div className={modalStyles.guideTextCol}>
            <span className={modalStyles.guideTitle}>
              {t('official_cloud.key_guide_3_title', '无法通过邮箱重置，务必存好恢复码')}
            </span>
            <span className={modalStyles.guideDesc}>
              {t(
                'official_cloud.key_guide_3_desc',
                '正因官方不保存这把加密密码，一旦遗忘无法代为找回；下一步生成的「应急恢复码」是唯一备用凭证。'
              )}
            </span>
          </div>
        </div>
      </div>
    </>
  )
}

export interface OfficialCloudRecoveryKeyViewProps {
  recoveryKey: string
  canJumpToReset: boolean
  onCopy: (value: string) => void
  onClose: () => void
  onJumpToReset?: () => void
}

export const OfficialCloudRecoveryKeyView: React.FC<OfficialCloudRecoveryKeyViewProps> = ({
  recoveryKey,
  canJumpToReset,
  onCopy,
  onClose,
  onJumpToReset
}) => {
  const { t } = useTranslation()
  return (
    <div className={modalStyles.modalBodyStack}>
      <div className={`${styles.alertBox} ${styles.alertBoxWarn}`}>
        <div className={styles.alertTextCol}>
          <div className={styles.alertTitle}>
            {t('official_cloud.recovery_purpose_title', '应急恢复码有什么用？')}
          </div>
          <div className={styles.metaText}>
            {t(
              'official_cloud.recovery_purpose_desc',
              '因为官方云采用零知识端到端加密，服务器无法替你找回「加密密码」。这串应急恢复码是你忘记加密密码时的唯一备用钥匙，请立即复制并保存到备忘录或密码管理器中。'
            )}
          </div>
        </div>
      </div>

      <div className={modalStyles.codeBlock}>{recoveryKey}</div>

      <div className={modalStyles.guideList}>
        <div className={modalStyles.guideItem}>
          <span className={modalStyles.guideBadgeNum}>1</span>
          <div className={modalStyles.guideTextCol}>
            <span className={modalStyles.guideTitle}>
              {t('official_cloud.recovery_where_1_title', '换新电脑 / 新手机首次解锁时填写')}
            </span>
            <span className={modalStyles.guideDesc}>
              {t(
                'official_cloud.recovery_where_1_desc',
                '在新设备开启云同步需要验证加密密码时，在验证弹窗顶部切换到「用应急恢复码恢复」即可填入解锁。'
              )}
            </span>
          </div>
        </div>
        <div className={modalStyles.guideItem}>
          <span className={modalStyles.guideBadgeNum}>2</span>
          <div className={modalStyles.guideTextCol}>
            <span className={modalStyles.guideTitle}>
              {t('official_cloud.recovery_where_2_title', '本机忘记原加密密码想重设时填写')}
            </span>
            <span className={modalStyles.guideDesc}>
              {t(
                'official_cloud.recovery_where_2_desc',
                '点击旁边的「修改加密密码」→ 切换到「用应急恢复码重设」（或直接点击下方按钮），即可粘贴这串恢复码重设新密码。'
              )}
            </span>
          </div>
        </div>
      </div>

      <div className={modalStyles.modalFooter}>
        {canJumpToReset && onJumpToReset ? (
          <Button type="button" variant="outlined" size="small" onClick={onJumpToReset}>
            {t('official_cloud.btn_use_recovery_to_reset', '使用恢复码重设密码')}
          </Button>
        ) : null}
        <Button type="button" variant="outlined" size="small" onClick={onClose}>
          {t('official_cloud.btn_saved_recovery', '我已保存妥当')}
        </Button>
        <Button
          type="button"
          variant="elevated"
          size="small"
          className={styles.primaryBtn}
          onClick={() => onCopy(recoveryKey)}
        >
          {t('official_cloud.btn_copy_recovery', '一键复制恢复码')}
        </Button>
      </div>
    </div>
  )
}
