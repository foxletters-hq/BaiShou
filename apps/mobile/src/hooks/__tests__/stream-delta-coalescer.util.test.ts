import { describe, expect, it, vi } from 'vitest'
import {
  createStreamDeltaCoalescer,
  MOBILE_STREAM_COALESCE_MS,
  MOBILE_STREAM_FAST_START_CHARS,
  type StreamDeltaCoalescerFlushPayload
} from '../stream-delta-coalescer.util'

describe('createStreamDeltaCoalescer', () => {
  it('flushes the very first chunk and stockpile threshold synchronously, then coalesces bursts at ~56ms', () => {
    vi.useFakeTimers()
    try {
      const flushes: StreamDeltaCoalescerFlushPayload[] = []
      const coalescer = createStreamDeltaCoalescer({
        onFlush: (payload) => flushes.push(payload)
      })

      // First token flushes synchronously (zero TTFT latency)
      coalescer.pushText('Hi')
      expect(flushes).toHaveLength(1)
      expect(flushes[0]?.textDelta).toBe('Hi')

      // Crossing MOBILE_STREAM_FAST_START_CHARS (6) flushes synchronously so initial reveal has zero wait
      coalescer.pushText(', ')
      expect(flushes).toHaveLength(1)
      coalescer.pushText('yo!')
      expect(flushes).toHaveLength(2)
      expect(flushes[1]?.textDelta).toBe(', yo!')
      expect(MOBILE_STREAM_FAST_START_CHARS).toBe(6)
      expect(MOBILE_STREAM_COALESCE_MS).toBe(56)

      // Subsequent high-frequency SSE chunks coalesce within MOBILE_STREAM_COALESCE_MS
      coalescer.pushText(' Chunk1')
      coalescer.pushText(' Chunk2')
      coalescer.pushText(' Chunk3')
      expect(flushes).toHaveLength(2)
      expect(coalescer.hasPendingStreamOutput()).toBe(true)

      vi.advanceTimersByTime(MOBILE_STREAM_COALESCE_MS - 1)
      expect(flushes).toHaveLength(2)

      vi.advanceTimersByTime(1)
      expect(flushes).toHaveLength(3)
      expect(flushes[2]?.textDelta).toBe(' Chunk1 Chunk2 Chunk3')
      expect(coalescer.hasPendingStreamOutput()).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('flushes immediately with zero loss on stream end, user stop, or tool transition', () => {
    vi.useFakeTimers()
    try {
      const flushes: StreamDeltaCoalescerFlushPayload[] = []
      const coalescer = createStreamDeltaCoalescer({
        onFlush: (payload) => flushes.push(payload)
      })

      coalescer.pushText('Initial text boundary.')
      coalescer.pushReasoning('Initial reasoning boundary.')
      expect(flushes).toHaveLength(2)

      coalescer.pushText(' Tail before stop')
      coalescer.pushReasoning(' Think tail')
      expect(flushes).toHaveLength(2)

      // Immediate flush (e.g. finishStream / keepPartialOutputAfterUserStop / handleToolCallStart)
      coalescer.flush()
      expect(flushes).toHaveLength(3)
      expect(flushes[2]?.textDelta).toBe(' Tail before stop')
      expect(flushes[2]?.reasoningDelta).toBe(' Think tail')

      // Advancing timer afterwards must not double-emit
      vi.advanceTimersByTime(MOBILE_STREAM_COALESCE_MS * 3)
      expect(flushes).toHaveLength(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it('clears pending buffers cleanly on resetStreaming and cancel', () => {
    vi.useFakeTimers()
    try {
      const flushes: StreamDeltaCoalescerFlushPayload[] = []
      const coalescer = createStreamDeltaCoalescer({
        onFlush: (payload) => flushes.push(payload)
      })

      coalescer.pushText('First segment over twelve chars')
      expect(flushes).toHaveLength(1)

      coalescer.pushText('Dropped tail')
      expect(coalescer.hasPendingStreamOutput()).toBe(true)
      coalescer.resetStreaming()
      expect(coalescer.hasPendingStreamOutput()).toBe(false)

      vi.advanceTimersByTime(MOBILE_STREAM_COALESCE_MS * 2)
      expect(flushes).toHaveLength(1)

      // Next stream gets fast-start again
      coalescer.pushText('Hi')
      expect(flushes).toHaveLength(2)
      expect(flushes[1]?.textDelta).toBe('Hi')

      coalescer.cancel()
    } finally {
      vi.useRealTimers()
    }
  })
})
