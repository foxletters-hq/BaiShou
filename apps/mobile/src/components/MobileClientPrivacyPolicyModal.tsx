import React, { useEffect, useMemo, useState } from 'react'
import { Image, Pressable, StyleSheet, Text, View } from 'react-native'
import { ChevronRight, FileText } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import {
  BAISHOU_CLIENT_PRIVACY_POLICY_MARKDOWN,
  parseAgreementMarkdownBlocks,
  splitAgreementLinkTitle
} from '@baishou/shared'
import { Button, Modal, modalActionsStyle, useNativeTheme } from '@baishou/ui/native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'
import { AgreementMarkdownBody } from './AgreementMarkdownBody'

// eslint-disable-next-line @typescript-eslint/no-require-imports
const APP_ICON = require('../../assets/images/icon.png') as number

export interface MobileClientPrivacyPolicyModalProps {
  visible: boolean
  mode: 'consent' | 'viewer'
  onAccept?: () => void
  onDeclineExit?: () => void
  onClose?: () => void
}

export const MobileClientPrivacyPolicyModal: React.FC<MobileClientPrivacyPolicyModalProps> = ({
  visible,
  mode,
  onAccept,
  onDeclineExit,
  onClose
}) => {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()
  const [fullPolicyVisible, setFullPolicyVisible] = useState(false)

  useEffect(() => {
    if (!visible) {
      setFullPolicyVisible(false)
    }
  }, [visible])

  const policyTitle = t('privacy.client_policy_modal_title', '白守客户端隐私政策')
  const policyLinkParts = splitAgreementLinkTitle(
    t('privacy.client_policy_link', '《白守客户端隐私政策》')
  )

  const blocks = useMemo(
    () =>
      parseAgreementMarkdownBlocks(BAISHOU_CLIENT_PRIVACY_POLICY_MARKDOWN, {
        omitDuplicateH1Title: policyTitle
      }),
    [policyTitle]
  )

  const renderPolicyModal = (
    modalVisible: boolean,
    handleClose: () => void,
    showAcceptAction: boolean
  ) => (
    <Modal visible={modalVisible} title={policyTitle} onClose={handleClose} avoidKeyboard={false}>
      <AgreementMarkdownBody blocks={blocks} maxHeight={380} />
      <View style={modalActionsStyle}>
        <Button variant="outline" size="sm" onPress={handleClose}>
          {t('common.close', '关闭')}
        </Button>
        {showAcceptAction ? (
          <Button
            variant="brand"
            size="sm"
            onPress={() => {
              setFullPolicyVisible(false)
              onAccept?.()
            }}
          >
            {t('privacy.consent_accept_btn', '同意并继续')}
          </Button>
        ) : null}
      </View>
    </Modal>
  )

  if (mode === 'viewer') {
    return renderPolicyModal(visible, () => onClose?.(), false)
  }

  return (
    <>
      <Modal
        visible={visible && !fullPolicyVisible}
        closeOnBackdropPress={false}
        avoidKeyboard={false}
      >
        <View style={styles.consentBody}>
          <View style={styles.brandRow}>
            <View style={[styles.brandIconWrap, { borderColor: colors.borderPaperHairline }]}>
              <Image source={APP_ICON} style={styles.brandIcon} resizeMode="cover" />
            </View>
            <Text style={[styles.brandName, { color: colors.textPrimary }]}>
              {t('about.app_name', '白守')}
            </Text>
          </View>

          <Text style={[styles.summaryText, { color: colors.textSecondary }]}>
            {t(
              'privacy.consent_modal_summary',
              '欢迎使用白守。白守默认采用本地优先存储，不内置任何匿名遥测或广告统计。在您点击「同意并继续」前，应用不会收集您的昵称/生日信息、不会申请文件存储权限，也不会发起自动更新检查。'
            )}
          </Text>

          <Pressable
            onPress={() => setFullPolicyVisible(true)}
            accessibilityRole="button"
            accessibilityLabel={policyTitle}
            style={({ pressed }) => [
              styles.policyEntryCard,
              {
                backgroundColor: pressed ? colors.bgSurfaceHigh : colors.bgApp,
                borderColor: colors.borderMuted
              }
            ]}
          >
            <View style={[styles.policyEntryIcon, { backgroundColor: colors.primaryLight }]}>
              <FileText size={15} color={colors.primary} strokeWidth={2} />
            </View>
            <View style={styles.flex1}>
              <Text style={[styles.policyEntryLink, { color: colors.primary }]}>
                {policyLinkParts.prefix}
                <Text style={styles.linkUnderline}>{policyLinkParts.core}</Text>
                {policyLinkParts.suffix}
              </Text>
              <Text style={[styles.policyEntryDesc, { color: colors.textSecondary }]}>
                {t(
                  'privacy.client_policy_desc',
                  '点击查看本地存储、直连 AI、局域网互传与系统权限完整说明'
                )}
              </Text>
            </View>
            <ChevronRight size={16} color={colors.textTertiary} strokeWidth={2} />
          </Pressable>

          <View style={modalActionsStyle}>
            <Button variant="outline" size="sm" onPress={() => onDeclineExit?.()}>
              {t('privacy.consent_decline_exit_btn', '不同意并退出')}
            </Button>
            <Button variant="brand" size="sm" onPress={() => onAccept?.()}>
              {t('privacy.consent_accept_btn', '同意并继续')}
            </Button>
          </View>
        </View>
      </Modal>

      {renderPolicyModal(visible && fullPolicyVisible, () => setFullPolicyVisible(false), true)}
    </>
  )
}

const styles = StyleSheet.create({
  consentBody: {
    gap: sharedTokens.spacing.mdTight
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: sharedTokens.spacing.smPlus,
    paddingTop: sharedTokens.spacing.xxs,
    paddingBottom: sharedTokens.spacing.xs
  },
  brandIconWrap: {
    width: 40,
    height: 40,
    borderRadius: sharedTokens.radius.control,
    borderWidth: 1,
    overflow: 'hidden'
  },
  brandIcon: {
    width: '100%',
    height: '100%'
  },
  brandName: {
    fontSize: mobileTypography.title.fontSize,
    fontWeight: mobileTypography.title.fontWeight
  },
  summaryText: {
    fontSize: mobileTypography.body.fontSize,
    lineHeight: mobileTypography.body.lineHeight
  },
  policyEntryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.smPlus,
    paddingHorizontal: sharedTokens.spacing.mdTight,
    paddingVertical: sharedTokens.spacing.smPlus,
    borderRadius: sharedTokens.radius.control,
    borderWidth: 1
  },
  policyEntryIcon: {
    width: 28,
    height: 28,
    borderRadius: sharedTokens.radius.sm,
    alignItems: 'center',
    justifyContent: 'center'
  },
  policyEntryLink: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '600',
    marginBottom: sharedTokens.spacing.xxs
  },
  linkUnderline: {
    textDecorationLine: 'underline'
  },
  policyEntryDesc: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '400',
    lineHeight: 18
  },
  flex1: {
    flex: 1,
    minWidth: 0
  }
})
