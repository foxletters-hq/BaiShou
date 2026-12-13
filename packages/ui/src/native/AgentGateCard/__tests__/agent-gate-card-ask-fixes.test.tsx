import React, { forwardRef, useImperativeHandle } from 'react'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentGateQuestion } from '@baishou/shared'

const { mockWindowDims, textInputFocusSpy, capturedBadges, capturedTexts } = vi.hoisted(() => ({
  mockWindowDims: { width: 390, height: 844, scale: 3, fontScale: 1 },
  textInputFocusSpy: vi.fn(),
  capturedBadges: [] as Array<{ style: unknown }>,
  capturedTexts: [] as Array<{ text: string; style: unknown }>
}))

function flattenStyle(style: unknown): Record<string, unknown> {
  if (!style) return {}
  if (Array.isArray(style)) {
    return style.reduce<Record<string, unknown>>(
      (acc, item) => ({ ...acc, ...flattenStyle(item) }),
      {}
    )
  }
  if (typeof style === 'object') {
    return { ...(style as Record<string, unknown>) }
  }
  return {}
}

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => {} },
  useTranslation: () => ({
    t: (_key: string, fallback?: string | Record<string, unknown>) =>
      typeof fallback === 'string' ? fallback : _key
  })
}))

vi.mock('lucide-react-native', () => ({
  ChevronLeft: () => <span data-testid="chevron-left" />,
  ChevronRight: () => <span data-testid="chevron-right" />
}))

vi.mock('../../Button', () => ({
  Button: ({
    children,
    onPress,
    disabled
  }: {
    children?: React.ReactNode
    onPress?: () => void
    disabled?: boolean
  }) => (
    <button type="button" disabled={disabled} onClick={onPress}>
      {children}
    </button>
  )
}))

vi.mock('../../theme', () => ({
  useNativeTheme: () => ({
    colors: {
      bgSurface: '#ffffff',
      bgSurfaceHigh: '#f1f2f4',
      borderControl: '#d0d0d0',
      borderStrong: '#888888',
      textPrimary: '#111111',
      textSecondary: '#555555',
      textTertiary: '#999999',
      primary: '#5BA8F5'
    }
  })
}))

vi.mock('react-native', () => {
  const View = ({
    children,
    style,
    accessibilityState
  }: {
    children?: React.ReactNode
    style?: unknown
    accessibilityState?: { selected?: boolean }
  }) => {
    const flat = flattenStyle(style)
    if (
      flat.alignItems === 'center' &&
      flat.justifyContent === 'center' &&
      flat.borderWidth === 1
    ) {
      capturedBadges.push({ style: flat })
    }
    return (
      <div
        data-selected={
          accessibilityState?.selected != null ? String(accessibilityState.selected) : undefined
        }
      >
        {children}
      </div>
    )
  }

  const Text = ({ children, style }: { children?: React.ReactNode; style?: unknown }) => {
    const flat = flattenStyle(style)
    const content = typeof children === 'string' ? children : ''
    if (content) {
      capturedTexts.push({ text: content, style: flat })
    }
    return <span>{children}</span>
  }

  const Pressable = ({
    children,
    onPress,
    disabled,
    accessibilityRole
  }: {
    children?: React.ReactNode
    onPress?: () => void
    disabled?: boolean
    accessibilityRole?: string
  }) => (
    <button type="button" role={accessibilityRole} disabled={disabled} onClick={onPress}>
      {children}
    </button>
  )

  const TextInput = forwardRef<
    { focus: () => void },
    {
      value?: string
      placeholder?: string
      editable?: boolean
      onChangeText?: (val: string) => void
      onLayout?: () => void
      onContentSizeChange?: () => void
      onFocus?: () => void
      onBlur?: () => void
    }
  >(function MockTextInput(props, ref) {
    useImperativeHandle(ref, () => ({
      focus: () => {
        textInputFocusSpy()
        props.onFocus?.()
      }
    }))
    React.useEffect(() => {
      props.onLayout?.()
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])
    return (
      <textarea
        data-testid="custom-answer-input"
        value={props.value}
        placeholder={props.placeholder}
        disabled={props.editable === false}
        onChange={(e) => {
          props.onChangeText?.(e.target.value)
          props.onContentSizeChange?.()
        }}
        onFocus={props.onFocus}
        onBlur={props.onBlur}
      />
    )
  })

  return {
    Platform: { OS: 'android', select: (map: Record<string, unknown>) => map.default ?? {} },
    StyleSheet: {
      hairlineWidth: 1,
      create: <T extends Record<string, unknown>>(styles: T): T => styles
    },
    useWindowDimensions: () => mockWindowDims,
    View,
    Text,
    Pressable,
    TextInput
  }
})

import { useCompanionAskDrafts } from '../../../agent-gate/use-companion-ask-drafts'
import { CompanionAskFields } from '../CompanionAskFields'
import {
  resolveAgentGateScrollMaxHeight,
  resolveCompanionOptionBadgeMetrics
} from '../agent-gate-card-layout.util'

function CompanionAskHarness({
  questions,
  onCustomOpen,
  onCustomLayout,
  onCustomFocus,
  onCustomBlur
}: {
  questions: AgentGateQuestion[]
  onCustomOpen?: () => void
  onCustomLayout?: () => void
  onCustomFocus?: () => void
  onCustomBlur?: () => void
}) {
  const drafts = useCompanionAskDrafts(questions)
  return (
    <CompanionAskFields
      part="body"
      questions={questions}
      isReplying={false}
      drafts={drafts}
      onCustomOpen={onCustomOpen}
      onCustomLayout={onCustomLayout}
      onCustomFocus={onCustomFocus}
      onCustomBlur={onCustomBlur}
    />
  )
}

const SAMPLE_QUESTIONS: AgentGateQuestion[] = [
  {
    id: 'q-theme',
    question: '你希望采用哪种排版密度？',
    allowCustomInput: true,
    options: [
      { id: 'opt-a', label: '紧凑模式' },
      { id: 'opt-b', label: '标准模式' },
      { id: 'opt-c', label: '舒展模式' }
    ]
  }
]

describe('AgentGateCard companion ask fixes', () => {
  beforeEach(() => {
    mockWindowDims.fontScale = 1
    textInputFocusSpy.mockClear()
    capturedBadges.length = 0
    capturedTexts.length = 0
  })

  afterEach(cleanup)

  it('centers option letter badges (A-D) inside a flex View with includeFontPadding: false and scales cleanly at 1.3x fontScale', () => {
    mockWindowDims.fontScale = 1.3
    const { container } = render(<CompanionAskHarness questions={SAMPLE_QUESTIONS} />)

    const renderedSelectedNodes = container.querySelectorAll('[data-selected]')
    expect(renderedSelectedNodes.length).toBe(4)
    expect(capturedBadges.length).toBeGreaterThanOrEqual(4)
    for (const badge of capturedBadges.slice(-4)) {
      const style = badge.style as Record<string, unknown>
      expect(style.alignItems).toBe('center')
      expect(style.justifyContent).toBe('center')
      expect(style.minWidth).toBe(32)
      expect(style.minHeight).toBe(32)
    }

    const badgeLetters = capturedTexts
      .filter((item) => ['A', 'B', 'C', 'D'].includes(item.text))
      .slice(-4)
    expect(badgeLetters).toHaveLength(4)
    for (const letter of badgeLetters) {
      const style = letter.style as Record<string, unknown>
      expect(style.includeFontPadding).toBe(false)
      expect(style.textAlign).toBe('center')
      expect(style.textAlignVertical).toBe('center')
      expect(style.lineHeight).toBeUndefined()
    }

    const optionLabels = capturedTexts
      .filter((item) => ['紧凑模式', '标准模式', '舒展模式', '自定义回答'].includes(item.text))
      .slice(-4)
    expect(optionLabels).toHaveLength(4)
    for (const optionLabel of optionLabels) {
      const style = optionLabel.style as Record<string, unknown>
      expect(style.includeFontPadding).toBe(false)
      expect(style.lineHeight).toBe(24)
    }
  })

  it('expands custom TextInput, auto-focuses on layout, and notifies scroll/focus callbacks when tapping 自定义回答', () => {
    const onCustomOpen = vi.fn()
    const onCustomLayout = vi.fn()
    const onCustomFocus = vi.fn()
    const onCustomBlur = vi.fn()

    const { getByText, queryByTestId, getByTestId } = render(
      <CompanionAskHarness
        questions={SAMPLE_QUESTIONS}
        onCustomOpen={onCustomOpen}
        onCustomLayout={onCustomLayout}
        onCustomFocus={onCustomFocus}
        onCustomBlur={onCustomBlur}
      />
    )

    expect(queryByTestId('custom-answer-input')).toBeNull()

    fireEvent.click(getByText('自定义回答'))

    const input = getByTestId('custom-answer-input')
    expect(input).toBeTruthy()
    expect(onCustomOpen).toHaveBeenCalledTimes(1)
    expect(textInputFocusSpy).toHaveBeenCalledTimes(1)
    expect(onCustomLayout).toHaveBeenCalledTimes(1)
    expect(onCustomFocus).toHaveBeenCalledTimes(1)

    fireEvent.change(input, { target: { value: '补充一点自定义偏好\n第二行内容' } })
    expect(onCustomLayout).toHaveBeenCalledTimes(2)

    fireEvent.blur(input)
    expect(onCustomBlur).toHaveBeenCalledTimes(1)
  })

  it('does not trigger focus/open scroll when collapsing an already-open multiple-choice custom input', () => {
    const onCustomOpen = vi.fn()
    const multiQuestions: AgentGateQuestion[] = [
      {
        ...SAMPLE_QUESTIONS[0]!,
        multiple: true
      }
    ]

    const { getByText, queryByTestId } = render(
      <CompanionAskHarness questions={multiQuestions} onCustomOpen={onCustomOpen} />
    )

    fireEvent.click(getByText('自定义回答'))
    expect(queryByTestId('custom-answer-input')).toBeTruthy()
    expect(onCustomOpen).toHaveBeenCalledTimes(1)

    textInputFocusSpy.mockClear()
    fireEvent.click(getByText('自定义回答'))
    expect(queryByTestId('custom-answer-input')).toBeNull()
    expect(onCustomOpen).toHaveBeenCalledTimes(1)
    expect(textInputFocusSpy).not.toHaveBeenCalled()
  })

  it('clamps scrollMaxHeight within remaining viewport above soft keyboard without pushing card past top bar', () => {
    // Standard phone (800dp) with 320dp IME open and inline gate input focused
    const focusedInline = resolveAgentGateScrollMaxHeight({
      windowHeight: 800,
      keyboardHeight: 320,
      topInset: 44,
      isInline: true,
      pagedAsk: false,
      anyDiffExpanded: false,
      hasCardInputFocus: true
    })
    expect(focusedInline).toBe(220)
    // Total card height (~220 + 68 + 12 = 300) fits well inside 800 - 320 - (44 + 56) = 380
    expect(focusedInline + 68 + 12).toBeLessThanOrEqual(800 - 320 - 100)

    // Compact screen (640dp) with 310dp IME open and paged multi-question footer
    const compactPaged = resolveAgentGateScrollMaxHeight({
      windowHeight: 640,
      keyboardHeight: 310,
      topInset: 24,
      isInline: true,
      pagedAsk: true,
      anyDiffExpanded: false,
      hasCardInputFocus: true
    })
    expect(compactPaged).toBe(126)
    expect(compactPaged + 112 + 12).toBeLessThanOrEqual(640 - 310 - 80)

    // Badge metrics scaling fallback safety
    expect(resolveCompanionOptionBadgeMetrics(1).badgeMinSize).toBe(24)
    expect(resolveCompanionOptionBadgeMetrics(1.3).badgeMinSize).toBe(32)
    expect(resolveCompanionOptionBadgeMetrics(Number.NaN).badgeMinSize).toBe(24)
  })
})
