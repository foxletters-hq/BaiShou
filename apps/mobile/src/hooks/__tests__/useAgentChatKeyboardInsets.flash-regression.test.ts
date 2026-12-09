import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type AppStateName = 'active' | 'background' | 'inactive'
type KeyboardListener = (event: { endCoordinates: { height: number }; duration?: number }) => void

interface SharedValueBox<T> {
  value: T
}

const {
  hookSlots,
  pendingEffects,
  effectCleanups,
  slotState,
  appStateListeners,
  keyboardListeners,
  mockPlatform,
  mockAppState,
  mockKeyboard,
  keyboardState,
  mockAnimatedKeyboard,
  animatedReactions,
  mockWithTiming
} = vi.hoisted(() => {
  const slots: unknown[] = []
  const effects: Array<{ idx: number; fn: () => void | (() => void) }> = []
  const cleanups = new Map<number, () => void>()
  const cursor = { value: 0 }
  const appListeners = new Set<(state: AppStateName) => void>()
  const kbListeners = new Map<string, Set<KeyboardListener>>()
  const platform = { OS: 'android' as 'android' | 'ios' }
  const appState = {
    currentState: 'active' as AppStateName,
    addEventListener: vi.fn((_event: string, listener: (state: AppStateName) => void) => {
      appListeners.add(listener)
      return { remove: () => appListeners.delete(listener) }
    })
  }
  const kbState = { visible: false, metricsHeight: 0 }
  const keyboard = {
    addListener: vi.fn((event: string, listener: KeyboardListener) => {
      const set = kbListeners.get(event) ?? new Set<KeyboardListener>()
      set.add(listener)
      kbListeners.set(event, set)
      return { remove: () => set.delete(listener) }
    }),
    dismiss: vi.fn(() => {
      kbState.visible = false
    }),
    isVisible: vi.fn(() => kbState.visible),
    metrics: vi.fn(() => ({ height: kbState.metricsHeight, screenY: 0, width: 390, screenX: 0 }))
  }
  const animatedKeyboard = {
    height: { value: 0 } as SharedValueBox<number>,
    state: { value: 4 } as SharedValueBox<number>
  }
  const reactions: Array<{
    prepare: () => unknown
    react: (curr: unknown, prev: unknown) => void
    prev: unknown
  }> = []
  const withTimingMock = vi.fn(
    <T>(target: T, _config?: unknown, callback?: (finished?: boolean) => void) => {
      callback?.(true)
      return target
    }
  )

  return {
    hookSlots: slots,
    pendingEffects: effects,
    effectCleanups: cleanups,
    slotState: cursor,
    appStateListeners: appListeners,
    keyboardListeners: kbListeners,
    mockPlatform: platform,
    mockAppState: appState,
    mockKeyboard: keyboard,
    keyboardState: kbState,
    mockAnimatedKeyboard: animatedKeyboard,
    animatedReactions: reactions,
    mockWithTiming: withTimingMock
  }
})

function resetHookState() {
  for (const cleanup of effectCleanups.values()) cleanup()
  effectCleanups.clear()
  hookSlots.length = 0
  pendingEffects.length = 0
  slotState.value = 0
}

function flushEffects() {
  while (pendingEffects.length > 0) {
    const next = pendingEffects.shift()!
    effectCleanups.get(next.idx)?.()
    const cleanup = next.fn()
    if (typeof cleanup === 'function') effectCleanups.set(next.idx, cleanup)
    else effectCleanups.delete(next.idx)
  }
}

function triggerAnimatedReactions() {
  for (let pass = 0; pass < 4; pass++) {
    let changed = false
    for (const reaction of animatedReactions) {
      const next = reaction.prepare()
      if (JSON.stringify(next) !== JSON.stringify(reaction.prev)) {
        const prev = reaction.prev
        reaction.prev = next
        reaction.react(next, prev)
        changed = true
      }
    }
    if (!changed) break
  }
}

function emitAppState(nextState: AppStateName) {
  mockAppState.currentState = nextState
  for (const listener of [...appStateListeners]) listener(nextState)
  triggerAnimatedReactions()
}

function emitKeyboardEvent(event: string, height = 0) {
  if (event === 'keyboardDidShow' || event === 'keyboardWillShow') {
    keyboardState.visible = true
    keyboardState.metricsHeight = height
  } else if (event === 'keyboardDidHide' || event === 'keyboardWillHide') {
    keyboardState.visible = false
    keyboardState.metricsHeight = 0
  }
  for (const listener of [...(keyboardListeners.get(event) ?? [])]) {
    listener({ endCoordinates: { height }, duration: 200 })
  }
  triggerAnimatedReactions()
}

vi.mock('react', () => ({
  useRef: (initial: unknown) => {
    const idx = slotState.value++
    if (!(idx in hookSlots)) hookSlots[idx] = { current: initial }
    return hookSlots[idx]
  },
  useState: (initial: unknown) => {
    const idx = slotState.value++
    if (!(idx in hookSlots)) {
      hookSlots[idx] = typeof initial === 'function' ? (initial as () => unknown)() : initial
    }
    const setState = (next: unknown) => {
      hookSlots[idx] =
        typeof next === 'function' ? (next as (prev: unknown) => unknown)(hookSlots[idx]) : next
    }
    return [hookSlots[idx], setState]
  },
  useCallback: <T extends (...args: unknown[]) => unknown>(fn: T, deps?: unknown[]) => {
    const idx = slotState.value++
    const prev = hookSlots[idx] as { fn: T; deps?: unknown[] } | undefined
    const depsChanged =
      !prev ||
      !deps ||
      !prev.deps ||
      prev.deps.length !== deps.length ||
      deps.some((d, i) => !Object.is(d, prev.deps![i]))
    if (depsChanged) {
      hookSlots[idx] = { fn, deps }
      return fn
    }
    return prev.fn
  },
  useEffect: (fn: () => void | (() => void), deps?: unknown[]) => {
    const idx = slotState.value++
    const prevDeps = hookSlots[idx] as unknown[] | undefined
    const depsChanged =
      !prevDeps ||
      !deps ||
      prevDeps.length !== deps.length ||
      deps.some((d, i) => !Object.is(d, prevDeps[i]))
    if (depsChanged) {
      hookSlots[idx] = deps
      pendingEffects.push({ idx, fn })
    }
  }
}))

vi.mock('react-native', () => ({
  AppState: mockAppState,
  Keyboard: mockKeyboard,
  Platform: mockPlatform
}))

vi.mock('@baishou/ui/theme/tokens', () => ({
  sharedTokens: {
    spacing: { smPlus: 10 },
    animation: { swift: 160 }
  }
}))

vi.mock('react-native-reanimated', () => ({
  cancelAnimation: vi.fn(),
  runOnJS:
    <T extends (...args: unknown[]) => unknown>(fn: T) =>
    (...args: Parameters<T>) =>
      fn(...args),
  useAnimatedKeyboard: () => mockAnimatedKeyboard,
  useSharedValue: <T>(initial: T) => {
    const idx = slotState.value++
    if (!(idx in hookSlots)) hookSlots[idx] = { value: initial }
    return hookSlots[idx] as SharedValueBox<T>
  },
  useAnimatedReaction: (prepare: () => unknown, react: (curr: unknown, prev: unknown) => void) => {
    const idx = slotState.value++
    if (!(idx in hookSlots)) {
      const entry = { prepare, react, prev: undefined as unknown }
      hookSlots[idx] = entry
      animatedReactions.push(entry)
    } else {
      const entry = hookSlots[idx] as {
        prepare: () => unknown
        react: (curr: unknown, prev: unknown) => void
        prev: unknown
      }
      entry.prepare = prepare
      entry.react = react
    }
  },
  useAnimatedStyle: <T>(factory: () => T) => factory,
  withTiming: <T>(target: T, config?: unknown, callback?: (finished?: boolean) => void) =>
    mockWithTiming(target, config, callback),
  Easing: { out: () => () => 0, cubic: () => 0 }
}))

import { useAgentChatKeyboardInsets } from '../useAgentChatKeyboardInsets'

function readDockTranslateY(hookResult: ReturnType<typeof useAgentChatKeyboardInsets>): number {
  const styleFn = hookResult.inputDockAnimatedStyle as unknown as () => {
    transform: Array<{ translateY: number }>
  }
  return styleFn().transform[0]!.translateY
}

describe('useAgentChatKeyboardInsets flash-to-bottom zero-flash regression', () => {
  beforeEach(() => {
    resetHookState()
    animatedReactions.length = 0
    appStateListeners.clear()
    keyboardListeners.clear()
    mockPlatform.OS = 'android'
    mockAppState.currentState = 'active'
    keyboardState.visible = false
    keyboardState.metricsHeight = 0
    mockAnimatedKeyboard.height.value = 0
    mockAnimatedKeyboard.state.value = 4
    vi.clearAllMocks()
  })

  afterEach(() => {
    resetHookState()
  })

  it('produces ZERO flash-to-bottom frames on Android 11+ when keyboardDidShow fires before WindowInsetsAnimationCompat low-height ramp-up', () => {
    const nativeFocused = true
    slotState.value = 0
    const ctl = useAgentChatKeyboardInsets({
      tabBarHeight: 64,
      inputDockHeight: 54,
      isBubbleEditing: false,
      enableComposerKeyboardLift: true,
      isNativeInputFocused: () => nativeFocused
    })
    flushEffects()
    triggerAnimatedReactions()

    ctl.handleComposerFocus()
    emitKeyboardEvent('keyboardDidShow', 300)
    expect(readDockTranslateY(ctl)).toBe(-236)

    const trace: number[] = []
    for (const [state, height] of [
      [1, 0],
      [1, 12],
      [1, 48],
      [1, 120],
      [1, 240],
      [1, 300],
      [2, 300]
    ] as const) {
      mockAnimatedKeyboard.state.value = state
      mockAnimatedKeyboard.height.value = height
      triggerAnimatedReactions()
      trace.push(readDockTranslateY(ctl))
    }

    expect(trace).toEqual([-236, -236, -236, -236, -236, -236, -236])
  })

  it('keeps lift monotonic without teleport-then-drop bounce when onProgress is already rising before keyboardDidShow arrives', () => {
    const nativeFocused = true
    slotState.value = 0
    const ctl = useAgentChatKeyboardInsets({
      tabBarHeight: 56,
      inputDockHeight: 54,
      isBubbleEditing: false,
      enableComposerKeyboardLift: true,
      isNativeInputFocused: () => nativeFocused
    })
    flushEffects()
    triggerAnimatedReactions()

    ctl.handleComposerFocus()
    mockAnimatedKeyboard.state.value = 1
    mockAnimatedKeyboard.height.value = 100
    triggerAnimatedReactions()
    expect(readDockTranslateY(ctl)).toBe(-44)

    emitKeyboardEvent('keyboardDidShow', 300)
    expect(readDockTranslateY(ctl)).toBe(-44)

    mockAnimatedKeyboard.height.value = 160
    triggerAnimatedReactions()
    expect(readDockTranslateY(ctl)).toBe(-104)

    mockAnimatedKeyboard.state.value = 2
    mockAnimatedKeyboard.height.value = 300
    triggerAnimatedReactions()
    expect(readDockTranslateY(ctl)).toBe(-244)
  })

  it('never drops to bottom during IME height shrink (emoji/suggestion bar), opening overshoot, or 1-frame transient 0 glitch', () => {
    const nativeFocused = true
    slotState.value = 0
    const ctl = useAgentChatKeyboardInsets({
      tabBarHeight: 56,
      inputDockHeight: 54,
      isBubbleEditing: false,
      enableComposerKeyboardLift: true,
      isNativeInputFocused: () => nativeFocused
    })
    flushEffects()
    triggerAnimatedReactions()

    ctl.handleComposerFocus()
    mockAnimatedKeyboard.state.value = 1
    mockAnimatedKeyboard.height.value = 306
    triggerAnimatedReactions()
    mockAnimatedKeyboard.height.value = 300
    triggerAnimatedReactions()
    mockAnimatedKeyboard.state.value = 2
    triggerAnimatedReactions()
    expect(readDockTranslateY(ctl)).toBe(-244)

    mockAnimatedKeyboard.state.value = 3
    mockAnimatedKeyboard.height.value = 340
    triggerAnimatedReactions()
    mockAnimatedKeyboard.state.value = 2
    triggerAnimatedReactions()
    expect(readDockTranslateY(ctl)).toBe(-284)

    mockAnimatedKeyboard.state.value = 3
    mockAnimatedKeyboard.height.value = 305
    triggerAnimatedReactions()
    mockAnimatedKeyboard.height.value = 270
    triggerAnimatedReactions()
    mockAnimatedKeyboard.state.value = 2
    triggerAnimatedReactions()
    expect(readDockTranslateY(ctl)).toBe(-214)

    mockAnimatedKeyboard.state.value = 3
    mockAnimatedKeyboard.height.value = 0
    triggerAnimatedReactions()
    expect(readDockTranslateY(ctl)).toBe(-214)

    mockAnimatedKeyboard.height.value = 320
    triggerAnimatedReactions()
    mockAnimatedKeyboard.state.value = 2
    triggerAnimatedReactions()
    expect(readDockTranslateY(ctl)).toBe(-264)
  })

  it('keeps resetKeyboardInset reference stable and never resets composerBottom when tabBarHeight updates during open/opening keyboard', () => {
    const nativeFocused = true
    const useRenderWithTabBar = (tabBarHeight: number) => {
      slotState.value = 0
      const res = useAgentChatKeyboardInsets({
        tabBarHeight,
        inputDockHeight: 54,
        isBubbleEditing: false,
        enableComposerKeyboardLift: true,
        isNativeInputFocused: () => nativeFocused
      })
      flushEffects()
      triggerAnimatedReactions()
      return res
    }

    const ctl1 = useRenderWithTabBar(56)
    ctl1.handleComposerFocus()
    mockAnimatedKeyboard.state.value = 1
    mockAnimatedKeyboard.height.value = 220
    triggerAnimatedReactions()
    expect(readDockTranslateY(ctl1)).toBe(-164)

    const ctl2 = useRenderWithTabBar(64)
    expect(ctl2.resetKeyboardInset).toBe(ctl1.resetKeyboardInset)
    expect(readDockTranslateY(ctl2)).toBe(-156)
  })

  it('smoothly animates composerBottom to 0 on blur/send without snapping, preserves in-flight closing animation, and snaps immediately on immediate reset', () => {
    const nativeFocused = true
    slotState.value = 0
    const ctl = useAgentChatKeyboardInsets({
      tabBarHeight: 56,
      inputDockHeight: 54,
      isBubbleEditing: false,
      enableComposerKeyboardLift: true,
      isNativeInputFocused: () => nativeFocused
    })
    flushEffects()
    triggerAnimatedReactions()

    ctl.handleComposerFocus()
    emitKeyboardEvent('keyboardDidShow', 300)
    expect(readDockTranslateY(ctl)).toBe(-244)

    mockWithTiming.mockClear()
    ctl.handleComposerBlur()
    expect(mockWithTiming).toHaveBeenCalledTimes(1)
    expect(mockWithTiming.mock.calls[0]?.[0]).toBe(0)
    expect(readDockTranslateY(ctl)).toBe(-0)

    ctl.handleComposerFocus()
    emitKeyboardEvent('keyboardDidShow', 300)
    mockWithTiming.mockClear()
    ctl.resetKeyboardInset({ immediate: true })
    expect(mockWithTiming).not.toHaveBeenCalled()
    expect(readDockTranslateY(ctl)).toBe(-0)

    // 模拟平滑收起动画仍在飞行中，连续触发 useAnimatedReaction / resetKeyboardInset / keyboardDidHide 不得硬拍或重启
    ctl.handleComposerFocus()
    emitKeyboardEvent('keyboardDidShow', 300)
    mockWithTiming.mockClear()
    let finishClosingAnim: ((finished?: boolean) => void) | undefined
    mockWithTiming.mockImplementationOnce((_target, _config, cb) => {
      finishClosingAnim = cb
      return 180 as never
    })
    ctl.handleComposerBlur()
    triggerAnimatedReactions()
    expect(mockWithTiming).toHaveBeenCalledTimes(1)
    expect(readDockTranslateY(ctl)).toBe(-180)

    ctl.resetKeyboardInset()
    emitKeyboardEvent('keyboardDidHide', 0)
    expect(mockWithTiming).toHaveBeenCalledTimes(1)
    expect(readDockTranslateY(ctl)).toBe(-180)

    finishClosingAnim?.(true)
    ctl.handleComposerFocus()
    emitKeyboardEvent('keyboardDidShow', 300)
    expect(readDockTranslateY(ctl)).toBe(-244)
  })

  it('restores composer lift on iOS when returning from transient inactive state while still focused and keyboard remains visible', () => {
    mockPlatform.OS = 'ios'
    const nativeFocused = true
    slotState.value = 0
    const ctl = useAgentChatKeyboardInsets({
      tabBarHeight: 56,
      inputDockHeight: 54,
      isBubbleEditing: false,
      enableComposerKeyboardLift: true,
      isNativeInputFocused: () => nativeFocused
    })
    flushEffects()
    triggerAnimatedReactions()

    ctl.handleComposerFocus()
    emitKeyboardEvent('keyboardWillShow', 300)
    keyboardState.visible = true
    keyboardState.metricsHeight = 300
    expect(readDockTranslateY(ctl)).toBe(-244)

    emitAppState('inactive')
    emitAppState('active')
    expect(readDockTranslateY(ctl)).toBe(-244)
  })

  it('never jumps to full metrics height then drops to 0 when handleComposerFocus fires during Android OPENING(1) ramp-up or CLOSING(3) dismissal', () => {
    const nativeFocused = true
    const onKeyboardShow = vi.fn()
    slotState.value = 0
    const ctl = useAgentChatKeyboardInsets({
      tabBarHeight: 64,
      inputDockHeight: 54,
      isBubbleEditing: false,
      enableComposerKeyboardLift: true,
      isNativeInputFocused: () => nativeFocused,
      onKeyboardShow
    })
    flushEffects()
    triggerAnimatedReactions()

    // 路径 A：Android 11+ 原生已在 OPENING(1) 爬坡（height=20 < tabBarHeight=64），Keyboard.isVisible() 已 true、metrics=300
    keyboardState.visible = true
    keyboardState.metricsHeight = 300
    mockAnimatedKeyboard.state.value = 1
    mockAnimatedKeyboard.height.value = 20
    triggerAnimatedReactions()

    ctl.handleComposerFocus()
    // 禁止用 metrics=300 抢跑瞬跳 -236 再被下一帧拍回 0
    expect(readDockTranslateY(ctl)).toBe(-0)
    expect(onKeyboardShow).toHaveBeenCalledTimes(1)

    triggerAnimatedReactions()
    expect(readDockTranslateY(ctl)).toBe(-0)

    mockAnimatedKeyboard.height.value = 160
    triggerAnimatedReactions()
    expect(readDockTranslateY(ctl)).toBe(-96)

    mockAnimatedKeyboard.state.value = 2
    mockAnimatedKeyboard.height.value = 300
    triggerAnimatedReactions()
    expect(readDockTranslateY(ctl)).toBe(-236)

    // 路径 B：键盘关闭动画中（state=3, height=120，Keyboard.isVisible() 尚未清零、metrics 仍为 300）立刻再点输入框
    ctl.handleComposerBlur()
    triggerAnimatedReactions()
    expect(readDockTranslateY(ctl)).toBe(-0)

    mockAnimatedKeyboard.state.value = 3
    mockAnimatedKeyboard.height.value = 120
    triggerAnimatedReactions()

    onKeyboardShow.mockClear()
    ctl.handleComposerFocus()
    // state=3 时不得用旧 metrics 抢跑瞬跳 -236
    expect(readDockTranslateY(ctl)).toBe(-0)
    expect(onKeyboardShow).not.toHaveBeenCalled()

    // 若键盘反转重新打开或收到新 keyboardDidShow，正常跟帧抬升
    mockAnimatedKeyboard.state.value = 1
    mockAnimatedKeyboard.height.value = 180
    triggerAnimatedReactions()
    expect(readDockTranslateY(ctl)).toBe(-116)

    mockAnimatedKeyboard.state.value = 2
    mockAnimatedKeyboard.height.value = 300
    triggerAnimatedReactions()
    expect(readDockTranslateY(ctl)).toBe(-236)
  })
})
