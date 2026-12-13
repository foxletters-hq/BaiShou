import React, { useEffect, useMemo, useState } from 'react'
import { View } from 'react-native'
import { useTranslation } from 'react-i18next'
import {
  BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN,
  DEFAULT_BAISHOU_CLOUD_USER_AGREEMENT_VERSION,
  parseAgreementMarkdownBlocks
} from '@baishou/shared'
import { Button, Modal, modalActionsStyle, type useNativeTheme } from '@baishou/ui/native'
import { AgreementMarkdownBody } from '../../components/AgreementMarkdownBody'
import { mobileBaiShouCloudSessionStore } from '../../services/mobile-baishou-cloud-session.store'
import { useOfficialCloudModalMaxHeight } from './official-cloud-modal-layout.util'

type ThemeColors = ReturnType<typeof useNativeTheme>['colors']

export interface OfficialCloudMobileAgreementModalProps {
  visible: boolean
  apiBaseUrl?: string
  colors: ThemeColors
  onClose: () => void
  onAccept: (agreementVersion?: string) => void
  onVersionLoaded?: (version: string) => void
}

export const OfficialCloudMobileAgreementModal: React.FC<
  OfficialCloudMobileAgreementModalProps
> = ({ visible, apiBaseUrl, onClose, onAccept, onVersionLoaded }) => {
  const { t } = useTranslation()
  const modalMaxHeight = useOfficialCloudModalMaxHeight()
  const [markdown, setMarkdown] = useState(BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN)
  const [loadedVersion, setLoadedVersion] = useState(DEFAULT_BAISHOU_CLOUD_USER_AGREEMENT_VERSION)

  useEffect(() => {
    if (!visible) return
    let cancelled = false
    void mobileBaiShouCloudSessionStore
      .createApiClient(apiBaseUrl)
      .getLegalAgreement()
      .then((doc) => {
        if (cancelled || !doc) return
        if (doc.markdown?.trim()) setMarkdown(doc.markdown)
        if (doc.version?.trim()) {
          setLoadedVersion(doc.version.trim())
          onVersionLoaded?.(doc.version.trim())
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [visible, apiBaseUrl, onVersionLoaded])

  const modalTitle = t(
    'official_cloud.agreement_modal_title',
    '白守云同步用户服务协议与隐私保护声明'
  )
  const blocks = useMemo(
    () =>
      parseAgreementMarkdownBlocks(markdown, {
        omitDuplicateH1Title: modalTitle
      }),
    [markdown, modalTitle]
  )

  const bodyMaxHeight = modalMaxHeight ? Math.max(200, modalMaxHeight - 160) : 360

  return (
    <Modal
      visible={visible}
      title={modalTitle}
      contentMaxHeight={modalMaxHeight}
      onClose={onClose}
      avoidKeyboard={false}
    >
      <AgreementMarkdownBody blocks={blocks} maxHeight={bodyMaxHeight} />
      <View style={modalActionsStyle}>
        <Button variant="outline" size="sm" onPress={onClose}>
          {t('common.close', '关闭')}
        </Button>
        <Button variant="primary" size="sm" onPress={() => onAccept(loadedVersion)}>
          {t('official_cloud.agreement_accept_btn', '我已阅读并同意')}
        </Button>
      </View>
    </Modal>
  )
}
