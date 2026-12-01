import { useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from 'react'
import { unstable_batchedUpdates } from 'react-native'
import {
  appendTimelineReasoning,
  appendTimelineText,
  type AgentStreamTimelineItem
} from '@baishou/shared'
import { createStreamDeltaCoalescer } from './stream-delta-coalescer.util'
import type { AgentStreamRefs } from './useAgentStream-types'

interface UseAgentStreamDisplayBuffersOptions {
  refs: Pick<
    AgentStreamRefs,
    | 'streamingTextDisplayRef'
    | 'streamingReasoningDisplayRef'
    | 'compressionTextDisplayRef'
    | 'compressionReasoningDisplayRef'
    | 'activeToolRef'
    | 'completedToolsCountRef'
    | 'timelineRef'
  >
  setTimeline: Dispatch<SetStateAction<AgentStreamTimelineItem[]>>
  appendTextToTimeline?: typeof appendTimelineText
  appendReasoningToTimeline?: typeof appendTimelineReasoning
}

/**
 * 移动端流式正文、思考、压缩缓冲与时间线帧级合并发布子 Hook。
 */
export function useAgentStreamDisplayBuffers({
  refs,
  setTimeline,
  appendTextToTimeline = appendTimelineText,
  appendReasoningToTimeline = appendTimelineReasoning
}: UseAgentStreamDisplayBuffersOptions) {
  const {
    streamingTextDisplayRef,
    streamingReasoningDisplayRef,
    compressionTextDisplayRef,
    compressionReasoningDisplayRef,
    activeToolRef,
    completedToolsCountRef,
    timelineRef
  } = refs

  const latestDepsRef = useRef({
    streamingTextDisplayRef,
    streamingReasoningDisplayRef,
    compressionTextDisplayRef,
    compressionReasoningDisplayRef,
    timelineRef,
    setTimeline,
    appendTextToTimeline,
    appendReasoningToTimeline
  })
  latestDepsRef.current = {
    streamingTextDisplayRef,
    streamingReasoningDisplayRef,
    compressionTextDisplayRef,
    compressionReasoningDisplayRef,
    timelineRef,
    setTimeline,
    appendTextToTimeline,
    appendReasoningToTimeline
  }

  const coalescerRef = useRef<ReturnType<typeof createStreamDeltaCoalescer> | null>(null)
  if (!coalescerRef.current) {
    coalescerRef.current = createStreamDeltaCoalescer({
      onFlush: ({ textDelta, reasoningDelta, compressionTextDelta, compressionReasoningDelta }) => {
        const d = latestDepsRef.current
        unstable_batchedUpdates(() => {
          let timelineMutated = false
          if (reasoningDelta) {
            d.appendReasoningToTimeline(d.timelineRef.current, reasoningDelta)
            d.streamingReasoningDisplayRef.current?.push(reasoningDelta)
            d.streamingReasoningDisplayRef.current?.flush()
            timelineMutated = true
          }
          if (textDelta) {
            d.appendTextToTimeline(d.timelineRef.current, textDelta)
            d.streamingTextDisplayRef.current?.push(textDelta)
            d.streamingTextDisplayRef.current?.flush()
            timelineMutated = true
          }
          if (compressionReasoningDelta) {
            d.compressionReasoningDisplayRef.current?.push(compressionReasoningDelta)
            d.compressionReasoningDisplayRef.current?.flush()
          }
          if (compressionTextDelta) {
            d.compressionTextDisplayRef.current?.push(compressionTextDelta)
            d.compressionTextDisplayRef.current?.flush()
          }
          if (timelineMutated) {
            d.setTimeline(d.timelineRef.current.slice())
          }
        })
      }
    })
  }

  useEffect(() => {
    return () => {
      coalescerRef.current?.cancel()
    }
  }, [])

  const hasStreamOutput = useCallback(() => {
    return (
      Boolean(coalescerRef.current?.hasPendingStreamOutput()) ||
      Boolean(streamingTextDisplayRef.current?.getFullText().trim()) ||
      Boolean(streamingReasoningDisplayRef.current?.getFullText().trim()) ||
      Boolean(activeToolRef.current) ||
      completedToolsCountRef.current > 0 ||
      timelineRef.current.length > 0
    )
  }, [
    streamingTextDisplayRef,
    streamingReasoningDisplayRef,
    activeToolRef,
    completedToolsCountRef,
    timelineRef
  ])

  const flushTimelineNow = useCallback(() => {
    coalescerRef.current?.flush()
    setTimeline(timelineRef.current.slice())
  }, [setTimeline, timelineRef])

  const resetTimeline = useCallback(() => {
    coalescerRef.current?.resetStreaming()
    timelineRef.current = []
    setTimeline([])
  }, [setTimeline, timelineRef])

  const clearStreamingDisplayBuffers = useCallback(() => {
    coalescerRef.current?.resetStreaming()
    streamingTextDisplayRef.current?.reset()
    streamingReasoningDisplayRef.current?.reset()
    resetTimeline()
  }, [streamingTextDisplayRef, streamingReasoningDisplayRef, resetTimeline])

  const flushStreamingDisplayBuffers = useCallback(() => {
    coalescerRef.current?.flush()
    unstable_batchedUpdates(() => {
      streamingTextDisplayRef.current?.flush()
      streamingReasoningDisplayRef.current?.flush()
      setTimeline(timelineRef.current.slice())
    })
  }, [streamingTextDisplayRef, streamingReasoningDisplayRef, setTimeline, timelineRef])

  const appendStreamingTextDelta = useCallback((chunk: string) => {
    coalescerRef.current?.pushText(chunk)
  }, [])

  const appendStreamingReasoningDelta = useCallback((chunk: string) => {
    coalescerRef.current?.pushReasoning(chunk)
  }, [])

  const resetCompressionDisplayBuffers = useCallback(() => {
    coalescerRef.current?.resetCompression()
    compressionTextDisplayRef.current?.reset()
    compressionReasoningDisplayRef.current?.reset()
  }, [compressionTextDisplayRef, compressionReasoningDisplayRef])

  const flushCompressionDisplayBuffers = useCallback(() => {
    coalescerRef.current?.flush()
    unstable_batchedUpdates(() => {
      compressionTextDisplayRef.current?.flush()
      compressionReasoningDisplayRef.current?.flush()
    })
  }, [compressionTextDisplayRef, compressionReasoningDisplayRef])

  const appendCompressionTextDelta = useCallback((chunk: string) => {
    coalescerRef.current?.pushCompressionText(chunk)
  }, [])

  const appendCompressionReasoningDelta = useCallback((chunk: string) => {
    coalescerRef.current?.pushCompressionReasoning(chunk)
  }, [])

  return {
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
    resetCompressionBuffers: resetCompressionDisplayBuffers
  }
}
