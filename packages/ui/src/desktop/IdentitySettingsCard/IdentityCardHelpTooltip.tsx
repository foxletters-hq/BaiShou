import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Modal } from '../Modal/Modal'
import { SettingsHelpIconButton } from '../HelpTooltip/SettingsHelpIconButton'
import styles from './IdentityCardHelpTooltip.module.css'

export interface IdentityCardHelpTooltipProps {
  size?: number
  className?: string
}

function IdentityCardHelpBody() {
  const { t } = useTranslation()

  return (
    <div className={styles.helpContent}>
      <p className={styles.intro}>
        {t(
          'settings.identity_help_intro',
          '身份卡用于设定你在 AI 伙伴眼中的个人资料、称呼偏好与背景信息。对话与生成总结时，伙伴会自动读取当前绑定的身份卡，无需在每次聊天中重复介绍自己。'
        )}
      </p>
      <section className={styles.section}>
        <h3 className={styles.sectionTitle}>
          {t('settings.identity_help_usage_title', '你可以这样使用：')}
        </h3>
        <ul className={styles.list}>
          <li>
            {t(
              'settings.identity_help_item_facts',
              '记录常驻背景信息（如称呼、生日、职业、生活习惯与相处偏好）'
            )}
          </li>
          <li>
            {t(
              'settings.identity_help_item_multi',
              '创建多张身份卡（如日常、工作、创作），应对不同交流场景'
            )}
          </li>
          <li>
            {t(
              'settings.identity_help_item_bind',
              '既可设置默认身份卡，也可为不同 AI 伙伴单独绑定专属身份卡'
            )}
          </li>
        </ul>
      </section>
    </div>
  )
}

/** 身份卡标题右侧 `?` 说明按钮（与「小窝 `?`」交互与视觉完全一致） */
export const IdentityCardHelpTooltip: React.FC<IdentityCardHelpTooltipProps> = ({
  size = 16,
  className = ''
}) => {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)

  return (
    <>
      <SettingsHelpIconButton
        aria-label={t('settings.identity_help_aria', '身份卡作用说明')}
        size={size}
        className={className}
        onActivate={() => setOpen(true)}
      />
      <Modal
        isOpen={open}
        onClose={() => setOpen(false)}
        title={t('settings.identity_help_modal_title', '身份卡说明')}
        closeOnOverlayClick
        className={styles.helpModal}
        zIndex={10050}
      >
        <IdentityCardHelpBody />
      </Modal>
    </>
  )
}
