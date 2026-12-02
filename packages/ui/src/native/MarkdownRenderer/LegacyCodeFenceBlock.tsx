import React, { useCallback, useEffect, useRef, useState } from 'react'
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { Check, Copy } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import { useNativeTheme } from '../theme'
import { markdownSpacingTokens, mobileTypography, sharedTokens } from '../../theme/tokens'
import type { MarkdownRendererVariant } from './MarkdownRenderer'

type MarkdownCodeCopyHandler = (code: string) => Promise<void> | void

let registeredCopyHandler: MarkdownCodeCopyHandler | null = null

export function registerMarkdownCodeCopyHandler(handler: MarkdownCodeCopyHandler | null): void {
  registeredCopyHandler = handler
}

export async function copyNativeClipboardText(text: string): Promise<boolean> {
  if (!text) return false
  if (registeredCopyHandler) {
    await registeredCopyHandler(text)
    return true
  }
  const nav = (
    globalThis as { navigator?: { clipboard?: { writeText?: (t: string) => Promise<void> } } }
  ).navigator
  if (nav?.clipboard?.writeText) {
    await nav.clipboard.writeText(text)
    return true
  }
  return false
}

async function copyCodeText(code: string): Promise<boolean> {
  return copyNativeClipboardText(code)
}

export interface LegacyCodeFenceBlockProps {
  code: string
  language?: string
  variant: MarkdownRendererVariant
  isLast?: boolean
}

export const LegacyCodeFenceBlock: React.FC<LegacyCodeFenceBlockProps> = ({
  code,
  language,
  variant,
  isLast = false
}) => {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [])

  const normalizedCode = code.replace(/\n$/, '')
  const langLabel = (language ?? '').trim().split(/\s+/)[0] || 'text'
  const isPreview = variant === 'preview'
  const isAncillary = variant === 'ancillary'
  const codeFontSize = isPreview
    ? mobileTypography.body.fontSize
    : isAncillary
      ? mobileTypography.caption.fontSize
      : mobileTypography.secondary.fontSize
  const marginBottom = isLast
    ? 0
    : isPreview
      ? markdownSpacingTokens.paragraphPreview
      : markdownSpacingTokens.paragraph

  const handleCopy = useCallback(() => {
    void copyCodeText(normalizedCode)
      .then((ok) => {
        if (!ok) return
        setCopied(true)
        if (timerRef.current) clearTimeout(timerRef.current)
        timerRef.current = setTimeout(() => setCopied(false), 2000)
      })
      .catch(() => {})
  }, [normalizedCode])

  if (isPreview) {
    return (
      <View
        style={[
          styles.container,
          {
            backgroundColor: colors.bgSurfaceNormal,
            borderColor: colors.borderSubtle,
            marginBottom
          }
        ]}
      >
        <Text
          selectable={false}
          numberOfLines={4}
          style={[styles.codeText, { color: colors.textPrimary, fontSize: codeFontSize }]}
        >
          {normalizedCode}
        </Text>
      </View>
    )
  }

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: colors.bgSurfaceNormal,
          borderColor: colors.borderSubtle,
          marginBottom
        }
      ]}
    >
      <View
        style={[
          styles.header,
          {
            borderBottomColor: colors.borderSubtle,
            backgroundColor: colors.bgSurfaceLow ?? colors.bgSurfaceNormal
          }
        ]}
      >
        <Text style={[styles.langText, { color: colors.textTertiary }]} numberOfLines={1}>
          {langLabel}
        </Text>
        <TouchableOpacity
          onPress={handleCopy}
          activeOpacity={0.7}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          style={styles.copyButton}
          accessibilityRole="button"
          accessibilityLabel={
            copied ? t('common.copied', '已复制') : t('agent.chat.copy_code', '复制代码')
          }
        >
          {copied ? (
            <Check size={13} color={colors.success} />
          ) : (
            <Copy size={13} color={colors.textSecondary} />
          )}
          <Text
            style={[styles.copyText, { color: copied ? colors.success : colors.textSecondary }]}
          >
            {copied ? t('common.copied', '已复制') : t('common.copy', '复制')}
          </Text>
        </TouchableOpacity>
      </View>
      <ScrollView
        horizontal
        nestedScrollEnabled
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
      >
        <Text
          selectable
          style={[styles.codeText, { color: colors.textPrimary, fontSize: codeFontSize }]}
        >
          {normalizedCode}
        </Text>
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    borderRadius: sharedTokens.radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    width: '100%'
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: sharedTokens.spacing.smPlus,
    paddingVertical: sharedTokens.spacing.xs,
    borderBottomWidth: StyleSheet.hairlineWidth
  },
  langText: {
    fontSize: mobileTypography.caption.fontSize,
    fontFamily: 'monospace'
  },
  copyButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4
  },
  copyText: {
    fontSize: mobileTypography.caption.fontSize
  },
  scrollContent: {
    flexGrow: 1
  },
  codeText: {
    padding: sharedTokens.spacing.smPlus,
    fontFamily: 'monospace',
    lineHeight: 20
  }
})
