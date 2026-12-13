import React from 'react'
import { useTranslation } from 'react-i18next'
import { splitAgreementLinkTitle } from '@baishou/shared'
import { Button, Modal } from '@baishou/ui'
import loginStyles from './OfficialCloudLogin.module.css'
import modalStyles from './OfficialCloudModals.module.css'
import styles from './OfficialCloudSync.module.css'

export interface OfficialCloudAgreementPromptModalProps {
  isOpen: boolean
  onClose: () => void
  onOpenFullAgreement: () => void
  onConfirmAgree: () => void
}

export const OfficialCloudAgreementPromptModal: React.FC<
  OfficialCloudAgreementPromptModalProps
> = ({ isOpen, onClose, onOpenFullAgreement, onConfirmAgree }) => {
  const { t } = useTranslation()
  const agreementParts = splitAgreementLinkTitle(
    t('official_cloud.agree_link', '《用户服务协议与隐私保护声明》')
  )

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      className={modalStyles.modalShell}
      title={t('official_cloud.agree_prompt_title', '服务协议')}
      animation="fade"
    >
      <div className={modalStyles.modalBodyStack} data-testid="official-cloud-agree-prompt-modal">
        <p className={modalStyles.agreementParagraph}>
          <span>{t('official_cloud.agree_prompt_desc', '请先阅读并同意')}</span>
          <button type="button" className={loginStyles.linkBtn} onClick={onOpenFullAgreement}>
            {agreementParts.prefix ? <span>{agreementParts.prefix}</span> : null}
            <span className={loginStyles.linkBtnUnderline}>{agreementParts.core}</span>
            {agreementParts.suffix ? <span>{agreementParts.suffix}</span> : null}
          </button>
        </p>

        <div className={modalStyles.modalFooter}>
          <Button type="button" variant="outlined" size="small" onClick={onClose}>
            {t('common.cancel', '取消')}
          </Button>
          <Button
            type="button"
            variant="elevated"
            size="small"
            className={styles.primaryBtn}
            onClick={onConfirmAgree}
            data-testid="official-cloud-agree-confirm-btn"
          >
            {t('official_cloud.agree_prompt_confirm_btn', '同意并继续')}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
