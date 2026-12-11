import React from 'react'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CRYSTAL_GLOBE_CENTERPIECES,
  CRYSTAL_GLOBE_PARTICLES,
  type KeepsakeVisualConfig
} from '@baishou/shared'

type AppStateListener = (next: string) => void

const testState = vi.hoisted(() => ({
  reduceMotion: false,
  appState: 'active',
  appStateListeners: new Set<AppStateListener>(),
  withRepeatCalls: 0,
  withSequenceCalls: [] as unknown[][],
  withTimingCalls: [] as Array<{ toValue: number; duration?: number }>,
  cancelCalls: 0,
  sharedValues: [] as Array<{ value: number }>
}))

vi.mock('react-native', async () => {
  const ReactMod = await import('react')
  return {
    AppState: {
      get currentState() {
        return testState.appState
      },
      addEventListener: (_event: string, listener: AppStateListener) => {
        testState.appStateListeners.add(listener)
        return {
          remove: () => {
            testState.appStateListeners.delete(listener)
          }
        }
      }
    },
    StyleSheet: {
      create: <T extends Record<string, unknown>>(styles: T) => styles,
      absoluteFill: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }
    },
    View: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      ReactMod.createElement('div', { 'data-testid': testID }, children),
    Text: ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
      ReactMod.createElement('span', { 'data-testid': testID }, children),
    Pressable: ({
      children,
      onPress,
      disabled,
      testID,
      accessibilityLabel,
      accessibilityRole
    }: {
      children?: React.ReactNode
      onPress?: () => void
      disabled?: boolean
      testID?: string
      accessibilityLabel?: string
      accessibilityRole?: string
    }) =>
      ReactMod.createElement(
        'button',
        {
          type: 'button',
          disabled,
          'data-testid': testID,
          'aria-label': accessibilityLabel,
          'data-role': accessibilityRole,
          onClick: () => {
            if (!disabled) onPress?.()
          }
        },
        children
      )
  }
})

vi.mock('react-native-reanimated', async () => {
  const ReactMod = await import('react')
  const AnimatedView = ({ children, testID }: { children?: React.ReactNode; testID?: string }) =>
    ReactMod.createElement('div', { 'data-animated': 'true', 'data-testid': testID }, children)

  return {
    default: {
      View: AnimatedView
    },
    Easing: {
      linear: (t: number) => t,
      sin: (t: number) => t,
      quad: (t: number) => t,
      cubic: (t: number) => t,
      inOut: (fn: (t: number) => number) => fn,
      out: (fn: (t: number) => number) => fn
    },
    useReducedMotion: () => testState.reduceMotion,
    useSharedValue: (initial: number) => {
      const ref = ReactMod.useRef({ value: initial })
      if (!testState.sharedValues.includes(ref.current)) {
        testState.sharedValues.push(ref.current)
      }
      return ref.current
    },
    useAnimatedStyle: (updater: () => Record<string, unknown>) => updater(),
    withTiming: (toValue: number, config?: { duration?: number }) => {
      testState.withTimingCalls.push({ toValue, duration: config?.duration })
      return toValue
    },
    withRepeat: (animation: number) => {
      testState.withRepeatCalls += 1
      return animation
    },
    withSequence: (...animations: number[]) => {
      testState.withSequenceCalls.push(animations)
      return animations[animations.length - 1] ?? 0
    },
    cancelAnimation: () => {
      testState.cancelCalls += 1
    }
  }
})

vi.mock('react-native-svg', async () => {
  const ReactMod = await import('react')
  const makeSvgTag =
    (tag: string) =>
    ({
      children,
      id,
      clipPath,
      ...rest
    }: {
      children?: React.ReactNode
      id?: string
      clipPath?: string
      [key: string]: unknown
    }) =>
      ReactMod.createElement(
        'div',
        {
          'data-svg-tag': tag,
          ...(id ? { 'data-svg-id': id } : {}),
          ...(clipPath ? { 'data-clip-path': clipPath } : {}),
          ...(typeof rest.viewBox === 'string' ? { 'data-viewbox': rest.viewBox } : {})
        },
        children
      )

  return {
    __esModule: true,
    default: makeSvgTag('Svg'),
    Defs: makeSvgTag('Defs'),
    ClipPath: makeSvgTag('ClipPath'),
    LinearGradient: makeSvgTag('LinearGradient'),
    RadialGradient: makeSvgTag('RadialGradient'),
    Stop: makeSvgTag('Stop'),
    G: makeSvgTag('G'),
    Path: makeSvgTag('Path'),
    Circle: makeSvgTag('Circle'),
    Ellipse: makeSvgTag('Ellipse'),
    Rect: makeSvgTag('Rect'),
    Line: makeSvgTag('Line'),
    Polygon: makeSvgTag('Polygon')
  }
})

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (_key: string, fallback?: string) => fallback ?? _key
    })
  }
})

import {
  buildCrystalGlobeShakeKeyframes,
  computeCrystalGlobeBoostTarget,
  computeCrystalGlobePlaqueFontSize,
  CrystalGlobeKeepsake,
  formatCrystalGlobePercent,
  shouldRunCrystalGlobeIdleMotion,
  shouldRunCrystalGlobeShake,
  wrapCrystalGlobeAngle
} from '../index'

const SAMPLE_CONFIG: KeepsakeVisualConfig = {
  templateType: 'crystal_globe',
  foregroundColor: '#C084FC',
  backgroundColor: '#2E1065',
  innerContent: {
    particles: 'water_bubbles',
    centerpiece: 'amethyst_geode',
    accents: ['violin', 'starlight_tree'],
    plaqueText: 'Alice Keepsake'
  }
}

describe('CrystalGlobeKeepsake (native)', () => {
  beforeEach(() => {
    testState.reduceMotion = false
    testState.appState = 'active'
    testState.appStateListeners.clear()
    testState.withRepeatCalls = 0
    testState.withSequenceCalls = []
    testState.withTimingCalls = []
    testState.cancelCalls = 0
    testState.sharedValues = []
  })

  afterEach(() => {
    cleanup()
  })

  it('computes damped shake keyframes, upright boost targets, motion gates, and adaptive plaque size', () => {
    const frames = buildCrystalGlobeShakeKeyframes()
    expect(frames.length).toBeGreaterThanOrEqual(5)
    expect(frames.reduce((sum, f) => sum + f.duration, 0)).toBe(900)
    expect(frames[frames.length - 1]?.angle).toBe(0)
    for (const frame of frames) {
      expect(Math.abs(frame.angle)).toBeLessThanOrEqual(6)
    }

    expect(wrapCrystalGlobeAngle(-90)).toBe(270)
    expect(wrapCrystalGlobeAngle(725)).toBe(5)
    expect(wrapCrystalGlobeAngle(Number.NaN)).toBe(0)

    const boost0 = computeCrystalGlobeBoostTarget(0)
    expect(boost0).toEqual({ from: 0, to: 360 })
    const boostMid = computeCrystalGlobeBoostTarget(210)
    expect(boostMid.to % 360).toBe(0)
    expect(boostMid.to - boostMid.from).toBeGreaterThanOrEqual(240)

    expect(
      shouldRunCrystalGlobeIdleMotion({ paused: false, reduceMotion: false, appActive: true })
    ).toBe(true)
    expect(
      shouldRunCrystalGlobeIdleMotion({ paused: true, reduceMotion: false, appActive: true })
    ).toBe(false)
    expect(
      shouldRunCrystalGlobeIdleMotion({ paused: false, reduceMotion: true, appActive: true })
    ).toBe(false)
    expect(
      shouldRunCrystalGlobeIdleMotion({ paused: false, reduceMotion: false, appActive: false })
    ).toBe(false)
    expect(shouldRunCrystalGlobeShake({ paused: true, reduceMotion: false, appActive: true })).toBe(
      true
    )
    expect(shouldRunCrystalGlobeShake({ paused: false, reduceMotion: true, appActive: true })).toBe(
      false
    )

    expect(formatCrystalGlobePercent(0)).toBe('0%')
    expect(formatCrystalGlobePercent(0.42)).toBe('42%')
    expect(formatCrystalGlobePercent(1)).toBe('100%')

    const shortSize = computeCrystalGlobePlaqueFontSize(
      '雪',
      { fontSize: 11, maxTextWidth: 86, letterSpacing: 0.6 },
      1
    )
    const longCjkSize = computeCrystalGlobePlaqueFontSize(
      '十六个汉字长度的纪念水晶球铭牌文',
      { fontSize: 11, maxTextWidth: 86, letterSpacing: 0.6 },
      1
    )
    expect(shortSize).toBe(11)
    expect(longCjkSize).toBeLessThan(shortSize)
    expect(longCjkSize).toBeGreaterThanOrEqual(5.5)
  })

  it('renders all layers, plaque text, and supports every centerpiece and particle type without crashing', () => {
    const { getByTestId, container, rerender } = render(
      <CrystalGlobeKeepsake config={SAMPLE_CONFIG} size={192} />
    )

    expect(getByTestId('crystal-globe-keepsake')).toBeTruthy()
    expect(getByTestId('crystal-globe-keepsake-particles')).toBeTruthy()
    expect(getByTestId('crystal-globe-keepsake-plaque').textContent).toBe('Alice Keepsake')
    expect(container.querySelectorAll('[data-svg-tag="ClipPath"]').length).toBe(1)
    expect(container.querySelectorAll('[data-svg-tag="RadialGradient"]').length).toBeGreaterThan(0)
    expect(container.querySelectorAll('[data-svg-tag="LinearGradient"]').length).toBeGreaterThan(0)

    for (const centerpiece of CRYSTAL_GLOBE_CENTERPIECES) {
      for (const particles of CRYSTAL_GLOBE_PARTICLES) {
        rerender(
          <CrystalGlobeKeepsake
            config={{
              templateType: 'crystal_globe',
              foregroundColor: '#60A5FA',
              backgroundColor: '#0F172A',
              innerContent: {
                particles,
                centerpiece,
                accents: [],
                plaqueText: null
              }
            }}
          />
        )
      }
    }
    expect(container.querySelector('[data-testid="crystal-globe-keepsake-plaque"]')).toBeNull()
  })

  it('handles malformed config safely and isolates gradient/clip IDs across multiple instances', () => {
    const { container } = render(
      <>
        <CrystalGlobeKeepsake testID="globe-a" config={{ invalid: true }} />
        <CrystalGlobeKeepsake testID="globe-b" config={SAMPLE_CONFIG} />
      </>
    )

    const clipIds = Array.from(container.querySelectorAll('[data-svg-tag="ClipPath"]')).map((el) =>
      el.getAttribute('data-svg-id')
    )
    expect(clipIds).toHaveLength(2)
    expect(clipIds[0]).not.toBe(clipIds[1])
  })

  it('triggers damped shake & particle boost on tap and respects interactive=false', () => {
    const onShake = vi.fn()
    const { getByTestId, rerender } = render(
      <CrystalGlobeKeepsake config={SAMPLE_CONFIG} onShake={onShake} />
    )

    const beforeSeq = testState.withSequenceCalls.length
    fireEvent.click(getByTestId('crystal-globe-keepsake'))

    expect(onShake).toHaveBeenCalledTimes(1)
    expect(testState.withSequenceCalls.length).toBe(beforeSeq + 2)
    expect(testState.withTimingCalls.some((c) => c.toValue === 360 && c.duration === 1600)).toBe(
      true
    )

    rerender(<CrystalGlobeKeepsake config={SAMPLE_CONFIG} interactive={false} onShake={onShake} />)
    fireEvent.click(getByTestId('crystal-globe-keepsake'))
    expect(onShake).toHaveBeenCalledTimes(1)
  })

  it('stops all animations on paused, reduced motion, background AppState, and unmount', () => {
    const { rerender, unmount } = render(<CrystalGlobeKeepsake config={SAMPLE_CONFIG} />)
    expect(testState.withRepeatCalls).toBeGreaterThan(0)

    // 1. paused=true stops idle animation
    const repeatBeforePause = testState.withRepeatCalls
    const cancelBeforePause = testState.cancelCalls
    rerender(<CrystalGlobeKeepsake config={SAMPLE_CONFIG} paused />)
    expect(testState.cancelCalls).toBeGreaterThan(cancelBeforePause)
    expect(testState.withRepeatCalls).toBe(repeatBeforePause)

    // Resume
    rerender(<CrystalGlobeKeepsake config={SAMPLE_CONFIG} paused={false} />)
    expect(testState.withRepeatCalls).toBeGreaterThan(repeatBeforePause)

    // 2. AppState -> background cancels animations; -> active resumes
    const cancelBeforeBg = testState.cancelCalls
    const repeatBeforeBg = testState.withRepeatCalls
    act(() => {
      testState.appState = 'background'
      testState.appStateListeners.forEach((fn) => fn('background'))
    })
    expect(testState.cancelCalls).toBeGreaterThan(cancelBeforeBg)
    expect(testState.withRepeatCalls).toBe(repeatBeforeBg)

    act(() => {
      testState.appState = 'active'
      testState.appStateListeners.forEach((fn) => fn('active'))
    })
    expect(testState.withRepeatCalls).toBeGreaterThan(repeatBeforeBg)

    // 3. Unmount cancels all shared animations
    const cancelBeforeUnmount = testState.cancelCalls
    unmount()
    expect(testState.cancelCalls).toBeGreaterThan(cancelBeforeUnmount)
  })

  it('disables both idle motion and shake sway when system reduce motion is enabled', () => {
    testState.reduceMotion = true
    const { getByTestId } = render(<CrystalGlobeKeepsake config={SAMPLE_CONFIG} />)

    expect(testState.withRepeatCalls).toBe(0)
    fireEvent.click(getByTestId('crystal-globe-keepsake'))
    expect(testState.withSequenceCalls).toHaveLength(0)
  })
})
