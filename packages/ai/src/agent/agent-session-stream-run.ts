import { streamText, stepCountIs, type LanguageModel, type ModelMessage, type ToolSet } from 'ai'
import { buildCachedSystemForStream } from '../middleware/middleware-factory'
import type { PromptCachingContext } from '../middleware/prompt-caching.types'
import { createAgentStreamTransform } from './agent-stream-smooth.util'
import { StreamAccumulator } from './stream-accumulator'
import { StreamChunkAdapter } from './stream-chunk.adapter'
import { ChunkType } from './stream-chunk.types'
import { StreamingAssistantCheckpoint } from './streaming-assistant-checkpoint'
import { flushReasonFromStreamChunk } from './streaming-assistant-flush.util'
import { abortAgentStreamSession } from './stream-session-guard'
import {
  AGENT_STREAM_FIRST_OUTPUT_TIMEOUT_MS,
  isAgentFirstOutputTimeoutError,
  runWithFirstOutputTimeout
} from './agent-stream-timeout'
import { buildToolCallRepairHandler } from './tool-call-repair.util'
import {
  encodeOpenAiThinkingInjectHeaders,
  runWithOpenAiThinkingInjectAsync,
  type OpenAiThinkingBodyInject
} from '../providers/reasoning/openai-thinking-inject'
import { prepareSystemPromptWithEpoch } from '../session-runtime/context-epoch'
import { attachDoomLoopObserver, createDoomLoopCallGate } from '../session-runtime'
import {
  emitTurnFinished,
  emitTurnStarted,
  needsProviderTurnContinuation
} from '../session-runtime/turn'
import { readProviderTurnMessages } from '../session-runtime/read-provider-turn-messages'
import { isNoOutputGeneratedError } from './no-output-generated-error.util'
import { isAgentStreamAbortError, logger } from '@baishou/shared'
import {
  startCompanionAskFromStreamInput,
  waitCompanionAskInflight
} from '../tools/companion-ask-stream.util'
import { extractLeakedCompanionAsk } from '../tools/leaked-companion-ask.util'
import {
  AgentSessionRuntimeRecorder,
  bridgeStreamChunkToRuntimeEvents,
  createSessionRuntimeBridgeState
} from './session-runtime-event'
import { dispatchChunkToCallbacks } from './agent-session-chunk-dispatch'
import { onAgentGateLifecycle } from './agent-gate-lifecycle'
import type { StreamChatCallbacks } from './agent-session.types'
import type { BaishouAgentGateSessionBuffer } from '../baishou-agent-gate/baishou-agent-gate-session-buffer'
import type { StreamChatOptions } from './agent-session.types'

export async function runAgentSessionStream(input: {
  options: StreamChatOptions
  callbacks?: StreamChatCallbacks
  model: LanguageModel
  messagesForModel: ModelMessage[]
  builtSystemPrompt: string
  enabledTools: Record<string, unknown>
  builtReasoning: {
    openAiThinkingInject?: OpenAiThinkingBodyInject
    providerOptions?: unknown
  }
  cachingCtx: PromptCachingContext
  enableRuntimeV2: boolean
  effectiveMaxSteps: number
  doomLoopThreshold: number
  sessionId: string
  mergedUserConfig: Record<string, unknown>
  gateSessionBuffer: BaishouAgentGateSessionBuffer
  runtimeRecorder: AgentSessionRuntimeRecorder
  recordRuntimeInterrupted: (reason: string) => void
  /** 从 streamChat 入口到发往模型前的本地准备耗时（ms），用于诊断区分本地准备与上游等待 */
  prepareMs?: number
}): Promise<{
  streamResult: unknown
  streamError: unknown
  accumulator: StreamAccumulator
  assistantCheckpoint: StreamingAssistantCheckpoint
  doomTripped: boolean
  systemForModel: string
}> {
  const {
    options,
    callbacks,
    model,
    messagesForModel,
    builtSystemPrompt,
    enabledTools,
    builtReasoning,
    cachingCtx,
    enableRuntimeV2,
    effectiveMaxSteps,
    doomLoopThreshold,
    sessionId,
    mergedUserConfig,
    gateSessionBuffer,
    runtimeRecorder,
    recordRuntimeInterrupted
  } = input
  const { sessionRepo, userMessageId, skipUserMessageRecording, abortSignal, provider, modelId } =
    options

  const hasSegmenter = typeof Intl !== 'undefined' && typeof Intl.Segmenter !== 'undefined'
  const cjkSegmenter = hasSegmenter
    ? new Intl.Segmenter('zh-CN', { granularity: 'word' })
    : undefined

  let systemForModel = ''
  if (!enableRuntimeV2) {
    systemForModel = prepareSystemPromptWithEpoch({
      sessionId,
      fullSystemPrompt: builtSystemPrompt
    }).systemPrompt
  }

  const accumulator = new StreamAccumulator()
  const assistantCheckpoint = new StreamingAssistantCheckpoint({
    sessionId,
    sessionRepo,
    userMessageId,
    skipUserMessageRecording,
    providerId: provider.config?.id ?? 'unknown',
    modelId,
    abortSignal,
    getSnapshot: () => ({
      accumulator,
      agentGateParts: gateSessionBuffer.buildPartDataList(),
      userConfig: mergedUserConfig as Record<string, unknown>
    })
  })
  const doomTripped = false
  const doomObserver = attachDoomLoopObserver({
    sessionId,
    threshold: doomLoopThreshold
  })
  const doomCallGate = createDoomLoopCallGate((toolName, args) =>
    doomObserver.observe(toolName, args)
  )
  let lastFinishReason = 'unknown'
  let turnToolCalls = 0
  const runtimeBridgeState = createSessionRuntimeBridgeState()

  const unsubGateFlush = onAgentGateLifecycle((event) => {
    if (event.type !== 'agent_gate.asked') return
    if (event.request.sessionId !== sessionId) return
    assistantCheckpoint.schedule('tool')
  })

  try {
    let invokeScanOffset = 0
    let minNextInvokePos = 0
    const adapter = new StreamChunkAdapter(accumulator, {
      onChunk: (chunk) => {
        if (chunk.type === ChunkType.TEXT_DELTA) {
          const fullText = accumulator.text
          const searchFrom = Math.max(minNextInvokePos, invokeScanOffset - 8)
          const hitIndex = fullText.indexOf('</invoke>', searchFrom)
          if (hitIndex === -1) {
            invokeScanOffset = fullText.length
          } else {
            const lastHit = fullText.lastIndexOf('</invoke>')
            minNextInvokePos = (lastHit >= hitIndex ? lastHit : hitIndex) + 9
            invokeScanOffset = fullText.length
            const leaked = extractLeakedCompanionAsk(fullText)
            if (leaked) {
              startCompanionAskFromStreamInput(
                enabledTools,
                {
                  toolName: 'companion_ask',
                  toolCallId: 'leaked-companion-ask',
                  input: leaked
                },
                sessionId
              )
            }
          }
        }
        if (chunk.type === ChunkType.TOOL_CALL) {
          turnToolCalls += 1
          doomCallGate.onToolCall(chunk)
          startCompanionAskFromStreamInput(enabledTools, chunk, sessionId)
        }
        if (chunk.type === ChunkType.TOOL_RESULT) {
          doomCallGate.onToolResult(chunk.toolCallId)
        }
        if (chunk.type === ChunkType.STEP_FINISH) {
          lastFinishReason = chunk.finishReason || lastFinishReason
        }
        dispatchChunkToCallbacks(chunk, callbacks)
        const runtimeEvents = bridgeStreamChunkToRuntimeEvents(sessionId, chunk, runtimeBridgeState)
        for (const event of runtimeEvents) {
          if (event.type === 'session.interrupted') {
            recordRuntimeInterrupted(event.reason)
          } else {
            runtimeRecorder.record(event)
          }
        }
        const flushReason = flushReasonFromStreamChunk(chunk.type)
        if (flushReason) assistantCheckpoint.schedule(flushReason)
      }
    })

    const injectHeaders = encodeOpenAiThinkingInjectHeaders(builtReasoning.openAiThinkingInject)

    const runOneStream = (
      messages: ModelMessage[],
      maxStepsThisTurn: number,
      systemPromptThisTurn: string,
      onFirstOutput?: () => void
    ) =>
      streamText({
        model,
        messages,
        system: buildCachedSystemForStream(systemPromptThisTurn, cachingCtx),
        allowSystemInMessages: true,
        tools: enabledTools as ToolSet,
        stopWhen: stepCountIs(maxStepsThisTurn),
        abortSignal,
        experimental_telemetry: { isEnabled: false },
        onError: () => {},
        experimental_repairToolCall: buildToolCallRepairHandler(),
        ...(injectHeaders ? { headers: injectHeaders } : {}),
        ...(builtReasoning.providerOptions
          ? { providerOptions: builtReasoning.providerOptions as never }
          : {}),
        experimental_transform: createAgentStreamTransform({
          chunking: cjkSegmenter,
          disableTimerSmoothing: options.disableTimerSmoothing,
          shouldDelayChunk: options.shouldDelayChunk,
          onFirstOutput
        }) as never
      })

    const consumeTurn = async (
      messages: ModelMessage[],
      maxStepsThisTurn: number,
      systemPromptThisTurn: string
    ) =>
      runWithFirstOutputTimeout({
        timeoutMs: AGENT_STREAM_FIRST_OUTPUT_TIMEOUT_MS,
        abort: () => abortAgentStreamSession(sessionId, options.streamClaimGeneration),
        run: async (markFirstOutput) =>
          runWithOpenAiThinkingInjectAsync(builtReasoning.openAiThinkingInject, async () => {
            const turnStream = runOneStream(
              messages,
              maxStepsThisTurn,
              systemPromptThisTurn,
              markFirstOutput
            )
            const consumed = await adapter.consumeStream(turnStream, {
              onFirstOutput: markFirstOutput
            })
            const leaked = extractLeakedCompanionAsk(accumulator.text)
            if (leaked) {
              startCompanionAskFromStreamInput(
                enabledTools,
                {
                  toolName: 'companion_ask',
                  toolCallId: 'leaked-companion-ask',
                  input: leaked
                },
                sessionId
              )
            }
            // HTTP 可能在 SDK 调用 execute 之前就结束；等用户答完再收尾，避免确认门被拆掉
            await waitCompanionAskInflight(sessionId)
            return { turnStream, consumed }
          })
      })

    let streamResult: Awaited<ReturnType<typeof runOneStream>> | undefined
    let streamError: unknown = null

    if (enableRuntimeV2) {
      const turnMessages: ModelMessage[] = [...messagesForModel]
      streamResult = undefined
      for (let turnIndex = 0; turnIndex < effectiveMaxSteps; turnIndex++) {
        if (abortSignal?.aborted || doomTripped) break
        const turned = prepareSystemPromptWithEpoch({
          sessionId,
          fullSystemPrompt: builtSystemPrompt
        })
        systemForModel = turned.systemPrompt
        emitTurnStarted(sessionId, turnIndex)
        turnToolCalls = 0
        lastFinishReason = 'unknown'
        try {
          const turnedStream = await consumeTurn(turnMessages, 1, turned.systemPrompt)
          streamResult = turnedStream.turnStream
          if (
            turnedStream.consumed.error &&
            !isNoOutputGeneratedError(turnedStream.consumed.error)
          ) {
            streamError = turnedStream.consumed.error
          }
        } catch (error) {
          if (isAgentFirstOutputTimeoutError(error) || isAgentStreamAbortError(error)) {
            streamError = error
          } else {
            streamError = error
          }
        }
        const continueNeeded = needsProviderTurnContinuation({
          finishReason: lastFinishReason,
          hadToolCalls: turnToolCalls > 0,
          turnIndex,
          maxSteps: effectiveMaxSteps,
          aborted: Boolean(abortSignal?.aborted) || isAgentStreamAbortError(streamError),
          doomLoopTripped: doomTripped,
          singleStepTurn: true
        })
        emitTurnFinished(sessionId, turnIndex, {
          finishReason: lastFinishReason,
          needsContinuation: continueNeeded
        })
        if (!continueNeeded || doomTripped || abortSignal?.aborted || streamError) break
        if (!streamResult) break
        try {
          const nextMessages = await readProviderTurnMessages(streamResult)
          if (nextMessages) {
            turnMessages.push(...(nextMessages as ModelMessage[]))
          } else {
            break
          }
        } catch {
          break
        }
      }
      if (!streamResult && !streamError) {
        if (!systemForModel) {
          systemForModel = prepareSystemPromptWithEpoch({
            sessionId,
            fullSystemPrompt: builtSystemPrompt
          }).systemPrompt
        }
        try {
          const fallback = await consumeTurn(messagesForModel, 1, systemForModel)
          streamResult = fallback.turnStream
          streamError = fallback.consumed.error
        } catch (error) {
          if (isAgentFirstOutputTimeoutError(error) || isAgentStreamAbortError(error)) {
            streamError = error
          } else {
            streamError = error
          }
        }
      }
    } else {
      try {
        const single = await consumeTurn(messagesForModel, effectiveMaxSteps, systemForModel)
        streamResult = single.turnStream
        streamError = single.consumed.error
      } catch (error) {
        if (isAgentFirstOutputTimeoutError(error) || isAgentStreamAbortError(error)) {
          streamError = error
        } else {
          streamError = error
        }
      }
    }

    const metrics = adapter.getMetrics()
    const prepareTag = typeof input.prepareMs === 'number' ? `准备=${input.prepareMs}ms, ` : ''
    if (streamError && !isAgentStreamAbortError(streamError)) {
      const errName = streamError instanceof Error ? streamError.name : typeof streamError
      const errMsg = streamError instanceof Error ? streamError.message : String(streamError)
      logger.warn(
        `[AgentSessionService] 流式异常: session=${sessionId}, model=${modelId}, ${prepareTag}TTFT=${metrics.timeToFirstToken}ms, err=${errName}: ${errMsg.slice(0, 200)}`
      )
    }
    logger.info(
      `[AgentSessionService] 性能指标: ${prepareTag}TTFT=${metrics.timeToFirstToken}ms, 总耗时=${metrics.totalDuration}ms, 速度=${metrics.tokensPerSecond} tok/s (窗口消息=${messagesForModel.length})`
    )

    return {
      streamResult,
      streamError,
      accumulator,
      assistantCheckpoint,
      doomTripped,
      systemForModel
    }
  } finally {
    unsubGateFlush()
  }
}
