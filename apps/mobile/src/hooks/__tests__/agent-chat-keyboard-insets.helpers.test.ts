import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  computeComposerInset,
  evaluateNativeKeyboardFrame,
  isSettledZeroKeyboardState,
  normalizeJsKeyboardHeight,
  resolveEffectiveKeyboardHeight,
  shouldClearNativeKeyboardDirty,
  shouldLiftComposerForKeyboard
} from '../agent-chat-keyboard-insets.helpers'

const here = dirname(fileURLToPath(import.meta.url))

describe('agent-chat-keyboard-insets.helpers', () => {
  it('never pins composerBottom at fallbackHeight when height <= 0 and keyboard motion is idle or closing', () => {
    expect(
      resolveEffectiveKeyboardHeight({
        height: 0,
        state: 4,
        motion: 0,
        fallbackHeight: 296
      })
    ).toBe(0)

    expect(
      resolveEffectiveKeyboardHeight({
        height: 0,
        state: 2,
        motion: 0,
        fallbackHeight: 296
      })
    ).toBe(0)

    expect(
      resolveEffectiveKeyboardHeight({
        height: 0,
        state: 3,
        motion: -1,
        fallbackHeight: 296
      })
    ).toBe(0)
  })

  it('allows fallbackHeight only during initial opening frame before animated height rises', () => {
    expect(
      resolveEffectiveKeyboardHeight({
        height: 0,
        state: 1,
        motion: 1,
        fallbackHeight: 296
      })
    ).toBe(296)
  })

  it('detects settled zero keyboard state when OEM gesture dismissal skips intermediate state transitions', () => {
    expect(
      isSettledZeroKeyboardState({
        height: 0,
        state: 2,
        motion: 0,
        peak: 310,
        bottom: 254
      })
    ).toBe(true)

    expect(
      isSettledZeroKeyboardState({
        height: 280,
        state: 2,
        motion: 0,
        peak: 310,
        bottom: 224
      })
    ).toBe(false)
  })

  it('subtracts tabBarHeight cleanly in computeComposerInset', () => {
    expect(computeComposerInset(300, 56)).toBe(244)
    expect(computeComposerInset(40, 56)).toBe(0)
  })

  it('normalizes Android edge-to-edge JS keyboard height with bottomInset while keeping iOS and zero heights untouched', () => {
    // Android 三键导航（bottomInset=42）：ReactRootView 上报 imeInsets - systemBars，需补回 bottomInset
    expect(normalizeJsKeyboardHeight(285, 42, 'android')).toBe(327)
    // Android 隐藏手势条（bottomInset=0）：不产生额外偏移
    expect(normalizeJsKeyboardHeight(327, 0, 'android')).toBe(327)
    // 键盘关闭（height=0）：严禁误加 bottomInset 造成悬空
    expect(normalizeJsKeyboardHeight(0, 42, 'android')).toBe(0)
    // iOS 物理底边坐标系：原样返回不叠加 home indicator
    expect(normalizeJsKeyboardHeight(336, 34, 'ios')).toBe(336)
  })

  it('never lifts composer when input is unfocused even if stale keyboard height remains after background resume', () => {
    expect(
      shouldLiftComposerForKeyboard({
        lift: 1,
        focused: 0,
        kbVisible: 1,
        inset: 244
      })
    ).toBe(false)

    expect(
      shouldLiftComposerForKeyboard({
        lift: 1,
        focused: 1,
        kbVisible: 1,
        inset: 244
      })
    ).toBe(true)

    expect(
      shouldLiftComposerForKeyboard({
        lift: 0,
        focused: 1,
        kbVisible: 1,
        inset: 244
      })
    ).toBe(false)
  })

  it('keeps JS fallbackHeight active when Android useAnimatedKeyboard stays on CLOSED(4)/0 after returning from album picker', () => {
    expect(
      isSettledZeroKeyboardState({
        height: 0,
        state: 4,
        motion: 1,
        peak: 300,
        bottom: 244,
        jsFallbackActive: 1
      })
    ).toBe(false)

    expect(
      resolveEffectiveKeyboardHeight({
        height: 0,
        state: 4,
        motion: 1,
        fallbackHeight: 300,
        jsFallbackActive: 1,
        nativeDirty: 0
      })
    ).toBe(300)

    const frame = evaluateNativeKeyboardFrame({
      height: 0,
      state: 4,
      prevHeight: 0,
      prevState: 4,
      lift: 1,
      focused: 1,
      kbVisible: 1,
      motion: 1,
      peak: 300,
      fallbackHeight: 300,
      jsFallbackActive: 1,
      nativeDirty: 0,
      bottom: 244,
      tabBarHeight: 56
    })
    expect(frame.kind).toBe('update')
    expect(frame.targetBottom).toBe(244)
    expect(frame.jsFallbackActive).toBe(1)
  })

  it('blocks stale Android Keyboard.java OPEN(2) height after returning from background/picker until real animation updates', () => {
    expect(shouldClearNativeKeyboardDirty({ height: 300, state: 2, prevHeight: 300 })).toBe(false)
    expect(shouldClearNativeKeyboardDirty({ height: 120, state: 3, prevHeight: 20 })).toBe(true)
    expect(shouldClearNativeKeyboardDirty({ height: 0, state: 2, prevHeight: 300 })).toBe(true)

    // 脏高度静态残留且未收到新 keyboardDidShow 时，即使已聚焦也绝不悬空抬升
    const staleFrame = evaluateNativeKeyboardFrame({
      height: 300,
      state: 2,
      prevHeight: 300,
      prevState: 2,
      lift: 1,
      focused: 1,
      kbVisible: 0,
      motion: 0,
      peak: 0,
      fallbackHeight: 0,
      jsFallbackActive: 0,
      nativeDirty: 1,
      bottom: 0,
      tabBarHeight: 56
    })
    expect(staleFrame.kind).toBe('update')
    expect(staleFrame.nativeDirty).toBe(1)
    expect(staleFrame.targetBottom).toBe(0)

    // 当真正开始正向抬升帧（20 -> 140，即使 Keyboard.java 错标 state=3 CLOSING）时清除脏标记并跟帧抬升
    const risingFrame = evaluateNativeKeyboardFrame({
      height: 140,
      state: 3,
      prevHeight: 20,
      prevState: 3,
      lift: 1,
      focused: 1,
      kbVisible: 0,
      motion: 0,
      peak: 0,
      fallbackHeight: 0,
      jsFallbackActive: 0,
      nativeDirty: 1,
      bottom: 0,
      tabBarHeight: 56
    })
    expect(risingFrame.kind).toBe('update')
    expect(risingFrame.nativeDirty).toBe(0)
    expect(risingFrame.kbVisible).toBe(1)
    expect(risingFrame.motion).toBe(1)
    expect(risingFrame.targetBottom).toBe(84)
  })

  it('ignores stale prevHeight on the dirty-clearing frame when new keyboard starts OPENING(1) lower than stale 300px height', () => {
    // 场景 A：脏态 (300, OPEN) 后新一轮动画首帧报 (40, OPENING)
    const firstOpeningFrame = evaluateNativeKeyboardFrame({
      height: 40,
      state: 1,
      prevHeight: 300,
      prevState: 2,
      lift: 1,
      focused: 1,
      kbVisible: 1,
      motion: 1,
      peak: 300,
      fallbackHeight: 300,
      jsFallbackActive: 1,
      nativeDirty: 1,
      bottom: 244,
      tabBarHeight: 56
    })
    expect(firstOpeningFrame.kind).toBe('update')
    expect(firstOpeningFrame.nativeDirty).toBe(0)
    expect(firstOpeningFrame.motion).toBe(1)
    expect(firstOpeningFrame.kbVisible).toBe(1)
    expect(firstOpeningFrame.peak).toBe(40)
    expect(firstOpeningFrame.jsFallbackActive).toBe(1)
    expect(firstOpeningFrame.targetBottom).toBe(244)

    // 场景 B：脏态 (300, OPEN) 后新键盘略矮，报 (280, OPENING) -> (280, OPEN)
    const shorterOpening = evaluateNativeKeyboardFrame({
      height: 280,
      state: 1,
      prevHeight: 300,
      prevState: 2,
      lift: 1,
      focused: 1,
      kbVisible: 1,
      motion: 1,
      peak: 300,
      fallbackHeight: 280,
      jsFallbackActive: 1,
      nativeDirty: 1,
      bottom: 224,
      tabBarHeight: 56
    })
    expect(shorterOpening.kind).toBe('update')
    expect(shorterOpening.nativeDirty).toBe(0)
    expect(shorterOpening.motion).toBe(1)
    expect(shorterOpening.kbVisible).toBe(1)
    expect(shorterOpening.targetBottom).toBe(224)

    const shorterOpenSettled = evaluateNativeKeyboardFrame({
      height: 280,
      state: 2,
      prevHeight: 280,
      prevState: 1,
      lift: 1,
      focused: 1,
      kbVisible: shorterOpening.kbVisible,
      motion: shorterOpening.motion,
      peak: shorterOpening.peak,
      fallbackHeight: shorterOpening.fallbackHeight,
      jsFallbackActive: shorterOpening.jsFallbackActive,
      nativeDirty: shorterOpening.nativeDirty,
      bottom: shorterOpening.targetBottom,
      tabBarHeight: 56
    })
    expect(shorterOpenSettled.kind).toBe('update')
    expect(shorterOpenSettled.targetBottom).toBe(224)
  })

  it('hands off smoothly from JS fallback to native height and still detects subsequent OEM gesture dismissal', () => {
    const handoff = evaluateNativeKeyboardFrame({
      height: 300,
      state: 2,
      prevHeight: 0,
      prevState: 4,
      lift: 1,
      focused: 1,
      kbVisible: 1,
      motion: 1,
      peak: 300,
      fallbackHeight: 300,
      jsFallbackActive: 1,
      nativeDirty: 0,
      bottom: 244,
      tabBarHeight: 56
    })
    expect(handoff.kind).toBe('update')
    expect(handoff.jsFallbackActive).toBe(0)
    expect(handoff.targetBottom).toBe(244)

    const gestureClosed = evaluateNativeKeyboardFrame({
      height: 0,
      state: 2,
      prevHeight: 300,
      prevState: 2,
      lift: 1,
      focused: 1,
      kbVisible: 1,
      motion: 0,
      peak: 300,
      fallbackHeight: 300,
      jsFallbackActive: 0,
      nativeDirty: 0,
      bottom: 244,
      tabBarHeight: 56
    })
    expect(gestureClosed.kind).toBe('native-closed')
    expect(gestureClosed.targetBottom).toBe(0)
  })

  it('resets composerBottom immediately whenever unfocused or lift is disabled', () => {
    const unfocused = evaluateNativeKeyboardFrame({
      height: 300,
      state: 2,
      prevHeight: 300,
      prevState: 2,
      lift: 1,
      focused: 0,
      kbVisible: 1,
      motion: 0,
      peak: 300,
      fallbackHeight: 300,
      jsFallbackActive: 1,
      nativeDirty: 0,
      bottom: 244,
      tabBarHeight: 56
    })
    expect(unfocused.kind).toBe('reset-immediate')
    expect(unfocused.targetBottom).toBe(0)

    const disabledLift = evaluateNativeKeyboardFrame({
      height: 300,
      state: 2,
      prevHeight: 300,
      prevState: 2,
      lift: 0,
      focused: 1,
      kbVisible: 1,
      motion: 0,
      peak: 300,
      fallbackHeight: 300,
      jsFallbackActive: 1,
      nativeDirty: 0,
      bottom: 244,
      tabBarHeight: 56
    })
    expect(disabledLift.kind).toBe('reset-immediate')
    expect(disabledLift.targetBottom).toBe(0)
  })

  it('configures Android softInputMode to adjustNothing in plugin and generated manifest when present', () => {
    const pluginSrc = readFileSync(
      join(here, '../../../plugins/withAndroidAdjustNothing.js'),
      'utf8'
    )
    expect(pluginSrc).toContain('adjustNothing')
    const manifestPath = join(here, '../../../android/app/src/main/AndroidManifest.xml')
    if (existsSync(manifestPath)) {
      const manifestSrc = readFileSync(manifestPath, 'utf8')
      expect(manifestSrc).toContain('android:windowSoftInputMode="adjustNothing"')
      expect(manifestSrc).not.toContain('android:windowSoftInputMode="adjustResize"')
    }
  })
})
