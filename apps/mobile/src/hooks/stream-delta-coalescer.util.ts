export const MOBILE_STREAM_COALESCE_MS = 64
export const MOBILE_STREAM_FAST_START_CHARS = 6

export type StreamDeltaCoalescerFlushReason = 'fast-start' | 'timer' | 'manual' | 'resume'

export interface StreamDeltaCoalescerFlushMeta {
  reason: StreamDeltaCoalescerFlushReason
}

export interface StreamDeltaCoalescerFlushPayload {
  textDelta: string
  reasoningDelta: string
  compressionTextDelta: string
  compressionReasoningDelta: string
}

export interface CreateStreamDeltaCoalescerOptions {
  coalesceMs?: number
  fastStartChars?: number
  /** 初始是否处于失焦暂停态（例如伙伴页未聚焦时仅攒缓冲不重绘 UI） */
  initialPaused?: boolean
  onFlush: (payload: StreamDeltaCoalescerFlushPayload, meta: StreamDeltaCoalescerFlushMeta) => void
  scheduleTimer?: (fn: () => void, delayMs: number) => ReturnType<typeof setTimeout>
  cancelTimer?: (timer: ReturnType<typeof setTimeout>) => void
}

export interface StreamDeltaCoalescer {
  pushText: (chunk: string) => void
  pushReasoning: (chunk: string) => void
  pushCompressionText: (chunk: string) => void
  pushCompressionReasoning: (chunk: string) => void
  flush: () => boolean
  setPaused: (paused: boolean) => void
  isPaused: () => boolean
  resetStreaming: () => void
  resetCompression: () => void
  cancel: () => void
  hasPendingStreamOutput: () => boolean
}

/**
 * 移动端 SSE 流式分片帧级合并器（64ms ≈ 15.6fps 节流合并 + 首帧快启 + 失焦暂停攒帧 + 终止/工具边界零丢失立即冲刷）。
 */
export function createStreamDeltaCoalescer({
  coalesceMs = MOBILE_STREAM_COALESCE_MS,
  fastStartChars = MOBILE_STREAM_FAST_START_CHARS,
  initialPaused = false,
  onFlush,
  scheduleTimer = (fn, delayMs) => setTimeout(fn, delayMs),
  cancelTimer = (timer) => clearTimeout(timer)
}: CreateStreamDeltaCoalescerOptions): StreamDeltaCoalescer {
  let pendingText = ''
  let pendingReasoning = ''
  let pendingCompressionText = ''
  let pendingCompressionReasoning = ''
  let emittedTextChars = 0
  let emittedReasoningChars = 0
  let paused = initialPaused
  let timer: ReturnType<typeof setTimeout> | null = null

  const clearScheduled = () => {
    if (timer !== null) {
      cancelTimer(timer)
      timer = null
    }
  }

  const hasAnyPending = () =>
    Boolean(
      pendingText || pendingReasoning || pendingCompressionText || pendingCompressionReasoning
    )

  const flushInternal = (reason: StreamDeltaCoalescerFlushReason): boolean => {
    clearScheduled()
    if (!hasAnyPending()) {
      return false
    }
    const payload: StreamDeltaCoalescerFlushPayload = {
      textDelta: pendingText,
      reasoningDelta: pendingReasoning,
      compressionTextDelta: pendingCompressionText,
      compressionReasoningDelta: pendingCompressionReasoning
    }
    pendingText = ''
    pendingReasoning = ''
    pendingCompressionText = ''
    pendingCompressionReasoning = ''
    emittedTextChars += payload.textDelta.length
    emittedReasoningChars += payload.reasoningDelta.length
    onFlush(payload, { reason })
    return true
  }

  const ensureScheduled = () => {
    if (paused || timer !== null) return
    timer = scheduleTimer(() => {
      timer = null
      if (paused) return
      flushInternal('timer')
    }, coalesceMs)
  }

  return {
    pushText(chunk: string) {
      if (!chunk) return
      pendingText += chunk
      if (paused) return
      const shouldFastStart =
        emittedTextChars === 0 ||
        (emittedTextChars < fastStartChars &&
          emittedTextChars + pendingText.length >= fastStartChars)
      if (shouldFastStart) {
        flushInternal('fast-start')
      } else {
        ensureScheduled()
      }
    },
    pushReasoning(chunk: string) {
      if (!chunk) return
      pendingReasoning += chunk
      if (paused) return
      const shouldFastStart =
        emittedReasoningChars === 0 ||
        (emittedReasoningChars < fastStartChars &&
          emittedReasoningChars + pendingReasoning.length >= fastStartChars)
      if (shouldFastStart) {
        flushInternal('fast-start')
      } else {
        ensureScheduled()
      }
    },
    pushCompressionText(chunk: string) {
      if (!chunk) return
      pendingCompressionText += chunk
      if (paused) return
      ensureScheduled()
    },
    pushCompressionReasoning(chunk: string) {
      if (!chunk) return
      pendingCompressionReasoning += chunk
      if (paused) return
      ensureScheduled()
    },
    flush() {
      return flushInternal('manual')
    },
    setPaused(nextPaused: boolean) {
      if (paused === nextPaused) return
      paused = nextPaused
      if (paused) {
        clearScheduled()
        return
      }
      if (hasAnyPending()) {
        flushInternal('resume')
      }
    },
    isPaused() {
      return paused
    },
    resetStreaming() {
      pendingText = ''
      pendingReasoning = ''
      emittedTextChars = 0
      emittedReasoningChars = 0
      if (!pendingCompressionText && !pendingCompressionReasoning) {
        clearScheduled()
      }
    },
    resetCompression() {
      pendingCompressionText = ''
      pendingCompressionReasoning = ''
      if (!pendingText && !pendingReasoning) {
        clearScheduled()
      }
    },
    cancel() {
      clearScheduled()
      pendingText = ''
      pendingReasoning = ''
      pendingCompressionText = ''
      pendingCompressionReasoning = ''
      emittedTextChars = 0
      emittedReasoningChars = 0
    },
    hasPendingStreamOutput() {
      return Boolean(pendingText.trim() || pendingReasoning.trim())
    }
  }
}
