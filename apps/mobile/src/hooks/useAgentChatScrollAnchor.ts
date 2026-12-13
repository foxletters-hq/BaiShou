import { useState, useCallback, type MutableRefObject, type RefObject } from 'react'
import type { NativeScrollEvent, ScrollView } from 'react-native'
import { isAnyAgentMarkdownRevealing } from '@baishou/ui/native'
import { logAgentScrollEvent, type AgentScrollSnapshot } from '../utils/agent-scroll-diagnostics'
import {
  isHeightDominatedByAnchor,
  resolveContentResizeFollowAction,
  shouldReenterFollowingAfterGesture
} from './agent-chat-scroll.decisions'
import {
  BOTTOM_THRESHOLD_PX,
  isNearContentBottom,
  type ScrollFollowMode
} from './agent-chat-scroll.helpers'
import { stepSmoothScrollFrame } from './agent-chat-smooth-scroll.util'

/* refs 经参数传入后 exhaustive-deps 会误报；deps 与拆分前 monolith 保持一致 */
/* eslint-disable react-hooks/exhaustive-deps */

export interface UseAgentChatScrollAnchorParams {
  sessionId?: string | null
  userLockedAwayRef: MutableRefObject<boolean>
  followModeRef: MutableRefObject<ScrollFollowMode>
  isUserDraggingRef: MutableRefObject<boolean>
  dragStartOffsetRef: MutableRefObject<number | null>
  wasLockedAwayBeforeDragRef: MutableRefObject<boolean>
  lastScrollMetricsRef: MutableRefObject<NativeScrollEvent | null>
  lastScrollOffsetRef: MutableRefObject<number>
  lastContentHeightRef: MutableRefObject<number>
  lastIntrinsicContentHeightRef: MutableRefObject<number>
  peakContentHeightRef: MutableRefObject<number>
  contentAnchorMinHeightRef: MutableRefObject<number | undefined>
  streamingActiveRef: MutableRefObject<boolean>
  suppressInterruptRef: MutableRefObject<number>
  contentResizeLogThrottleRef: MutableRefObject<number>
  streamingFollowRafRef: MutableRefObject<number | null>
  scrollViewRefHolder: MutableRefObject<RefObject<ScrollView | null> | null>
  viewportHeightRef: MutableRefObject<number>
  isStreaming: boolean
  isStreamBridgeActive: boolean
  inPostStreamWatch: () => boolean
  isInInitialBottomPin: () => boolean
  snapshotScroll: () => AgentScrollSnapshot
  jumpToBottomInstantRef: MutableRefObject<
    (scrollViewRef: RefObject<ScrollView | null>, reason?: string) => void
  >
  enterFollowingRef: MutableRefObject<() => void>
  setFollowModeStateRef: MutableRefObject<(mode: ScrollFollowMode) => void>
  syncShowScrollButtonRef: MutableRefObject<() => void>
  updateSmoothFollowTarget?: (targetY: number, currentOffsetY: number) => boolean
}

/**
 * 内容托底（minHeight）与内容高度变化相关逻辑。
 */
export function useAgentChatScrollAnchor({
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
}: UseAgentChatScrollAnchorParams) {
  const [contentAnchorMinHeight, setContentAnchorMinHeight] = useState<number | undefined>(
    undefined
  )
  contentAnchorMinHeightRef.current = contentAnchorMinHeight

  /** 仅在流式/交接窗托底；平时离开底部绝不抬高 minHeight（靠近底部时 preserveFloor 会凭空造空白） */
  const holdContentHeightWhileAway = useCallback(() => {
    const viewportH =
      lastScrollMetricsRef.current?.layoutMeasurement.height || viewportHeightRef.current || 0
    const offsetY = lastScrollOffsetRef.current
    const liveH =
      lastIntrinsicContentHeightRef.current > 0
        ? lastIntrinsicContentHeightRef.current
        : lastContentHeightRef.current
    if (liveH <= 0) return

    const watching = inPostStreamWatch()
    const streaming = streamingActiveRef.current
    // 非流式（含 stream_end / postStreamWatch）：绝不把 minHeight 抬高到真实内容之上，
    // 否则流式结束后气泡会被顶到屏幕最上方、下方留出整屏空白。
    // 仅在真实流式输出期间、且视口内仍有足够真实内容时，才临时托住视口底边等后续正文长入。
    const minVisibleContent = viewportH > 0 ? Math.min(120, Math.round(viewportH * 0.25)) : 0
    const hasMeaningfulVisibleContent = viewportH <= 0 || liveH - offsetY >= minVisibleContent
    let anchor = liveH
    if (streaming && hasMeaningfulVisibleContent) {
      const preserveFloor = viewportH > 0 ? offsetY + viewportH : 0
      anchor = Math.max(liveH, preserveFloor)
    }

    setContentAnchorMinHeight((prev) => {
      const next = streaming ? Math.max(prev ?? 0, anchor) : anchor
      if (prev != null && Math.abs(prev - next) < 1) return prev
      if ((prev ?? 0) < next - 1 || (!streaming && prev != null && prev > next + 1)) {
        logAgentScrollEvent('content_hold_while_away', {
          anchorH: Math.round(next),
          liveH: Math.round(liveH),
          preserveFloor:
            streaming && hasMeaningfulVisibleContent
              ? Math.round(viewportH > 0 ? offsetY + viewportH : 0)
              : Math.round(liveH),
          streaming,
          postStreamWatch: watching
        })
      }
      return next
    })
  }, [inPostStreamWatch])

  /** 清托底前压制随后的钳位 onScroll，避免 deltaY<0 再次 exitFollowing→hold 死循环 */
  const clearContentAnchor = useCallback(
    (reason: string, nextPeak?: number) => {
      const prev = contentAnchorMinHeightRef.current
      if (prev == null) return
      suppressInterruptRef.current += 3
      peakContentHeightRef.current = nextPeak ?? lastIntrinsicContentHeightRef.current
      setContentAnchorMinHeight(undefined)
      logAgentScrollEvent('content_anchor_clear', {
        reason,
        prevAnchor: Math.round(prev),
        ...snapshotScroll()
      })
    },
    [snapshotScroll]
  )

  /**
   * 内容变矮后收回托底：只清/收，绝不 scrollTo。
   */
  const reconcileAnchorAfterContentShrink = useCallback(
    (_scrollViewRef: RefObject<ScrollView | null>, contentHeight: number, prevHeight: number) => {
      const viewportH =
        lastScrollMetricsRef.current?.layoutMeasurement.height || viewportHeightRef.current || 0
      const offsetY = lastScrollOffsetRef.current
      const naturalMax = Math.max(0, contentHeight - viewportH)
      // 与 hold 一致：只保到视口底边，不加 threshold，避免造出可滚空白
      const preserveFloor = viewportH > 0 ? Math.ceil(offsetY + viewportH) : contentHeight
      const watching = inPostStreamWatch()
      const streaming = streamingActiveRef.current
      const currentAnchor = contentAnchorMinHeightRef.current
      if (currentAnchor == null) return

      // 流式已结束（含 postStreamWatch）时不再保留高于真实内容的空白托底：
      // 用户若已上滑读历史（offsetY + viewportH <= contentHeight），清托底完全零位移；
      // 若 offsetY 已越过真实内容底，清托底让末条消息回落到视口底边，杜绝气泡悬顶留白。
      // 即使在流式期间，若收缩后视口内几乎已无真实内容（仅剩顶部几十 px），也必须清托底避免整屏空白。
      const minVisibleContent = viewportH > 0 ? Math.min(120, Math.round(viewportH * 0.25)) : 0
      const strandedInEmptyPad =
        viewportH > 0 && contentHeight > 0 && contentHeight - offsetY < minVisibleContent
      if ((!streaming || strandedInEmptyPad) && currentAnchor > contentHeight + 1) {
        clearContentAnchor(
          strandedInEmptyPad ? 'reconcile_empty_viewport' : 'reconcile_drop',
          contentHeight
        )
        logAgentScrollEvent('content_anchor_drop_safe', {
          contentH: Math.round(contentHeight),
          prevH: Math.round(prevHeight),
          offsetY: Math.round(offsetY),
          naturalMax: Math.round(naturalMax),
          strandedInEmptyPad
        })
        return
      }

      const minimalHold = Math.max(contentHeight, Math.min(currentAnchor, preserveFloor))
      const emptyPad = Math.max(0, minimalHold - contentHeight)
      peakContentHeightRef.current = Math.max(contentHeight, minimalHold)
      setContentAnchorMinHeight((prev) => {
        if (prev != null && Math.abs(prev - minimalHold) < 1) return prev
        if (prev != null && minimalHold >= prev - 1) return prev
        logAgentScrollEvent('content_anchor_reconcile_shrink', {
          prevAnchor: prev != null ? Math.round(prev) : 0,
          nextAnchor: Math.round(minimalHold),
          contentH: Math.round(contentHeight),
          prevH: Math.round(prevHeight),
          offsetY: Math.round(offsetY),
          emptyPad: Math.round(emptyPad),
          postStreamWatch: watching
        })
        return minimalHold
      })
    },
    [inPostStreamWatch, clearContentAnchor]
  )

  const releaseContentHandoff = useCallback(() => {
    const prev = contentAnchorMinHeightRef.current
    if (prev != null) {
      suppressInterruptRef.current += 3
      logAgentScrollEvent('content_handoff_end', {
        prevAnchor: Math.round(prev),
        ...snapshotScroll(),
        postStreamWatch: inPostStreamWatch()
      })
    }
    setContentAnchorMinHeight(undefined)
    peakContentHeightRef.current = 0
  }, [snapshotScroll, inPostStreamWatch])

  /** 布局交接期用 minHeight 托住列表；仅用户离开底部时启用，避免工具折叠后撑出空白及结束帧闪屏 */
  const beginContentHandoff = useCallback(() => {
    if (!userLockedAwayRef.current && followModeRef.current === 'following') {
      return
    }
    const liveH = lastIntrinsicContentHeightRef.current || lastContentHeightRef.current
    if (liveH <= 0) return

    setContentAnchorMinHeight((prev) => {
      const next = Math.max(prev ?? 0, liveH)
      if ((prev ?? 0) < next - 1) {
        logAgentScrollEvent('content_handoff_begin', {
          anchorH: Math.round(next),
          lockedAway: userLockedAwayRef.current
        })
      }
      return next
    })
  }, [])

  /** 只释放托底，不做任何 scroll —— 用户已离开底部时推迟释放 */
  const finalizeContentHandoff = useCallback(() => {
    if (userLockedAwayRef.current || followModeRef.current === 'idle') {
      logAgentScrollEvent('content_handoff_defer_release', {
        lockedAway: userLockedAwayRef.current,
        followMode: followModeRef.current,
        ...snapshotScroll(),
        postStreamWatch: inPostStreamWatch()
      })
      holdContentHeightWhileAway()
      return
    }
    logAgentScrollEvent('content_handoff_release', {
      ...snapshotScroll(),
      postStreamWatch: inPostStreamWatch()
    })
    releaseContentHandoff()
  }, [releaseContentHandoff, holdContentHeightWhileAway, snapshotScroll, inPostStreamWatch])

  /**
   * 自主节拍平滑贴底：
   * - 优先交由 Reanimated 原生 UI 线程临界阻尼弹簧（useFrameCallback + scrollTo）以 60/90/120Hz 持续滑行
   * - 未绑定 AnimatedRef 时回退到同款临界阻尼弹簧的 JS 帧循环，消除换行硬踢与停顿锯齿
   */
  const startSmoothFollowLoop = useCallback(
    (scrollViewRef: RefObject<ScrollView | null>) => {
      if (userLockedAwayRef.current || followModeRef.current !== 'following') return

      const viewportH =
        lastScrollMetricsRef.current?.layoutMeasurement.height || viewportHeightRef.current || 0
      const anchor = contentAnchorMinHeightRef.current
      const intrinsicH = lastIntrinsicContentHeightRef.current
      const effectiveH =
        intrinsicH > 0 && (anchor != null || intrinsicH < lastContentHeightRef.current - 1)
          ? intrinsicH
          : Math.max(lastContentHeightRef.current, intrinsicH)

      if (viewportH <= 0 || effectiveH <= 0) {
        jumpToBottomInstantRef.current(scrollViewRef, 'content_size_follow')
        return
      }

      const initialTargetY = Math.max(0, effectiveH - viewportH)
      if (updateSmoothFollowTarget?.(initialTargetY, lastScrollOffsetRef.current)) {
        return
      }

      if (streamingFollowRafRef.current != null) return

      let lastFrameTime = Date.now()
      let cursorY = lastScrollOffsetRef.current
      let velocity = 0

      const stepFrame = () => {
        streamingFollowRafRef.current = null
        if (userLockedAwayRef.current || followModeRef.current !== 'following') return
        const sv = scrollViewRef.current
        if (!sv) return

        const liveViewportH =
          lastScrollMetricsRef.current?.layoutMeasurement.height || viewportHeightRef.current || 0
        const liveAnchor = contentAnchorMinHeightRef.current
        const liveIntrinsicH = lastIntrinsicContentHeightRef.current
        const liveH =
          liveIntrinsicH > 0 &&
          (liveAnchor != null || liveIntrinsicH < lastContentHeightRef.current - 1)
            ? liveIntrinsicH
            : Math.max(lastContentHeightRef.current, liveIntrinsicH)

        if (liveViewportH <= 0 || liveH <= 0 || typeof sv.scrollTo !== 'function') {
          jumpToBottomInstantRef.current(scrollViewRef, 'content_size_follow')
          return
        }

        const targetY = Math.max(0, liveH - liveViewportH)
        const now = Date.now()
        const dtSec = Math.max(0.004, Math.min(0.033, (now - lastFrameTime) / 1000))
        lastFrameTime = now

        const step = stepSmoothScrollFrame({
          currentY: cursorY,
          targetY,
          velocity,
          dtSec
        })
        cursorY = step.nextY
        velocity = step.nextVelocity

        suppressInterruptRef.current = Math.max(suppressInterruptRef.current, 2)
        lastScrollOffsetRef.current = step.nextY
        sv.scrollTo({ y: step.nextY, animated: false })

        if (!step.settled) {
          streamingFollowRafRef.current = requestAnimationFrame(stepFrame)
        }
      }

      streamingFollowRafRef.current = requestAnimationFrame(stepFrame)
    },
    [jumpToBottomInstantRef, updateSmoothFollowTarget]
  )

  const handleContentSizeChange = useCallback(
    (scrollViewRef: RefObject<ScrollView | null>, contentHeight: number) => {
      const now = Date.now()
      const watching = inPostStreamWatch()
      const revealing = isAnyAgentMarkdownRevealing(sessionId)
      const prevHeight = lastContentHeightRef.current
      const anchor = contentAnchorMinHeightRef.current
      // 仅当 ScrollView 高度恰好被 minHeight 托底钉住（≈ anchor）时才不覆盖真实高度；
      // 真实内容长高超过 anchor 时必须及时更新，避免判底依据滞后。
      const heightDominatedByAnchor = isHeightDominatedByAnchor(contentHeight, anchor)
      const shrinking =
        !heightDominatedByAnchor &&
        contentHeight > 0 &&
        prevHeight > 0 &&
        contentHeight + 1 < prevHeight
      const shouldLog = watching || shrinking || now - contentResizeLogThrottleRef.current > 400

      if (shouldLog) {
        contentResizeLogThrottleRef.current = now
        const metrics = lastScrollMetricsRef.current
        const viewportH = metrics?.layoutMeasurement.height || viewportHeightRef.current || 0
        const maxOffset = Math.max(0, contentHeight - viewportH)
        logAgentScrollEvent(shrinking ? 'content_size_shrink' : 'content_size', {
          contentH: Math.round(contentHeight),
          prevH: Math.round(prevHeight),
          offsetY: Math.round(lastScrollOffsetRef.current),
          maxOffset: Math.round(maxOffset),
          streaming: isStreaming || isStreamBridgeActive || revealing,
          anchorMinH: anchor ?? 0,
          intrinsicH: Math.round(lastIntrinsicContentHeightRef.current),
          lockedAway: userLockedAwayRef.current,
          followMode: followModeRef.current,
          postStreamWatch: watching
        })
      }

      if (contentHeight > 0) {
        if (!heightDominatedByAnchor) {
          lastContentHeightRef.current = contentHeight
        }
        if (isStreaming || isStreamBridgeActive || revealing) {
          peakContentHeightRef.current = lastIntrinsicContentHeightRef.current || contentHeight
        }

        // 内容变高后同步「回到底部」按钮显隐（流式期间未触发 onScroll 也能及时显示按钮）
        syncShowScrollButtonRef.current()

        // 离开底部期间：仅在 ScrollView 高度真实变矮时尝试收回（多数折叠靠 intrinsic）
        if (userLockedAwayRef.current || followModeRef.current === 'idle') {
          if (shrinking) {
            const intrinsic = lastIntrinsicContentHeightRef.current
            const effectiveH =
              intrinsic > 0 && intrinsic < contentHeight - 1 ? intrinsic : contentHeight
            reconcileAnchorAfterContentShrink(scrollViewRef, effectiveH, prevHeight)
          }
          return
        }

        const followAction = resolveContentResizeFollowAction({
          userLockedAway: userLockedAwayRef.current,
          followMode: followModeRef.current,
          isUserDragging: isUserDraggingRef.current,
          isInInitialBottomPin: isInInitialBottomPin(),
          isStreaming,
          isStreamBridgeActive,
          isRevealing: revealing
        })

        if (followAction === 'none') {
          // 跟随态非流式不应残留托底，否则滚到底会进空白；且生成完成后绝不自动跳底
          if (!watching && anchor != null) {
            releaseContentHandoff()
          }
          return
        }
        if (!scrollViewRef.current) return
        if (Math.abs(contentHeight - prevHeight) < 1) return

        if (followAction === 'initial_pin') {
          jumpToBottomInstantRef.current(scrollViewRef, 'session_switch_content_size')
          return
        }

        startSmoothFollowLoop(scrollViewRef)
      }
    },
    [
      sessionId,
      isStreaming,
      isStreamBridgeActive,
      startSmoothFollowLoop,
      reconcileAnchorAfterContentShrink,
      inPostStreamWatch,
      isInInitialBottomPin,
      releaseContentHandoff
    ]
  )

  /** 子树真实高度变化（折叠思考等）；不受 contentContainerStyle.minHeight 影响 */
  const handleIntrinsicContentHeightChange = useCallback(
    (intrinsicHeight: number) => {
      if (intrinsicHeight <= 0) return
      const prevIntrinsic = lastIntrinsicContentHeightRef.current
      if (prevIntrinsic > 0 && Math.abs(intrinsicHeight - prevIntrinsic) < 1) return

      lastIntrinsicContentHeightRef.current = intrinsicHeight
      const revealing = isAnyAgentMarkdownRevealing(sessionId)
      if (isStreaming || isStreamBridgeActive || revealing) {
        peakContentHeightRef.current = intrinsicHeight
      }

      syncShowScrollButtonRef.current()

      const ref = scrollViewRefHolder.current
      const away = userLockedAwayRef.current || followModeRef.current === 'idle'
      const anchor = contentAnchorMinHeightRef.current

      if (!away) {
        if (anchor != null && intrinsicHeight + 1 < anchor) {
          releaseContentHandoff()
        }
        const followAction = resolveContentResizeFollowAction({
          userLockedAway: userLockedAwayRef.current,
          followMode: followModeRef.current,
          isUserDragging: isUserDraggingRef.current,
          isInInitialBottomPin: isInInitialBottomPin(),
          isStreaming,
          isStreamBridgeActive,
          isRevealing: revealing
        })
        if (ref && followAction === 'initial_pin') {
          jumpToBottomInstantRef.current(ref, 'session_switch_intrinsic')
        } else if (ref && followAction === 'smooth_follow') {
          startSmoothFollowLoop(ref)
        }
        return
      }

      if (anchor != null && intrinsicHeight + 1 < anchor) {
        if (ref) {
          reconcileAnchorAfterContentShrink(ref, intrinsicHeight, prevIntrinsic || anchor)
        } else if (!inPostStreamWatch() && !streamingActiveRef.current) {
          peakContentHeightRef.current = intrinsicHeight
          setContentAnchorMinHeight(undefined)
          logAgentScrollEvent('content_anchor_drop_safe', {
            prevAnchor: Math.round(anchor),
            contentH: Math.round(intrinsicHeight),
            reason: 'intrinsic_no_ref'
          })
        }
      }
    },
    [
      sessionId,
      isStreaming,
      isStreamBridgeActive,
      reconcileAnchorAfterContentShrink,
      releaseContentHandoff,
      inPostStreamWatch,
      isInInitialBottomPin,
      startSmoothFollowLoop
    ]
  )

  const settleFollowModeAfterGesture = useCallback(
    (nativeEvent: NativeScrollEvent) => {
      const offsetY = nativeEvent.contentOffset.y
      const viewportH = nativeEvent.layoutMeasurement.height
      const anchor = contentAnchorMinHeightRef.current
      const intrinsicH = lastIntrinsicContentHeightRef.current
      const liveH = intrinsicH > 0 ? intrinsicH : lastContentHeightRef.current
      const realH = liveH > 0 ? liveH : nativeEvent.contentSize.height

      // 非流式残留托底：清掉。不调用 exitFollowing，避免再次 hold。
      if (anchor != null && liveH > 0 && anchor > liveH + 1 && !streamingActiveRef.current) {
        clearContentAnchor('settle_trim', liveH)
      }

      // 用真实内容判贴底。offset 已越过真实内容底 = 落在托底空白里：
      // 绝不能 enterFollowing + release（会钳位拽回）；微小假垫高可清，大托底留给 reconcile。
      const naturalMax = Math.max(0, realH - viewportH)
      const emptyPad = anchor != null && realH > 0 ? Math.max(0, (anchor as number) - realH) : 0
      if (realH > 0 && offsetY > naturalMax + 1) {
        userLockedAwayRef.current = true
        if (followModeRef.current !== 'idle') {
          setFollowModeStateRef.current('idle')
        }
        if (emptyPad > 1 && emptyPad <= BOTTOM_THRESHOLD_PX + 8) {
          clearContentAnchor('settle_tiny_pad', realH)
        }
        return
      }

      const nearBottomNow = isNearContentBottom(offsetY, realH, viewportH)
      if (
        shouldReenterFollowingAfterGesture({
          nearContentBottom: nearBottomNow,
          offsetY,
          dragStartOffsetY: dragStartOffsetRef.current,
          wasLockedAwayBeforeDrag: wasLockedAwayBeforeDragRef.current,
          isStreamingActive: streamingActiveRef.current
        })
      ) {
        enterFollowingRef.current()
        releaseContentHandoff()
        return
      }

      userLockedAwayRef.current = true
      if (followModeRef.current !== 'idle') {
        setFollowModeStateRef.current('idle')
      }
    },
    [enterFollowingRef, releaseContentHandoff, clearContentAnchor, setFollowModeStateRef]
  )

  return {
    contentAnchorMinHeight,
    setContentAnchorMinHeight,
    holdContentHeightWhileAway,
    clearContentAnchor,
    reconcileAnchorAfterContentShrink,
    releaseContentHandoff,
    beginContentHandoff,
    finalizeContentHandoff,
    handleContentSizeChange,
    handleIntrinsicContentHeightChange,
    startSmoothFollowLoop,
    settleFollowModeAfterGesture
  }
}
