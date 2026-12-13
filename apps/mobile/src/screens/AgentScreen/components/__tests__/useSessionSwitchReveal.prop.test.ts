import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import {
  createInitialSessionSwitchRevealState,
  reducePendingSwitchFallback,
  reduceScrollSettleFallback,
  reduceSessionSwitchEffectStep,
  reduceSessionSwitchLayoutTransition,
  type SessionSwitchRevealStepInput
} from '../session-switch-reveal.state'

const SESSION_IDS = [null, 's-1', 's-2', 's-3'] as const

type RevealOp =
  | { kind: 'render'; input: SessionSwitchRevealStepInput }
  | { kind: 'scroll_fallback_timeout'; isSessionLoading: boolean }
  | { kind: 'pending_fallback_timeout'; isSessionLoading: boolean }

describe('useSessionSwitchReveal fast-check state machine', () => {
  it('never reveals blank screen during loading, reveals cached hits instantly, and never stays stuck hidden while streaming', () => {
    const inputArb: fc.Arbitrary<SessionSwitchRevealStepInput> = fc.record({
      sessionId: fc.constantFrom(...SESSION_IDS),
      pendingSwitchSessionId: fc.constantFrom(...SESSION_IDS),
      messagesCount: fc.integer({ min: 0, max: 30 }),
      isSessionLoading: fc.boolean(),
      isStreaming: fc.boolean(),
      isCachedSessionSwitch: fc.boolean(),
      scrollSettledSessionId: fc.constantFrom(...SESSION_IDS)
    })

    const opArb: fc.Arbitrary<RevealOp> = fc.oneof(
      inputArb.map((input): RevealOp => ({ kind: 'render', input })),
      fc
        .boolean()
        .map(
          (isSessionLoading): RevealOp => ({ kind: 'scroll_fallback_timeout', isSessionLoading })
        ),
      fc
        .boolean()
        .map(
          (isSessionLoading): RevealOp => ({ kind: 'pending_fallback_timeout', isSessionLoading })
        )
    )

    fc.assert(
      fc.property(fc.array(opArb, { minLength: 1, maxLength: 50 }), (ops) => {
        let state = createInitialSessionSwitchRevealState(null)
        let lastInput: SessionSwitchRevealStepInput = {
          sessionId: null,
          pendingSwitchSessionId: null,
          messagesCount: 0,
          isSessionLoading: false,
          isStreaming: false,
          isCachedSessionSwitch: false,
          scrollSettledSessionId: null
        }

        for (const op of ops) {
          if (op.kind === 'render') {
            const prevState = state
            const { input } = op
            lastInput = input
            const layout = reduceSessionSwitchLayoutTransition(state, input)
            state = layout.state

            // 不变量 A：LRU 缓存命中直接切换（非准备淡出、非加载态）必须即时可见且无流光提示
            if (
              input.sessionId !== null &&
              input.sessionId !== prevState.prevSessionId &&
              input.isCachedSessionSwitch &&
              !input.isSessionLoading &&
              !input.isStreaming &&
              !prevState.wasPreparingSwitch
            ) {
              expect(state.isVisible).toBe(true)
              expect(state.showLoadingHint).toBe(false)
              expect(state.awaitingReveal).toBe(false)
            }

            const effect = reduceSessionSwitchEffectStep(state, input)
            state = effect.state

            // 不变量 B：流式输出期间绝不能隐藏列表或卡住加载遮罩
            if (input.isStreaming) {
              expect(state.isVisible).toBe(true)
              expect(state.showLoadingHint).toBe(false)
              expect(state.awaitingReveal).toBe(false)
            }

            // 不变量 C：加载中（isSessionLoading=true 且未在流式）绝不提前揭露空屏且不启用滚底兜底定时器
            if (!input.isStreaming && input.isSessionLoading && state.awaitingReveal) {
              expect(state.isVisible).toBe(false)
              expect(state.showLoadingHint).toBe(true)
              expect(effect.needsScrollSettleFallback).toBe(false)
            }

            // 不变量 D：数据已加载且父级滚底完成时，必须立刻完成揭示
            const isPreparing = Boolean(
              input.pendingSwitchSessionId &&
              input.pendingSwitchSessionId !== input.sessionId &&
              !input.isStreaming
            )
            if (
              !input.isStreaming &&
              !isPreparing &&
              !input.isSessionLoading &&
              input.sessionId !== null &&
              input.scrollSettledSessionId === input.sessionId
            ) {
              expect(state.awaitingReveal).toBe(false)
              expect(state.isVisible).toBe(true)
              expect(state.showLoadingHint).toBe(false)
            }
          } else if (op.kind === 'scroll_fallback_timeout') {
            const loading = lastInput.isSessionLoading
            const before = state
            const next = reduceScrollSettleFallback(state, loading)
            state = next.state
            // 加载中触发兜底超时必须无操作，绝不提前揭露空白屏
            if (loading && before.awaitingReveal) {
              expect(state.awaitingReveal).toBe(true)
              expect(state.isVisible).toBe(false)
            }
          } else {
            const loading = lastInput.isSessionLoading
            const before = state
            const next = reducePendingSwitchFallback(state, loading)
            state = next.state
            if (loading && before.wasPreparingSwitch) {
              expect(state.wasPreparingSwitch).toBe(true)
            }
          }
        }
      }),
      { numRuns: 200 }
    )
  })
})
