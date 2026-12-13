import {
  createAgentStreamAbortError,
  createProviderContentFilterError,
  isAgentStreamAbortError,
  isAgentGateRejectedError,
  isAutoInjectCurrentTimeEnabled,
  isContentFilterFinishReason,
  logger,
  readProviderContentFilterDetail
} from '@baishou/shared'
import { isAgentFirstOutputTimeoutError, isAgentStreamUserAborted } from './agent-stream-timeout'
import {
  UNEXPECTED_AGENT_STREAM_ABORT_MESSAGE,
  applyFailedIncompleteToolResults,
  applyRejectedCompanionAskResults,
  shouldReportAgentStreamAsError
} from './companion-ask-reject.util'
import { persistResult } from './agent-session-persist'
import { shouldPersistPartialAssistantAfterStop } from './persist-aborted-assistant.util'
import {
  isAgentStreamClaimDiscardingOutput,
  isAgentStreamSessionClaimActive
} from './stream-session-guard'
import { estimateEnabledToolsTokens } from './context-compression.utils'
import { maybeScheduleIdleCompactionPrecompute } from './idle-compaction-precompute.service'
import { isNoOutputGeneratedError } from './no-output-generated-error.util'
import { normalizeApiErrorObject } from '../providers/provider-api-error.util'
import { prepareSystemPromptWithEpoch } from '../session-runtime/context-epoch'
import type { MessageWithParts } from './message.adapter'
import type { StreamAccumulator } from './stream-accumulator'
import type { StreamingAssistantCheckpoint } from './streaming-assistant-checkpoint'
import type { StreamChatCallbacks, StreamChatOptions } from './agent-session.types'
import type { AgentSessionRuntimeRecorder } from './session-runtime-event'
import type { BaishouAgentGateSessionBuffer } from '../baishou-agent-gate/baishou-agent-gate-session-buffer'

export async function finishAgentSessionStream(input: {
  options: StreamChatOptions
  callbacks?: StreamChatCallbacks
  streamResult: unknown
  streamError: unknown
  accumulator: StreamAccumulator
  assistantCheckpoint: StreamingAssistantCheckpoint
  doomTripped: boolean
  dbHistory: MessageWithParts[]
  builtSystemPrompt: string
  /** 本轮实际发给模型的 ContextEpoch 对齐后 system prompt（供 80% 静默预压缩精确命中前缀缓存） */
  systemForModel?: string
  enabledTools?: Record<string, unknown>
  mergedUserConfig: Record<string, unknown>
  gateSessionBuffer: BaishouAgentGateSessionBuffer
  runtimeRecorder: AgentSessionRuntimeRecorder
  recordRuntimeInterrupted: (reason: string) => void
}): Promise<void> {
  const {
    options,
    callbacks,
    streamResult,
    accumulator,
    assistantCheckpoint,
    doomTripped,
    dbHistory,
    builtSystemPrompt,
    systemForModel,
    enabledTools,
    mergedUserConfig,
    gateSessionBuffer,
    runtimeRecorder,
    recordRuntimeInterrupted
  } = input
  let { streamError } = input
  const {
    sessionId,
    userText,
    sessionRepo,
    snapshotRepo,
    provider,
    modelId,
    skipUserMessageRecording,
    userMessageId,
    streamClaimGeneration,
    flushSessionToDisk,
    systemModels,
    abortSignal
  } = options

  const discardedForTeardown = isAgentStreamClaimDiscardingOutput(sessionId, streamClaimGeneration)
  if (discardedForTeardown) {
    recordRuntimeInterrupted('runtime_teardown')
    logger.info(
      `[AgentSessionService] Skip persist for session ${sessionId}: aborted for database/storage teardown`
    )
    await assistantCheckpoint.discard({ skipDbWrite: true })
    return
  }

  const userAborted = isAgentStreamUserAborted({
    streamError,
    abortSignalAborted: Boolean(abortSignal?.aborted),
    doomTripped
  })

  if (isNoOutputGeneratedError(streamError)) {
    streamError = null
  }

  const hasModelOutput =
    Boolean(accumulator.sanitizedText.trim()) ||
    Boolean(accumulator.reasoning.trim()) ||
    accumulator.toolCalls.length > 0 ||
    gateSessionBuffer.buildPartDataList().length > 0

  const accumulatorMeta = accumulator as StreamAccumulator & {
    finishReason?: string | null
    rawFinishReason?: string | null
    providerFinishMessage?: string | null
    promptBlockReason?: string | null
  }
  const blockedByContentFilter =
    isContentFilterFinishReason(accumulatorMeta.finishReason, accumulatorMeta.rawFinishReason) ||
    Boolean(accumulatorMeta.promptBlockReason)

  if (userAborted) {
    streamError = isAgentStreamAbortError(streamError) ? streamError : createAgentStreamAbortError()
  } else if (streamError && !isAgentStreamAbortError(streamError)) {
    streamError = normalizeApiErrorObject(streamError)
  } else if (!streamError && blockedByContentFilter) {
    const filterDetail = [
      accumulatorMeta.promptBlockReason
        ? `promptBlockReason=${accumulatorMeta.promptBlockReason}`
        : '',
      accumulatorMeta.finishReason ? `finishReason=${accumulatorMeta.finishReason}` : '',
      accumulatorMeta.rawFinishReason ? `rawFinishReason=${accumulatorMeta.rawFinishReason}` : '',
      accumulatorMeta.providerFinishMessage
        ? `finishMessage=${accumulatorMeta.providerFinishMessage}`
        : ''
    ]
      .filter(Boolean)
      .join(', ')
    streamError = createProviderContentFilterError(filterDetail)
  } else if (!streamError && !hasModelOutput) {
    streamError = new Error(
      options.attachments?.length
        ? '模型未返回任何内容，请检查附件格式或稍后重试'
        : '模型未返回任何内容，可能是服务商暂时无响应或内容被过滤，请稍后重试'
    )
  }

  if (isAgentGateRejectedError(streamError) || userAborted) {
    applyRejectedCompanionAskResults(accumulator.timeline)
  } else if (streamError && shouldReportAgentStreamAsError(streamError, { userAborted })) {
    const failMessage =
      isAgentStreamAbortError(streamError) && !userAborted
        ? UNEXPECTED_AGENT_STREAM_ABORT_MESSAGE
        : streamError instanceof Error
          ? streamError.message
          : String(streamError)
    applyFailedIncompleteToolResults(accumulator.timeline, failMessage)
    if (isAgentStreamAbortError(streamError) && !userAborted) {
      streamError = new Error(UNEXPECTED_AGENT_STREAM_ABORT_MESSAGE)
    }
  }

  if (streamError && !userAborted && shouldReportAgentStreamAsError(streamError, { userAborted })) {
    const detail = readProviderContentFilterDetail(streamError)
    const msg = streamError instanceof Error ? streamError.message : String(streamError)
    logger.warn(
      '[AgentSessionService] Stream encountered a fatal error:',
      detail ? `${msg} (${detail})` : msg
    )
  }

  if (
    streamClaimGeneration !== undefined &&
    !isAgentStreamSessionClaimActive(sessionId, streamClaimGeneration)
  ) {
    recordRuntimeInterrupted('superseded')
    let shouldPreserveSupersededTurn = false
    if (hasModelOutput && userMessageId && typeof sessionRepo.getMessageById === 'function') {
      try {
        const parentUserMsg = await sessionRepo.getMessageById(userMessageId)
        if (parentUserMsg && typeof parentUserMsg.orderIndex === 'number') {
          const recentMessages = await sessionRepo.getMessagesBySession(sessionId, 50)
          const hasSubsequentUserTurn = recentMessages.some(
            (m: { id?: string; role?: string; orderIndex?: number }) =>
              m.role === 'user' &&
              m.id !== userMessageId &&
              typeof m.orderIndex === 'number' &&
              m.orderIndex >= parentUserMsg.orderIndex
          )
          const hasExistingAssistantReply = recentMessages.some(
            (m: { id?: string; role?: string; orderIndex?: number }) =>
              m.role === 'assistant' &&
              m.id !== assistantCheckpoint.assistantMessageId &&
              typeof m.orderIndex === 'number' &&
              m.orderIndex > parentUserMsg.orderIndex
          )
          shouldPreserveSupersededTurn = hasSubsequentUserTurn && !hasExistingAssistantReply
        }
      } catch {
        shouldPreserveSupersededTurn = false
      }
    }

    if (!shouldPreserveSupersededTurn) {
      logger.info(`[AgentSessionService] Skip persist for session ${sessionId}: stream superseded`)
      await assistantCheckpoint.discard()
      return
    }

    logger.info(
      `[AgentSessionService] Preserving completed/partial assistant output for session ${sessionId} before subsequent user turn`
    )
    const supersededAssistantMessageId = (await assistantCheckpoint.drain()) ?? undefined
    await persistResult({
      sessionId,
      rawUserText: userText,
      streamResult: streamResult as Parameters<typeof persistResult>[0]['streamResult'],
      accumulator,
      sessionRepo,
      snapshotRepo,
      provider,
      modelId,
      skipUserMessageRecording,
      userMessageId,
      streamError,
      dbHistory,
      systemPrompt: builtSystemPrompt,
      namingModelConfigured: systemModels?.namingModelConfigured,
      namingProvider: systemModels?.namingProvider,
      namingModelId: systemModels?.namingModelId,
      namingReasoningEffort: systemModels?.namingReasoningEffort,
      flushSessionToDisk,
      userConfig: mergedUserConfig,
      agentGateParts: gateSessionBuffer.buildPartDataList(),
      existingAssistantMessageId: supersededAssistantMessageId,
      userAborted: true
    })
    return
  }

  if (
    userAborted &&
    !shouldPersistPartialAssistantAfterStop({
      userAborted: true,
      doomTripped: false,
      superseded: false,
      hasModelOutput
    })
  ) {
    logger.info(
      `[AgentSessionService] Skip persist for session ${sessionId}: user aborted with no output`
    )
    await assistantCheckpoint.discard()
    callbacks?.onFinish?.({
      messageId: undefined,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadInputTokens: 0,
      cacheWriteInputTokens: 0,
      costMicros: 0
    })
    return
  }

  const existingAssistantMessageId = (await assistantCheckpoint.drain()) ?? undefined
  const usageResult = await persistResult({
    sessionId,
    rawUserText: userText,
    streamResult: streamResult as Parameters<typeof persistResult>[0]['streamResult'],
    accumulator,
    sessionRepo,
    snapshotRepo,
    provider,
    modelId,
    skipUserMessageRecording,
    userMessageId,
    streamError,
    dbHistory,
    systemPrompt: builtSystemPrompt,
    namingModelConfigured: systemModels?.namingModelConfigured,
    namingProvider: systemModels?.namingProvider,
    namingModelId: systemModels?.namingModelId,
    namingReasoningEffort: systemModels?.namingReasoningEffort,
    flushSessionToDisk,
    userConfig: mergedUserConfig,
    agentGateParts: gateSessionBuffer.buildPartDataList(),
    existingAssistantMessageId,
    userAborted
  })

  if (
    streamError &&
    shouldReportAgentStreamAsError(streamError, { userAborted }) &&
    (!abortSignal?.aborted || isAgentFirstOutputTimeoutError(streamError))
  ) {
    const errObj = streamError instanceof Error ? streamError : new Error(String(streamError))
    runtimeRecorder.record({
      type: 'session.stream_finished',
      sessionId,
      success: false,
      error: errObj.message,
      timestamp: Date.now()
    })
    callbacks?.onError?.(errObj)
  } else if (
    !streamError ||
    userAborted ||
    !shouldReportAgentStreamAsError(streamError, { userAborted })
  ) {
    runtimeRecorder.record({
      type: 'session.stream_finished',
      sessionId,
      success: true,
      messageId: usageResult.assistantMessageId,
      usage: {
        inputTokens: usageResult.inputTokens,
        outputTokens: usageResult.outputTokens,
        cacheReadInputTokens: usageResult.cacheReadInputTokens,
        cacheWriteInputTokens: usageResult.cacheWriteInputTokens
      },
      timestamp: Date.now()
    })
    // 先行通知 UI 结束流式态，再执行后台预压缩水位评估，避免收尾阶段查库与估算拖慢气泡落地
    callbacks?.onFinish?.({
      messageId: usageResult.assistantMessageId,
      inputTokens: usageResult.inputTokens,
      outputTokens: usageResult.outputTokens,
      cacheReadInputTokens: usageResult.cacheReadInputTokens,
      cacheWriteInputTokens: usageResult.cacheWriteInputTokens,
      costMicros: usageResult.costMicros
    })
  }

  // 普通对话轮末尾严禁原地改写历史 tool payload，保持历史 100% append-only 以吃满云端前缀 KV 缓存；
  // 剪枝仅在临近压缩阈值的 Stage-1 pre-compress 与完成摘要压缩落盘后执行。
  if (!streamError && !userAborted && !doomTripped) {
    const wrapMessageTime = isAutoInjectCurrentTimeEnabled(
      Array.isArray(mergedUserConfig['disabledToolIds'])
        ? (mergedUserConfig['disabledToolIds'] as string[])
        : undefined
    )
    const recentCount =
      typeof mergedUserConfig['recentCount'] === 'number'
        ? mergedUserConfig['recentCount']
        : undefined
    const compressionModelId =
      typeof mergedUserConfig['compressionModelId'] === 'string' &&
      mergedUserConfig['compressionModelId'].trim()
        ? mergedUserConfig['compressionModelId'].trim()
        : undefined
    const precomputeSystemPrompt =
      systemForModel?.trim() ||
      (builtSystemPrompt
        ? prepareSystemPromptWithEpoch({ sessionId, fullSystemPrompt: builtSystemPrompt })
            .systemPrompt
        : builtSystemPrompt)

    try {
      await maybeScheduleIdleCompactionPrecompute({
        sessionId,
        provider,
        modelId,
        compressionModelId,
        sessionRepo,
        snapshotRepo,
        builtSystemPrompt: precomputeSystemPrompt,
        enabledTools,
        toolsTokens: estimateEnabledToolsTokens(enabledTools),
        userConfig: mergedUserConfig,
        recentCount,
        wrapMessageTime,
        streamError,
        userAborted,
        doomTripped,
        hasToolCalls: accumulator.toolCalls.length > 0,
        lastTurnInputTokens: usageResult.inputTokens,
        lastTurnOutputTokens: usageResult.outputTokens
      })
    } catch (err: unknown) {
      const detail = err instanceof Error ? err.message : String(err)
      logger.warn(`[AgentSessionService] Failed to schedule idle precompute: ${detail}`)
    }
  }
}
