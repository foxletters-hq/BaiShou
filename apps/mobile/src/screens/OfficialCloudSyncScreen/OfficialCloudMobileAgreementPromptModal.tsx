import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { splitAgreementLinkTitle } from '@baishou/shared'
import { Button, Modal, modalActionsStyle, type useNativeTheme } from '@baishou/ui/native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'

type ThemeColors = ReturnType<typeof useNativeTheme>['colors']

export interface OfficialCloudMobileAgreementPromptModalProps {
  visible: boolean
  colors: ThemeColors
  onClose: () => void
  onOpenFullAgreement: () => void
  onConfirmAgree: () => void
}

export const OfficialCloudMobileAgreementPromptModal: React.FC<
  OfficialCloudMobileAgreementPromptModalProps
> = ({ visible, colors, onClose, onOpenFullAgreement, onConfirmAgree }) => {
  const { t } = useTranslation()
  const parts = splitAgreementLinkTitle(
    t('official_cloud.agree_link', '《用户服务协议与隐私保护声明》')
  )

  return (
    <Modal
      visible={visible}
      title={t('official_cloud.agree_prompt_title', '服务协议')}
      onClose={onClose}
    >
      <View style={styles.bodyWrap}>
        <Text style={[styles.bodyText, { color: colors.textSecondary }]}>
          {t('official_cloud.agree_prompt_desc', '请先阅读并同意')}
        </Text>
        <Text style={[styles.bodyText, { color: colors.primary }]} onPress={onOpenFullAgreement}>
          {parts.prefix}
          <Text style={styles.underline}>{parts.core}</Text>
          {parts.suffix}
        </Text>
      </View>

      <View style={modalActionsStyle}>
        <Button variant="outline" onPress={onClose}>
          {t('common.cancel', '取消')}
        </Button>
        <Button variant="primary" onPress={onConfirmAgree}>
          {t('official_cloud.agree_prompt_confirm_btn', '同意并继续')}
        </Button>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  bodyWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    marginBottom: sharedTokens.spacing.mdTight
  },
  bodyText: {
    fontSize: mobileTypography.secondary.fontSize,
    lineHeight: 21
  },
  underline: {
    textDecorationLine: 'underline'
  }
})
