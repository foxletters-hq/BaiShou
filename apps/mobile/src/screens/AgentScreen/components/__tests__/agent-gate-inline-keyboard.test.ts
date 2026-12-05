import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AgentGateKind, AgentGateRequestStatus, type AgentGateRequest } from '@baishou/shared'

type KeyboardListener = () => void

const {
  hookSlots,
  pendingEffects,
  effectCleanups,
  slotCursor,
  keyboardListeners,
  mockKeyboard,
  mockRaf
} = vi.hoisted(() => {
  const slots: unknown[] = []
  const effects: Array<{ idx: number; deps?: readonly unknown[]; fn: () => void | (() => void) }> =
    []
  const cleanups = new Map<number, () => void>()
  const prevDepsMap = new Map<number, readonly unknown[] | undefined>()
  const cursor = { value: 0, prevDepsMap }
  const kbListeners = new Map<string, Set<KeyboardListener>>()
  const keyboard = {
    addListener: vi.fn((event: string, listener: KeyboardListener) => {
      const set = kbListeners.get(event) ?? new Set<KeyboardListener>()
      set.add(listener)
      kbListeners.set(event, set)
      return { remove: () => set.delete(listener) }
    }),
    dismiss: vi.fn()
  }
  const raf = vi.fn((cb: FrameRequestCallback) => {
    cb(0)
    return 1
  })
  return {
    hookSlots: slots,
    pendingEffects: effects,
    effectCleanups: cleanups,
    slotCursor: cursor,
    keyboardListeners: kbListeners,
    mockKeyboard: keyboard,
    mockRaf: raf
  }
})

function depsEqual(a?: readonly unknown[], b?: readonly unknown[]): boolean {
  if (!a || !b || a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (!Object.is(a[i], b[i])) return false
  }
  return true
}

vi.mock('react', () => ({
  useState: <T>(initial: T | (() => T)) => {
    const idx = slotCursor.value++
    if (!(idx in hookSlots)) {
      hookSlots[idx] = typeof initial === 'function' ? (initial as () => T)() : initial
    }
    const setState = (next: T | ((prev: T) => T)) => {
      const prev = hookSlots[idx] as T
      hookSlots[idx] = typeof next === 'function' ? (next as (p: T) => T)(prev) : next
    }
    return [hookSlots[idx] as T, setState] as const
  },
  useMemo: <T>(factory: () => T, deps?: readonly unknown[]) => {
    const idx = slotCursor.value++
    const prev = hookSlots[idx] as { value: T; deps?: readonly unknown[] } | undefined
    if (!prev || !depsEqual(prev.deps, deps)) {
      const value = factory()
      hookSlots[idx] = { value, deps }
      return value
    }
    return prev.value
  },
  useCallback: <T extends (...args: never[]) => unknown>(fn: T, deps?: readonly unknown[]) => {
    const idx = slotCursor.value++
    const prev = hookSlots[idx] as { fn: T; deps?: readonly unknown[] } | undefined
    if (!prev || !depsEqual(prev.deps, deps)) {
      hookSlots[idx] = { fn, deps }
      return fn
    }
    return prev.fn
  },
  useEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => {
    const idx = slotCursor.value++
    pendingEffects.push({ idx, deps, fn })
  }
}))

vi.mock('react-native', () => ({
  Keyboard: mockKeyboard,
  Platform: { OS: 'android' },
  ScrollView: class {}
}))

vi.mock('@baishou/ui/native', () => ({
  shouldShowProactiveOptions: (req: AgentGateRequest | null) =>
    Boolean(req && req.options.length > 0)
}))

vi.mock('../../../../services/mobile-agent-gate.service', () => ({
  listPendingMobileAgentGate: vi.fn(() => [])
}))

import { useAgentComposerExtras } from '../../hooks/useAgentComposerExtras'

function flushEffects() {
  const queue = pendingEffects.splice(0, pendingEffects.length)
  for (const item of queue) {
    const prevDeps = slotCursor.prevDepsMap.get(item.idx)
    if (slotCursor.prevDepsMap.has(item.idx) && depsEqual(prevDeps, item.deps)) {
      continue
    }
    effectCleanups.get(item.idx)?.()
    slotCursor.prevDepsMap.set(item.idx, item.deps)
    const cleanup = item.fn()
    if (typeof cleanup === 'function') {
      effectCleanups.set(item.idx, cleanup)
    } else {
      effectCleanups.delete(item.idx)
    }
  }
}

function emitKeyboard(eventName: string) {
  for (const listener of keyboardListeners.get(eventName) ?? []) {
    listener()
  }
}

const SAMPLE_ASK_REQUEST: AgentGateRequest = {
  id: 'gate-ask-1',
  sessionId: 'session-1',
  vaultName: 'TestVault',
  status: AgentGateRequestStatus.Pending,
  kind: AgentGateKind.Proactive,
  action: 'companion_ask',
  title: '你想怎么安排周末？',
  allowCustomInput: true,
  options: [
    { id: 'a', label: '在家看书' },
    { id: 'b', label: '出门散步' }
  ],
  metadata: {},
  createdAt: 1700000000000
}

describe('Inline AgentGateCard soft keyboard lift and composer coordination', () => {
  const originalRaf = globalThis.requestAnimationFrame

  beforeEach(() => {
    hookSlots.length = 0
    pendingEffects.length = 0
    effectCleanups.clear()
    slotCursor.prevDepsMap.clear()
    slotCursor.value = 0
    keyboardListeners.clear()
    mockKeyboard.addListener.mockClear()
    mockKeyboard.dismiss.mockClear()
    mockRaf.mockClear()
    globalThis.requestAnimationFrame = mockRaf
  })

  afterEach(() => {
    for (const cleanup of effectCleanups.values()) cleanup()
    effectCleanups.clear()
    globalThis.requestAnimationFrame = originalRaf
  })

  it('drives composer keyboard lift on gate input focus, hides bottom InputBar while IME is up, and restores cleanly on back-dismiss or reply', () => {
    const gateInputFocusedRef = { current: false }
    const closePlusPanelImmediate = vi.fn()
    const isMainInputFocused = vi.fn(() => false)
    const inputBarRef = {
      current: {
        closePlusPanelImmediate,
        isFocused: isMainInputFocused
      } as never
    }
    const flatListRef = { current: null }
    const handleComposerFocus = vi.fn()
    const handleComposerBlur = vi.fn()
    const resetKeyboardInset = vi.fn()
    const beginFollowIfAtBottom = vi.fn()
    const handleRefreshPricing = vi.fn(async () => ({ success: true }))
    const replyAgentGate = vi.fn(async () => {})

    const runHook = (pendingGate: AgentGateRequest | null) => {
      slotCursor.value = 0
      // eslint-disable-next-line react-hooks/rules-of-hooks
      const out = useAgentComposerExtras({
        displayMessages: [],
        isBubbleEditing: false,
        currentModelId: 'gpt-test',
        totalInputTokens: 0,
        totalOutputTokens: 0,
        totalCacheReadInputTokens: 0,
        totalCacheWriteInputTokens: 0,
        estimatedCost: 0,
        pricingLastUpdated: null,
        handleRefreshPricing,
        currentSessionId: 'session-1',
        isStreaming: true,
        pendingAgentGate: pendingGate,
        timeline: [],
        replyAgentGate,
        gateInputFocusedRef,
        inputBarRef,
        flatListRef,
        handleComposerFocus,
        handleComposerBlur,
        resetKeyboardInset,
        beginFollowIfAtBottom
      })
      flushEffects()
      return out
    }

    let state = runHook(SAMPLE_ASK_REQUEST)
    expect(state.inlineAskRequest?.id).toBe('gate-ask-1')
    expect(state.hideComposerForGateInput).toBe(false)

    // 1. User taps 自定义回答 -> TextInput focuses
    state.handleGateInputFocusChange(true)
    state = runHook(SAMPLE_ASK_REQUEST)
    expect(gateInputFocusedRef.current).toBe(true)
    expect(closePlusPanelImmediate).toHaveBeenCalledTimes(1)
    expect(handleComposerFocus).toHaveBeenCalledTimes(1)
    expect(beginFollowIfAtBottom).toHaveBeenCalledTimes(1)
    expect(state.hideComposerForGateInput).toBe(true)

    // 2. User presses Android back button to dismiss IME without blurring TextInput:
    // bottom InputBar reappears while gateInputFocusedRef stays true so tapping TextInput again lifts smoothly
    emitKeyboard('keyboardDidHide')
    state = runHook(SAMPLE_ASK_REQUEST)
    expect(gateInputFocusedRef.current).toBe(true)
    expect(state.hideComposerForGateInput).toBe(false)

    // 3. User taps the still-focused TextInput again -> keyboardDidShow re-hides bottom InputBar
    emitKeyboard('keyboardDidShow')
    state = runHook(SAMPLE_ASK_REQUEST)
    expect(state.hideComposerForGateInput).toBe(true)

    // 4. Question answered -> inlineAskRequest clears -> resets keyboard inset & dismisses IME
    state = runHook(null)
    expect(gateInputFocusedRef.current).toBe(false)
    expect(state.hideComposerForGateInput).toBe(false)
    expect(resetKeyboardInset).toHaveBeenCalledTimes(1)
    expect(mockKeyboard.dismiss).toHaveBeenCalledTimes(1)
  })

  it('wires gateInputFocusedRef into isNativeInputFocused and renders inlineGateNode directly above collapsible InputBar in inputDock', () => {
    const here = dirname(fileURLToPath(import.meta.url))
    const controllerSrc = readFileSync(
      join(here, '../../hooks/useAgentScreenController.ts'),
      'utf8'
    )
    const screenSrc = readFileSync(join(here, '../../AgentScreen.tsx'), 'utf8')
    const chatListSrc = readFileSync(join(here, '../AgentChatList.tsx'), 'utf8')

    expect(controllerSrc).toContain(
      'Boolean(inputBarRef.current?.isFocused?.() || gateInputFocusedRef.current)'
    )
    expect(screenSrc).toContain('onInputFocusChange={handleGateInputFocusChange}')
    expect(screenSrc).toContain('hideComposerForGateInput={hideComposerForGateInput}')
    expect(chatListSrc).toContain('styles.composerHiddenForGateInput')
    expect(chatListSrc.indexOf('{p.inlineGateNode}')).toBeGreaterThan(-1)
    expect(chatListSrc.indexOf('{p.inlineGateNode}')).toBeLessThan(chatListSrc.indexOf('<InputBar'))
  })
})
