import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  View,
  Text,
  Pressable,
  ScrollView,
  SafeAreaView,
  StyleSheet,
  useWindowDimensions
} from 'react-native'
import { Check, Copy, X } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import { useNativeTheme } from '../theme'
import { copyNativeClipboardText } from '../MarkdownRenderer/LegacyCodeFenceBlock'
import { DEFAULT_STROKE_WIDTH } from '../../shared/icons/icon-sizes'
import type { MockChatMessage } from './context-chain-dialog.types'
import { getRoleColor, getRoleLabel } from './context-chain-dialog.utils'
import { iconSizes, mobileTypography, sharedTokens } from '../../theme/tokens'

interface ContextChainMessageDetailProps {
  message: MockChatMessage & { label?: string }
  index?: number
  onClose: () => void
  extraContent?: React.ReactNode
}

export const ContextChainMessageDetail: React.FC<ContextChainMessageDetailProps> = ({
  message,
  index,
  onClose,
  extraContent
}) => {
  const { t } = useTranslation()
  const { colors, tokens, maxModalWidth } = useNativeTheme()
  const { height: windowHeight } = useWindowDimensions()
  const modalMaxHeight = Math.floor(windowHeight * 0.8)
  const roleColor = getRoleColor(message.role, colors)
  const roleLabel = message.label || getRoleLabel(message.role, t)
  const [copied, setCopied] = useState(false)
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const copyableText = (message.content ?? '').trim()

  useEffect(() => {
    setCopied(false)
    if (copiedTimerRef.current) {
      clearTimeout(copiedTimerRef.current)
      copiedTimerRef.current = null
    }
  }, [message.id, index])

  useEffect(
    () => () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current)
    },
    []
  )

  const handleCopy = useCallback(() => {
    if (!copyableText) return
    void copyNativeClipboardText(copyableText)
      .then((ok) => {
        if (!ok) return
        setCopied(true)
        if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current)
        copiedTimerRef.current = setTimeout(() => setCopied(false), 2000)
      })
      .catch(() => {})
  }, [copyableText])

  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.overlay }]}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityRole="button" />

      <SafeAreaView style={styles.safeArea} pointerEvents="box-none">
        <View
          style={[
            styles.card,
            {
              maxWidth: maxModalWidth,
              height: modalMaxHeight,
              maxHeight: modalMaxHeight,
              backgroundColor: colors.bgSurface,
              borderRadius: tokens.radius.modal,
              padding: tokens.spacing.lg
            }
          ]}
        >
          <View style={[styles.header, { marginBottom: sharedTokens.spacing.mdTight }]}>
            <View style={styles.headerSide} />
            <View style={styles.headerSideRight}>
              {copyableText ? (
                <Pressable
                  onPress={handleCopy}
                  hitSlop={8}
                  style={styles.headerActionBtn}
                  accessibilityRole="button"
                  accessibilityLabel={
                    copied ? t('common.copied', '已复制') : t('common.copy', '复制')
                  }
                >
                  {copied ? (
                    <Check
                      size={iconSizes.sm}
                      color={colors.success}
                      strokeWidth={DEFAULT_STROKE_WIDTH}
                    />
                  ) : (
                    <Copy
                      size={iconSizes.sm}
                      color={colors.textSecondary}
                      strokeWidth={DEFAULT_STROKE_WIDTH}
                    />
                  )}
                </Pressable>
              ) : null}
              <Pressable onPress={onClose} hitSlop={8} style={styles.headerActionBtn}>
                <X
                  size={iconSizes.md}
                  color={colors.textSecondary}
                  strokeWidth={DEFAULT_STROKE_WIDTH}
                />
              </Pressable>
            </View>

            <View style={styles.headerCenter} pointerEvents="none">
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: tokens.spacing.sm,
                  maxWidth: '100%'
                }}
              >
                <View
                  style={{
                    paddingHorizontal: sharedTokens.spacing.sm,
                    paddingVertical: sharedTokens.spacing.xxs,
                    borderRadius: tokens.radius.full,
                    backgroundColor: roleColor + '20'
                  }}
                >
                  <Text
                    style={{
                      fontSize: mobileTypography.caption.fontSize,
                      lineHeight: 16,
                      color: roleColor,
                      fontWeight: '600'
                    }}
                    numberOfLines={1}
                  >
                    {roleLabel}
                  </Text>
                </View>
                {index != null ? (
                  <Text
                    style={{
                      fontSize: mobileTypography.caption.fontSize,
                      lineHeight: 16,
                      color: colors.textSecondary
                    }}
                  >
                    #{index + 1}
                  </Text>
                ) : null}
              </View>
            </View>
          </View>

          <ScrollView
            style={styles.scroll}
            contentContainerStyle={{ paddingBottom: tokens.spacing.sm }}
            showsVerticalScrollIndicator={false}
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled={false}
            overScrollMode="never"
          >
            <Text
              selectable
              style={{
                fontSize: mobileTypography.body.fontSize,
                color: colors.textPrimary,
                lineHeight: mobileTypography.body.lineHeight
              }}
            >
              {message.content || t('agent.chat.no_content', '[无内容]')}
            </Text>
            {extraContent}
          </ScrollView>
        </View>
      </SafeAreaView>
    </View>
  )
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center'
  },
  card: {
    width: '90%',
    overflow: 'hidden'
  },
  header: {
    height: 44
  },
  headerSide: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: '50%',
    zIndex: 1
  },
  headerSideRight: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: '50%',
    right: 0,
    zIndex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: sharedTokens.spacing.xs
  },
  headerActionBtn: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center'
  },
  headerCenter: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 72
  },
  scroll: {
    flex: 1,
    minHeight: 0
  }
})
