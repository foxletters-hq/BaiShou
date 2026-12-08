import React, { useEffect, useRef, useState } from 'react'
import { Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native'
import { ChevronLeft, ChevronRight } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import { companionAskQuestionAnswered, type AgentGateQuestion } from '@baishou/shared'
import { Button } from '../Button'
import { useNativeTheme } from '../theme'
import type { useCompanionAskDrafts } from '../../agent-gate/use-companion-ask-drafts'
import { agentGateCardStyles as cardStyles } from './agent-gate-card.styles'
import { resolveCompanionOptionBadgeMetrics } from './agent-gate-card-layout.util'
import { mobileTypography, sharedTokens } from '../../theme/tokens'

function optionMark(index: number): string {
  return index < 26 ? String.fromCharCode(65 + index) : String(index + 1)
}

function OptionMarkBadge({
  label,
  active,
  minSize,
  borderColor,
  backgroundColor,
  textColor
}: {
  label: string
  active: boolean
  minSize: number
  borderColor: string
  backgroundColor: string
  textColor: string
}) {
  return (
    <View
      style={[
        askStyles.badgeBox,
        {
          minWidth: minSize,
          minHeight: minSize,
          borderColor,
          backgroundColor
        }
      ]}
      accessibilityState={{ selected: active }}
    >
      <Text style={[askStyles.badgeText, { color: textColor }]}>{label}</Text>
    </View>
  )
}

export function CompanionAskFields({
  questions,
  isReplying,
  drafts,
  onSkip,
  onSubmit,
  part = 'all',
  pageIndex,
  onPageIndexChange,
  onCustomOpen,
  onCustomLayout,
  onCustomFocus,
  onCustomBlur
}: {
  questions: AgentGateQuestion[]
  isReplying: boolean
  drafts: ReturnType<typeof useCompanionAskDrafts>
  onSkip?: () => void
  onSubmit?: () => void
  /** body 只渲染选项，footer 只渲染翻页，避免翻页被卷进滚动区 */
  part?: 'all' | 'body' | 'footer'
  pageIndex?: number
  onPageIndexChange?: (index: number) => void
  onCustomOpen?: () => void
  onCustomLayout?: () => void
  onCustomFocus?: () => void
  onCustomBlur?: () => void
}) {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()
  const { fontScale } = useWindowDimensions()
  const { badgeMinSize, optionLineHeight } = resolveCompanionOptionBadgeMetrics(fontScale)
  const paged = questions.length > 1
  const [internalIndex, setInternalIndex] = useState(0)
  const [focusedQuestionId, setFocusedQuestionId] = useState<string | null>(null)
  const customInputRefs = useRef<Record<string, TextInput | null>>({})
  const pendingFocusQuestionIdRef = useRef<string | null>(null)
  const questionKey = questions.map((item) => item.id).join(':')
  const index = pageIndex ?? internalIndex

  useEffect(() => {
    if (pageIndex != null) return
    setInternalIndex(0)
  }, [pageIndex, questionKey])

  useEffect(() => {
    const targetId = drafts.customOpenId
    if (!targetId || pendingFocusQuestionIdRef.current !== targetId) return
    const input = customInputRefs.current[targetId]
    if (!input) return
    pendingFocusQuestionIdRef.current = null
    const frame = requestAnimationFrame(() => {
      input.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [drafts.customOpenId])

  const setIndex = (next: number) => {
    if (pageIndex == null) setInternalIndex(next)
    onPageIndexChange?.(next)
  }

  const safeIndex = Math.min(index, Math.max(questions.length - 1, 0))
  const visible = paged ? questions.slice(safeIndex, safeIndex + 1) : questions
  const onLast = safeIndex >= questions.length - 1
  const currentQuestion = questions[safeIndex]
  const currentAnswered = Boolean(
    currentQuestion &&
    companionAskQuestionAnswered(
      currentQuestion,
      drafts.drafts.find((item) => item.questionId === currentQuestion.id)
    )
  )
  const canAdvance = onLast ? drafts.complete : currentAnswered
  const pagerDisabledPrev = safeIndex <= 0 || isReplying
  const pagerDisabledNext = onLast || isReplying
  const footer =
    paged && onSkip && onSubmit ? (
      <View style={askStyles.footerRoot}>
        <View style={askStyles.pagerRow}>
          <Pressable
            disabled={pagerDisabledPrev}
            onPress={() => setIndex(Math.max(0, safeIndex - 1))}
            accessibilityRole="button"
            accessibilityLabel={t('agent_gate.queue_prev', '上一题')}
            style={[
              cardStyles.queueNavBtn,
              {
                borderColor: colors.borderControl,
                backgroundColor: colors.bgSurface,
                opacity: pagerDisabledPrev ? 0.4 : 1
              }
            ]}
          >
            <ChevronLeft size={16} color={colors.textSecondary} strokeWidth={2} />
          </Pressable>
          <Text
            style={{ color: colors.textSecondary, fontSize: mobileTypography.caption.fontSize }}
          >
            {t('agent_gate.ask_progress', '{{current}} / {{total}}', {
              current: safeIndex + 1,
              total: questions.length
            })}
          </Text>
          <Pressable
            disabled={pagerDisabledNext}
            onPress={() => setIndex(Math.min(questions.length - 1, safeIndex + 1))}
            accessibilityRole="button"
            accessibilityLabel={t('agent_gate.queue_next', '下一题')}
            style={[
              cardStyles.queueNavBtn,
              {
                borderColor: colors.borderControl,
                backgroundColor: colors.bgSurface,
                opacity: pagerDisabledNext ? 0.4 : 1
              }
            ]}
          >
            <ChevronRight size={16} color={colors.textSecondary} strokeWidth={2} />
          </Pressable>
        </View>
        <View style={askStyles.footerActionsRow}>
          <Button variant="outline" disabled={isReplying} onPress={onSkip} style={pagerButtonStyle}>
            {t('agent_gate.ask_skip', '跳过')}
          </Button>
          <Button
            variant="outline"
            disabled={isReplying || !canAdvance}
            onPress={() => {
              if (!onLast) {
                setIndex(Math.min(questions.length - 1, safeIndex + 1))
                return
              }
              onSubmit()
            }}
            style={pagerButtonStyle}
          >
            {onLast ? t('agent_gate.confirm', '确认') : t('agent_gate.ask_next', '下一题')}
          </Button>
        </View>
      </View>
    ) : null

  if (part === 'footer') return footer

  return (
    <View style={askStyles.listRoot}>
      {visible.map((question) => {
        const selected = drafts.selectedById[question.id]
        const customOpen = drafts.customOpenId === question.id
        const optionRole = question.multiple ? 'checkbox' : 'radio'
        const isInputFocused = focusedQuestionId === question.id
        return (
          <View key={question.id} style={askStyles.questionBlock}>
            {paged ? (
              <Text style={[askStyles.pagedQuestionTitle, { color: colors.textPrimary }]}>
                {question.question}
              </Text>
            ) : null}
            {question.options.map((option, optionIndex) => {
              const isSelected = drafts.isOptionSelected
                ? drafts.isOptionSelected(question.id, option.id)
                : selected === option.id
              return (
                <Pressable
                  key={option.id}
                  accessibilityRole={optionRole}
                  accessibilityState={
                    question.multiple
                      ? { checked: isSelected, selected: isSelected }
                      : { selected: isSelected }
                  }
                  onPress={() => drafts.selectOption(question.id, option.id)}
                  style={[
                    askStyles.optionRow,
                    { backgroundColor: isSelected ? colors.bgSurfaceHigh : 'transparent' }
                  ]}
                >
                  <OptionMarkBadge
                    label={optionMark(optionIndex)}
                    active={isSelected}
                    minSize={badgeMinSize}
                    borderColor={isSelected ? colors.borderStrong : colors.borderControl}
                    backgroundColor={colors.bgSurface}
                    textColor={isSelected ? colors.textPrimary : colors.textSecondary}
                  />
                  <Text
                    style={[
                      askStyles.optionLabel,
                      { color: colors.textPrimary, lineHeight: optionLineHeight }
                    ]}
                  >
                    {option.label}
                  </Text>
                </Pressable>
              )
            })}
            {question.allowCustomInput ? (
              <Pressable
                accessibilityRole={optionRole}
                accessibilityState={
                  question.multiple
                    ? { checked: customOpen, selected: customOpen }
                    : { selected: customOpen }
                }
                disabled={isReplying}
                onPress={() => {
                  const willClose = Boolean(question.multiple && customOpen)
                  drafts.openCustom(question.id)
                  if (willClose) return
                  onCustomOpen?.()
                  if (customOpen) {
                    customInputRefs.current[question.id]?.focus()
                    onCustomLayout?.()
                  } else {
                    pendingFocusQuestionIdRef.current = question.id
                  }
                }}
                style={[
                  askStyles.optionRow,
                  { backgroundColor: customOpen ? colors.bgSurfaceHigh : 'transparent' }
                ]}
              >
                <OptionMarkBadge
                  label={optionMark(question.options.length)}
                  active={customOpen}
                  minSize={badgeMinSize}
                  borderColor={customOpen ? colors.borderStrong : colors.borderControl}
                  backgroundColor={colors.bgSurface}
                  textColor={customOpen ? colors.textPrimary : colors.textSecondary}
                />
                <Text
                  style={[
                    askStyles.optionLabel,
                    { color: colors.textPrimary, lineHeight: optionLineHeight }
                  ]}
                >
                  {t('agent_gate.custom_answer', '自定义回答')}
                </Text>
              </Pressable>
            ) : null}
            {question.allowCustomInput && customOpen ? (
              <TextInput
                ref={(node) => {
                  customInputRefs.current[question.id] = node
                }}
                value={drafts.customById[question.id] ?? ''}
                onChangeText={(value) => drafts.setCustomMessage(question.id, value)}
                onLayout={() => {
                  if (pendingFocusQuestionIdRef.current === question.id) {
                    pendingFocusQuestionIdRef.current = null
                    customInputRefs.current[question.id]?.focus()
                  }
                  onCustomLayout?.()
                }}
                onContentSizeChange={() => {
                  onCustomLayout?.()
                }}
                onFocus={() => {
                  setFocusedQuestionId(question.id)
                  onCustomFocus?.()
                }}
                onBlur={() => {
                  setFocusedQuestionId((prev) => (prev === question.id ? null : prev))
                  onCustomBlur?.()
                }}
                multiline
                editable={!isReplying}
                placeholder={t('agent_gate.custom_answer_placeholder', '输入你的回答或说明…')}
                placeholderTextColor={colors.textTertiary}
                style={[
                  askStyles.customInput,
                  {
                    color: colors.textPrimary,
                    borderColor: isInputFocused ? colors.borderStrong : colors.borderControl,
                    backgroundColor: colors.bgSurface
                  }
                ]}
              />
            ) : null}
          </View>
        )
      })}
      {part === 'all' ? footer : null}
    </View>
  )
}

const askStyles = StyleSheet.create({
  listRoot: {
    gap: sharedTokens.spacing.mdTight
  },
  questionBlock: {
    gap: sharedTokens.spacing.sm
  },
  pagedQuestionTitle: {
    fontSize: mobileTypography.body.fontSize,
    lineHeight: 22,
    fontWeight: '500'
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: sharedTokens.spacing.smPlus,
    borderRadius: sharedTokens.radius.sm,
    paddingHorizontal: sharedTokens.spacing.sm,
    paddingVertical: sharedTokens.spacing.xsPlus
  },
  badgeBox: {
    flexShrink: 0,
    paddingHorizontal: sharedTokens.spacing.xs,
    paddingVertical: sharedTokens.spacing.xxs,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: sharedTokens.radius.xsPlus
  },
  badgeText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: mobileTypography.caption.fontWeight,
    includeFontPadding: false,
    textAlign: 'center',
    textAlignVertical: 'center'
  },
  optionLabel: {
    flex: 1,
    fontSize: mobileTypography.body.fontSize,
    includeFontPadding: false
  },
  customInput: {
    minHeight: 72,
    borderWidth: 1,
    borderRadius: sharedTokens.radius.control,
    paddingHorizontal: sharedTokens.spacing.mdTight,
    paddingVertical: sharedTokens.spacing.smPlus,
    fontSize: mobileTypography.body.fontSize,
    lineHeight: 20,
    textAlignVertical: 'top'
  },
  footerRoot: {
    gap: sharedTokens.spacing.sm
  },
  pagerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: sharedTokens.spacing.sm
  },
  footerActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.sm
  }
})

const pagerButtonStyle = { flex: 1, minHeight: 40, paddingHorizontal: sharedTokens.spacing.smPlus }
