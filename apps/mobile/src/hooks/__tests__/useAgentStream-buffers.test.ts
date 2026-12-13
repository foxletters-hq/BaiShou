import { beforeEach, describe, expect, it, vi } from 'vitest'

const { startTransitionMock, batchedUpdatesMock, hookState } = vi.hoisted(() => ({
  startTransitionMock: vi.fn((fn: () => void) => fn()),
  batchedUpdatesMock: vi.fn((fn: () => void) => fn()),
  hookState: {
    refs: new Map<number, { current: unknown }>(),
    refCursor: 0,
    effects: [] as Array<{ fn: () => void | (() => void); deps: unknown[] | undefined }>,
    prevEffects: [] as Array<{ deps: unknown[] | undefined; cleanup?: () => void }>
  }
}))

vi.mock('react', () => ({
  default: {
    memo: <T>(c: T) => c
  },
  memo: <T>(c: T) => c,
  startTransition: (fn: () => void) => startTransitionMock(fn),
  useCallback: <T extends (...args: any[]) => any>(fn: T) => fn,
  useRef: <T>(initial: T) => {
    const idx = hookState.refCursor++
    if (!hookState.refs.has(idx)) {
      hookState.refs.set(idx, { current: initial })
    }
    return hookState.refs.get(idx) as { current: T }
  },
  useEffect: (fn: () => void | (() => void), deps?: unknown[]) => {
    hookState.effects.push({ fn, deps })
  }
}))

vi.mock('react-native', () => ({
  unstable_batchedUpdates: (fn: () => void) => batchedUpdatesMock(fn),
  View: 'View',
  StyleSheet: { create: <T>(s: T) => s }
}))

vi.mock('expo-clipboard', () => ({
  setStringAsync: vi.fn()
}))

vi.mock('../../components/AgentMessageRow', () => ({
  AgentMessageRow: () => null
}))

vi.mock('../../screens/AgentScreen/agent-screen.styles', () => ({
  agentScreenStyles: { bubble: {} }
}))

import type { AgentStreamTimelineItem } from '@baishou/shared'
import { MOBILE_STREAM_COALESCE_MS } from '../stream-delta-coalescer.util'
import {
  createMobileDirectDisplayBuffer,
  useAgentStreamDisplayBuffers
} from '../useAgentStream-buffers'
import { splitAgentChatRows } from '../../screens/AgentScreen/components/AgentPersistedMessages'

function resetHookHarness() {
  for (const prev of hookState.prevEffects) {
    prev.cleanup?.()
  }
  hookState.refs.clear()
  hookState.refCursor = 0
  hookState.effects = []
  hookState.prevEffects = []
}

function RenderDisplayBuffersHook(
  params: Parameters<typeof useAgentStreamDisplayBuffers>[0]
): ReturnType<typeof useAgentStreamDisplayBuffers> {
  hookState.refCursor = 0
  hookState.effects = []
  const result = useAgentStreamDisplayBuffers(params)
  hookState.effects.forEach((effect, index) => {
    const prev = hookState.prevEffects[index]
    const changed =
      !prev ||
      !effect.deps ||
      !prev.deps ||
      effect.deps.length !== prev.deps.length ||
      effect.deps.some((d, i) => !Object.is(d, prev.deps?.[i]))
    if (changed) {
      prev?.cleanup?.()
      const cleanup = effect.fn()
      hookState.prevEffects[index] = {
        deps: effect.deps,
        cleanup: typeof cleanup === 'function' ? cleanup : undefined
      }
    }
  })
  return result
}

describe('createMobileDirectDisplayBuffer', () => {
  it('emits exactly once per non-empty push, avoids duplicate setState on flush, and resets cleanly', () => {
    const updates: string[] = []
    const buf = createMobileDirectDisplayBuffer((text) => updates.push(text))

    buf.push('')
    expect(updates).toEqual([])

    buf.push('Hello')
    buf.flush()
    expect(updates).toEqual(['Hello'])
    expect(buf.getFullText()).toBe('Hello')
    expect(buf.getDisplayText()).toBe('Hello')

    buf.push(' world')
    expect(updates).toEqual(['Hello', 'Hello world'])

    buf.reset()
    buf.reset()
    expect(updates).toEqual(['Hello', 'Hello world', ''])
    expect(buf.getFullText()).toBe('')
  })
})

describe('useAgentStreamDisplayBuffers', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetHookHarness()
  })

  it('commits periodic stream bursts inside startTransition, pauses UI updates while unfocused, and catches up synchronously on refocus or manual flush', () => {
    vi.useFakeTimers()
    try {
      const textCommits: string[] = []
      const reasoningCommits: string[] = []
      const timelineCommits: AgentStreamTimelineItem[][] = []

      const refs = {
        streamingTextDisplayRef: {
          current: createMobileDirectDisplayBuffer((t) => textCommits.push(t))
        },
        streamingReasoningDisplayRef: {
          current: createMobileDirectDisplayBuffer((r) => reasoningCommits.push(r))
        },
        compressionTextDisplayRef: { current: null },
        compressionReasoningDisplayRef: { current: null },
        activeToolRef: { current: null },
        completedToolsCountRef: { current: 0 },
        timelineRef: { current: [] as AgentStreamTimelineItem[] }
      }
      const setTimeline = vi.fn((next: any) => {
        const resolved = typeof next === 'function' ? next(refs.timelineRef.current) : next
        timelineCommits.push(resolved)
      })

      let api = RenderDisplayBuffersHook({
        refs,
        setTimeline,
        isScreenFocused: true
      })

      // Fast-start flush goes through startTransition so urgent bottom Tab taps can interrupt
      api.appendStreamingTextDelta('Opening sentence.')
      expect(startTransitionMock).toHaveBeenCalledTimes(1)
      expect(textCommits).toEqual(['Opening sentence.'])
      expect(timelineCommits).toHaveLength(1)

      // High-rate burst (200 chunks) inside 64ms coalesces to ONE transition commit
      for (let i = 0; i < 200; i += 1) {
        api.appendStreamingTextDelta(`w${i} `)
      }
      expect(textCommits).toHaveLength(1)
      vi.advanceTimersByTime(MOBILE_STREAM_COALESCE_MS)
      expect(startTransitionMock).toHaveBeenCalledTimes(2)
      expect(textCommits).toHaveLength(2)
      expect(timelineCommits).toHaveLength(2)

      // Switch to Diary tab (isScreenFocused -> false): pause UI renders completely
      api = RenderDisplayBuffersHook({
        refs,
        setTimeline,
        isScreenFocused: false
      })
      for (let i = 0; i < 120; i += 1) {
        api.appendStreamingTextDelta(`bg${i} `)
        api.appendStreamingReasoningDelta(`r${i} `)
      }
      vi.advanceTimersByTime(MOBILE_STREAM_COALESCE_MS * 10)
      expect(textCommits).toHaveLength(2)
      expect(reasoningCommits).toHaveLength(0)
      expect(timelineCommits).toHaveLength(2)
      expect(api.hasStreamOutput()).toBe(true)

      // Return to Partner tab (isScreenFocused -> true): synchronous catch-up commit (no transition delay)
      const transitionsBeforeResume = startTransitionMock.mock.calls.length
      api = RenderDisplayBuffersHook({
        refs,
        setTimeline,
        isScreenFocused: true
      })
      expect(startTransitionMock).toHaveBeenCalledTimes(transitionsBeforeResume)
      expect(textCommits).toHaveLength(3)
      expect(textCommits[2]).toContain('bg119 ')
      expect(reasoningCommits).toHaveLength(1)
      expect(reasoningCommits[0]).toContain('r119 ')
      expect(timelineCommits).toHaveLength(3)

      // Switch away again and finish stream in background: manual flush drains synchronously without duplicate setTimeline
      api = RenderDisplayBuffersHook({
        refs,
        setTimeline,
        isScreenFocused: false
      })
      api.appendStreamingTextDelta('Final background tail.')
      vi.advanceTimersByTime(MOBILE_STREAM_COALESCE_MS * 3)
      expect(textCommits).toHaveLength(3)

      api.flushStreamingDisplayBuffers()
      expect(startTransitionMock).toHaveBeenCalledTimes(transitionsBeforeResume)
      expect(textCommits).toHaveLength(4)
      expect(textCommits[3]).toContain('Final background tail.')
      expect(refs.streamingTextDisplayRef.current.getFullText()).toContain('Final background tail.')
      expect(timelineCommits).toHaveLength(4)
    } finally {
      resetHookHarness()
      vi.useRealTimers()
    }
  })
})

describe('splitAgentChatRows', () => {
  it('keeps all historical messages in staticMessageItems during active new-turn streaming and hands off cleanly to trailingAssistantMessage', () => {
    const history = [
      { id: 'u1', role: 'user', content: 'Hi' },
      { id: 'a1', role: 'assistant', content: 'Hello!' },
      { id: 'u2', role: 'user', content: 'Tell me a story' }
    ]

    const streamingSplit = splitAgentChatRows(
      [...history.map((item) => ({ kind: 'message' as const, item })), { kind: 'stream-tail' }],
      'u2'
    )
    expect(streamingSplit.staticMessageItems.map((m) => m.id)).toEqual(['u1', 'a1', 'u2'])
    expect(streamingSplit.trailingAssistantMessage).toBeNull()
    expect(streamingSplit.hasStreamTailRow).toBe(true)

    const persistedAssistant = { id: 'a2', role: 'assistant', content: 'Once upon a time...' }
    const handoffSplit = splitAgentChatRows(
      [...history, persistedAssistant].map((item) => ({ kind: 'message' as const, item })),
      'a2'
    )
    expect(handoffSplit.staticMessageItems.map((m) => m.id)).toEqual(['u1', 'a1', 'u2'])
    expect(handoffSplit.trailingAssistantMessage?.id).toBe('a2')
    expect(handoffSplit.hasStreamTailRow).toBe(false)
  })
})
