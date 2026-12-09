import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type SetStateAction
} from 'react'
import { AppState } from 'react-native'
import { useAgentStore } from '@baishou/store'
import { isAnyAgentMarkdownRevealing, stopAllAgentMarkdownRevealing } from '@baishou/ui/native'
import {
  appendTimelineReasoning,
  appendTimelineText,
  appendTimelineToolStart,
  completeTimelineTool,
  type AgentStreamTimelineItem
} from '@baishou/shared'
import {
  STREAM_BUFFER_HOLD_AFTER_LINGER_MS,
  STREAM_PRESENTATION_LINGER_MS,
  type AgentStreamRefs,
  type QueuedStreamStickerItem,
  type ToolCallInfo
} from './useAgentStream-types'
import { reuseEmptyAgentList } from './useAgentStream.util'
import {
  clearMobileStreamBridgeTimers,
  extractMobileSilentStickerItem,
  isMobileSilentStickerTool
} from './useAgentStream-sticker.util'
import { useAgentStreamDisplayBuffers } from './useAgentStream-buffers'

interface UseAgentStreamBridgeOptions {
  refs: AgentStreamRefs
  isScreenFocused?: boolean
  setIsStreaming: (value: boolean) => void
  setStreamingSessionId?: (sessionId: string | null) => void
  setIsCompressing: (value: boolean) => void
  setCompressingSessionId?: (sessionId: string | null) => void
  setCompressionText: (value: string) => void
  setCompressionReasoning: (value: string) => void
  setCompressionTriggerMessageId: (value: string | null) => void
  setActiveTool: (value: ToolCallInfo | null) => void
  setCompletedTools: Dispatch<SetStateAction<ToolCallInfo[]>>
  setPendingEmojis: Dispatch<SetStateAction<QueuedStreamStickerItem[]>>
  setTimeline: Dispatch<SetStateAction<AgentStreamTimelineItem[]>>
}

/**
 * 移动端流式输出缓冲、交接桥与工具时间线协调 Hook。
 */
export function useAgentStreamBridge({
  refs,
  isScreenFocused = true,
  setIsStreaming,
  setStreamingSessionId,
  setIsCompressing,
  setCompressingSessionId,
  setCompressionText,
  setCompressionReasoning,
  setCompressionTriggerMessageId,
  setActiveTool,
  setCompletedTools,
  setPendingEmojis,
  setTimeline
}: UseAgentStreamBridgeOptions) {
  const setLoading = useAgentStore((s) => s.setLoading)

  const [isStreamBridgeActive, setIsStreamBridgeActive] = useState(false)
  const [streamPresentationLinger, setStreamPresentationLinger] = useState(false)

  const {
    isStreamingRef,
    isScreenFocusedRef,
    isStreamBridgeActiveRef,
    streamPresentationLingerRef,
    streamBridgeReleaseTimerRef,
    streamPresentationLingerTimerRef,
    streamBufferHoldTimerRef,
    streamAbortRef,
    activeToolRef,
    timelineRef,
    finishStreamPassRef,
    userStoppedStreamRef,
    currentSessionIdRef,
    streamingSessionIdRef
  } = refs

  const isUiInactive = useCallback(
    () => AppState.currentState !== 'active' || isScreenFocusedRef?.current === false,
    [isScreenFocusedRef]
  )

  useEffect(() => {
    isStreamBridgeActiveRef.current = isStreamBridgeActive
  }, [isStreamBridgeActive, isStreamBridgeActiveRef])

  useEffect(() => {
    streamPresentationLingerRef.current = streamPresentationLinger
  }, [streamPresentationLinger, streamPresentationLingerRef])

  const isActiveSession = useCallback(
    (sessionId: string) => currentSessionIdRef.current === sessionId,
    [currentSessionIdRef]
  )

  const {
    hasStreamOutput,
    flushTimelineNow,
    clearStreamingDisplayBuffers,
    flushStreamingDisplayBuffers,
    appendStreamingTextDelta,
    appendStreamingReasoningDelta,
    resetCompressionDisplayBuffers,
    flushCompressionDisplayBuffers,
    appendCompressionTextDelta,
    appendCompressionReasoningDelta,
    resetCompressionBuffers
  } = useAgentStreamDisplayBuffers({
    refs,
    setTimeline,
    isScreenFocused,
    appendTextToTimeline: appendTimelineText,
    appendReasoningToTimeline: appendTimelineReasoning
  })

  const clearCompletedTools = useCallback(() => {
    setCompletedTools(reuseEmptyAgentList)
  }, [setCompletedTools])

  const clearQueuedStreamStickers = useCallback(() => {
    setPendingEmojis(reuseEmptyAgentList)
  }, [setPendingEmojis])

  const clearBridgeTimers = useCallback(() => {
    clearMobileStreamBridgeTimers({
      streamBridgeReleaseTimerRef,
      streamPresentationLingerTimerRef,
      streamBufferHoldTimerRef
    })
  }, [streamBridgeReleaseTimerRef, streamPresentationLingerTimerRef, streamBufferHoldTimerRef])

  const stopStreamingUiImmediately = useCallback(() => {
    clearBridgeTimers()
    setStreamPresentationLinger(false)
    stopAllAgentMarkdownRevealing(
      streamingSessionIdRef?.current ?? currentSessionIdRef.current ?? undefined
    )
    streamAbortRef.current?.()
    streamAbortRef.current = null
    isStreamingRef.current = false
    setIsStreaming(false)
    setStreamingSessionId?.(null)
    setIsStreamBridgeActive(false)
    setIsCompressing(false)
    setCompressingSessionId?.(null)
    setLoading(false)
    activeToolRef.current = null
    setActiveTool(null)
    clearCompletedTools()
    resetCompressionBuffers()
    setCompressionText('')
    setCompressionReasoning('')
    setCompressionTriggerMessageId(null)
    clearStreamingDisplayBuffers()
  }, [
    clearBridgeTimers,
    streamAbortRef,
    currentSessionIdRef,
    streamingSessionIdRef,
    isStreamingRef,
    setIsStreaming,
    setStreamingSessionId,
    setIsCompressing,
    setCompressingSessionId,
    setLoading,
    activeToolRef,
    setActiveTool,
    clearCompletedTools,
    resetCompressionBuffers,
    setCompressionText,
    setCompressionReasoning,
    setCompressionTriggerMessageId,
    clearStreamingDisplayBuffers
  ])

  const resetStreamingBuffers = useCallback(() => {
    timelineRef.current = []
    clearStreamingDisplayBuffers()
    activeToolRef.current = null
    setActiveTool(null)
    clearCompletedTools()
    clearQueuedStreamStickers()
    if (
      !isStreamingRef.current &&
      !isStreamBridgeActiveRef.current &&
      !streamPresentationLingerRef.current
    ) {
      setStreamingSessionId?.(null)
    }
  }, [
    timelineRef,
    clearStreamingDisplayBuffers,
    activeToolRef,
    setActiveTool,
    clearCompletedTools,
    clearQueuedStreamStickers,
    isStreamingRef,
    isStreamBridgeActiveRef,
    streamPresentationLingerRef,
    setStreamingSessionId
  ])

  const releaseStreamBridge = useCallback(() => {
    if (streamBridgeReleaseTimerRef.current) {
      clearTimeout(streamBridgeReleaseTimerRef.current)
      streamBridgeReleaseTimerRef.current = null
    }
    setIsStreamBridgeActive(false)

    // 应用处于后台或伙伴页已失焦切去其他 Tab 时，跳过渐显等待，同步释放流式缓冲
    if (isUiInactive()) {
      stopAllAgentMarkdownRevealing(currentSessionIdRef.current ?? undefined)
      clearBridgeTimers()
      setStreamPresentationLinger(false)
      resetStreamingBuffers()
      return
    }

    setStreamPresentationLinger(true)
    if (streamPresentationLingerTimerRef.current) {
      clearTimeout(streamPresentationLingerTimerRef.current)
    }
    if (streamBufferHoldTimerRef.current) {
      clearTimeout(streamBufferHoldTimerRef.current)
      streamBufferHoldTimerRef.current = null
    }

    const scopeSessionId = streamingSessionIdRef?.current ?? currentSessionIdRef.current
    const pollUntilRevealSettled = () => {
      if (isUiInactive()) {
        stopAllAgentMarkdownRevealing(scopeSessionId ?? undefined)
        streamPresentationLingerTimerRef.current = null
        setStreamPresentationLinger(false)
        resetStreamingBuffers()
        return
      }
      if (isAnyAgentMarkdownRevealing(scopeSessionId)) {
        streamPresentationLingerTimerRef.current = setTimeout(pollUntilRevealSettled, 32)
        return
      }
      streamPresentationLingerTimerRef.current = null
      setStreamPresentationLinger(false)
      streamBufferHoldTimerRef.current = setTimeout(() => {
        streamBufferHoldTimerRef.current = null
        if (
          isStreamingRef.current ||
          isStreamBridgeActiveRef.current ||
          streamPresentationLingerRef.current ||
          isAnyAgentMarkdownRevealing(scopeSessionId)
        ) {
          return
        }
        resetStreamingBuffers()
      }, STREAM_BUFFER_HOLD_AFTER_LINGER_MS)
    }

    streamPresentationLingerTimerRef.current = setTimeout(
      pollUntilRevealSettled,
      STREAM_PRESENTATION_LINGER_MS
    )
  }, [
    currentSessionIdRef,
    streamingSessionIdRef,
    isUiInactive,
    isStreamingRef,
    isStreamBridgeActiveRef,
    streamPresentationLingerRef,
    streamBridgeReleaseTimerRef,
    streamPresentationLingerTimerRef,
    streamBufferHoldTimerRef,
    clearBridgeTimers,
    resetStreamingBuffers
  ])

  const beginStreamBridgeHandoff = useCallback(() => {
    if (streamBridgeReleaseTimerRef.current) {
      clearTimeout(streamBridgeReleaseTimerRef.current)
    }
    if (userStoppedStreamRef.current || isUiInactive()) {
      streamBridgeReleaseTimerRef.current = null
      if (isUiInactive()) {
        releaseStreamBridge()
        return
      }
      setIsStreamBridgeActive(false)
      setStreamPresentationLinger(false)
      if (streamBufferHoldTimerRef.current) {
        clearTimeout(streamBufferHoldTimerRef.current)
      }
      streamBufferHoldTimerRef.current = setTimeout(() => {
        streamBufferHoldTimerRef.current = null
        resetStreamingBuffers()
      }, STREAM_BUFFER_HOLD_AFTER_LINGER_MS)
      return
    }

    setIsStreamBridgeActive(true)
    streamBridgeReleaseTimerRef.current = setTimeout(() => {
      streamBridgeReleaseTimerRef.current = null
      releaseStreamBridge()
    }, 60)
  }, [
    isUiInactive,
    streamBridgeReleaseTimerRef,
    streamBufferHoldTimerRef,
    userStoppedStreamRef,
    releaseStreamBridge,
    resetStreamingBuffers
  ])

  useEffect(() => {
    if (!isScreenFocused) {
      // 流仍在生成时外层节流已暂停，避免置位 stoppedByUserRef 导致回切时文本冻结
      if (!isStreamingRef.current) {
        stopAllAgentMarkdownRevealing(currentSessionIdRef.current ?? undefined)
      }
      if (isStreamBridgeActiveRef.current || streamPresentationLingerRef.current) {
        releaseStreamBridge()
      }
    }
  }, [
    isScreenFocused,
    currentSessionIdRef,
    isStreamingRef,
    releaseStreamBridge,
    isStreamBridgeActiveRef,
    streamPresentationLingerRef
  ])

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') {
        stopAllAgentMarkdownRevealing()
        if (isStreamBridgeActiveRef.current || streamPresentationLingerRef.current) {
          releaseStreamBridge()
        }
      }
    })
    return () => sub.remove()
  }, [releaseStreamBridge, isStreamBridgeActiveRef, streamPresentationLingerRef])

  const handleToolCallStart = useCallback(
    (toolName: string, args?: unknown, toolCallId?: string) => {
      if (isMobileSilentStickerTool(toolName)) {
        const stickerItem = extractMobileSilentStickerItem(toolName, args)
        if (stickerItem) {
          setPendingEmojis((prev) => [...prev, stickerItem])
        }
        return
      }
      flushStreamingDisplayBuffers()
      const callId =
        typeof toolCallId === 'string' && toolCallId
          ? toolCallId
          : `tool-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      const startTime = Date.now()
      const nextActiveTool: ToolCallInfo = { name: toolName, startTime, toolCallId: callId }
      activeToolRef.current = nextActiveTool
      setActiveTool(nextActiveTool)
      appendTimelineToolStart(timelineRef.current, {
        callId,
        name: toolName,
        args,
        startTime
      })
      flushTimelineNow()
    },
    [
      activeToolRef,
      setActiveTool,
      setPendingEmojis,
      timelineRef,
      flushStreamingDisplayBuffers,
      flushTimelineNow
    ]
  )

  const handleToolCallResult = useCallback(
    (toolName: string, result: unknown, toolCallId?: string) => {
      if (isMobileSilentStickerTool(toolName)) return
      flushStreamingDisplayBuffers()
      const startTime = activeToolRef.current?.startTime ?? Date.now()
      const callId = toolCallId ?? activeToolRef.current?.toolCallId
      activeToolRef.current = null
      setActiveTool(null)
      setCompletedTools((prev) => [
        ...prev,
        { name: toolName, startTime, endTime: Date.now(), result, toolCallId: callId }
      ])
      completeTimelineTool(timelineRef.current, { callId, name: toolName, result })
      flushTimelineNow()
    },
    [
      activeToolRef,
      setActiveTool,
      setCompletedTools,
      timelineRef,
      flushStreamingDisplayBuffers,
      flushTimelineNow
    ]
  )

  /** 用户主动停止时保留已生成的片段，待会话落库后由 finishStream 完成交接 */
  const keepPartialOutputAfterUserStop = useCallback(() => {
    clearBridgeTimers()
    streamAbortRef.current?.()
    streamAbortRef.current = null
    flushStreamingDisplayBuffers()
    stopAllAgentMarkdownRevealing(currentSessionIdRef.current ?? undefined)
    activeToolRef.current = null
    setActiveTool(null)
    isStreamingRef.current = false
    setIsStreaming(false)
    setIsCompressing(false)
    setCompressingSessionId?.(null)
    setLoading(false)
    setStreamPresentationLinger(false)
    if (hasStreamOutput()) {
      setIsStreamBridgeActive(true)
    } else {
      setIsStreamBridgeActive(false)
      setStreamingSessionId?.(null)
      resetStreamingBuffers()
    }
  }, [
    clearBridgeTimers,
    streamAbortRef,
    currentSessionIdRef,
    flushStreamingDisplayBuffers,
    activeToolRef,
    setActiveTool,
    isStreamingRef,
    setIsStreaming,
    setStreamingSessionId,
    setIsCompressing,
    setCompressingSessionId,
    setLoading,
    hasStreamOutput,
    resetStreamingBuffers
  ])

  const interruptActiveStream = useCallback(
    (options?: { keepStreamingFlag?: boolean; nextSessionId?: string | null }) => {
      finishStreamPassRef.current += 1
      stopStreamingUiImmediately()
      if (options?.keepStreamingFlag) {
        isStreamingRef.current = true
        setIsStreaming(true)
        if (options.nextSessionId !== undefined) {
          setStreamingSessionId?.(options.nextSessionId)
        }
      }
      resetStreamingBuffers()
      clearQueuedStreamStickers()
    },
    [
      finishStreamPassRef,
      stopStreamingUiImmediately,
      isStreamingRef,
      setIsStreaming,
      setStreamingSessionId,
      resetStreamingBuffers,
      clearQueuedStreamStickers
    ]
  )

  return useMemo(
    () => ({
      isStreamBridgeActive,
      streamPresentationLinger,
      hasStreamOutput,
      isActiveSession,
      clearStreamingDisplayBuffers,
      flushStreamingDisplayBuffers,
      appendStreamingTextDelta,
      appendStreamingReasoningDelta,
      resetCompressionDisplayBuffers,
      flushCompressionDisplayBuffers,
      appendCompressionTextDelta,
      appendCompressionReasoningDelta,
      resetCompressionBuffers,
      stopStreamingUiImmediately,
      resetStreamingBuffers,
      releaseStreamBridge,
      beginStreamBridgeHandoff,
      handleToolCallStart,
      handleToolCallResult,
      keepPartialOutputAfterUserStop,
      interruptActiveStream
    }),
    [
      isStreamBridgeActive,
      streamPresentationLinger,
      hasStreamOutput,
      isActiveSession,
      clearStreamingDisplayBuffers,
      flushStreamingDisplayBuffers,
      appendStreamingTextDelta,
      appendStreamingReasoningDelta,
      resetCompressionDisplayBuffers,
      flushCompressionDisplayBuffers,
      appendCompressionTextDelta,
      appendCompressionReasoningDelta,
      resetCompressionBuffers,
      stopStreamingUiImmediately,
      resetStreamingBuffers,
      releaseStreamBridge,
      beginStreamBridgeHandoff,
      handleToolCallStart,
      handleToolCallResult,
      keepPartialOutputAfterUserStop,
      interruptActiveStream
    ]
  )
}
