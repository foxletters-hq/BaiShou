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

describe('useAgentChatKeyboardInsets Android edge-to-edge & live height regression', () => {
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

  it('never drops composer behind keyboard on Android 3-button nav bar when handleComposerFocus or late keyboardDidShow runs after live Reanimated OPEN height', () => {
    const nativeFocused = true
    const bottomInset = 42
    const tabBarHeight = 56 + bottomInset // 98dp
    slotState.value = 0
    const ctl = useAgentChatKeyboardInsets({
      tabBarHeight,
      bottomInset,
      inputDockHeight: 54,
      isBubbleEditing: false,
      enableComposerKeyboardLift: true,
      isNativeInputFocused: () => nativeFocused
    })
    flushEffects()
    triggerAnimatedReactions()

    // 1. 打开键盘：Reanimated 上报完整 imeInsets.bottom=327（含 42dp 三键导航栏），
    //    RN keyboardDidShow 仅上报 imeInsets - barInsets = 285（已扣除 42dp）
    ctl.handleComposerFocus()
    mockAnimatedKeyboard.state.value = 1
    mockAnimatedKeyboard.height.value = 180
    triggerAnimatedReactions()
    emitKeyboardEvent('keyboardDidShow', 285)
    mockAnimatedKeyboard.state.value = 2
    mockAnimatedKeyboard.height.value = 327
    triggerAnimatedReactions()
    expect(readDockTranslateY(ctl)).toBe(-(327 - tabBarHeight))

    // 2. 打字时 IME 展开候选词栏，Reanimated 实时更新至 368，但 RN Keyboard.metrics() 仍停留在旧值 285
    mockAnimatedKeyboard.height.value = 368
    triggerAnimatedReactions()
    expect(readDockTranslateY(ctl)).toBe(-(368 - tabBarHeight))

    // 3. 再次触发聚焦（如点击文本/切换焦点）或滞后 keyboardDidShow 到达：
    //    严禁用陈旧且缺导航栏的 metrics(285) 覆盖实时 Reanimated 高度(368) 导致输入栏下沉藏入键盘后方
    ctl.handleComposerFocus()
    triggerAnimatedReactions()
    expect(readDockTranslateY(ctl)).toBe(-(368 - tabBarHeight))

    emitKeyboardEvent('keyboardDidShow', 285)
    expect(readDockTranslateY(ctl)).toBe(-(368 - tabBarHeight))
  })

  it('aligns Android JS fallback lift with bottomInset on 3-button nav bar so album-picker return does not double-subtract navigation bar height', () => {
    const nativeFocused = true
    const bottomInset = 48
    const tabBarHeight = 56 + bottomInset // 104dp
    slotState.value = 0
    const ctl = useAgentChatKeyboardInsets({
      tabBarHeight,
      bottomInset,
      inputDockHeight: 54,
      isBubbleEditing: false,
      enableComposerKeyboardLift: true,
      isNativeInputFocused: () => nativeFocused
    })
    flushEffects()
    triggerAnimatedReactions()

    // 选图返回后 Reanimated 停留在 CLOSED(4)/0，仅靠 JS keyboardDidShow 抬升：
    // ReactRootView 上报 ime(328) - navBar(48) = 280，归一化后应为 328，抬升 328 - 104 = 224（而非双扣后的 176）
    ctl.handleComposerFocus()
    emitKeyboardEvent('keyboardDidShow', 280)
    expect(readDockTranslateY(ctl)).toBe(-224)

    // 原生追平到 328 OPEN(2) 时无任何跳动
    mockAnimatedKeyboard.state.value = 2
    mockAnimatedKeyboard.height.value = 328
    triggerAnimatedReactions()
    expect(readDockTranslateY(ctl)).toBe(-224)
  })

  it('keeps live Reanimated OPEN height when lift re-enables after closing an overlay while keyboard stays open', () => {
    const nativeFocused = true
    const bottomInset = 42
    const tabBarHeight = 56 + bottomInset
    const useRenderWithLift = (enableComposerKeyboardLift: boolean) => {
      slotState.value = 0
      const res = useAgentChatKeyboardInsets({
        tabBarHeight,
        bottomInset,
        inputDockHeight: 54,
        isBubbleEditing: false,
        enableComposerKeyboardLift,
        isNativeInputFocused: () => nativeFocused
      })
      flushEffects()
      triggerAnimatedReactions()
      return res
    }

    let ctl = useRenderWithLift(true)
    ctl.handleComposerFocus()
    emitKeyboardEvent('keyboardDidShow', 285)
    mockAnimatedKeyboard.state.value = 2
    mockAnimatedKeyboard.height.value = 368
    triggerAnimatedReactions()
    expect(readDockTranslateY(ctl)).toBe(-(368 - tabBarHeight))

    // 临时禁抬再恢复（键盘保持 OPEN(2)/368，但 metrics 仍停留在旧值 285）
    ctl = useRenderWithLift(false)
    expect(readDockTranslateY(ctl)).toBe(-0)

    ctl = useRenderWithLift(true)
    expect(readDockTranslateY(ctl)).toBe(-(368 - tabBarHeight))
  })

  it('hands off keyboard lift to plusPanelLiftSv monotonically on handlePlusPanelOpen without competing closing animation or trailing IME bounce', () => {
    let nativeFocused = true
    slotState.value = 0
    const ctl = useAgentChatKeyboardInsets({
      tabBarHeight: 64,
      inputDockHeight: 54,
      isBubbleEditing: false,
      enableComposerKeyboardLift: true,
      listViewportHeight: 726,
      canLiftListContent: true,
      isNativeInputFocused: () => nativeFocused
    })
    flushEffects()
    triggerAnimatedReactions()
    ctl.syncListContentHeight(900)

    // 1. 聚焦输入框并完全打开键盘（300 - 64 = 236）
    ctl.handleComposerFocus()
    mockAnimatedKeyboard.state.value = 2
    mockAnimatedKeyboard.height.value = 300
    emitKeyboardEvent('keyboardDidShow', 300)
    expect(readDockTranslateY(ctl)).toBe(-236)

    // 2. 点击 `+` 面板：接力当前 236dp 高度，不触发 composerBottom 的 180ms 反向贴底动画
    mockWithTiming.mockClear()
    const handoffLift = ctl.handlePlusPanelOpen()
    nativeFocused = false
    ctl.handleComposerBlur()
    expect(handoffLift).toBe(236)
    expect(ctl.plusPanelLiftSv.value).toBe(236)
    expect(mockWithTiming).not.toHaveBeenCalled()
    expect(readDockTranslateY(ctl)).toBe(-236)

    // 3. Android 16/HyperOS 软键盘收起过程中的 CLOSING 帧、滞后 keyboardDidShow 与 keyboardDidHide 均不得打断或抖动 `+` 面板
    for (const [state, height, panelLift] of [
      [3, 240, 250],
      [3, 120, 268],
      [3, 0, 280],
      [4, 0, 284]
    ] as const) {
      ctl.plusPanelLiftSv.value = panelLift
      mockAnimatedKeyboard.state.value = state
      mockAnimatedKeyboard.height.value = height
      triggerAnimatedReactions()
      expect(readDockTranslateY(ctl)).toBe(-panelLift)
    }

    // 抑制窗口内滞后到达的幽灵 keyboardDidShow 与 keyboardDidHide 均不抖动
    emitKeyboardEvent('keyboardDidShow', 300)
    expect(readDockTranslateY(ctl)).toBe(-284)
    emitKeyboardEvent('keyboardDidHide', 0)
    expect(readDockTranslateY(ctl)).toBe(-284)

    // 验证 listKeyboardAnimatedStyle 与 scrollButtonAnimatedStyle 同步跟随单调抬升
    const listStyleFn = ctl.listKeyboardAnimatedStyle as unknown as () => {
      transform: Array<{ translateY: number }>
    }
    const scrollBtnStyleFn = ctl.scrollButtonAnimatedStyle as unknown as () => {
      transform: Array<{ translateY: number }>
    }
    expect(listStyleFn().transform[0]!.translateY).toBe(-284)
    expect(scrollBtnStyleFn().transform[0]!.translateY).toBe(-(284 + 54 + 10))
  })
})
