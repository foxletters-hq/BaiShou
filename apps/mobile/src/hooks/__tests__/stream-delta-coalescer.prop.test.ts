import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { createStreamDeltaCoalescer } from '../stream-delta-coalescer.util'

type CoalescerAction =
  | { type: 'pushText'; chunk: string }
  | { type: 'pushReasoning'; chunk: string }
  | { type: 'pushCompText'; chunk: string }
  | { type: 'pushCompReasoning'; chunk: string }
  | { type: 'tick' }
  | { type: 'flush' }
  | { type: 'resetStreaming' }
  | { type: 'resetCompression' }
  | { type: 'cancel' }

const CHUNK_POOL = [
  '',
  'a',
  'hello ',
  '世界',
  '😀🎉',
  '👨‍👩‍👧‍👦',
  '**bold**',
  '\n```ts\nconst x = 1\n```\n'
] as const

describe('stream-delta-coalescer fast-check properties', () => {
  it('preserves exact lossless concatenation across arbitrary chunking, Unicode surrogates, timers, and flushes', () => {
    const chunkArb = fc.oneof(
      fc.constantFrom(...CHUNK_POOL),
      fc.string({ minLength: 0, maxLength: 16 })
    )

    const actionArb: fc.Arbitrary<CoalescerAction> = fc.oneof(
      chunkArb.map((chunk): CoalescerAction => ({ type: 'pushText', chunk })),
      chunkArb.map((chunk): CoalescerAction => ({ type: 'pushReasoning', chunk })),
      chunkArb.map((chunk): CoalescerAction => ({ type: 'pushCompText', chunk })),
      chunkArb.map((chunk): CoalescerAction => ({ type: 'pushCompReasoning', chunk })),
      fc.constant<CoalescerAction>({ type: 'tick' }),
      fc.constant<CoalescerAction>({ type: 'flush' }),
      fc.constant<CoalescerAction>({ type: 'resetStreaming' }),
      fc.constant<CoalescerAction>({ type: 'resetCompression' }),
      fc.constant<CoalescerAction>({ type: 'cancel' })
    )

    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 12 }),
        fc.array(actionArb, { minLength: 1, maxLength: 60 }),
        (fastStartChars, actions) => {
          const timerState: { fn: (() => void) | null; id: number | null } = {
            fn: null,
            id: null
          }
          let timerIdSeq = 0

          let outText = ''
          let outReasoning = ''
          let outCompText = ''
          let outCompReasoning = ''

          let expectedText = ''
          let expectedReasoning = ''
          let expectedCompText = ''
          let expectedCompReasoning = ''
          let pendingText = ''
          let pendingReasoning = ''
          let pendingCompText = ''
          let pendingCompReasoning = ''

          const coalescer = createStreamDeltaCoalescer({
            coalesceMs: 56,
            fastStartChars,
            scheduleTimer: (fn) => {
              timerIdSeq += 1
              timerState.id = timerIdSeq
              timerState.fn = fn
              return timerIdSeq as unknown as ReturnType<typeof setTimeout>
            },
            cancelTimer: (id) => {
              if ((id as unknown as number) === timerState.id) {
                timerState.id = null
                timerState.fn = null
              }
            },
            onFlush: (payload) => {
              // 每次冲刷至少有一个字段非空
              expect(
                Boolean(
                  payload.textDelta ||
                  payload.reasoningDelta ||
                  payload.compressionTextDelta ||
                  payload.compressionReasoningDelta
                )
              ).toBe(true)
              outText += payload.textDelta
              outReasoning += payload.reasoningDelta
              outCompText += payload.compressionTextDelta
              outCompReasoning += payload.compressionReasoningDelta
              pendingText = ''
              pendingReasoning = ''
              pendingCompText = ''
              pendingCompReasoning = ''
            }
          })

          for (const action of actions) {
            switch (action.type) {
              case 'pushText': {
                const wasFirst = expectedText.length === 0 && action.chunk.length > 0
                pendingText += action.chunk
                expectedText += action.chunk
                coalescer.pushText(action.chunk)
                // 首帧非空文本必须零延迟快启
                if (wasFirst) {
                  expect(outText).toBe(expectedText)
                }
                break
              }
              case 'pushReasoning': {
                const wasFirst = expectedReasoning.length === 0 && action.chunk.length > 0
                pendingReasoning += action.chunk
                expectedReasoning += action.chunk
                coalescer.pushReasoning(action.chunk)
                if (wasFirst) {
                  expect(outReasoning).toBe(expectedReasoning)
                }
                break
              }
              case 'pushCompText':
                pendingCompText += action.chunk
                expectedCompText += action.chunk
                coalescer.pushCompressionText(action.chunk)
                break
              case 'pushCompReasoning':
                pendingCompReasoning += action.chunk
                expectedCompReasoning += action.chunk
                coalescer.pushCompressionReasoning(action.chunk)
                break
              case 'tick':
                if (timerState.fn) {
                  const fn = timerState.fn
                  timerState.fn = null
                  timerState.id = null
                  fn()
                }
                break
              case 'flush':
                coalescer.flush()
                expect(outText).toBe(expectedText)
                expect(outReasoning).toBe(expectedReasoning)
                expect(outCompText).toBe(expectedCompText)
                expect(outCompReasoning).toBe(expectedCompReasoning)
                break
              case 'resetStreaming':
                expectedText = outText
                expectedReasoning = outReasoning
                pendingText = ''
                pendingReasoning = ''
                coalescer.resetStreaming()
                expect(coalescer.hasPendingStreamOutput()).toBe(false)
                break
              case 'resetCompression':
                expectedCompText = outCompText
                expectedCompReasoning = outCompReasoning
                pendingCompText = ''
                pendingCompReasoning = ''
                coalescer.resetCompression()
                break
              case 'cancel':
                expectedText = outText
                expectedReasoning = outReasoning
                expectedCompText = outCompText
                expectedCompReasoning = outCompReasoning
                pendingText = ''
                pendingReasoning = ''
                pendingCompText = ''
                pendingCompReasoning = ''
                coalescer.cancel()
                expect(timerState.id).toBeNull()
                expect(coalescer.hasPendingStreamOutput()).toBe(false)
                break
            }

            expect(outText + pendingText).toBe(expectedText)
            expect(outReasoning + pendingReasoning).toBe(expectedReasoning)
            expect(outCompText + pendingCompText).toBe(expectedCompText)
            expect(outCompReasoning + pendingCompReasoning).toBe(expectedCompReasoning)
          }

          coalescer.flush()
          expect(outText).toBe(expectedText)
          expect(outReasoning).toBe(expectedReasoning)
          expect(outCompText).toBe(expectedCompText)
          expect(outCompReasoning).toBe(expectedCompReasoning)
          expect(timerState.id).toBeNull()
        }
      ),
      { numRuns: 200 }
    )
  })
})
