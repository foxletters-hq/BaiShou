import { useCallback, type MutableRefObject } from 'react'
import type { NativeScrollEvent, NativeSyntheticEvent } from 'react-native'
import { resolveMomentumScrollBegin } from './agent-chat-scroll.decisions'
import { isNearContentBottom } from './agent-chat-scroll.helpers'

export interface UseAgentChatScrollGesturesParams {
  userLockedAwayRef: MutableRefObject<boolean>
  wasLockedAwayBeforeDragRef: MutableRefObject<boolean>
  dragStartOffsetRef: MutableRefObject<number | null>
  lastScrollOffsetRef: MutableRefObject<number>
  lastScrollMetricsRef: MutableRefObject<NativeScrollEvent | null>
  lastIntrinsicContentHeightRef: MutableRefObject<number>
  initialBottomPinUntilRef: MutableRefObject<number>
  isUserDraggingRef: MutableRefObject<boolean>
  isMomentumScrollingRef: MutableRefObject<boolean>
  isSmoothScrollingRef: MutableRefObject<boolean>
  cancelPendingProgrammaticScroll: () => void
  exitFollowing: () => void
  settleFollowModeAfterGesture: (metrics: NativeScrollEvent) => void
  syncShowScrollButton: () => void
}

export function useAgentChatScrollGestures({
  userLockedAwayRef,
  wasLockedAwayBeforeDragRef,
  dragStartOffsetRef,
  lastScrollOffsetRef,
  lastScrollMetricsRef,
  lastIntrinsicContentHeightRef,
  initialBottomPinUntilRef,
  isUserDraggingRef,
  isMomentumScrollingRef,
  isSmoothScrollingRef,
  cancelPendingProgrammaticScroll,
  exitFollowing,
  settleFollowModeAfterGesture,
  syncShowScrollButton
}: UseAgentChatScrollGesturesParams) {
  const handleScrollBeginDrag = useCallback(
    (event?: NativeSyntheticEvent<NativeScrollEvent>) => {
      const nativeEvent = event?.nativeEvent
      if (nativeEvent?.contentOffset) {
        lastScrollMetricsRef.current = nativeEvent
        lastScrollOffsetRef.current = nativeEvent.contentOffset.y
      }
      wasLockedAwayBeforeDragRef.current = userLockedAwayRef.current
      dragStartOffsetRef.current = lastScrollOffsetRef.current
      initialBottomPinUntilRef.current = 0
      isUserDraggingRef.current = true
      cancelPendingProgrammaticScroll()
      exitFollowing()
      syncShowScrollButton()
    },
    [
      cancelPendingProgrammaticScroll,
      dragStartOffsetRef,
      exitFollowing,
      initialBottomPinUntilRef,
      isUserDraggingRef,
      lastScrollMetricsRef,
      lastScrollOffsetRef,
      syncShowScrollButton,
      userLockedAwayRef,
      wasLockedAwayBeforeDragRef
    ]
  )

  const handleScrollEndDrag = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      lastScrollMetricsRef.current = event.nativeEvent
      lastScrollOffsetRef.current = event.nativeEvent.contentOffset.y
      isUserDraggingRef.current = false

      if (isSmoothScrollingRef.current) return
      settleFollowModeAfterGesture(event.nativeEvent)
      syncShowScrollButton()
    },
    [
      isSmoothScrollingRef,
      isUserDraggingRef,
      lastScrollMetricsRef,
      lastScrollOffsetRef,
      settleFollowModeAfterGesture,
      syncShowScrollButton
    ]
  )

  const handleMomentumScrollBegin = useCallback(() => {
    const metrics = lastScrollMetricsRef.current
    const intrinsicH = lastIntrinsicContentHeightRef.current
    const realH = metrics
      ? intrinsicH > 0
        ? Math.min(intrinsicH, metrics.contentSize.height)
        : metrics.contentSize.height
      : 0
    const action = resolveMomentumScrollBegin({
      isSmoothScrolling: isSmoothScrollingRef.current,
      hasMetrics: Boolean(metrics),
      nearContentBottom: metrics
        ? isNearContentBottom(metrics.contentOffset.y, realH, metrics.layoutMeasurement.height)
        : false
    })
    if (action === 'ignore') return

    isMomentumScrollingRef.current = true
    cancelPendingProgrammaticScroll()
    if (action === 'exit_following') exitFollowing()
    syncShowScrollButton()
  }, [
    cancelPendingProgrammaticScroll,
    exitFollowing,
    isMomentumScrollingRef,
    isSmoothScrollingRef,
    lastIntrinsicContentHeightRef,
    lastScrollMetricsRef,
    syncShowScrollButton
  ])

  const handleMomentumScrollEnd = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      lastScrollMetricsRef.current = event.nativeEvent
      lastScrollOffsetRef.current = event.nativeEvent.contentOffset.y
      isMomentumScrollingRef.current = false

      if (isSmoothScrollingRef.current) return
      settleFollowModeAfterGesture(event.nativeEvent)
      dragStartOffsetRef.current = null
      syncShowScrollButton()
    },
    [
      dragStartOffsetRef,
      isMomentumScrollingRef,
      isSmoothScrollingRef,
      lastScrollMetricsRef,
      lastScrollOffsetRef,
      settleFollowModeAfterGesture,
      syncShowScrollButton
    ]
  )

  return {
    handleScrollBeginDrag,
    handleScrollEndDrag,
    handleMomentumScrollBegin,
    handleMomentumScrollEnd
  }
}
