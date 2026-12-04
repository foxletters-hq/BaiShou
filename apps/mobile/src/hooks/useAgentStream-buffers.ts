import {
  startTransition,
  useCallback,
  useEffect,
  useRef,
  type Dispatch,
  type SetStateAction
} from 'react'
import { unstable_batchedUpdates } from 'react-native'
import {
  appendTimelineReasoning,
  appendTimelineText,
  type AgentStreamTimelineItem,
  type StreamingTextDisplayBuffer
} from '@baishou/shared'
import {
  createStreamDeltaCoalescer,
  type StreamDeltaCoalescerFlushMeta
} from './stream-delta-coalescer.util'
import type { AgentStreamRefs } from './useAgentStream-types'

/**
 * 移动端流式直通文本缓冲：配合外层 `createStreamDeltaCoalescer` 合批调用，
 * 避免 `createStreamingTextDisplayBuffer({ immediate: true })` 在 push+flush 链路中
 * 反复排队/取消 rAF、全量跑正则 `splitStreamingRevealUnits` 与二次 `setState`。
 */
export function createMobileDirectDisplayBuffer(
  onDisplayChange: (text: string) => void
): StreamingTextDisplayBuffer {
  let buffer = ''
  let emitted = ''
  return {
    push(delta: string) {
      if (!delta) return
      buffer += delta
      if (buffer !== emitted) {
        emitted = buffer
        onDisplayChange(buffer)
      }
    },
    flush() {
      if (buffer !== emitted) {
        emitted = buffer
        onDisplayChange(buffer)
      }
    },
    reset() {
      buffer = ''
      if (emitted !== '') {
        emitted = ''
        onDisplayChange('')
      }
    },
    getFullText() {
      return buffer
    },
    getDisplayText() {
      return buffer
    }
  }
}

function runNonUrgentStreamUiCommit(commit: () => void): void {
  if (typeof startTransition === 'function') {
    startTransition(commit)
    return
  }
  commit()
}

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
  /** 伙伴页当前是否聚焦；切去日记/总结/设置等其他 Tab 时暂停高频 UI 刷新，回切时再补齐最新帧 */
  isScreenFocused?: boolean
  appendTextToTimeline?: typeof appendTimelineText
  appendReasoningToTimeline?: typeof appendTimelineReasoning
}

/**
 * 移动端流式正文、思考、压缩缓冲与时间线帧级合并发布子 Hook。
 */
export function useAgentStreamDisplayBuffers({
  refs,
  setTimeline,
  isScreenFocused = true,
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
      initialPaused: !isScreenFocused,
      onFlush: (
        { textDelta, reasoningDelta, compressionTextDelta, compressionReasoningDelta },
        meta: StreamDeltaCoalescerFlushMeta
      ) => {
        const d = latestDepsRef.current
        const commit = () => {
          unstable_batchedUpdates(() => {
            let timelineMutated = false
            if (reasoningDelta) {
              d.appendReasoningToTimeline(d.timelineRef.current, reasoningDelta)
              d.streamingReasoningDisplayRef.current?.push(reasoningDelta)
              timelineMutated = true
            }
            if (textDelta) {
              d.appendTextToTimeline(d.timelineRef.current, textDelta)
              d.streamingTextDisplayRef.current?.push(textDelta)
              timelineMutated = true
            }
            if (compressionReasoningDelta) {
              d.compressionReasoningDisplayRef.current?.push(compressionReasoningDelta)
            }
            if (compressionTextDelta) {
              d.compressionTextDisplayRef.current?.push(compressionTextDelta)
            }
            if (timelineMutated) {
              d.setTimeline(d.timelineRef.current.slice())
            }
          })
        }
        // 周期节流与首帧流式增量走 React 19 低优先级 transition，允许底栏 Tab 点击随时中断渲染；
        // 流结束/停止/工具切换(manual)及切回聚焦(resume)立即同步落帧，保证最后一帧零延迟。
        if (meta.reason === 'timer' || meta.reason === 'fast-start') {
          runNonUrgentStreamUiCommit(commit)
        } else {
          commit()
        }
      }
    })
  }

  useEffect(() => {
    coalescerRef.current?.setPaused(!isScreenFocused)
  }, [isScreenFocused])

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
    const flushedCoalescer = coalescerRef.current?.flush() ?? false
    unstable_batchedUpdates(() => {
      streamingTextDisplayRef.current?.flush()
      streamingReasoningDisplayRef.current?.flush()
      if (!flushedCoalescer && timelineRef.current.length > 0) {
        setTimeline(timelineRef.current.slice())
      }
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
