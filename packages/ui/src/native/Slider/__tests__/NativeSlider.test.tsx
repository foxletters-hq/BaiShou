import React from 'react'
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { darkColors, lightColors } from '../../../theme'

type PanCallbacks = {
  onPanResponderGrant?: (event: { nativeEvent: { pageX: number; locationX: number } }) => void
  onPanResponderMove?: (event: { nativeEvent: { pageX: number } }) => void
  onPanResponderRelease?: () => void
  onPanResponderTerminate?: () => void
}

let capturedPanCallbacks: PanCallbacks = {}
let mockIsDark = false

function flattenStyle(style: unknown): Record<string, unknown> {
  if (!style) return {}
  if (Array.isArray(style)) {
    return Object.assign({}, ...style.map(flattenStyle))
  }
  return typeof style === 'object' ? (style as Record<string, unknown>) : {}
}

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  StyleSheet: {
    create: <T extends Record<string, unknown>>(styles: T): T => styles,
    hairlineWidth: 0.33
  },
  PanResponder: {
    create: (callbacks: PanCallbacks) => {
      capturedPanCallbacks = callbacks
      return { panHandlers: {} }
    }
  },
  View: ({
    children,
    style,
    testID,
    accessibilityRole,
    accessibilityValue,
    accessibilityState,
    onLayout
  }: {
    children?: React.ReactNode
    style?: unknown
    testID?: string
    accessibilityRole?: string
    accessibilityValue?: { min?: number; max?: number; now?: number }
    accessibilityState?: { disabled?: boolean }
    onLayout?: (event: { nativeEvent: { layout: { width: number } } }) => void
  }) => {
    const flat = flattenStyle(style)
    return (
      <div
        data-testid={testID}
        data-role={accessibilityRole}
        data-value-now={accessibilityValue?.now}
        data-disabled={accessibilityState?.disabled ? 'true' : 'false'}
        data-style={JSON.stringify(flat)}
        onClick={() => onLayout?.({ nativeEvent: { layout: { width: 216 } } })}
      >
        {children}
      </div>
    )
  }
}))

vi.mock('../../theme', () => ({
  useNativeTheme: () => ({
    colors: mockIsDark ? darkColors : lightColors,
    isDark: mockIsDark
  })
}))

import { NativeSlider } from '../NativeSlider'
import { NATIVE_SLIDER_THUMB_HALO_SIZE, NATIVE_SLIDER_THUMB_SIZE } from '../native-slider.utils'

function readRenderedStyles(container: HTMLElement): Array<Record<string, unknown>> {
  return [...container.querySelectorAll('div[data-style]')].map((node) =>
    JSON.parse(node.getAttribute('data-style') ?? '{}')
  )
}

describe('NativeSlider rendering & thumb border regression', () => {
  afterEach(() => {
    cleanup()
    mockIsDark = false
    capturedPanCallbacks = {}
  })

  it('renders thumb without borderWidth in light and dark modes (no default black hairline)', () => {
    mockIsDark = false
    const lightView = render(<NativeSlider value={5} minValue={1} maxValue={10} step={1} />)
    const lightStyles = readRenderedStyles(lightView.container)
    const lightThumb = lightStyles.find(
      (s) => s.width === NATIVE_SLIDER_THUMB_SIZE && s.height === NATIVE_SLIDER_THUMB_SIZE
    )
    const lightTrack = lightStyles.find((s) => s.backgroundColor === lightColors.bgSurfaceNormal)
    expect(lightThumb).toBeTruthy()
    expect(lightThumb?.borderWidth).toBeUndefined()
    expect(lightThumb?.borderColor).toBeUndefined()
    expect(lightThumb?.backgroundColor).toBe(lightColors.primary)
    expect(lightTrack).toBeTruthy()
    lightView.unmount()

    mockIsDark = true
    const darkView = render(<NativeSlider value={5} minValue={1} maxValue={10} step={1} />)
    const darkStyles = readRenderedStyles(darkView.container)
    const darkThumb = darkStyles.find(
      (s) => s.width === NATIVE_SLIDER_THUMB_SIZE && s.height === NATIVE_SLIDER_THUMB_SIZE
    )
    const darkTrack = darkStyles.find((s) => s.backgroundColor === darkColors.borderMuted)
    expect(darkThumb).toBeTruthy()
    expect(darkThumb?.borderWidth).toBeUndefined()
    expect(darkThumb?.borderColor).toBeUndefined()
    expect(darkTrack).toBeTruthy()
  })

  it('renders semantic light border only on transparent custom-track sliders and omits zero-width fill', () => {
    const view = render(
      <NativeSlider
        value={0}
        minValue={0}
        maxValue={100}
        minimumTrackTintColor="transparent"
        maximumTrackTintColor="transparent"
        thumbTintColor={lightColors.accentPurple}
      />
    )
    const styles = readRenderedStyles(view.container)
    const thumb = styles.find(
      (s) => s.width === NATIVE_SLIDER_THUMB_SIZE && s.height === NATIVE_SLIDER_THUMB_SIZE
    )
    expect(thumb?.borderWidth).toBe(2)
    expect(thumb?.borderColor).toBe(lightColors.textOnPrimary)
    expect(styles.some((s) => s.width === '0%')).toBe(false)
  })

  it('shows active halo while sliding and hides it upon release', () => {
    const onChange = vi.fn()
    const onChangeEnd = vi.fn()
    const view = render(
      <NativeSlider
        value={1}
        minValue={1}
        maxValue={11}
        step={1}
        onChange={onChange}
        onChangeEnd={onChangeEnd}
      />
    )
    // Trigger mocked onLayout to record trackWidth = 216 (usable = 200)
    const root = view.container.querySelector('div[data-role="adjustable"]') as HTMLElement
    root.click()

    expect(
      readRenderedStyles(view.container).some((s) => s.width === NATIVE_SLIDER_THUMB_HALO_SIZE)
    ).toBe(false)

    act(() => {
      capturedPanCallbacks.onPanResponderGrant?.({
        nativeEvent: { pageX: 108, locationX: 108 }
      })
    })
    const slidingStyles = readRenderedStyles(view.container)
    const halo = slidingStyles.find((s) => s.width === NATIVE_SLIDER_THUMB_HALO_SIZE)
    expect(halo?.backgroundColor).toBe(lightColors.primaryTrackMuted)
    expect(onChange).toHaveBeenCalledWith(6)

    act(() => {
      capturedPanCallbacks.onPanResponderRelease?.()
    })
    expect(
      readRenderedStyles(view.container).some((s) => s.width === NATIVE_SLIDER_THUMB_HALO_SIZE)
    ).toBe(false)
    expect(onChangeEnd).toHaveBeenCalledWith(6)
  })
})
