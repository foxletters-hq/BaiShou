import { useEffect, useRef, type MutableRefObject } from 'react'
import {
  logAgentScrollEvent,
  setAgentScrollDebugContext,
  type AgentScrollSnapshot
} from '../utils/agent-scroll-diagnostics'
import { POST_STREAM_WATCH_MS, type ScrollFollowMode } from './agent-chat-scroll.helpers'

type PostStreamWatchOptions = {
  sessionId?: string | null
  isStreaming: boolean
  isStreamBridgeActive: boolean
  streamingActiveRef: MutableRefObject<boolean>
  postStreamWatchUntilRef: MutableRefObject<number>
  postStreamWatchTimerRef: MutableRefObject<ReturnType<typeof setTimeout> | null>
  isCurrentlyNearBottom: () => boolean
  isSmoothFollowActive?: () => boolean
  userLockedAwayRef: MutableRefObject<boolean>
  followModeRef: MutableRefObject<ScrollFollowMode>
  snapshotScroll: () => AgentScrollSnapshot
  cancelPendingProgrammaticScroll: () => void
  holdContentHeightWhileAway: () => void
  clearContentAnchor?: (reason: string, nextPeak?: number) => void
  releaseContentHandoff: () => void
  lastContentHeightRef: MutableRefObject<number>
  lastIntrinsicContentHeightRef?: MutableRefObject<number>
  smoothSettleTimerRef: MutableRefObject<ReturnType<typeof setTimeout> | null>
  contentFollowRafRef: MutableRefObject<number | null>
  streamingFollowRafRef: MutableRefObject<number | null>
  setFollowModeState: (mode: ScrollFollowMode) => void
}

/**
 * 输出结束后的短窗观察：判断停在底部还是离开底部，
 * 并在流式开始时释放交接态、重置内容高度。
 */
export function useAgentChatPostStreamWatch({
  sessionId = null,
  isStreaming,
  isStreamBridgeActive,
  streamingActiveRef,
  postStreamWatchUntilRef,
  postStreamWatchTimerRef,
  isCurrentlyNearBottom,
  isSmoothFollowActive,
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
}: PostStreamWatchOptions) {
  // 独立记录上一次提交时的流式态，避免 useAgentChatScroll 渲染期同步写 streamingActiveRef 导致边沿检测失效
  const prevStreamingActiveRef = useRef(isStreaming || isStreamBridgeActive)
  const prevSessionIdRef = useRef<string | null>(sessionId)

  useEffect(() => {
    const nowStreaming = isStreaming || isStreamBridgeActive
    const sessionChanged = prevSessionIdRef.current !== sessionId
    prevSessionIdRef.current = sessionId
    if (sessionChanged) {
      prevStreamingActiveRef.current = nowStreaming
      streamingActiveRef.current = nowStreaming
      postStreamWatchUntilRef.current = 0
      if (postStreamWatchTimerRef.current) {
        clearTimeout(postStreamWatchTimerRef.current)
        postStreamWatchTimerRef.current = null
      }
      setAgentScrollDebugContext({ postStreamWatch: false })
      return
    }

    const wasStreaming = prevStreamingActiveRef.current

    if (wasStreaming && !nowStreaming) {
      const wasLocked = userLockedAwayRef.current
      const nearBottomNow = isCurrentlyNearBottom()
      // 用户一直处于自动跟随且平滑贴底弹簧仍在滑行追赶末帧时，不能误判为「已离开底部」并锁死
      const smoothCatchingUp =
        !wasLocked && followModeRef.current === 'following' && Boolean(isSmoothFollowActive?.())
      const away = wasLocked || (!nearBottomNow && !smoothCatchingUp)
      if (away) {
        cancelPendingProgrammaticScroll()
      } else {
        if (smoothSettleTimerRef.current) {
          clearTimeout(smoothSettleTimerRef.current)
          smoothSettleTimerRef.current = null
        }
        if (contentFollowRafRef.current != null) {
          cancelAnimationFrame(contentFollowRafRef.current)
          contentFollowRafRef.current = null
        }
      }
      postStreamWatchUntilRef.current = Date.now() + POST_STREAM_WATCH_MS
      setAgentScrollDebugContext({ postStreamWatch: true })
      if (postStreamWatchTimerRef.current) {
        clearTimeout(postStreamWatchTimerRef.current)
      }
      const watchClearAt = postStreamWatchUntilRef.current
      postStreamWatchTimerRef.current = setTimeout(() => {
        postStreamWatchTimerRef.current = null
        if (postStreamWatchUntilRef.current === watchClearAt) {
          setAgentScrollDebugContext({ postStreamWatch: false })
          const realH =
            lastIntrinsicContentHeightRef?.current || lastContentHeightRef.current || undefined
          clearContentAnchor?.('post_stream_watch_timeout', realH)
        }
      }, POST_STREAM_WATCH_MS)

      logAgentScrollEvent('stream_end', {
        shouldFollow: followModeRef.current === 'following',
        ...snapshotScroll(),
        postStreamWatch: true
      })
      if (away) {
        userLockedAwayRef.current = true
        setFollowModeState('idle')
        holdContentHeightWhileAway()
        logAgentScrollEvent('stream_end_lock_away', {
          reason: wasLocked ? 'already_locked' : 'not_near_bottom',
          ...snapshotScroll()
        })
      } else {
        logAgentScrollEvent('stream_end_stay_following', snapshotScroll())
      }
    } else if (!wasStreaming && nowStreaming) {
      if (!userLockedAwayRef.current) {
        releaseContentHandoff()
      }
      lastContentHeightRef.current = 0
      logAgentScrollEvent('stream_start')
    }

    prevStreamingActiveRef.current = nowStreaming
    streamingActiveRef.current = nowStreaming
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keep deps size stable for Fast Refresh
  }, [
    sessionId,
    isStreaming,
    isStreamBridgeActive,
    isCurrentlyNearBottom,
    releaseContentHandoff,
    cancelPendingProgrammaticScroll,
    holdContentHeightWhileAway,
    snapshotScroll,
    setFollowModeState
  ])

  // 卸载时清掉跟随用的定时器与动画帧
  /* eslint-disable react-hooks/exhaustive-deps -- 卸载清理必须读取 ref 的最新值 */
  useEffect(() => {
    return () => {
      if (smoothSettleTimerRef.current) {
        clearTimeout(smoothSettleTimerRef.current)
      }
      if (postStreamWatchTimerRef.current) {
        clearTimeout(postStreamWatchTimerRef.current)
      }
      if (contentFollowRafRef.current != null) {
        cancelAnimationFrame(contentFollowRafRef.current)
      }
      if (streamingFollowRafRef.current != null) {
        cancelAnimationFrame(streamingFollowRafRef.current)
      }
    }
  }, [contentFollowRafRef, postStreamWatchTimerRef, smoothSettleTimerRef, streamingFollowRafRef])
  /* eslint-enable react-hooks/exhaustive-deps */
}
