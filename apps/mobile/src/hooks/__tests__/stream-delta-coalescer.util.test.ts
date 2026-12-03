import { describe, expect, it, vi } from 'vitest'
import {
  createStreamDeltaCoalescer,
  MOBILE_STREAM_COALESCE_MS,
  MOBILE_STREAM_FAST_START_CHARS,
  type StreamDeltaCoalescerFlushMeta,
  type StreamDeltaCoalescerFlushPayload
} from '../stream-delta-coalescer.util'

describe('createStreamDeltaCoalescer', () => {
  it('flushes the very first chunk and stockpile threshold synchronously, then coalesces bursts at 64ms', () => {
    vi.useFakeTimers()
    try {
      const flushes: Array<{
        payload: StreamDeltaCoalescerFlushPayload
        meta: StreamDeltaCoalescerFlushMeta
      }> = []
      const coalescer = createStreamDeltaCoalescer({
        onFlush: (payload, meta) => flushes.push({ payload, meta })
      })

      // First token flushes synchronously (zero TTFT latency)
      coalescer.pushText('Hi')
      expect(flushes).toHaveLength(1)
      expect(flushes[0]?.payload.textDelta).toBe('Hi')
      expect(flushes[0]?.meta.reason).toBe('fast-start')

      // Crossing MOBILE_STREAM_FAST_START_CHARS (6) flushes synchronously so initial reveal has zero wait
      coalescer.pushText(', ')
      expect(flushes).toHaveLength(1)
      coalescer.pushText('yo!')
      expect(flushes).toHaveLength(2)
      expect(flushes[1]?.payload.textDelta).toBe(', yo!')
      expect(flushes[1]?.meta.reason).toBe('fast-start')
      expect(MOBILE_STREAM_FAST_START_CHARS).toBe(6)
      expect(MOBILE_STREAM_COALESCE_MS).toBe(64)
      expect(MOBILE_STREAM_COALESCE_MS).toBeGreaterThanOrEqual(48)
      expect(MOBILE_STREAM_COALESCE_MS).toBeLessThanOrEqual(66)

      // Subsequent high-frequency SSE chunks (200+ tok/s burst) coalesce within a single 64ms window
      const expectedParts: string[] = []
      for (let i = 0; i < 220; i += 1) {
        const piece = `t${i} `
        expectedParts.push(piece)
        coalescer.pushText(piece)
      }
      expect(flushes).toHaveLength(2)
      expect(coalescer.hasPendingStreamOutput()).toBe(true)

      vi.advanceTimersByTime(MOBILE_STREAM_COALESCE_MS - 1)
      expect(flushes).toHaveLength(2)

      vi.advanceTimersByTime(1)
      expect(flushes).toHaveLength(3)
      expect(flushes[2]?.payload.textDelta).toBe(expectedParts.join(''))
      expect(flushes[2]?.meta.reason).toBe('timer')
      expect(coalescer.hasPendingStreamOutput()).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('flushes immediately with zero loss on stream end, user stop, or tool transition', () => {
    vi.useFakeTimers()
    try {
      const flushes: Array<{
        payload: StreamDeltaCoalescerFlushPayload
        meta: StreamDeltaCoalescerFlushMeta
      }> = []
      const coalescer = createStreamDeltaCoalescer({
        onFlush: (payload, meta) => flushes.push({ payload, meta })
      })

      coalescer.pushText('Initial text boundary.')
      coalescer.pushReasoning('Initial reasoning boundary.')
      expect(flushes).toHaveLength(2)

      coalescer.pushText(' Tail before stop')
      coalescer.pushReasoning(' Think tail')
      expect(flushes).toHaveLength(2)

      // Immediate flush (e.g. finishStream / keepPartialOutputAfterUserStop / handleToolCallStart)
      expect(coalescer.flush()).toBe(true)
      expect(flushes).toHaveLength(3)
      expect(flushes[2]?.payload.textDelta).toBe(' Tail before stop')
      expect(flushes[2]?.payload.reasoningDelta).toBe(' Think tail')
      expect(flushes[2]?.meta.reason).toBe('manual')
      expect(coalescer.flush()).toBe(false)

      // Advancing timer afterwards must not double-emit
      vi.advanceTimersByTime(MOBILE_STREAM_COALESCE_MS * 3)
      expect(flushes).toHaveLength(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it('pauses UI flushes while unfocused (e.g. switched to Diary tab), resumes losslessly, and still flushes manually on stream end', () => {
    vi.useFakeTimers()
    try {
      const flushes: Array<{
        payload: StreamDeltaCoalescerFlushPayload
        meta: StreamDeltaCoalescerFlushMeta
      }> = []
      const coalescer = createStreamDeltaCoalescer({
        onFlush: (payload, meta) => flushes.push({ payload, meta })
      })

      coalescer.pushText('Opening paragraph.')
      expect(flushes).toHaveLength(1)

      // User switches away to Diary tab: pause timer & fast-start flushes
      coalescer.setPaused(true)
      expect(coalescer.isPaused()).toBe(true)

      for (let i = 0; i < 150; i += 1) {
        coalescer.pushText(`chunk-${i} `)
        coalescer.pushReasoning(`think-${i} `)
      }
      expect(coalescer.hasPendingStreamOutput()).toBe(true)

      // Even after multiple coalesce windows, zero UI flushes fire while unfocused
      vi.advanceTimersByTime(MOBILE_STREAM_COALESCE_MS * 10)
      expect(flushes).toHaveLength(1)

      // User returns to Partner tab: immediate single catch-up frame with reason='resume'
      coalescer.setPaused(false)
      expect(coalescer.isPaused()).toBe(false)
      expect(flushes).toHaveLength(2)
      expect(flushes[1]?.meta.reason).toBe('resume')
      expect(flushes[1]?.payload.textDelta).toContain('chunk-0 ')
      expect(flushes[1]?.payload.textDelta).toContain('chunk-149 ')
      expect(flushes[1]?.payload.reasoningDelta).toContain('think-149 ')
      expect(coalescer.hasPendingStreamOutput()).toBe(false)

      // User leaves again and stream finishes in the background: manual flush MUST still drain all tail data
      coalescer.setPaused(true)
      coalescer.pushText('Final background sentence.')
      vi.advanceTimersByTime(MOBILE_STREAM_COALESCE_MS * 5)
      expect(flushes).toHaveLength(2)

      expect(coalescer.flush()).toBe(true)
      expect(flushes).toHaveLength(3)
      expect(flushes[2]?.meta.reason).toBe('manual')
      expect(flushes[2]?.payload.textDelta).toBe('Final background sentence.')
    } finally {
      vi.useRealTimers()
    }
  })

  it('respects initialPaused and skips fast-start until resumed', () => {
    vi.useFakeTimers()
    try {
      const flushes: Array<{
        payload: StreamDeltaCoalescerFlushPayload
        meta: StreamDeltaCoalescerFlushMeta
      }> = []
      const coalescer = createStreamDeltaCoalescer({
        initialPaused: true,
        onFlush: (payload, meta) => flushes.push({ payload, meta })
      })

      expect(coalescer.isPaused()).toBe(true)
      coalescer.pushText('First token while hidden')
      coalescer.pushReasoning('Hidden thinking')
      vi.advanceTimersByTime(MOBILE_STREAM_COALESCE_MS * 3)
      expect(flushes).toHaveLength(0)
      expect(coalescer.hasPendingStreamOutput()).toBe(true)

      coalescer.setPaused(false)
      expect(flushes).toHaveLength(1)
      expect(flushes[0]?.meta.reason).toBe('resume')
      expect(flushes[0]?.payload.textDelta).toBe('First token while hidden')
      expect(flushes[0]?.payload.reasoningDelta).toBe('Hidden thinking')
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
