import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Keyboard,
  Modal,
  View,
  Text,
  StyleSheet,
  Pressable,
  TextInput,
  ScrollView,
  useWindowDimensions
} from 'react-native'
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from 'lucide-react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTranslation } from 'react-i18next'
import {
  AgentGateReply,
  buildCompanionAskQuestionAnswers,
  listAgentGateFileChangePreviews,
  resolveCompanionAskQuestions,
  type AgentGateRequest
} from '@baishou/shared'
import { useKeyboardHeight } from '../hooks/useKeyboardHeight'
import { useNativeTheme } from '../theme'
import {
  formatCoalescedToolHint,
  shouldShowAlwaysAllow,
  shouldShowCustomRejectInput,
  shouldShowProactiveOptions,
  type AgentGateReplyPayload
} from '../../agent-gate'
import { useCompanionAskDrafts } from '../../agent-gate/use-companion-ask-drafts'
import { CompanionAskFields } from './CompanionAskFields'
import { AgentGateCardActions } from './AgentGateCardActions'
import { AgentGatePreviewBlocks } from './AgentGatePreviewBlocks'
import { resolveAgentGateScrollMaxHeight } from './agent-gate-card-layout.util'
import {
  agentGateCardStyles as styles,
  agentGateInlineStyles as inlineStyles
} from './agent-gate-card.styles'
import { canFlipGateQueue, formatGateQueueLabel } from '../../agent-gate/agent-gate-preview-copy'

export interface AgentGateCardProps {
  request: AgentGateRequest | null
  isReplying?: boolean
  onReply: (input: AgentGateReplyPayload) => void | Promise<void>
  placement?: 'modal' | 'inline'
  queueIndex?: number
  queueTotal?: number
  sameActionCount?: number
  onQueuePrev?: () => void
  onQueueNext?: () => void
  /** 当卡片内部输入框（自定义回答 / 拒绝说明）聚焦或失焦时通知宿主，以便驱动外层软键盘抬升 */
  onInputFocusChange?: (focused: boolean) => void
}

export const AgentGateCard: React.FC<AgentGateCardProps> = ({
  request,
  isReplying = false,
  onReply,
  placement = 'modal',
  queueIndex = 0,
  queueTotal = 0,
  onQueuePrev,
  onQueueNext,
  onInputFocusChange
}) => {
  const { t } = useTranslation()
  const { colors, tokens } = useNativeTheme()
  const insets = useSafeAreaInsets()
  const { height } = useWindowDimensions()
  const { keyboardHeight } = useKeyboardHeight()
  const [showFeedback, setShowFeedback] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [expandedDiffs, setExpandedDiffs] = useState<Record<string, boolean>>({})
  const [askPage, setAskPage] = useState(0)
  const [inlineCollapsed, setInlineCollapsed] = useState(false)
  const [hasCardInputFocus, setHasCardInputFocus] = useState(false)
  const scrollRef = useRef<ScrollView>(null)
  const feedbackInputRef = useRef<TextInput>(null)
  const pendingRevealCustomRef = useRef(false)
  const pendingFocusFeedbackRef = useRef(false)
  const hasCardInputFocusRef = useRef(false)
  const lastScrollLayoutHeightRef = useRef(0)
  const onInputFocusChangeRef = useRef(onInputFocusChange)

  useEffect(() => {
    onInputFocusChangeRef.current = onInputFocusChange
  }, [onInputFocusChange])

  const setCardInputFocused = useCallback((focused: boolean) => {
    if (hasCardInputFocusRef.current === focused) return
    hasCardInputFocusRef.current = focused
    setHasCardInputFocus(focused)
    onInputFocusChangeRef.current?.(focused)
  }, [])

  const askQuestions = useMemo(
    () => (request ? resolveCompanionAskQuestions(request) : []),
    [request]
  )
  const askQuestionKey = askQuestions.map((item) => item.id).join(':')
  const askDrafts = useCompanionAskDrafts(askQuestions)

  useEffect(() => {
    setShowFeedback(false)
    setFeedback('')
    setExpandedDiffs({})
    setAskPage(0)
    setInlineCollapsed(false)
    pendingRevealCustomRef.current = false
    pendingFocusFeedbackRef.current = false
    setCardInputFocused(false)
  }, [request?.id, setCardInputFocused])

  useEffect(() => {
    setAskPage(0)
  }, [askQuestionKey])

  useEffect(() => {
    if (!request || (!askDrafts.customOpenId && !showFeedback) || inlineCollapsed) {
      setCardInputFocused(false)
    }
  }, [askDrafts.customOpenId, inlineCollapsed, request, setCardInputFocused, showFeedback])

  useEffect(() => {
    return () => {
      if (hasCardInputFocusRef.current) {
        hasCardInputFocusRef.current = false
        onInputFocusChangeRef.current?.(false)
      }
    }
  }, [])

  const revealCustomAnswer = useCallback(() => {
    requestAnimationFrame(() => {
      scrollRef.current?.scrollToEnd({ animated: true })
    })
  }, [])

  const markPendingReveal = useCallback(() => {
    pendingRevealCustomRef.current = true
  }, [])

  useEffect(() => {
    if (keyboardHeight <= 0) return
    if (
      hasCardInputFocusRef.current ||
      pendingRevealCustomRef.current ||
      Boolean(askDrafts.customOpenId) ||
      showFeedback
    ) {
      revealCustomAnswer()
    }
  }, [askDrafts.customOpenId, keyboardHeight, revealCustomAnswer, showFeedback])

  const handleReply = useCallback(
    async (payload: AgentGateReplyPayload) => {
      if (!request || isReplying) return
      if (hasCardInputFocusRef.current) {
        setCardInputFocused(false)
        Keyboard.dismiss()
      }
      await onReply(payload)
    },
    [isReplying, onReply, request, setCardInputFocused]
  )

  const submitAsk = useCallback(() => {
    if (!request) return
    const questionAnswers = buildCompanionAskQuestionAnswers(askQuestions, askDrafts.drafts)
    const first = questionAnswers[0]
    void handleReply({
      requestId: request.id,
      reply: AgentGateReply.Once,
      selectedOptionIds: first?.selectedOptionIds,
      message: first?.message,
      questionAnswers
    })
  }, [askDrafts.drafts, askQuestions, handleReply, request])

  if (!request) return null

  const isInline = placement === 'inline'
  const proactiveOptions = shouldShowProactiveOptions(request)
  const pagedAsk = proactiveOptions && askQuestions.length > 1
  const showAlways = shouldShowAlwaysAllow(request)
  const allowCustomInput = shouldShowCustomRejectInput(request)
  const queueLabel = formatGateQueueLabel(queueIndex, queueTotal)
  const preview = request.preview
  const filePreviews = listAgentGateFileChangePreviews(request)
  const coalescedHint = formatCoalescedToolHint(request, t)
  const anyDiffExpanded = filePreviews.some((item) => expandedDiffs[item.path])
  const numberedOptionsText =
    proactiveOptions && request.options.length > 0
      ? request.options.map((option, index) => `${index + 1}. ${option.label}`).join('\n')
      : null
  const descriptionIsOptionsDump =
    Boolean(request.description) && request.description?.trim() === numberedOptionsText
  const scrollMaxHeight = resolveAgentGateScrollMaxHeight({
    windowHeight: height,
    keyboardHeight,
    topInset: insets.top,
    isInline,
    pagedAsk,
    anyDiffExpanded,
    hasCardInputFocus
  })
  const questionPrompt =
    !pagedAsk && request.title.trim() && request.title.trim() !== request.description?.trim()
      ? request.title.trim()
      : null
  const canQueuePrev = canFlipGateQueue(queueIndex, queueTotal, -1) && !isReplying
  const canQueueNext = canFlipGateQueue(queueIndex, queueTotal, 1) && !isReplying

  const cardInner = (
    <View
      style={[
        styles.card,
        isInline ? inlineStyles.inlineCard : styles.modalCard,
        {
          backgroundColor: colors.bgSurface,
          borderColor: colors.borderMuted,
          shadowColor: colors.textPrimary
        }
      ]}
      pointerEvents="box-none"
      accessibilityRole="summary"
    >
      {isInline && inlineCollapsed ? (
        <Pressable
          onPress={() => setInlineCollapsed(false)}
          style={inlineStyles.collapsedHeader}
          accessibilityRole="button"
          accessibilityLabel={t('agent_gate.expand_dock', '展开待回答问题')}
        >
          <View style={inlineStyles.collapsedTitleWrap}>
            <Text style={[styles.title, { color: colors.primary }]} numberOfLines={1}>
              {t('agent_gate.dock_title', '需要确认')}
            </Text>
            <Text
              style={[inlineStyles.collapsedSubtitle, { color: colors.textSecondary }]}
              numberOfLines={1}
            >
              {request.title}
            </Text>
          </View>
          <ChevronUp size={18} color={colors.textSecondary} />
        </Pressable>
      ) : (
        <>
          <ScrollView
            ref={scrollRef}
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled
            style={{ maxHeight: scrollMaxHeight }}
            contentContainerStyle={styles.header}
            onLayout={(event) => {
              const nextHeight = Math.ceil(event.nativeEvent.layout.height)
              const prevHeight = lastScrollLayoutHeightRef.current
              lastScrollLayoutHeightRef.current = nextHeight
              if (
                prevHeight > 0 &&
                nextHeight < prevHeight &&
                (hasCardInputFocusRef.current || pendingRevealCustomRef.current)
              ) {
                revealCustomAnswer()
              }
            }}
            onContentSizeChange={() => {
              if (pendingRevealCustomRef.current || hasCardInputFocusRef.current) {
                pendingRevealCustomRef.current = false
                revealCustomAnswer()
              }
            }}
          >
            <View style={styles.headerRow}>
              <Text
                accessibilityRole="header"
                style={[styles.title, { color: colors.textPrimary }]}
              >
                {t('agent_gate.dock_title', '需要确认')}
              </Text>
              <View style={inlineStyles.headerActions}>
                {queueLabel ? (
                  <View style={styles.queueNav}>
                    <Pressable
                      disabled={!canQueuePrev}
                      onPress={onQueuePrev}
                      accessibilityRole="button"
                      accessibilityLabel={t('agent_gate.queue_prev', '上一张')}
                      style={[
                        styles.queueNavBtn,
                        {
                          borderColor: colors.borderControl,
                          backgroundColor: colors.bgSurface,
                          opacity: canQueuePrev ? 1 : 0.4
                        }
                      ]}
                    >
                      <ChevronLeft size={16} color={colors.textSecondary} strokeWidth={2} />
                    </Pressable>
                    <Text style={[styles.queueLabel, { color: colors.textTertiary }]}>
                      {queueLabel}
                    </Text>
                    <Pressable
                      disabled={!canQueueNext}
                      onPress={onQueueNext}
                      accessibilityRole="button"
                      accessibilityLabel={t('agent_gate.queue_next', '下一张')}
                      style={[
                        styles.queueNavBtn,
                        {
                          borderColor: colors.borderControl,
                          backgroundColor: colors.bgSurface,
                          opacity: canQueueNext ? 1 : 0.4
                        }
                      ]}
                    >
                      <ChevronRight size={16} color={colors.textSecondary} strokeWidth={2} />
                    </Pressable>
                  </View>
                ) : null}
                {isInline ? (
                  <Pressable
                    onPress={() => {
                      if (hasCardInputFocusRef.current) {
                        setCardInputFocused(false)
                        Keyboard.dismiss()
                      }
                      setInlineCollapsed(true)
                    }}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={t('agent_gate.collapse_dock', '收起待回答问题')}
                    style={inlineStyles.collapseBtn}
                  >
                    <ChevronDown size={18} color={colors.textSecondary} />
                  </Pressable>
                ) : null}
              </View>
            </View>
            {questionPrompt ? (
              <Text style={[styles.description, { color: colors.textPrimary }]}>
                {questionPrompt}
              </Text>
            ) : null}
            {coalescedHint ? (
              <Text style={[styles.hint, { color: colors.textSecondary }]}>{coalescedHint}</Text>
            ) : null}
            {!preview && request.description && !descriptionIsOptionsDump ? (
              <Text style={[styles.description, { color: colors.textSecondary }]}>
                {request.description}
              </Text>
            ) : null}
            <AgentGatePreviewBlocks
              filePreviews={filePreviews}
              expandedDiffs={expandedDiffs}
              onToggleDiff={(path) =>
                setExpandedDiffs((current) => ({
                  ...current,
                  [path]: !current[path]
                }))
              }
              preview={preview}
              requestTitle={request.title}
            />

            {proactiveOptions && !showFeedback ? (
              <CompanionAskFields
                part="body"
                questions={askQuestions}
                isReplying={isReplying}
                drafts={askDrafts}
                pageIndex={askPage}
                onPageIndexChange={(nextPage) => {
                  if (hasCardInputFocusRef.current) {
                    setCardInputFocused(false)
                    Keyboard.dismiss()
                  }
                  setAskPage(nextPage)
                }}
                onCustomOpen={markPendingReveal}
                onCustomLayout={revealCustomAnswer}
                onCustomFocus={() => {
                  setCardInputFocused(true)
                  revealCustomAnswer()
                }}
                onCustomBlur={() => {
                  setCardInputFocused(false)
                }}
                onSkip={() =>
                  void handleReply({ requestId: request.id, reply: AgentGateReply.Reject })
                }
                onSubmit={submitAsk}
              />
            ) : null}

            {showFeedback ? (
              <TextInput
                ref={feedbackInputRef}
                value={feedback}
                onChangeText={setFeedback}
                onLayout={() => {
                  if (pendingFocusFeedbackRef.current) {
                    pendingFocusFeedbackRef.current = false
                    feedbackInputRef.current?.focus()
                  }
                  revealCustomAnswer()
                }}
                onContentSizeChange={revealCustomAnswer}
                onFocus={() => {
                  setCardInputFocused(true)
                  revealCustomAnswer()
                }}
                onBlur={() => {
                  setCardInputFocused(false)
                }}
                multiline
                placeholder={
                  proactiveOptions
                    ? t('agent_gate.custom_answer_placeholder', '输入你的回答或说明…')
                    : t('agent_gate.reject_feedback_placeholder', '告诉伙伴为什么拒绝（可选）…')
                }
                placeholderTextColor={colors.textTertiary}
                style={[
                  styles.feedbackInput,
                  {
                    color: colors.textPrimary,
                    borderColor: hasCardInputFocus ? colors.borderStrong : colors.borderControl,
                    backgroundColor: colors.bgSurface
                  }
                ]}
              />
            ) : null}
          </ScrollView>

          <AgentGateCardActions
            requestId={request.id}
            isReplying={isReplying}
            showFeedback={showFeedback}
            feedback={feedback}
            onCancelFeedback={() => {
              if (hasCardInputFocusRef.current) {
                setCardInputFocused(false)
                Keyboard.dismiss()
              }
              setShowFeedback(false)
              setFeedback('')
            }}
            onShowFeedback={() => {
              pendingRevealCustomRef.current = true
              pendingFocusFeedbackRef.current = true
              setShowFeedback(true)
            }}
            proactiveOptions={proactiveOptions}
            pagedAsk={pagedAsk}
            allowCustomInput={allowCustomInput}
            showAlways={showAlways}
            askQuestions={askQuestions}
            askDrafts={askDrafts}
            askPage={askPage}
            onAskPageChange={(nextPage) => {
              if (hasCardInputFocusRef.current) {
                setCardInputFocused(false)
                Keyboard.dismiss()
              }
              setAskPage(nextPage)
            }}
            onReply={handleReply}
          />
        </>
      )}
    </View>
  )

  if (isInline) {
    return <View style={inlineStyles.inlineWrap}>{cardInner}</View>
  }

  return (
    <Modal
      visible
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      animationType="fade"
      onRequestClose={() => {
        if (showFeedback) {
          if (hasCardInputFocusRef.current) {
            setCardInputFocused(false)
            Keyboard.dismiss()
          }
          setShowFeedback(false)
        }
        // Android 返回键：仅退出子步骤，不隐式 Reject
      }}
    >
      <View
        style={[
          styles.overlay,
          {
            backgroundColor: colors.bgOverlay,
            paddingTop: insets.top + tokens.spacing.md,
            paddingBottom:
              keyboardHeight > 0
                ? keyboardHeight + tokens.spacing.sm
                : tokens.spacing.xl + tokens.spacing.md + insets.bottom
          }
        ]}
      >
        {/* 遮罩不可决议，仅视觉层 */}
        <Pressable style={StyleSheet.absoluteFill} accessibilityElementsHidden />
        {cardInner}
      </View>
    </Modal>
  )
}
