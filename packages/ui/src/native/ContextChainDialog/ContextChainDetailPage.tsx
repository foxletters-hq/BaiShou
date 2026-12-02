import React, { useCallback, useEffect, useRef, useState } from 'react'
import { View, Text, Pressable, ScrollView, StyleSheet } from 'react-native'
import { Check, ChevronLeft, Copy, X } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import { useNativeTheme } from '../theme'
import { AgentMarkdownRenderer } from '../AgentMarkdown'
import { copyNativeClipboardText } from '../MarkdownRenderer/LegacyCodeFenceBlock'
import { ThinkingBlock } from '../ThinkingBlock'
import { DEFAULT_STROKE_WIDTH } from '../../shared/icons/icon-sizes'
import { getLabelBadgeColor } from './context-chain-dialog.utils'
import { COMPRESSION_SUMMARY_SELECTION_KEY, type useContextChainView } from './useContextChainView'
import { ContextChainRecompressBar } from './ContextChainRecompressBar'
import { ContextChainRecompressProgress } from './ContextChainRecompressProgress'
import { CompressionActivityBar } from '../CompressionActivityBar'
import { iconSizes, mobileTypography, sharedTokens } from '../../theme/tokens'

type ContextChainView = ReturnType<typeof useContextChainView>

interface ContextChainDetailPageProps {
  view: ContextChainView
  detailKey: string
  onBack: () => void
  onClose: () => void
  sessionId?: string
  recompressBusy?: boolean
  recompressStartedAt?: number
  recompressStreamText?: string
  recompressStreamReasoning?: string
  recompressError?: string | null
  onRecompress?: () => void
  onRecompressDismissError?: () => void
}

export const ContextChainDetailPage: React.FC<ContextChainDetailPageProps> = ({
  view,
  detailKey,
  onBack,
  onClose,
  sessionId,
  recompressBusy = false,
  recompressStartedAt,
  recompressStreamText = '',
  recompressStreamReasoning = '',
  recompressError = null,
  onRecompress,
  onRecompressDismissError
}) => {
  const { t } = useTranslation()
  const { colors, tokens } = useNativeTheme()
  const [copied, setCopied] = useState(false)
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    setCopied(false)
    if (copiedTimerRef.current) {
      clearTimeout(copiedTimerRef.current)
      copiedTimerRef.current = null
    }
  }, [detailKey])

  useEffect(
    () => () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current)
    },
    []
  )

  const isCompression = detailKey === COMPRESSION_SUMMARY_SELECTION_KEY
  const systemPromptId = view.systemPromptEntry?.item?.id
  const isSystemPrompt = Boolean(systemPromptId && detailKey === systemPromptId)

  const selectedEntry = view.flatEntries.find(
    (e) => (e.kind === 'message' || e.kind === 'system-prompt') && e.item?.id === detailKey
  )
  const selected = selectedEntry?.item

  const copyableText = isCompression
    ? recompressBusy
      ? recompressStreamText.trim()
      : view.compressionSummaryText.trim()
    : (selected?.content ?? '').trim()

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

  const label = isCompression
    ? t('agent.chat.compaction_summary', '对话压缩')
    : selected
      ? view.getMessageLabel(selected)
      : t('agent.chat.full_call_chain', '完整调用链')

  const badgeColor = getLabelBadgeColor(label, colors)

  const renderBody = () => {
    if (isCompression) {
      return (
        <>
          {sessionId && onRecompress ? (
            <ContextChainRecompressBar
              busy={recompressBusy}
              error={recompressError}
              onRecompress={onRecompress}
              onDismissError={onRecompressDismissError}
            />
          ) : null}
          {recompressBusy ? (
            <>
              <ContextChainRecompressProgress startedAt={recompressStartedAt} />
              <CompressionActivityBar
                phase="manual"
                summary={recompressStreamText}
                reasoning={recompressStreamReasoning}
                isActive
              />
            </>
          ) : (
            <>
              {view.compressionReasoningText ? (
                <ThinkingBlock
                  content={view.compressionReasoningText}
                  completedStatusLabel={t('agent.chat.thought_process', '思考过程')}
                  thinkingTimeMs={view.thoughtDurationMs}
                  defaultOpen={false}
                  selectable
                />
              ) : null}
              {view.compressionSummaryText ? (
                <AgentMarkdownRenderer
                  content={view.compressionSummaryText}
                  variant="ancillary"
                  selectable
                />
              ) : (
                <Text
                  style={{
                    fontSize: mobileTypography.secondary.fontSize,
                    color: colors.textSecondary
                  }}
                >
                  {t('agent.chat.no_content', '[无内容]')}
                </Text>
              )}
            </>
          )}
        </>
      )
    }

    if (!selected) {
      return (
        <Text
          style={{ fontSize: mobileTypography.secondary.fontSize, color: colors.textSecondary }}
        >
          {t('agent.chat.no_content', '[无内容]')}
        </Text>
      )
    }

    if (
      selected.label ===
        t(
          'auto.packages.ui.src.native.ContextChainDialog.ContextChainDetailPage.L116',
          'AI 思考'
        ) &&
      selected.content
    ) {
      return (
        <ThinkingBlock
          content={selected.content}
          completedStatusLabel={view.t('agent.chat.thought_process', '思考过程')}
          defaultOpen
          selectable
        />
      )
    }

    if (selected.content) {
      return (
        <AgentMarkdownRenderer
          content={selected.content}
          selectable
          variant={
            isSystemPrompt ||
            selected.label ===
              t(
                'auto.packages.ui.src.native.ContextChainDialog.ContextChainDetailPage.L130',
                '系统提示词'
              )
              ? 'chat'
              : 'ancillary'
          }
          plainText={
            isSystemPrompt ||
            selected.label ===
              t(
                'auto.packages.ui.src.native.ContextChainDialog.ContextChainDetailPage.L131',
                '系统提示词'
              )
          }
        />
      )
    }

    return (
      <Text style={{ fontSize: mobileTypography.secondary.fontSize, color: colors.textSecondary }}>
        {t('agent.chat.no_content', '[无内容]')}
      </Text>
    )
  }

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <View style={styles.headerSide}>
          <Pressable onPress={onBack} hitSlop={8} style={styles.headerBack}>
            <ChevronLeft
              size={iconSizes.md}
              color={colors.primary}
              strokeWidth={DEFAULT_STROKE_WIDTH}
            />
            <Text
              style={{
                fontSize: mobileTypography.body.fontSize,
                color: colors.primary,
                fontWeight: '500',
                lineHeight: 20
              }}
            >
              {t('agent.chat.back', '返回')}
            </Text>
          </Pressable>
        </View>

        <View style={styles.headerSideRight}>
          {copyableText ? (
            <Pressable
              onPress={handleCopy}
              hitSlop={8}
              style={styles.headerActionBtn}
              accessibilityRole="button"
              accessibilityLabel={copied ? t('common.copied', '已复制') : t('common.copy', '复制')}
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
          <Pressable onPress={onClose} hitSlop={8} style={styles.headerClose}>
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
              paddingHorizontal: sharedTokens.spacing.smPlus,
              paddingVertical: sharedTokens.spacing.xxs,
              borderRadius: tokens.radius.full,
              backgroundColor: badgeColor + '20',
              maxWidth: '100%'
            }}
          >
            <Text
              style={{
                fontSize: mobileTypography.caption.fontSize,
                fontWeight: '600',
                lineHeight: 16,
                color: badgeColor,
                textAlign: 'center'
              }}
              numberOfLines={1}
            >
              {label}
            </Text>
          </View>
        </View>
      </View>

      <View style={[styles.divider, { backgroundColor: colors.borderSubtle }]} />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={{ paddingBottom: tokens.spacing.md }}
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled={false}
        overScrollMode="never"
      >
        {renderBody()}
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    minHeight: 0,
    width: '100%'
  },
  header: {
    height: 36,
    marginBottom: sharedTokens.spacing.mdTight
  },
  headerSide: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: '50%',
    zIndex: 1,
    justifyContent: 'center'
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
  headerBack: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xxs,
    alignSelf: 'flex-start'
  },
  headerActionBtn: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center'
  },
  headerClose: {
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
  divider: {
    height: StyleSheet.hairlineWidth,
    marginBottom: sharedTokens.spacing.mdTight
  },
  scroll: {
    flex: 1,
    minHeight: 0
  }
})
