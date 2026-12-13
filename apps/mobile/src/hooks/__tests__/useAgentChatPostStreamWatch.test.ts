import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const hookSlots: unknown[] = []
let slotCursor = 0
const effectEntries: Array<{
  deps: unknown[] | undefined
  cleanup?: (() => void) | void
}> = []
let pendingEffects: Array<{ idx: number; fn: () => void | (() => void) }> = []

function beginRender() {
  slotCursor = 0
  pendingEffects = []
}

function flushEffects() {
  const queue = pendingEffects.splice(0)
  for (const item of queue) {
    const entry = effectEntries[item.idx]
    if (typeof entry?.cleanup === 'function') {
      entry.cleanup()
    }
    const cleanup = item.fn()
    if (entry) {
      entry.cleanup = cleanup
    }
  }
}

vi.mock('react', () => ({
  useRef: (initial: unknown) => {
    const idx = slotCursor++
    if (!(idx in hookSlots)) {
      hookSlots[idx] = { current: initial }
    }
    return hookSlots[idx]
  },
  useState: (initial: unknown) => {
    const idx = slotCursor++
    if (!(idx in hookSlots)) {
      hookSlots[idx] = typeof initial === 'function' ? (initial as () => unknown)() : initial
    }
    const setState = (next: unknown) => {
      hookSlots[idx] =
        typeof next === 'function' ? (next as (prev: unknown) => unknown)(hookSlots[idx]) : next
    }
    return [hookSlots[idx], setState]
  },
  useCallback: <T extends (...args: unknown[]) => unknown>(fn: T) => fn,
  useEffect: (fn: () => void | (() => void), deps?: unknown[]) => {
    const idx = slotCursor++
    const prev = effectEntries[idx]
    const changed =
      !prev ||
      !deps ||
      !prev.deps ||
      deps.length !== prev.deps.length ||
      deps.some((d, i) => !Object.is(d, prev.deps![i]))
    if (changed) {
      effectEntries[idx] = { deps, cleanup: prev?.cleanup }
      pendingEffects.push({ idx, fn })
    }
  }
}))

vi.mock('@baishou/ui/native', () => ({
  isAnyAgentMarkdownRevealing: vi.fn(() => false)
}))

vi.mock('../../utils/agent-scroll-diagnostics', () => ({
  logAgentScrollEvent: vi.fn(),
  setAgentScrollDebugContext: vi.fn()
}))

import { useAgentChatPostStreamWatch } from '../useAgentChatPostStreamWatch'
import { useAgentChatScrollAnchor } from '../useAgentChatScrollAnchor'

function resetHookState() {
  for (const entry of effectEntries) {
    if (typeof entry?.cleanup === 'function') entry.cleanup()
  }
  effectEntries.length = 0
  hookSlots.length = 0
  pendingEffects = []
  slotCursor = 0
}

describe('useAgentChatPostStreamWatch & useAgentChatScrollAnchor post-stream guards', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-08T00:00:00.000Z'))
    resetHookState()
  })

  afterEach(() => {
    resetHookState()
    vi.useRealTimers()
  })

  it('detects stream_end and locks away even when streamingActiveRef is synced during render', () => {
    const streamingActiveRef = { current: true }
    const postStreamWatchUntilRef = { current: 0 }
    const postStreamWatchTimerRef = { current: null as ReturnType<typeof setTimeout> | null }
    const userLockedAwayRef = { current: false }
    const followModeRef = { current: 'following' as const }
    const lastContentHeightRef = { current: 2400 }
    const smoothSettleTimerRef = { current: null as ReturnType<typeof setTimeout> | null }
    const contentFollowRafRef = { current: null as number | null }
    const streamingFollowRafRef = { current: null as number | null }
    const cancelPendingProgrammaticScroll = vi.fn()
    const holdContentHeightWhileAway = vi.fn()
    const releaseContentHandoff = vi.fn()
    const setFollowModeState = vi.fn()
    const snapshotScroll = vi.fn(() => ({
      offsetY: 800,
      contentH: 2400,
      viewportH: 700,
      maxOffset: 1700,
      nearBottom: false,
      lockedAway: false,
      followMode: 'following' as const,
      anchorMinH: 0,
      peakContentH: 2400
    }))

    const RenderWatch = (isStreaming: boolean, sessionId = 'sess-1') => {
      // Mimic useAgentChatScroll.ts render-phase sync
      streamingActiveRef.current = isStreaming
      beginRender()
      useAgentChatPostStreamWatch({
        sessionId,
        isStreaming,
        isStreamBridgeActive: false,
        streamingActiveRef,
        postStreamWatchUntilRef,
        postStreamWatchTimerRef,
        isCurrentlyNearBottom: () => false,
        userLockedAwayRef,
        followModeRef,
        snapshotScroll,
        cancelPendingProgrammaticScroll,
        holdContentHeightWhileAway,
        releaseContentHandoff,
        lastContentHeightRef,
        smoothSettleTimerRef,
        contentFollowRafRef,
        streamingFollowRafRef,
        setFollowModeState
      })
      flushEffects()
    }

    RenderWatch(true)
    expect(postStreamWatchUntilRef.current).toBe(0)

    // Transition true -> false in the same session MUST trigger stream_end guard
    RenderWatch(false)
    expect(postStreamWatchUntilRef.current).toBeGreaterThan(Date.now())
    expect(cancelPendingProgrammaticScroll).toHaveBeenCalledTimes(1)
    expect(userLockedAwayRef.current).toBe(true)
    expect(setFollowModeState).toHaveBeenCalledWith('idle')
    expect(holdContentHeightWhileAway).toHaveBeenCalledTimes(1)
  })

  it('does not emit spurious stream_end lock when switching from a streaming session to an idle session', () => {
    const streamingActiveRef = { current: true }
    const postStreamWatchUntilRef = { current: 0 }
    const postStreamWatchTimerRef = { current: null as ReturnType<typeof setTimeout> | null }
    const userLockedAwayRef = { current: false }
    const followModeRef = { current: 'following' as const }
    const cancelPendingProgrammaticScroll = vi.fn()
    const holdContentHeightWhileAway = vi.fn()
    const setFollowModeState = vi.fn()

    const RenderWatch = (sessionId: string, isStreaming: boolean) => {
      streamingActiveRef.current = isStreaming
      beginRender()
      useAgentChatPostStreamWatch({
        sessionId,
        isStreaming,
        isStreamBridgeActive: false,
        streamingActiveRef,
        postStreamWatchUntilRef,
        postStreamWatchTimerRef,
        isCurrentlyNearBottom: () => false,
        userLockedAwayRef,
        followModeRef,
        snapshotScroll: () => ({
          offsetY: 0,
          contentH: 0,
          viewportH: 700,
          maxOffset: 0,
          nearBottom: true,
          lockedAway: false,
          followMode: 'following',
          anchorMinH: 0,
          peakContentH: 0
        }),
        cancelPendingProgrammaticScroll,
        holdContentHeightWhileAway,
        releaseContentHandoff: vi.fn(),
        lastContentHeightRef: { current: 0 },
        smoothSettleTimerRef: { current: null },
        contentFollowRafRef: { current: null },
        streamingFollowRafRef: { current: null },
        setFollowModeState
      })
      flushEffects()
    }

    RenderWatch('sess-a', true)
    RenderWatch('sess-b', false)

    expect(postStreamWatchUntilRef.current).toBe(0)
    expect(cancelPendingProgrammaticScroll).not.toHaveBeenCalled()
    expect(holdContentHeightWhileAway).not.toHaveBeenCalled()
    expect(setFollowModeState).not.toHaveBeenCalled()
  })

  it('preserves viewport anchor during mid-stream thinking collapse instead of dropping minHeight', () => {
    const contentAnchorMinHeightRef = { current: undefined as number | undefined }
    const streamingActiveRef = { current: true }
    let postStreamWatchActive = false

    const RenderAnchor = () => {
      beginRender()
      return useAgentChatScrollAnchor({
        sessionId: 'sess-1',
        userLockedAwayRef: { current: true },
        followModeRef: { current: 'idle' },
        isUserDraggingRef: { current: false },
        dragStartOffsetRef: { current: null },
        wasLockedAwayBeforeDragRef: { current: true },
        lastScrollMetricsRef: { current: null },
        lastScrollOffsetRef: { current: 1200 },
        lastContentHeightRef: { current: 2800 },
        lastIntrinsicContentHeightRef: { current: 2800 },
        peakContentHeightRef: { current: 2800 },
        contentAnchorMinHeightRef,
        streamingActiveRef,
        suppressInterruptRef: { current: 0 },
        contentResizeLogThrottleRef: { current: 0 },
        streamingFollowRafRef: { current: null },
        scrollViewRefHolder: { current: { current: null } },
        viewportHeightRef: { current: 800 },
        isStreaming: streamingActiveRef.current,
        isStreamBridgeActive: false,
        inPostStreamWatch: () => postStreamWatchActive,
        isInInitialBottomPin: () => false,
        snapshotScroll: () => ({
          offsetY: 1200,
          contentH: 2800,
          viewportH: 800,
          maxOffset: 2000,
          nearBottom: false,
          lockedAway: true,
          followMode: 'idle',
          anchorMinH: contentAnchorMinHeightRef.current ?? 0,
          peakContentH: 2800
        }),
        jumpToBottomInstantRef: { current: vi.fn() },
        enterFollowingRef: { current: vi.fn() },
        setFollowModeStateRef: { current: vi.fn() },
        syncShowScrollButtonRef: { current: vi.fn() }
      })
    }

    // Hold anchor at 2800 while scrolled at offsetY=1200, viewportH=800 (preserveFloor=2000)
    let api = RenderAnchor()
    api.holdContentHeightWhileAway()
    api = RenderAnchor()
    expect(api.contentAnchorMinHeight).toBe(2800)

    // Thinking collapses mid-stream (contentHeight 2800 -> 1600): MUST clamp anchor to 2000, NOT drop to undefined
    api.reconcileAnchorAfterContentShrink({ current: null }, 1600, 2800)
    api = RenderAnchor()
    expect(api.contentAnchorMinHeight).toBe(2000)

    // After stream ends AND postStreamWatch ends, reconcile can safely drop anchor
    streamingActiveRef.current = false
    postStreamWatchActive = false
    api = RenderAnchor()
    api.reconcileAnchorAfterContentShrink({ current: null }, 1500, 1600)
    api = RenderAnchor()
    expect(api.contentAnchorMinHeight).toBeUndefined()
  })

  it('keeps following and does not cancel smooth follow at stream_end while spring is still catching up', () => {
    const streamingActiveRef = { current: true }
    const postStreamWatchUntilRef = { current: 0 }
    const postStreamWatchTimerRef = { current: null as ReturnType<typeof setTimeout> | null }
    const userLockedAwayRef = { current: false }
    const followModeRef = { current: 'following' as const }
    const cancelPendingProgrammaticScroll = vi.fn()
    const holdContentHeightWhileAway = vi.fn()
    const clearContentAnchor = vi.fn()
    const setFollowModeState = vi.fn()
    const releaseContentHandoff = vi.fn()
    const lastContentHeightRef = { current: 3450 }
    const lastIntrinsicContentHeightRef = { current: 3450 }
    const smoothSettleTimerRef = { current: null as ReturnType<typeof setTimeout> | null }
    const contentFollowRafRef = { current: null as number | null }
    const streamingFollowRafRef = { current: null as number | null }

    const RenderWatch = (isStreaming: boolean) => {
      streamingActiveRef.current = isStreaming
      beginRender()
      useAgentChatPostStreamWatch({
        sessionId: 'sess-smooth',
        isStreaming,
        isStreamBridgeActive: false,
        streamingActiveRef,
        postStreamWatchUntilRef,
        postStreamWatchTimerRef,
        isCurrentlyNearBottom: () => false,
        isSmoothFollowActive: () => true,
        userLockedAwayRef,
        followModeRef,
        snapshotScroll: () => ({
          offsetY: 2700,
          contentH: 3450,
          viewportH: 650,
          maxOffset: 2800,
          nearBottom: false,
          lockedAway: false,
          followMode: 'following',
          anchorMinH: 0,
          peakContentH: 3450
        }),
        cancelPendingProgrammaticScroll,
        holdContentHeightWhileAway,
        clearContentAnchor,
        releaseContentHandoff,
        lastContentHeightRef,
        lastIntrinsicContentHeightRef,
        smoothSettleTimerRef,
        contentFollowRafRef,
        streamingFollowRafRef,
        setFollowModeState
      })
      flushEffects()
    }

    RenderWatch(true)
    RenderWatch(false)

    expect(cancelPendingProgrammaticScroll).not.toHaveBeenCalled()
    expect(userLockedAwayRef.current).toBe(false)
    expect(setFollowModeState).not.toHaveBeenCalledWith('idle')
    expect(holdContentHeightWhileAway).not.toHaveBeenCalled()

    // Once postStreamWatch timer expires, any lingering anchor is always cleaned up
    vi.advanceTimersByTime(2600)
    expect(clearContentAnchor).toHaveBeenCalledWith('post_stream_watch_timeout', 3450)
  })

  it('drops anchor instead of stranding last bubble at viewport top after stream ends or massive shrink', () => {
    const contentAnchorMinHeightRef = { current: undefined as number | undefined }
    const streamingActiveRef = { current: true }
    let postStreamWatchActive = true
    const lastIntrinsicContentHeightRef = { current: 3450 }
    const lastContentHeightRef = { current: 3450 }
    const lastScrollOffsetRef = { current: 2800 }

    const RenderAnchor = () => {
      beginRender()
      return useAgentChatScrollAnchor({
        sessionId: 'sess-void',
        userLockedAwayRef: { current: true },
        followModeRef: { current: 'idle' },
        isUserDraggingRef: { current: false },
        dragStartOffsetRef: { current: null },
        wasLockedAwayBeforeDragRef: { current: true },
        lastScrollMetricsRef: { current: null },
        lastScrollOffsetRef,
        lastContentHeightRef,
        lastIntrinsicContentHeightRef,
        peakContentHeightRef: { current: 3450 },
        contentAnchorMinHeightRef,
        streamingActiveRef,
        suppressInterruptRef: { current: 0 },
        contentResizeLogThrottleRef: { current: 0 },
        streamingFollowRafRef: { current: null },
        scrollViewRefHolder: { current: { current: null } },
        viewportHeightRef: { current: 650 },
        isStreaming: streamingActiveRef.current,
        isStreamBridgeActive: false,
        inPostStreamWatch: () => postStreamWatchActive,
        isInInitialBottomPin: () => false,
        snapshotScroll: () => ({
          offsetY: lastScrollOffsetRef.current,
          contentH: lastIntrinsicContentHeightRef.current,
          viewportH: 650,
          maxOffset: Math.max(0, lastIntrinsicContentHeightRef.current - 650),
          nearBottom: true,
          lockedAway: true,
          followMode: 'idle',
          anchorMinH: contentAnchorMinHeightRef.current ?? 0,
          peakContentH: 3450
        }),
        jumpToBottomInstantRef: { current: vi.fn() },
        enterFollowingRef: { current: vi.fn() },
        setFollowModeStateRef: { current: vi.fn() },
        syncShowScrollButtonRef: { current: vi.fn() }
      })
    }

    // 1) Hold anchor at 3450 while user is near the bottom (offsetY=2800, viewportH=650)
    let api = RenderAnchor()
    api.holdContentHeightWhileAway()
    api = RenderAnchor()
    expect(api.contentAnchorMinHeight).toBe(3450)

    // 2) Content shrinks to 2850 leaving only 50px visible at top of viewport -> MUST drop anchor even mid-stream
    lastIntrinsicContentHeightRef.current = 2850
    api.reconcileAnchorAfterContentShrink({ current: null }, 2850, 3450)
    api = RenderAnchor()
    expect(api.contentAnchorMinHeight).toBeUndefined()

    // 3) After streaming ends (even during postStreamWatch), holdContentHeightWhileAway MUST NOT inflate above realH
    streamingActiveRef.current = false
    postStreamWatchActive = true
    lastIntrinsicContentHeightRef.current = 2850
    lastContentHeightRef.current = 3450 // stale taller content height
    lastScrollOffsetRef.current = 2800 // offset past real bottom
    api = RenderAnchor()
    api.holdContentHeightWhileAway()
    api = RenderAnchor()
    expect(api.contentAnchorMinHeight).toBe(2850)
  })
})
