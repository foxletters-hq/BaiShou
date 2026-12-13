import React, { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN,
  DEFAULT_BAISHOU_CLOUD_USER_AGREEMENT_VERSION,
  parseAgreementMarkdownBlocks,
  type AgreementInlineRun,
  type BaiShouCloudLegalAgreementDto
} from '@baishou/shared'
import { Button, Modal } from '@baishou/ui'
import {
  invokeBaiShouCloudIpc,
  isBaiShouCloudStaleMainBridgeError
} from './official-cloud-ipc.util'
import agreementStyles from './OfficialCloudAgreementModal.module.css'
import styles from './OfficialCloudSync.module.css'
import modalStyles from './OfficialCloudModals.module.css'

export interface OfficialCloudAgreementModalProps {
  isOpen: boolean
  apiBaseUrl?: string
  onClose: () => void
  onAccept: (agreementVersion?: string) => void
  onVersionLoaded?: (version: string) => void
}

function renderInlineRuns(runs: AgreementInlineRun[]): React.ReactNode {
  return runs.map((run, idx) => {
    if (run.type === 'strong') {
      return (
        <strong key={idx} className={agreementStyles.agreementStrong}>
          {run.text}
        </strong>
      )
    }
    if (run.type === 'code') {
      return (
        <code key={idx} className={agreementStyles.agreementInlineCode}>
          {run.text}
        </code>
      )
    }
    return <React.Fragment key={idx}>{run.text}</React.Fragment>
  })
}

export const OfficialCloudAgreementModal: React.FC<OfficialCloudAgreementModalProps> = ({
  isOpen,
  apiBaseUrl,
  onClose,
  onAccept,
  onVersionLoaded
}) => {
  const { t } = useTranslation()
  const [markdown, setMarkdown] = useState(BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN)
  const [loadedVersion, setLoadedVersion] = useState(DEFAULT_BAISHOU_CLOUD_USER_AGREEMENT_VERSION)

  useEffect(() => {
    if (!isOpen) return
    let cancelled = false
    void invokeBaiShouCloudIpc<BaiShouCloudLegalAgreementDto>(
      'getLegalAgreement',
      'baishouCloud:getLegalAgreement',
      apiBaseUrl
    )
      .then((doc) => {
        if (cancelled || !doc) return
        if (doc.markdown?.trim()) setMarkdown(doc.markdown)
        if (doc.version?.trim()) {
          setLoadedVersion(doc.version.trim())
          onVersionLoaded?.(doc.version.trim())
        }
      })
      .catch((err: unknown) => {
        if (cancelled || !isBaiShouCloudStaleMainBridgeError(err)) return
        void window.api?.baishouCloud
          ?.getUserAgreementMarkdown?.()
          .then((text: string) => {
            if (!cancelled && text) setMarkdown(text)
          })
          .catch(() => {})
      })
    return () => {
      cancelled = true
    }
  }, [isOpen, apiBaseUrl, onVersionLoaded])

  const modalTitle = t(
    'official_cloud.agreement_modal_title',
    '白守云同步用户服务协议与隐私保护声明'
  )

  const blocks = useMemo(
    () => parseAgreementMarkdownBlocks(markdown, { omitDuplicateH1Title: modalTitle }),
    [markdown, modalTitle]
  )

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      className={modalStyles.modalShell}
      title={modalTitle}
      animation="fade"
    >
      <div className={agreementStyles.agreementModalStack}>
        <article className={agreementStyles.agreementScrollBox}>
          {blocks.map((block, index) => {
            if (block.type === 'divider') {
              return <hr key={index} className={agreementStyles.agreementDivider} />
            }
            if (block.type === 'heading') {
              if (block.level === 1) {
                return (
                  <h3 key={index} className={agreementStyles.agreementH1}>
                    {renderInlineRuns(block.runs)}
                  </h3>
                )
              }
              if (block.level === 2) {
                return (
                  <h4 key={index} className={agreementStyles.agreementH2}>
                    {renderInlineRuns(block.runs)}
                  </h4>
                )
              }
              return (
                <h5 key={index} className={agreementStyles.agreementH3}>
                  {renderInlineRuns(block.runs)}
                </h5>
              )
            }
            if (block.type === 'list-item') {
              return (
                <div
                  key={index}
                  className={`${agreementStyles.agreementListItem}${
                    block.indent === 1 ? ` ${agreementStyles.agreementListItemNested}` : ''
                  }`}
                >
                  <span className={agreementStyles.agreementListMarker}>{block.marker}</span>
                  <div className={styles.flex1}>{renderInlineRuns(block.runs)}</div>
                </div>
              )
            }
            return (
              <p key={index} className={agreementStyles.agreementParagraph}>
                {renderInlineRuns(block.runs)}
              </p>
            )
          })}
        </article>

        <div className={modalStyles.modalFooter}>
          <Button type="button" variant="outlined" size="small" onClick={onClose}>
            {t('common.close', '关闭')}
          </Button>
          <Button
            type="button"
            variant="elevated"
            size="small"
            className={styles.primaryBtn}
            onClick={() => {
              onAccept(loadedVersion)
              onClose()
            }}
          >
            {t('official_cloud.agreement_accept_btn', '我已阅读并同意')}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
