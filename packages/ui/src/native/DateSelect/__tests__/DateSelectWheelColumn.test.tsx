import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { WHEEL_ITEM_HEIGHT, scrollIndexToOffset } from '../date-select.utils'

interface MockScrollInstance {
  scrollTo: ReturnType<typeof vi.fn>
  props: Record<string, any>
}

const mockScrollInstances: MockScrollInstance[] = []

const mockColors = {
  primary: '#2563EB',
  primaryLight: 'rgba(37, 99, 235, 0.12)',
  primaryTrackMuted: '#DBEAFE',
  textPrimary: '#111827',
  textSecondary: '#6B7280',
  textOnPrimary: '#FFFFFF',
  borderSubtle: '#E5E7EB',
  borderControl: '#D1D5DB',
  bgApp: '#FAFAFA',
  bgSurface: '#FFFFFF',
  bgSurfaceHighest: '#F3F4F6'
}

vi.mock('lucide-react-native', () => ({
  X: () => null
}))

vi.mock('react-native', () => {
  const View = ({
    children,
    style: _style,
    pointerEvents: _pe,
    ...rest
  }: Record<string, unknown>) => <div {...rest}>{children as React.ReactNode}</div>
  const Text = ({
    children,
    style: _style,
    numberOfLines: _nol,
    ...rest
  }: Record<string, unknown>) => <span {...rest}>{children as React.ReactNode}</span>
  const Pressable = ({
    children,
    onPress,
    testID,
    accessibilityRole: _ar,
    accessibilityLabel: _al,
    accessibilityState: _as,
    style: _style,
    hitSlop: _hs,
    ...rest
  }: Record<string, unknown>) => (
    <button
      type="button"
      data-testid={testID as string | undefined}
      onClick={onPress as React.MouseEventHandler<HTMLButtonElement> | undefined}
      {...rest}
    >
      {children as React.ReactNode}
    </button>
  )
  const ScrollView = React.forwardRef<any, any>((props, ref) => {
    const instanceRef = React.useRef<MockScrollInstance | null>(null)
    if (!instanceRef.current) {
      instanceRef.current = {
        scrollTo: vi.fn(),
        props
      }
      mockScrollInstances.push(instanceRef.current)
    }
    instanceRef.current.props = props
    React.useImperativeHandle(ref, () => ({
      scrollTo: instanceRef.current!.scrollTo
    }))
    return <div data-testid="wheel-scroll">{props.children}</div>
  })
  ScrollView.displayName = 'MockScrollView'

  return {
    Platform: {
      OS: 'android',
      Version: 34,
      select: <T,>(spec: { android?: T; default?: T }) => spec.android ?? spec.default
    },
    StyleSheet: {
      create: <T,>(styles: T): T => styles
    },
    View,
    Text,
    Pressable,
    ScrollView
  }
})

vi.mock('../../theme', () => ({
  useNativeTheme: () => ({ colors: mockColors })
}))

vi.mock('../../FloatingModal', () => ({
  FloatingModal: ({ visible, children }: { visible: boolean; children: React.ReactNode }) =>
    visible ? <div data-testid="floating-modal">{children}</div> : null
}))

const MONTHS = Array.from({ length: 12 }, (_, i) => `${i + 1}月`)

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, fallback?: string | Record<string, unknown>) => {
        if (key === 'common.months') {
          return MONTHS
        }
        return typeof fallback === 'string' ? fallback : key
      }
    })
  }
})

import { DateSelectWheelColumn } from '../DateSelectWheelColumn'
import { YearMonthPickerModal } from '../../YearMonthPicker/YearMonthPickerModal'

describe('Mobile DateSelectWheelColumn & YearMonthPickerModal (Item #4b)', () => {
  beforeEach(() => {
    mockScrollInstances.length = 0
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('retries programmatic scrollTo(selectedIndex) on Modal onLayout + onContentSizeChange and ignores bogus open momentum settle at index 0 (2000年)', () => {
    const years = Array.from({ length: 35 }, (_, i) => String(2000 + i))
    const selectedIndex = 26 // 2026
    const targetY = scrollIndexToOffset(selectedIndex)
    const onIndexChange = vi.fn()

    render(
      <DateSelectWheelColumn
        items={years}
        selectedIndex={selectedIndex}
        onIndexChange={onIndexChange}
        scrollKey="open-1-all-none-y"
      />
    )

    expect(mockScrollInstances).toHaveLength(1)
    const wheel = mockScrollInstances[0]!

    // Spurious RN Modal open momentum-end at y=0 BEFORE any user drag MUST NOT emit index 0 (2000年)!
    act(() => {
      wheel.props.onMomentumScrollEnd?.({ nativeEvent: { contentOffset: { y: 0 } } })
    })
    expect(onIndexChange).not.toHaveBeenCalled()

    // Simulate deferred Modal layout + content size measurement arriving after initial effect/rAF
    wheel.scrollTo.mockClear()
    act(() => {
      wheel.props.onLayout?.({ nativeEvent: { layout: { height: WHEEL_ITEM_HEIGHT * 5 } } })
      wheel.props.onContentSizeChange?.(
        160,
        years.length * WHEEL_ITEM_HEIGHT + WHEEL_ITEM_HEIGHT * 4
      )
    })

    expect(wheel.scrollTo).toHaveBeenCalledWith({ y: targetY, animated: false })
    expect(onIndexChange).not.toHaveBeenCalled()
  })

  it('does not swallow same-index settle events when user drags and settles on selectedIndex', () => {
    const selectedIndex = 10 // 11月
    const onIndexChange = vi.fn()

    render(
      <DateSelectWheelColumn
        items={MONTHS}
        selectedIndex={selectedIndex}
        onIndexChange={onIndexChange}
        scrollKey="open-1-all-none-m"
      />
    )

    const wheel = mockScrollInstances[0]!
    act(() => {
      wheel.props.onScrollBeginDrag?.()
      wheel.props.onMomentumScrollEnd?.({
        nativeEvent: { contentOffset: { y: scrollIndexToOffset(selectedIndex) } }
      })
    })

    expect(onIndexChange).toHaveBeenCalledTimes(1)
    expect(onIndexChange).toHaveBeenCalledWith(selectedIndex)
  })

  it('aligns YearMonthPickerModal to current year (2026) on open when selectedMonth is null, even after clearing a stale year', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-13T08:00:00.000Z'))

    const onChange = vi.fn()
    const onClose = vi.fn()

    const { rerender } = render(
      <YearMonthPickerModal
        isOpen={true}
        onClose={onClose}
        selectedMonth={new Date(2021, 3, 1)}
        onChange={onChange}
        colors={mockColors as any}
      />
    )

    // User taps "查看全部" (clear) -> closes modal and sets selectedMonth = null
    fireEvent.click(screen.getByTestId('ym-picker-view-all'))
    expect(onChange).toHaveBeenLastCalledWith(null)

    rerender(
      <YearMonthPickerModal
        isOpen={false}
        onClose={onClose}
        selectedMonth={null}
        onChange={onChange}
        colors={mockColors as never}
      />
    )

    mockScrollInstances.length = 0

    // Reopen modal with selectedMonth === null -> year pane must target 2026, NOT 2021 or 2000!
    rerender(
      <YearMonthPickerModal
        isOpen={true}
        onClose={onClose}
        selectedMonth={null}
        onChange={onChange}
        colors={mockColors as never}
      />
    )
    act(() => {
      vi.runAllTimers()
    })

    expect(mockScrollInstances.length).toBeGreaterThanOrEqual(1)
    expect(mockScrollInstances[0]!.scrollTo).toHaveBeenCalled()

    // User taps October (month 10 -> index 9) -> emitted date MUST have year 2026!
    fireEvent.click(screen.getByTestId('ym-picker-month-10'))

    const emitted = onChange.mock.calls.at(-1)?.[0] as Date
    expect(emitted.getFullYear()).toBe(2026)
    expect(emitted.getMonth()).toBe(9)
  })
})
