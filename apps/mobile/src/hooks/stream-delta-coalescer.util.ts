export const MOBILE_STREAM_COALESCE_MS = 56
export const MOBILE_STREAM_FAST_START_CHARS = 6

export interface StreamDeltaCoalescerFlushPayload {
  textDelta: string
  reasoningDelta: string
  compressionTextDelta: string
  compressionReasoningDelta: string
}

export interface CreateStreamDeltaCoalescerOptions {
  coalesceMs?: number
  fastStartChars?: number
  onFlush: (payload: StreamDeltaCoalescerFlushPayload) => void
  scheduleTimer?: (fn: () => void, delayMs: number) => ReturnType<typeof setTimeout>
  cancelTimer?: (timer: ReturnType<typeof setTimeout>) => void
}

export interface StreamDeltaCoalescer {
  pushText: (chunk: string) => void
  pushReasoning: (chunk: string) => void
  pushCompressionText: (chunk: string) => void
  pushCompressionReasoning: (chunk: string) => void
  flush: () => void
  resetStreaming: () => void
  resetCompression: () => void
  cancel: () => void
  hasPendingStreamOutput: () => boolean
}

/**
 * 移动端 SSE 流式分片帧级合并器（56ms 节流合并 + 首帧零延迟快启 + 终止/工具边界零丢失立即冲刷）。
 */
export function createStreamDeltaCoalescer({
  coalesceMs = MOBILE_STREAM_COALESCE_MS,
  fastStartChars = MOBILE_STREAM_FAST_START_CHARS,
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
  let timer: ReturnType<typeof setTimeout> | null = null

  const clearScheduled = () => {
    if (timer !== null) {
      cancelTimer(timer)
      timer = null
    }
  }

  const flush = () => {
    clearScheduled()
    if (
      !pendingText &&
      !pendingReasoning &&
      !pendingCompressionText &&
      !pendingCompressionReasoning
    ) {
      return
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
    onFlush(payload)
  }

  const ensureScheduled = () => {
    if (timer !== null) return
    timer = scheduleTimer(() => {
      timer = null
      flush()
    }, coalesceMs)
  }

  return {
    pushText(chunk: string) {
      if (!chunk) return
      pendingText += chunk
      const shouldFastStart =
        emittedTextChars === 0 ||
        (emittedTextChars < fastStartChars &&
          emittedTextChars + pendingText.length >= fastStartChars)
      if (shouldFastStart) {
        flush()
      } else {
        ensureScheduled()
      }
    },
    pushReasoning(chunk: string) {
      if (!chunk) return
      pendingReasoning += chunk
      const shouldFastStart =
        emittedReasoningChars === 0 ||
        (emittedReasoningChars < fastStartChars &&
          emittedReasoningChars + pendingReasoning.length >= fastStartChars)
      if (shouldFastStart) {
        flush()
      } else {
        ensureScheduled()
      }
    },
    pushCompressionText(chunk: string) {
      if (!chunk) return
      pendingCompressionText += chunk
      ensureScheduled()
    },
    pushCompressionReasoning(chunk: string) {
      if (!chunk) return
      pendingCompressionReasoning += chunk
      ensureScheduled()
    },
    flush,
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
