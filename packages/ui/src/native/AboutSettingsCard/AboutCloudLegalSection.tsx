import React, { useMemo, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import {
  BAISHOU_CLIENT_PRIVACY_POLICY_MARKDOWN,
  BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN,
  parseAgreementMarkdownBlocks,
  type AgreementInlineRun,
  type AgreementMarkdownBlock
} from '@baishou/shared'
import { Button } from '../Button'
import { Modal, modalActionsStyle } from '../Modal'
import { scrollIndicatorStyle, useNativeTheme } from '../theme'
import { mobileTypography, sharedTokens } from '../../theme/tokens'

export const OFFICIAL_SUPPORT_EMAIL = 'ansontrio1004@gmail.com'

type ThemeColors = ReturnType<typeof useNativeTheme>['colors']

function splitLeadingMetaBlocks(blocks: AgreementMarkdownBlock[]): {
  metaBlocks: Extract<AgreementMarkdownBlock, { type: 'paragraph' }>[]
  bodyBlocks: AgreementMarkdownBlock[]
} {
  const dividerIndex = blocks.findIndex((block) => block.type === 'divider')
  if (dividerIndex <= 0) {
    return { metaBlocks: [], bodyBlocks: blocks }
  }
  const leading = blocks.slice(0, dividerIndex)
  if (!leading.every((block) => block.type === 'paragraph')) {
    return { metaBlocks: [], bodyBlocks: blocks }
  }
  return {
    metaBlocks: leading,
    bodyBlocks: blocks.slice(dividerIndex + 1)
  }
}

const renderAgreementRuns = (
  runs: AgreementInlineRun[],
  colors: ThemeColors,
  isDark: boolean,
  variant: 'body' | 'meta'
) => {
  const codeColor = isDark ? colors.primary : colors.primaryDark

  return runs.map((run, idx) => {
    if (run.type === 'code') {
      return (
        <Text key={idx} style={[styles.inlineHighlight, { color: codeColor }]}>
          {run.text}
        </Text>
      )
    }

    if (variant === 'meta') {
      if (idx === 0) {
        const colonIdx = run.text.search(/[：:]/)
        if (colonIdx > 0) {
          return (
            <Text key={idx}>
              <Text style={[styles.metaLabel, { color: colors.textPrimary }]}>
                {run.text.slice(0, colonIdx + 1)}
              </Text>
              <Text>{run.text.slice(colonIdx + 1)}</Text>
            </Text>
          )
        }
      }
      return <Text key={idx}>{run.text}</Text>
    }

    if (run.type === 'strong') {
      return (
        <Text key={idx} style={[styles.strongText, { color: colors.textPrimary }]}>
          {run.text}
        </Text>
      )
    }

    return <Text key={idx}>{run.text}</Text>
  })
}

export interface AboutCloudLegalSectionProps {
  onCopySupportEmail?: (email: string) => void | Promise<void>
}

export const AboutCloudLegalSection: React.FC<AboutCloudLegalSectionProps> = ({
  onCopySupportEmail
}) => {
  const { t } = useTranslation()
  const { colors, isDark, tokens } = useNativeTheme()
  const [activeDoc, setActiveDoc] = useState<'none' | 'client-privacy' | 'cloud-agreement'>('none')

  const clientPolicyTitle = t('privacy.client_policy_modal_title', '白守客户端隐私政策')
  const cloudAgreementTitle = t(
    'official_cloud.agreement_modal_title',
    '白守云同步用户服务协议与隐私保护声明'
  )

  const clientPolicyBlocks = useMemo(
    () =>
      parseAgreementMarkdownBlocks(BAISHOU_CLIENT_PRIVACY_POLICY_MARKDOWN, {
        omitDuplicateH1Title: clientPolicyTitle
      }),
    [clientPolicyTitle]
  )

  const cloudAgreementBlocks = useMemo(
    () =>
      parseAgreementMarkdownBlocks(BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN, {
        omitDuplicateH1Title: cloudAgreementTitle
      }),
    [cloudAgreementTitle]
  )

  const innerCardStyle = {
    backgroundColor: colors.bgSurface,
    borderRadius: tokens.radius.md,
    borderWidth: 1.5,
    borderColor: colors.borderControl,
    padding: tokens.spacing.md,
    gap: tokens.spacing.xs
  } as const

  const activeTitle = activeDoc === 'client-privacy' ? clientPolicyTitle : cloudAgreementTitle
  const activeBlocks = activeDoc === 'client-privacy' ? clientPolicyBlocks : cloudAgreementBlocks
  const { metaBlocks, bodyBlocks } = splitLeadingMetaBlocks(activeBlocks)

  return (
    <>
      <Pressable onPress={() => setActiveDoc('client-privacy')} accessibilityRole="button">
        <View style={innerCardStyle}>
          <Text
            style={{
              fontSize: mobileTypography.secondary.fontSize,
              fontWeight: '600',
              color: colors.textPrimary
            }}
          >
            {t('privacy.client_policy_label', '客户端隐私政策')}
          </Text>
          <Text style={{ fontSize: mobileTypography.primary.fontSize, color: colors.primary }}>
            {t('privacy.client_policy_link', '《白守客户端隐私政策》')}
          </Text>
          <Text
            style={{ fontSize: mobileTypography.secondary.fontSize, color: colors.textSecondary }}
          >
            {t(
              'privacy.client_policy_desc',
              '点击查看本地存储、直连 AI、局域网互传与系统权限完整说明'
            )}
          </Text>
        </View>
      </Pressable>

      <Pressable onPress={() => setActiveDoc('cloud-agreement')} accessibilityRole="button">
        <View style={innerCardStyle}>
          <Text
            style={{
              fontSize: mobileTypography.secondary.fontSize,
              fontWeight: '600',
              color: colors.textPrimary
            }}
          >
            {t('about.cloud_agreement_label', '服务协议与隐私声明')}
          </Text>
          <Text style={{ fontSize: mobileTypography.primary.fontSize, color: colors.primary }}>
            {t('official_cloud.agree_link', '《用户服务协议与隐私保护声明》')}
          </Text>
          <Text
            style={{ fontSize: mobileTypography.secondary.fontSize, color: colors.textSecondary }}
          >
            {t('about.cloud_agreement_desc', '点击查看完整零知识加密条款与用户权益说明')}
          </Text>
        </View>
      </Pressable>

      <Pressable
        onPress={
          onCopySupportEmail ? () => void onCopySupportEmail(OFFICIAL_SUPPORT_EMAIL) : undefined
        }
        accessibilityRole={onCopySupportEmail ? 'button' : undefined}
      >
        <View style={innerCardStyle}>
          <Text
            style={{
              fontSize: mobileTypography.secondary.fontSize,
              fontWeight: '600',
              color: colors.textPrimary
            }}
          >
            {t('about.official_support_email_label', '官方客服与隐私联系邮箱')}
          </Text>
          <Text
            selectable
            style={{ fontSize: mobileTypography.primary.fontSize, color: colors.textPrimary }}
          >
            {OFFICIAL_SUPPORT_EMAIL}
          </Text>
          <Text
            style={{ fontSize: mobileTypography.secondary.fontSize, color: colors.textSecondary }}
          >
            {t('about.official_support_email_hint', '点击一键复制邮箱地址')}
          </Text>
        </View>
      </Pressable>

      <Modal
        visible={activeDoc !== 'none'}
        title={activeTitle}
        onClose={() => setActiveDoc('none')}
        avoidKeyboard={false}
      >
        <ScrollView
          style={styles.agreementScroll}
          contentContainerStyle={styles.agreementScrollContent}
          indicatorStyle={scrollIndicatorStyle(isDark)}
          keyboardShouldPersistTaps="handled"
        >
          {metaBlocks.length > 0 ? (
            <View
              style={[
                styles.metaCard,
                { backgroundColor: colors.bgApp, borderColor: colors.borderMuted }
              ]}
            >
              {metaBlocks.map((block, idx) => (
                <Text
                  key={`meta-${idx}`}
                  style={[styles.metaText, { color: colors.textSecondary }]}
                >
                  {renderAgreementRuns(block.runs, colors, isDark, 'meta')}
                </Text>
              ))}
            </View>
          ) : null}

          {bodyBlocks.map((block, idx) => {
            if (block.type === 'divider') {
              return (
                <View
                  key={idx}
                  style={[styles.agreementDivider, { borderBottomColor: colors.borderMuted }]}
                />
              )
            }
            if (block.type === 'heading') {
              return (
                <Text
                  key={idx}
                  style={[
                    block.level === 1
                      ? styles.agreementH1
                      : block.level === 2
                        ? styles.agreementH2
                        : styles.agreementH3,
                    { color: colors.textPrimary }
                  ]}
                >
                  {renderAgreementRuns(block.runs, colors, isDark, 'body')}
                </Text>
              )
            }
            if (block.type === 'list-item') {
              return (
                <View
                  key={idx}
                  style={[styles.agreementListRow, block.indent === 1 && styles.agreementNested]}
                >
                  <Text
                    style={[
                      styles.agreementMarker,
                      block.ordered && styles.agreementOrderedMarker,
                      { color: colors.textPrimary }
                    ]}
                  >
                    {block.marker}
                  </Text>
                  <Text
                    style={[styles.agreementBody, styles.flex1, { color: colors.textSecondary }]}
                  >
                    {renderAgreementRuns(block.runs, colors, isDark, 'body')}
                  </Text>
                </View>
              )
            }
            return (
              <Text key={idx} style={[styles.agreementBody, { color: colors.textSecondary }]}>
                {renderAgreementRuns(block.runs, colors, isDark, 'body')}
              </Text>
            )
          })}
        </ScrollView>
        <View style={modalActionsStyle}>
          <Button variant="outline" size="sm" onPress={() => setActiveDoc('none')}>
            {t('common.close', '关闭')}
          </Button>
        </View>
      </Modal>
    </>
  )
}

const styles = StyleSheet.create({
  flex1: { flex: 1, minWidth: 0 },
  agreementScroll: { maxHeight: 380, marginBottom: sharedTokens.spacing.sm },
  agreementScrollContent: {
    paddingRight: sharedTokens.spacing.mdTight,
    paddingBottom: sharedTokens.spacing.xs,
    gap: sharedTokens.spacing.sm
  },
  metaCard: {
    borderWidth: 1,
    borderRadius: sharedTokens.radius.sm,
    paddingHorizontal: sharedTokens.spacing.mdTight,
    paddingVertical: sharedTokens.spacing.smPlus,
    gap: sharedTokens.spacing.xsPlus
  },
  metaText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '400',
    lineHeight: 19
  },
  metaLabel: {
    fontWeight: '500'
  },
  agreementH1: {
    fontSize: mobileTypography.primary.fontSize,
    fontWeight: mobileTypography.title.fontWeight,
    lineHeight: 22,
    marginTop: sharedTokens.spacing.xs
  },
  agreementH2: {
    fontSize: mobileTypography.body.fontSize,
    fontWeight: mobileTypography.title.fontWeight,
    lineHeight: 21,
    marginTop: sharedTokens.spacing.xs
  },
  agreementH3: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '600',
    lineHeight: 20,
    marginTop: sharedTokens.spacing.xxs
  },
  agreementBody: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '400',
    lineHeight: 22
  },
  agreementDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    marginVertical: sharedTokens.spacing.xs
  },
  agreementListRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: sharedTokens.spacing.xsPlus
  },
  agreementNested: { paddingLeft: sharedTokens.spacing.mdTight },
  agreementMarker: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '600',
    lineHeight: 22
  },
  agreementOrderedMarker: {
    minWidth: 16
  },
  strongText: { fontWeight: '600' },
  inlineHighlight: { fontWeight: '500' }
})
