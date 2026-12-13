import { describe, expect, it } from 'vitest'
import { evaluateNativeKeyboardFrame } from '../agent-chat-keyboard-insets.helpers'

describe('agent-chat-keyboard-insets frame-by-frame flash-to-bottom regression', () => {
  it('produces ZERO flash-to-bottom frames when JS keyboardDidShow lifts before Android OPENING(1) low-height ramp-up frames', () => {
    const frames: Array<{ height: number; state: number }> = [
      { height: 0, state: 1 },
      { height: 12, state: 1 },
      { height: 40, state: 1 },
      { height: 120, state: 1 },
      { height: 260, state: 1 },
      { height: 300, state: 1 },
      { height: 300, state: 2 }
    ]

    let prevHeight: number | null = 0
    let prevState: number | null = 4
    let kbVisible = 1
    let motion = 1
    let peak = 300
    let fallbackHeight = 300
    let jsFallbackActive = 1
    let nativeDirty = 0
    let bottom = 244
    const bottoms: number[] = []

    for (const f of frames) {
      const d = evaluateNativeKeyboardFrame({
        height: f.height,
        state: f.state,
        prevHeight,
        prevState,
        lift: 1,
        focused: 1,
        kbVisible,
        motion,
        peak,
        fallbackHeight,
        jsFallbackActive,
        nativeDirty,
        bottom,
        tabBarHeight: 56
      })
      expect(d.kind).toBe('update')
      bottoms.push(d.targetBottom)
      prevHeight = f.height
      prevState = f.state
      kbVisible = d.kbVisible
      motion = d.motion
      peak = d.peak
      fallbackHeight = d.fallbackHeight
      jsFallbackActive = d.jsFallbackActive
      nativeDirty = d.nativeDirty
      bottom = d.targetBottom
    }

    // 每一帧都必须保持 244，严禁在 height=12/40 (< tabBarHeight) 帧被拍回 0
    expect(bottoms).toEqual([244, 244, 244, 244, 244, 244, 244])
    // 追平后必须交还原生控制权，确保后续收起能正常回 0
    expect(jsFallbackActive).toBe(0)

    const closeFrame = evaluateNativeKeyboardFrame({
      height: 0,
      state: 4,
      prevHeight,
      prevState,
      lift: 1,
      focused: 1,
      kbVisible,
      motion,
      peak,
      fallbackHeight,
      jsFallbackActive,
      nativeDirty,
      bottom,
      tabBarHeight: 56
    })
    expect(closeFrame.kind).toBe('native-closed')
    expect(closeFrame.targetBottom).toBe(0)
  })

  it('produces ZERO flash frames when dirty OPEN(2)/300 clears via mislabeled CLOSING(3) ramp-up under JS fallback', () => {
    const frames: Array<{ height: number; state: number }> = [
      { height: 300, state: 3 },
      { height: 15, state: 3 },
      { height: 60, state: 3 },
      { height: 180, state: 3 },
      { height: 280, state: 3 },
      { height: 280, state: 2 }
    ]

    let prevHeight: number | null = 300
    let prevState: number | null = 2
    let kbVisible = 1
    let motion = 1
    let peak = 280
    let fallbackHeight = 280
    let jsFallbackActive = 1
    let nativeDirty = 1
    let bottom = 224
    const bottoms: number[] = []

    for (const f of frames) {
      const d = evaluateNativeKeyboardFrame({
        height: f.height,
        state: f.state,
        prevHeight,
        prevState,
        lift: 1,
        focused: 1,
        kbVisible,
        motion,
        peak,
        fallbackHeight,
        jsFallbackActive,
        nativeDirty,
        bottom,
        tabBarHeight: 56
      })
      expect(d.kind).toBe('update')
      bottoms.push(d.targetBottom)
      prevHeight = f.height
      prevState = f.state
      kbVisible = d.kbVisible
      motion = d.motion
      peak = d.peak
      fallbackHeight = d.fallbackHeight
      jsFallbackActive = d.jsFallbackActive
      nativeDirty = d.nativeDirty
      bottom = d.targetBottom
    }

    expect(bottoms).toEqual([224, 224, 224, 224, 224, 224])
    expect(nativeDirty).toBe(0)
    expect(jsFallbackActive).toBe(0)
  })

  it('never drops composer to bottom when IME shrinks height (emoji/suggestion bar) or overshoots during OPENING -> OPEN', () => {
    // 场景 A：IME 收起表情/联想栏（340 -> 305 -> 270），Keyboard.java 标为 CLOSING(3) -> OPEN(2)
    const shrinkMid = evaluateNativeKeyboardFrame({
      height: 305,
      state: 3,
      prevHeight: 340,
      prevState: 3,
      lift: 1,
      focused: 1,
      kbVisible: 1,
      motion: 0,
      peak: 340,
      fallbackHeight: 340,
      jsFallbackActive: 0,
      nativeDirty: 0,
      bottom: 284,
      tabBarHeight: 56
    })
    expect(shrinkMid.kind).toBe('update')
    expect(shrinkMid.targetBottom).toBe(249)

    const shrinkEnd = evaluateNativeKeyboardFrame({
      height: 270,
      state: 2,
      prevHeight: 270,
      prevState: 3,
      lift: 1,
      focused: 1,
      kbVisible: shrinkMid.kbVisible,
      motion: shrinkMid.motion,
      peak: shrinkMid.peak,
      fallbackHeight: shrinkMid.fallbackHeight,
      jsFallbackActive: 0,
      nativeDirty: 0,
      bottom: shrinkMid.targetBottom,
      tabBarHeight: 56
    })
    expect(shrinkEnd.kind).toBe('update')
    expect(shrinkEnd.targetBottom).toBe(214)
    expect(shrinkEnd.peak).toBe(270)
    expect(shrinkEnd.motion).toBe(0)

    // 场景 B：打开键盘末帧回弹（306 -> 300），OPENING(1) -> OPEN(2)
    const overshootDip = evaluateNativeKeyboardFrame({
      height: 300,
      state: 1,
      prevHeight: 306,
      prevState: 1,
      lift: 1,
      focused: 1,
      kbVisible: 1,
      motion: 1,
      peak: 306,
      fallbackHeight: 300,
      jsFallbackActive: 0,
      nativeDirty: 0,
      bottom: 250,
      tabBarHeight: 56
    })
    expect(overshootDip.kind).toBe('update')
    expect(overshootDip.targetBottom).toBe(244)

    const overshootSettled = evaluateNativeKeyboardFrame({
      height: 300,
      state: 2,
      prevHeight: 300,
      prevState: 1,
      lift: 1,
      focused: 1,
      kbVisible: overshootDip.kbVisible,
      motion: overshootDip.motion,
      peak: overshootDip.peak,
      fallbackHeight: overshootDip.fallbackHeight,
      jsFallbackActive: 0,
      nativeDirty: 0,
      bottom: overshootDip.targetBottom,
      tabBarHeight: 56
    })
    expect(overshootSettled.kind).toBe('update')
    expect(overshootSettled.targetBottom).toBe(244)
    expect(overshootSettled.peak).toBe(300)
  })

  it('absorbs a single-frame transient 0-height glitch during IME CLOSING/OPENING animation without flashing, while still closing on real CLOSED(4) or stalled OEM close', () => {
    const glitchFrame = evaluateNativeKeyboardFrame({
      height: 0,
      state: 3,
      prevHeight: 300,
      prevState: 3,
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
    expect(glitchFrame.kind).toBe('update')
    expect(glitchFrame.targetBottom).toBe(244)

    const recovered = evaluateNativeKeyboardFrame({
      height: 320,
      state: 3,
      prevHeight: 0,
      prevState: 3,
      lift: 1,
      focused: 1,
      kbVisible: glitchFrame.kbVisible,
      motion: glitchFrame.motion,
      peak: glitchFrame.peak,
      fallbackHeight: glitchFrame.fallbackHeight,
      jsFallbackActive: 0,
      nativeDirty: 0,
      bottom: glitchFrame.targetBottom,
      tabBarHeight: 56
    })
    expect(recovered.kind).toBe('update')
    expect(recovered.targetBottom).toBe(264)

    const realClosed = evaluateNativeKeyboardFrame({
      height: 0,
      state: 4,
      prevHeight: 0,
      prevState: 3,
      lift: 1,
      focused: 1,
      kbVisible: glitchFrame.kbVisible,
      motion: glitchFrame.motion,
      peak: glitchFrame.peak,
      fallbackHeight: glitchFrame.fallbackHeight,
      jsFallbackActive: 0,
      nativeDirty: 0,
      bottom: glitchFrame.targetBottom,
      tabBarHeight: 56
    })
    expect(realClosed.kind).toBe('native-closed')
    expect(realClosed.targetBottom).toBe(0)

    // OEM 丢末帧卡在低高度（300 -> 60，CLOSING -> OPEN）：仍须识别并闭合归零，不留半空悬空
    const oemStalledClose = evaluateNativeKeyboardFrame({
      height: 60,
      state: 2,
      prevHeight: 90,
      prevState: 3,
      lift: 1,
      focused: 1,
      kbVisible: 1,
      motion: -1,
      peak: 300,
      fallbackHeight: 300,
      jsFallbackActive: 0,
      nativeDirty: 0,
      bottom: 34,
      tabBarHeight: 56
    })
    expect(oemStalledClose.kind).toBe('native-closed')
    expect(oemStalledClose.targetBottom).toBe(0)
  })

  it('recomputes inset cleanly on peripheral updates (nativeChanged=false) without corrupting state', () => {
    const resizedTab = evaluateNativeKeyboardFrame({
      height: 300,
      state: 2,
      prevHeight: 300,
      prevState: 2,
      nativeChanged: false,
      lift: 1,
      focused: 1,
      kbVisible: 1,
      motion: 0,
      peak: 300,
      fallbackHeight: 300,
      jsFallbackActive: 0,
      nativeDirty: 0,
      bottom: 244,
      tabBarHeight: 64
    })
    expect(resizedTab.kind).toBe('update')
    expect(resizedTab.kbVisible).toBe(1)
    expect(resizedTab.targetBottom).toBe(236)
  })

  it('exits jsFallbackActive and closes cleanly when mid-open keyboard is canceled via Reanimated (0,3) -> (0,4) sequence', () => {
    // 真实 Reanimated KeyboardAnimationCallback 取消序列：(0,4) -> [JS fallback 300] -> (120,1) -> (180,1) -> (120,3) -> (0,3) -> (0,4)
    const midFrames: Array<{ height: number; state: number }> = [
      { height: 120, state: 1 },
      { height: 180, state: 1 },
      { height: 120, state: 3 },
      { height: 0, state: 3 }
    ]

    let prevHeight: number | null = 0
    let prevState: number | null = 4
    let kbVisible = 1
    let motion = 1
    let peak = 300
    let fallbackHeight = 300
    let jsFallbackActive = 1
    let nativeDirty = 0
    let bottom = 244

    for (const f of midFrames) {
      const d = evaluateNativeKeyboardFrame({
        height: f.height,
        state: f.state,
        prevHeight,
        prevState,
        lift: 1,
        focused: 1,
        kbVisible,
        motion,
        peak,
        fallbackHeight,
        jsFallbackActive,
        nativeDirty,
        bottom,
        tabBarHeight: 56
      })
      expect(d.kind).toBe('update')
      prevHeight = f.height
      prevState = f.state
      kbVisible = d.kbVisible
      motion = d.motion
      peak = d.peak
      fallbackHeight = d.fallbackHeight
      jsFallbackActive = d.jsFallbackActive
      nativeDirty = d.nativeDirty
      bottom = d.targetBottom
    }

    // onEnd 发出 (0, 4)：尽管前一帧 (0, 3) 高度已归零，仍必须清零 jsFallbackActive 并闭合归零，绝不悬空卡死
    const endFrame = evaluateNativeKeyboardFrame({
      height: 0,
      state: 4,
      prevHeight,
      prevState,
      lift: 1,
      focused: 1,
      kbVisible,
      motion,
      peak,
      fallbackHeight,
      jsFallbackActive,
      nativeDirty,
      bottom,
      tabBarHeight: 56
    })
    expect(endFrame.kind).toBe('native-closed')
    expect(endFrame.jsFallbackActive).toBe(0)
    expect(endFrame.kbVisible).toBe(0)
    expect(endFrame.targetBottom).toBe(0)
  })
})
