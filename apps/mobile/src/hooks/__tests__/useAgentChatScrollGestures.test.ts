import { describe, expect, it, vi } from 'vitest'

vi.mock('react', () => ({
  useCallback: <T extends (...args: unknown[]) => unknown>(fn: T) => fn
}))

import { useAgentChatScrollGestures } from '../useAgentChatScrollGestures'

function createScrollEvent(offsetY: number, contentHeight: number, viewportHeight: number) {
  return {
    nativeEvent: {
      contentOffset: { x: 0, y: offsetY },
      contentSize: { width: 390, height: contentHeight },
      layoutMeasurement: { width: 390, height: viewportHeight }
    }
  } as any
}

function useGesturesHarness() {
  const refs = {
    userLockedAwayRef: { current: false },
    wasLockedAwayBeforeDragRef: { current: false },
    dragStartOffsetRef: { current: null as number | null },
    lastScrollOffsetRef: { current: 420 },
    lastScrollMetricsRef: { current: null as any },
    lastIntrinsicContentHeightRef: { current: 0 },
    initialBottomPinUntilRef: { current: Date.now() + 2000 },
    isUserDraggingRef: { current: false },
    isMomentumScrollingRef: { current: false },
    isSmoothScrollingRef: { current: false },
    cancelPendingProgrammaticScroll: vi.fn(),
    exitFollowing: vi.fn(),
    settleFollowModeAfterGesture: vi.fn(),
    syncShowScrollButton: vi.fn()
  }
  const handlers = useAgentChatScrollGestures(refs)
  return { refs, handlers }
}

describe('useAgentChatScrollGestures', () => {
  it('captures drag state, clears initial bottom pin, and exits following on drag begin', () => {
    const { refs, handlers } = useGesturesHarness()
    refs.userLockedAwayRef.current = true
    refs.lastScrollOffsetRef.current = 310

    handlers.handleScrollBeginDrag()

    expect(refs.wasLockedAwayBeforeDragRef.current).toBe(true)
    expect(refs.dragStartOffsetRef.current).toBe(310)
    expect(refs.initialBottomPinUntilRef.current).toBe(0)
    expect(refs.isUserDraggingRef.current).toBe(true)
    expect(refs.cancelPendingProgrammaticScroll).toHaveBeenCalledTimes(1)
    expect(refs.exitFollowing).toHaveBeenCalledTimes(1)
    expect(refs.syncShowScrollButton).toHaveBeenCalledTimes(1)
  })

  it('settles follow mode on drag/momentum end unless smooth programmatic scrolling is active', () => {
    const { refs, handlers } = useGesturesHarness()
    refs.isUserDraggingRef.current = true
    refs.dragStartOffsetRef.current = 300

    // 平滑编程滚动期间不提前触发 settle
    refs.isSmoothScrollingRef.current = true
    handlers.handleScrollEndDrag(createScrollEvent(500, 1200, 600))
    expect(refs.isUserDraggingRef.current).toBe(false)
    expect(refs.lastScrollOffsetRef.current).toBe(500)
    expect(refs.settleFollowModeAfterGesture).not.toHaveBeenCalled()

    // 非平滑滚动时正常 settle，且 momentum end 清理 dragStartOffsetRef
    refs.isSmoothScrollingRef.current = false
    refs.isMomentumScrollingRef.current = true
    handlers.handleMomentumScrollEnd(createScrollEvent(590, 1200, 600))
    expect(refs.isMomentumScrollingRef.current).toBe(false)
    expect(refs.dragStartOffsetRef.current).toBeNull()
    expect(refs.settleFollowModeAfterGesture).toHaveBeenCalledTimes(1)
    expect(refs.syncShowScrollButton).toHaveBeenCalledTimes(1)
  })

  it('exits following on momentum begin only when away from intrinsic content bottom and ignores during smooth scroll', () => {
    const { refs, handlers } = useGesturesHarness()

    // 1) 平滑编程滚动中忽略 momentum begin
    refs.isSmoothScrollingRef.current = true
    refs.lastScrollMetricsRef.current = createScrollEvent(100, 1500, 600).nativeEvent
    handlers.handleMomentumScrollBegin()
    expect(refs.isMomentumScrollingRef.current).toBe(false)
    expect(refs.exitFollowing).not.toHaveBeenCalled()

    // 2) 远离底部时 momentum begin 必须退出跟随
    refs.isSmoothScrollingRef.current = false
    refs.lastIntrinsicContentHeightRef.current = 1500
    handlers.handleMomentumScrollBegin()
    expect(refs.isMomentumScrollingRef.current).toBe(true)
    expect(refs.cancelPendingProgrammaticScroll).toHaveBeenCalledTimes(1)
    expect(refs.exitFollowing).toHaveBeenCalledTimes(1)

    // 3) 贴近真实内容底部时保留跟随，仅取消挂起编程滚动
    refs.exitFollowing.mockClear()
    refs.cancelPendingProgrammaticScroll.mockClear()
    refs.lastScrollMetricsRef.current = createScrollEvent(895, 1500, 600).nativeEvent
    handlers.handleMomentumScrollBegin()
    expect(refs.cancelPendingProgrammaticScroll).toHaveBeenCalledTimes(1)
    expect(refs.exitFollowing).not.toHaveBeenCalled()
  })

  it('syncs dragStartOffsetRef and lastScrollMetricsRef from native event when JS offset lags behind UI-thread smooth follow', () => {
    const { refs, handlers } = useGesturesHarness()
    refs.lastScrollOffsetRef.current = 420

    handlers.handleScrollBeginDrag(createScrollEvent(560, 1200, 600))

    expect(refs.lastScrollOffsetRef.current).toBe(560)
    expect(refs.dragStartOffsetRef.current).toBe(560)
    expect(refs.lastScrollMetricsRef.current?.contentOffset.y).toBe(560)
    expect(refs.exitFollowing).toHaveBeenCalledTimes(1)
  })
})
