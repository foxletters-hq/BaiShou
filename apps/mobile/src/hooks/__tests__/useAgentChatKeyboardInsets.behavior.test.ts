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
  for (const cleanup of effectCleanups.values()) {
    cleanup()
  }
  effectCleanups.clear()
  hookSlots.length = 0
  pendingEffects.length = 0
  slotState.value = 0
}

function flushEffects() {
  while (pendingEffects.length > 0) {
    const next = pendingEffects.shift()!
    const prevCleanup = effectCleanups.get(next.idx)
    prevCleanup?.()
    const cleanup = next.fn()
    if (typeof cleanup === 'function') {
      effectCleanups.set(next.idx, cleanup)
    } else {
      effectCleanups.delete(next.idx)
    }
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
  for (const listener of [...appStateListeners]) {
    listener(nextState)
  }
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
    if (!(idx in hookSlots)) {
      hookSlots[idx] = { current: initial }
    }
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
    if (!(idx in hookSlots)) {
      hookSlots[idx] = { value: initial }
    }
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

describe('useAgentChatKeyboardInsets behavior (album picker return & focus/keyboard sync)', () => {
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

  it('lifts composer reliably after returning from album picker without being closed back to bottom when Android useAnimatedKeyboard stays at CLOSED(4)/0', () => {
    let nativeFocused = false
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

    // 1. 聚焦输入框并弹出键盘
    nativeFocused = true
    ctl.handleComposerFocus()
    emitKeyboardEvent('keyboardDidShow', 300)
    expect(readDockTranslateY(ctl)).toBe(-244)

    // 2. 点击相册：失焦 + 切到相册 Activity（AppState -> background）
    nativeFocused = false
    ctl.handleComposerBlur()
    emitKeyboardEvent('keyboardDidHide', 0)
    emitAppState('background')
    expect(readDockTranslateY(ctl)).toBe(-0)

    // 3. 选图成功返回（AppState -> active），立即恢复聚焦并弹出键盘（原生仍停在 state=4, height=0）
    emitAppState('active')
    nativeFocused = true
    ctl.handleComposerFocus()
    emitKeyboardEvent('keyboardDidShow', 300)

    // 必须稳稳抬升到键盘正上方，不被 650ms 抑制窗口拦截，也不被 useAnimatedReaction(state=4) 关回 0
    expect(readDockTranslateY(ctl)).toBe(-244)
  })

  it('clears dirty guard on AppState active when native keyboard height is already 0 so immediate focus with visible keyboard lifts without lag', () => {
    let nativeFocused = false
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

    emitAppState('background')
    mockAnimatedKeyboard.height.value = 0
    mockAnimatedKeyboard.state.value = 4
    emitAppState('active')

    // 此时原生已干净归零，键盘已可见并聚焦，应立刻抬升
    keyboardState.visible = true
    keyboardState.metricsHeight = 300
    nativeFocused = true
    ctl.handleComposerFocus()
    triggerAnimatedReactions()
    expect(readDockTranslateY(ctl)).toBe(-244)
  })

  it('preserves focus and lifts composer when Android onActivityResult restores focus BEFORE AppState active arrives', () => {
    let nativeFocused = false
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

    emitAppState('background')

    // 原生先恢复焦点，再收到 AppState active，紧接着键盘弹起
    nativeFocused = true
    ctl.handleComposerFocus()
    emitAppState('active')
    emitKeyboardEvent('keyboardDidShow', 300)

    expect(readDockTranslateY(ctl)).toBe(-244)
  })

  it('self-heals focus from native TextInput when keyboard hides temporarily and re-shows without re-firing onFocus', () => {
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

    // 系统弹窗/选择器临时隐藏键盘，但原生 TextInput 仍保留焦点
    emitKeyboardEvent('keyboardDidHide', 0)
    expect(readDockTranslateY(ctl)).toBe(-0)

    // 关闭弹窗后系统自动弹回键盘（不再重复派发 onFocus）
    emitKeyboardEvent('keyboardDidShow', 300)
    expect(readDockTranslateY(ctl)).toBe(-244)
  })

  it('prevents floating blank gap when Android Keyboard.java retains stale OPEN(2)/300 height after picker return and input is unfocused or awaiting real keyboard', () => {
    let nativeFocused = true
    mockAnimatedKeyboard.height.value = 300
    mockAnimatedKeyboard.state.value = 2
    keyboardState.visible = true
    keyboardState.metricsHeight = 300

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

    // 切去相册再取消返回，但 Android Keyboard.java & Keyboard.metrics 滞留了 300px 脏值
    nativeFocused = false
    ctl.handleComposerBlur()
    emitAppState('background')
    emitAppState('active')

    // 失焦态必须贴底 0，严禁悬空留白
    expect(readDockTranslateY(ctl)).toBe(-0)

    // 即使此时触发 focus（但真实键盘尚未收到新的 keyboardDidShow），也不得用陈旧的 metrics/keyboard.height 提前悬空
    nativeFocused = true
    ctl.handleComposerFocus()
    triggerAnimatedReactions()
    expect(readDockTranslateY(ctl)).toBe(-0)

    // 只有收到本轮真实 keyboardDidShow 后才精准抬升
    emitKeyboardEvent('keyboardDidShow', 280)
    expect(readDockTranslateY(ctl)).toBe(-224)

    // 再次失焦立即归零，绝不残留空白
    nativeFocused = false
    ctl.handleComposerBlur()
    triggerAnimatedReactions()
    expect(readDockTranslateY(ctl)).toBe(-0)
  })

  it('does not swallow keyboardDidShow or close composer when dirty OPEN(2)/300 transitions to OPENING(1)/40 -> OPEN(2)/280', () => {
    let nativeFocused = true
    const onKeyboardShow = vi.fn()
    mockAnimatedKeyboard.height.value = 300
    mockAnimatedKeyboard.state.value = 2

    slotState.value = 0
    const ctl = useAgentChatKeyboardInsets({
      tabBarHeight: 56,
      inputDockHeight: 54,
      isBubbleEditing: false,
      enableComposerKeyboardLift: true,
      isNativeInputFocused: () => nativeFocused,
      onKeyboardShow
    })
    flushEffects()
    triggerAnimatedReactions()

    nativeFocused = false
    ctl.handleComposerBlur()
    emitAppState('background')
    emitAppState('active')
    expect(readDockTranslateY(ctl)).toBe(-0)

    // 恢复聚焦后新键盘以 OPENING(1)/40 启动（清除脏标记），此时不得误置 motion=-1 吞掉 keyboardDidShow
    nativeFocused = true
    ctl.handleComposerFocus()
    mockAnimatedKeyboard.state.value = 1
    mockAnimatedKeyboard.height.value = 40
    triggerAnimatedReactions()

    onKeyboardShow.mockClear()
    emitKeyboardEvent('keyboardDidShow', 280)
    expect(onKeyboardShow).toHaveBeenCalledTimes(1)

    // 原生动画继续上行至 180 -> 280 (OPEN)，必须平滑跟随且不被 closingFinished 关回底部
    mockAnimatedKeyboard.height.value = 180
    triggerAnimatedReactions()
    expect(readDockTranslateY(ctl)).toBe(-124)

    mockAnimatedKeyboard.state.value = 2
    mockAnimatedKeyboard.height.value = 280
    triggerAnimatedReactions()
    expect(readDockTranslateY(ctl)).toBe(-224)
  })

  it('keeps composer lifted under JS fallback when liftOn effect re-runs while Android useAnimatedKeyboard stays on CLOSED(4)/0 or nativeDirty', () => {
    let nativeFocused = false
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

    let ctl = useRenderWithTabBar(56)

    // 选图返回后原生停留在 CLOSED(4)/0，由 JS keyboardDidShow 抬升
    emitAppState('background')
    emitAppState('active')
    nativeFocused = true
    ctl.handleComposerFocus()
    emitKeyboardEvent('keyboardDidShow', 300)
    expect(readDockTranslateY(ctl)).toBe(-244)

    // tabBarHeight 变化触发 liftOn useEffect 重跑：必须维持 JS fallback 抬升而非被拍回 0
    ctl = useRenderWithTabBar(60)
    expect(readDockTranslateY(ctl)).toBe(-240)

    // 同样覆盖 nativeDirty === 1 且 JS fallback 活跃的场景
    mockAnimatedKeyboard.height.value = 300
    mockAnimatedKeyboard.state.value = 2
    emitAppState('background')
    emitAppState('active')
    ctl.handleComposerFocus()
    emitKeyboardEvent('keyboardDidShow', 290)
    expect(readDockTranslateY(ctl)).toBe(-230)

    ctl = useRenderWithTabBar(56)
    expect(readDockTranslateY(ctl)).toBe(-234)
  })

  it('still suppresses stale keyboardDidShow right after explicit send resetKeyboardInset', () => {
    let nativeFocused = true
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

    // 主动发送消息调用 resetKeyboardInset
    nativeFocused = false
    ctl.resetKeyboardInset()
    expect(readDockTranslateY(ctl)).toBe(-0)

    // 发送后瞬间滞后到达的 keyboardDidShow 必须被抑制
    emitKeyboardEvent('keyboardDidShow', 300)
    expect(readDockTranslateY(ctl)).toBe(-0)
  })
})
