import { useState, useRef, useCallback, type RefObject } from 'react'
import type { NativeScrollEvent, NativeSyntheticEvent, ScrollView } from 'react-native'
import {
  logAgentScrollEvent,
  setAgentScrollDebugContext,
  type AgentScrollSnapshot
} from '../utils/agent-scroll-diagnostics'
import { shouldShowScrollToBottomButton } from './agent-chat-scroll.decisions'
import {
  isNearBottom,
  isNearContentBottom,
  handleAgentChatListScroll,
  type ScrollFollowMode,
  type UseAgentChatScrollParams
} from './agent-chat-scroll.helpers'
import { useAgentChatScrollAnchor } from './useAgentChatScrollAnchor'
import { useAgentChatPostStreamWatch } from './useAgentChatPostStreamWatch'
import { useAgentSmoothScrollFollow } from './useAgentSmoothScrollFollow'
import {
  INITIAL_BOTTOM_PIN_MS,
  useAgentChatScrollSessionEffects
} from './useAgentChatScrollSessionEffects'
import { useAgentChatScrollGestures } from './useAgentChatScrollGestures'

export type { ScrollFollowMode, UseAgentChatScrollParams }

/**
 * 聊天列表滚动跟随（对齐 desktop useChatScroll 状态机）
 *
 * 用户一旦离开底部（userLockedAway），在点击「回到底部」/发送贴底/切会话/
 * 手势停在底部前绝不自动贴底。离开期间用 minHeight 托住内容，避免输出结束
 * 时流式尾部回落把 offset 钳回最底部。
 */
export function useAgentChatScroll({
  sessionId,
  messages,
  isStreaming,
  isStreamBridgeActive,
  activeTool,
  viewportHeight = 0,
  animatedScrollRef
}: UseAgentChatScrollParams) {
  const followModeRef = useRef<ScrollFollowMode>('following')
  const [followMode, setFollowMode] = useState<ScrollFollowMode>('following')
  const [showScrollButton, setShowScrollButton] = useState(false)
  const prevSessionIdRef = useRef<string | null>(null)
  const pendingInstantBottomRef = useRef(true)
  /** 切会话瞬间的旧消息引用：在 store 真正替换为新会话消息前不得提前消费待贴底标记 */
  const staleSessionMessagesRef = useRef<UseAgentChatScrollParams['messages'] | null>(null)
  /** 切会话或从空加载后的首屏布局贴底窗，用户一旦触摸拖动立即中止 */
  const initialBottomPinUntilRef = useRef(Date.now() + INITIAL_BOTTOM_PIN_MS)
  const prevMessagesLengthRef = useRef(0)
  const suppressInterruptRef = useRef(0)
  const isSmoothScrollingRef = useRef(false)
  const isUserDraggingRef = useRef(false)
  const isMomentumScrollingRef = useRef(false)
  const dragStartOffsetRef = useRef<number | null>(null)
  const wasLockedAwayBeforeDragRef = useRef(false)
  /** 用户主动离开底部后的硬锁，仅显式贴底操作可解除 */
  const userLockedAwayRef = useRef(false)
  const lastScrollOffsetRef = useRef(0)
  const lastScrollMetricsRef = useRef<NativeScrollEvent | null>(null)
  const contentFollowRafRef = useRef<number | null>(null)
  const smoothSettleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const scrollGenerationRef = useRef(0)
  const prevNewestIdRef = useRef<string | null>(null)
  const scrollViewRefHolder = useRef<RefObject<ScrollView | null> | null>(null)
  const contentResizeLogThrottleRef = useRef(0)
  const peakContentHeightRef = useRef(0)
  const lastContentHeightRef = useRef(0)
  const streamingFollowRafRef = useRef<number | null>(null)
  /** 输出结束后短窗：强化诊断，标出拽底嫌疑 */
  const postStreamWatchUntilRef = useRef(0)
  const postStreamWatchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastProgrammaticScrollAtRef = useRef(0)
  const lastProgrammaticReasonRef = useRef<string | null>(null)
  /** 子内容真实高度（不含 minHeight 托底）；折叠思考后靠它收回空白 */
  const lastIntrinsicContentHeightRef = useRef(0)
  const contentAnchorMinHeightRef = useRef<number | undefined>(undefined)
  const viewportHeightRef = useRef(viewportHeight)
  viewportHeightRef.current = viewportHeight

  const streamingActiveRef = useRef(isStreaming || isStreamBridgeActive)
  streamingActiveRef.current = isStreaming || isStreamBridgeActive

  const isInInitialBottomPin = useCallback(() => Date.now() < initialBottomPinUntilRef.current, [])

  /** 综合实时内容高度（含流式未触发 onScroll 时的增高）判断是否真正贴底 */
  const isCurrentlyNearBottom = useCallback((): boolean => {
    const metrics = lastScrollMetricsRef.current
    const viewportH = metrics?.layoutMeasurement.height || viewportHeightRef.current || 0
    const intrinsicH = lastIntrinsicContentHeightRef.current
    // 优先使用内层容器真实高度，避免内容变矮后被过期 onScroll metrics.contentSize.height 虚高误判离底
    const liveH =
      intrinsicH > 0
        ? intrinsicH
        : lastContentHeightRef.current > 0
          ? lastContentHeightRef.current
          : (metrics?.contentSize.height ?? 0)
    if (viewportH <= 0 || liveH <= 0) {
      return metrics ? isNearBottom(metrics) : true
    }
    return isNearContentBottom(lastScrollOffsetRef.current, liveH, viewportH)
  }, [])

  const snapshotScroll = useCallback((): AgentScrollSnapshot => {
    const metrics = lastScrollMetricsRef.current
    const contentH = Math.max(
      lastIntrinsicContentHeightRef.current,
      lastContentHeightRef.current,
      metrics?.contentSize.height ?? 0
    )
    const viewportH = metrics?.layoutMeasurement.height || viewportHeightRef.current || 0
    const offsetY = lastScrollOffsetRef.current
    const maxOffset = Math.max(0, contentH - viewportH)
    const anchor = contentAnchorMinHeightRef.current
    return {
      offsetY: Math.round(offsetY),
      contentH: Math.round(contentH),
      viewportH: Math.round(viewportH),
      maxOffset: Math.round(maxOffset),
      nearBottom:
        viewportH > 0 && contentH > 0
          ? isNearContentBottom(offsetY, contentH, viewportH)
          : undefined,
      lockedAway: userLockedAwayRef.current,
      followMode: followModeRef.current,
      anchorMinH: anchor != null ? Math.round(anchor) : 0,
      peakContentH: Math.round(peakContentHeightRef.current)
    }
  }, [])

  const inPostStreamWatch = useCallback(() => Date.now() < postStreamWatchUntilRef.current, [])

  const syncShowScrollButton = useCallback(() => {
    const next = shouldShowScrollToBottomButton({
      followMode: followModeRef.current,
      nearBottom: isCurrentlyNearBottom()
    })
    setShowScrollButton((prev) => (prev === next ? prev : next))
  }, [isCurrentlyNearBottom])

  const setFollowModeState = useCallback(
    (mode: ScrollFollowMode) => {
      if (followModeRef.current === mode) return
      followModeRef.current = mode
      setFollowMode(mode)
      syncShowScrollButton()
      setAgentScrollDebugContext({ followMode: mode })
    },
    [syncShowScrollButton]
  )

  const jumpToBottomInstantRef = useRef<
    (scrollViewRef: RefObject<ScrollView | null>, reason?: string) => void
  >(() => {})
  const enterFollowingRef = useRef<() => void>(() => {})
  const setFollowModeStateRef = useRef<(mode: ScrollFollowMode) => void>(setFollowModeState)
  setFollowModeStateRef.current = setFollowModeState
  const syncShowScrollButtonRef = useRef<() => void>(syncShowScrollButton)
  syncShowScrollButtonRef.current = syncShowScrollButton

  const { updateSmoothFollowTarget, stopSmoothFollow, isSmoothFollowActive } =
    useAgentSmoothScrollFollow({
      animatedScrollRef,
      lastScrollOffsetRef,
      lastProgrammaticScrollAtRef,
      suppressInterruptRef
    })

  const {
    contentAnchorMinHeight,
    holdContentHeightWhileAway,
    clearContentAnchor,
    releaseContentHandoff,
    beginContentHandoff,
    finalizeContentHandoff,
    handleContentSizeChange,
    handleIntrinsicContentHeightChange,
    startSmoothFollowLoop,
    settleFollowModeAfterGesture
  } = useAgentChatScrollAnchor({
    sessionId,
    userLockedAwayRef,
    followModeRef,
    isUserDraggingRef,
    dragStartOffsetRef,
    wasLockedAwayBeforeDragRef,
    lastScrollMetricsRef,
    lastScrollOffsetRef,
    lastContentHeightRef,
    lastIntrinsicContentHeightRef,
    peakContentHeightRef,
    contentAnchorMinHeightRef,
    streamingActiveRef,
    suppressInterruptRef,
    contentResizeLogThrottleRef,
    streamingFollowRafRef,
    scrollViewRefHolder,
    viewportHeightRef,
    isStreaming,
    isStreamBridgeActive,
    inPostStreamWatch,
    isInInitialBottomPin,
    snapshotScroll,
    jumpToBottomInstantRef,
    enterFollowingRef,
    setFollowModeStateRef,
    syncShowScrollButtonRef,
    updateSmoothFollowTarget
  })

  const enterFollowing = useCallback(() => {
    userLockedAwayRef.current = false
    setFollowModeState('following')
  }, [setFollowModeState])

  const cancelPendingProgrammaticScroll = useCallback(() => {
    scrollGenerationRef.current += 1
    isSmoothScrollingRef.current = false
    stopSmoothFollow(true)

    if (smoothSettleTimerRef.current) {
      clearTimeout(smoothSettleTimerRef.current)
      smoothSettleTimerRef.current = null
    }
    if (contentFollowRafRef.current != null) cancelAnimationFrame(contentFollowRafRef.current)
    contentFollowRafRef.current = null
    if (streamingFollowRafRef.current != null) cancelAnimationFrame(streamingFollowRafRef.current)
    streamingFollowRafRef.current = null
  }, [stopSmoothFollow])

  const exitFollowing = useCallback(() => {
    initialBottomPinUntilRef.current = 0
    userLockedAwayRef.current = true
    cancelPendingProgrammaticScroll()
    if (followModeRef.current !== 'idle') {
      setFollowModeState('idle')
    }
    // 平时离开底部不托 minHeight：靠近底部时 preserveFloor 会凭空垫高，和 trim 死循环互拽。
    // 仅流式/交接窗需要托住，防止输出回落把人钳回底部。
    if (streamingActiveRef.current || inPostStreamWatch()) {
      holdContentHeightWhileAway()
    }
  }, [
    setFollowModeState,
    cancelPendingProgrammaticScroll,
    holdContentHeightWhileAway,
    inPostStreamWatch
  ])

  const jumpToBottomInstant = useCallback(
    (scrollViewRef: RefObject<ScrollView | null>, reason = 'jump_instant') => {
      if (!scrollViewRef.current) return
      if (userLockedAwayRef.current) {
        logAgentScrollEvent('programmatic_scroll_blocked', {
          reason,
          by: 'lockedAway',
          ...snapshotScroll(),
          postStreamWatch: inPostStreamWatch()
        })
        return
      }
      if (followModeRef.current !== 'following') {
        logAgentScrollEvent('programmatic_scroll_blocked', {
          reason,
          by: 'notFollowing',
          ...snapshotScroll(),
          postStreamWatch: inPostStreamWatch()
        })
        return
      }
      stopSmoothFollow(true)
      if (streamingFollowRafRef.current != null) {
        cancelAnimationFrame(streamingFollowRafRef.current)
        streamingFollowRafRef.current = null
      }
      const viewportH =
        lastScrollMetricsRef.current?.layoutMeasurement.height || viewportHeightRef.current || 0
      const effectiveH = Math.max(
        lastContentHeightRef.current,
        lastIntrinsicContentHeightRef.current
      )
      // 列表已经精确处于底部（空会话/短会话在顶部，或长会话已贴底）时跳过冗余的原生 scrollToEnd，
      // 避免键盘聚焦与 keyboardDidShow 连发两次无意义滚动桥接。
      if (
        reason === 'begin_follow_if_at_bottom' &&
        viewportH > 0 &&
        effectiveH > 0 &&
        Math.max(0, effectiveH - viewportH) - lastScrollOffsetRef.current <= 1
      ) {
        return
      }
      if (viewportH > 0 && effectiveH > 0) {
        lastScrollOffsetRef.current =
          effectiveH <= viewportH
            ? 0
            : Math.max(lastScrollOffsetRef.current, effectiveH - viewportH)
      }
      lastProgrammaticScrollAtRef.current = Date.now()
      lastProgrammaticReasonRef.current = reason
      logAgentScrollEvent('programmatic_scroll', {
        reason,
        method: 'scrollToEnd',
        ...snapshotScroll(),
        postStreamWatch: inPostStreamWatch()
      })
      suppressInterruptRef.current += 1
      scrollViewRef.current.scrollToEnd({ animated: false })
    },
    [snapshotScroll, inPostStreamWatch, stopSmoothFollow]
  )

  jumpToBottomInstantRef.current = jumpToBottomInstant
  enterFollowingRef.current = enterFollowing

  const scheduleFollowBottom = useCallback(
    (scrollViewRef: RefObject<ScrollView | null>, reason = 'schedule_follow') => {
      if (userLockedAwayRef.current) return
      if (followModeRef.current !== 'following') return
      if (isUserDraggingRef.current || isMomentumScrollingRef.current) return
      if (contentFollowRafRef.current != null) return

      contentFollowRafRef.current = requestAnimationFrame(() => {
        contentFollowRafRef.current = null
        if (userLockedAwayRef.current) return
        if (isUserDraggingRef.current || isMomentumScrollingRef.current) return
        jumpToBottomInstant(scrollViewRef, reason)
      })
    },
    [jumpToBottomInstant]
  )

  const followScrollToBottom = useCallback(
    (scrollViewRef: RefObject<ScrollView | null>, reason = 'follow_scroll') => {
      if (userLockedAwayRef.current) return
      if (followModeRef.current !== 'following') return
      if (reason.startsWith('active_tool:')) {
        startSmoothFollowLoop(scrollViewRef)
        return
      }
      scheduleFollowBottom(scrollViewRef, reason)
    },
    [scheduleFollowBottom, startSmoothFollowLoop]
  )

  const beginFollowIfAtBottom = useCallback(
    (scrollViewRef: RefObject<ScrollView | null>) => {
      scrollViewRefHolder.current = scrollViewRef
      // 用户已上滑离开底部（lockedAway / idle）时绝不强拉；
      // 处于 following 态时即使刚发出的消息已先行撑高内容高度，也保持贴底。
      if (userLockedAwayRef.current || followModeRef.current !== 'following') return
      enterFollowing()
      releaseContentHandoff()
      jumpToBottomInstant(scrollViewRef, 'begin_follow_if_at_bottom')
    },
    [enterFollowing, jumpToBottomInstant, releaseContentHandoff]
  )

  const scrollToBottom = useCallback(
    (scrollViewRef: RefObject<ScrollView | null>, animated = true) => {
      if (!scrollViewRef.current) return
      scrollViewRefHolder.current = scrollViewRef
      stopSmoothFollow(true)
      enterFollowing()
      releaseContentHandoff()
      isSmoothScrollingRef.current = true
      suppressInterruptRef.current += 2
      const scrollGeneration = ++scrollGenerationRef.current
      if (smoothSettleTimerRef.current) {
        clearTimeout(smoothSettleTimerRef.current)
      }
      lastProgrammaticScrollAtRef.current = Date.now()
      lastProgrammaticReasonRef.current = 'user_scroll_to_bottom'
      logAgentScrollEvent('programmatic_scroll', {
        reason: 'user_scroll_to_bottom',
        method: 'scrollToEnd',
        animated,
        ...snapshotScroll(),
        postStreamWatch: inPostStreamWatch()
      })
      scrollViewRef.current.scrollToEnd({ animated })

      const settleMs = animated ? 720 : 0
      smoothSettleTimerRef.current = setTimeout(() => {
        smoothSettleTimerRef.current = null
        if (scrollGeneration !== scrollGenerationRef.current || isUserDraggingRef.current) return
        jumpToBottomInstant(scrollViewRef, 'scroll_to_bottom_settle')
        requestAnimationFrame(() => {
          if (scrollGeneration !== scrollGenerationRef.current || isUserDraggingRef.current) return
          enterFollowing()
          isSmoothScrollingRef.current = false
        })
      }, settleMs)
    },
    [
      enterFollowing,
      jumpToBottomInstant,
      releaseContentHandoff,
      snapshotScroll,
      inPostStreamWatch,
      stopSmoothFollow
    ]
  )

  const handleListScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      handleAgentChatListScroll(event, {
        lastScrollMetricsRef,
        lastScrollOffsetRef,
        lastProgrammaticScrollAtRef,
        lastProgrammaticReasonRef,
        isUserDraggingRef,
        isSmoothScrollingRef,
        userLockedAwayRef,
        followModeRef,
        suppressInterruptRef,
        inPostStreamWatch,
        exitFollowing
      })
      syncShowScrollButton()
    },
    [exitFollowing, inPostStreamWatch, syncShowScrollButton]
  )

  const { scrollToBottomOnFocus, scrollSettledSessionId } = useAgentChatScrollSessionEffects({
    sessionId,
    messages,
    activeTool,
    viewportHeight,
    prevSessionIdRef,
    staleSessionMessagesRef,
    pendingInstantBottomRef,
    initialBottomPinUntilRef,
    prevMessagesLengthRef,
    prevNewestIdRef,
    lastScrollMetricsRef,
    lastScrollOffsetRef,
    lastContentHeightRef,
    lastIntrinsicContentHeightRef,
    peakContentHeightRef,
    dragStartOffsetRef,
    wasLockedAwayBeforeDragRef,
    userLockedAwayRef,
    followModeRef,
    isUserDraggingRef,
    scrollViewRefHolder,
    isInInitialBottomPin,
    cancelPendingProgrammaticScroll,
    releaseContentHandoff,
    enterFollowing,
    setShowScrollButton,
    snapshotScroll,
    jumpToBottomInstant,
    followScrollToBottom
  })

  const isAnySmoothFollowActive = useCallback(
    () => isSmoothFollowActive() || streamingFollowRafRef.current != null,
    [isSmoothFollowActive]
  )

  useAgentChatPostStreamWatch({
    sessionId,
    isStreaming,
    isStreamBridgeActive,
    streamingActiveRef,
    postStreamWatchUntilRef,
    postStreamWatchTimerRef,
    isCurrentlyNearBottom,
    isSmoothFollowActive: isAnySmoothFollowActive,
    userLockedAwayRef,
    followModeRef,
    snapshotScroll,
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

  const bindFlatList = useCallback((scrollViewRef: RefObject<ScrollView | null>) => {
    scrollViewRefHolder.current = scrollViewRef
  }, [])

  const {
    handleScrollBeginDrag,
    handleScrollEndDrag,
    handleMomentumScrollBegin,
    handleMomentumScrollEnd
  } = useAgentChatScrollGestures({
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
  })

  return {
    followMode,
    showScrollButton,
    contentAnchorMinHeight,
    beginContentHandoff,
    releaseContentHandoff,
    finalizeContentHandoff,
    handleListScroll,
    handleScrollBeginDrag,
    handleScrollEndDrag,
    handleMomentumScrollBegin,
    handleMomentumScrollEnd,
    scrollToBottom,
    scrollToBottomOnFocus,
    scrollSettledSessionId,
    beginFollowIfAtBottom,
    handleContentSizeChange,
    handleIntrinsicContentHeightChange,
    bindFlatList
  }
}
