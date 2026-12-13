import {
  createAgentStreamAbortError,
  isVisionModel,
  logger,
  normalizeReasoningEffortSetting,
  readProviderContentFilterDetail,
  type ReasoningEffortSetting
} from '@baishou/shared'
import { normalizeApiErrorObject } from '../providers/provider-api-error.util'
import { buildDefaultReasoningOptions } from '../providers/reasoning'
import { StreamChatOptions, StreamChatCallbacks } from './agent-session.types'
import { messageHasImageAttachments } from './attachment-content.builder'
import { resolveSessionAgentGate } from '../baishou-agent-gate/baishou-agent-gate-session.util'
import { BaishouAgentGateSessionBuffer } from '../baishou-agent-gate/baishou-agent-gate-session-buffer'
import type { IBaishouAgentGate } from '../baishou-agent-gate/baishou-agent-gate.service'
import { onAgentGateLifecycle } from './agent-gate-lifecycle'
import { AgentSessionRuntimeRecorder } from './session-runtime-event'
import { resolveSessionRuntimeProfile, DEFAULT_SESSION_MAX_STEPS } from '../session-runtime'
import {
  prefetchAgentSessionContextInputs,
  prepareAgentSessionContext,
  resolveAgentSessionMetadata
} from './agent-session-context'
import { buildAgentSessionToolsAndPrompt } from './agent-session-tools'
import { runAgentSessionStream } from './agent-session-stream-run'
import { finishAgentSessionStream } from './agent-session-stream-finish'
import { isAgentFirstOutputTimeoutError } from './agent-stream-timeout'
import {
  buildOverflowRecoveryCompressionConfig,
  isContextOverflowError
} from './compression-overflow.util'

export type { StreamChatOptions, StreamChatCallbacks } from './agent-session.types'

export class AgentSessionService {
  /**
   * 开启一个流式聊天会话。
   * 此方法会自动从数据库汇聚历史，并使用流式 SDK 发起调用。
   * 它的主要职责是拦截状态并驱动 StreamAccumulator，最后完成事务落盘。
   */
  async streamChat(options: StreamChatOptions, callbacks?: StreamChatCallbacks): Promise<void> {
    const {
      sessionId,
      provider,
      modelId,
      userConfig,
      attachments,
      abortSignal,
      agentGate: injectedAgentGate,
      persistBaishouAgentGateConfig,
      maxSteps: maxStepsOption,
      sessionRuntimeV2: sessionRuntimeV2Option
    } = options

    let sessionAgentGate: IBaishouAgentGate | undefined
    const gateSessionBuffer = new BaishouAgentGateSessionBuffer()
    const runtimeProfile = resolveSessionRuntimeProfile({
      userConfig,
      options: {
        sessionRuntimeV2: sessionRuntimeV2Option,
        maxSteps: maxStepsOption
      }
    })
    const enableRuntimeV2 = runtimeProfile.sessionRuntimeV2 === true
    const effectiveMaxSteps = runtimeProfile.maxSteps ?? DEFAULT_SESSION_MAX_STEPS
    const interruptOnGateReject = runtimeProfile.interruptOnGateReject === true
    const doomLoopThreshold = runtimeProfile.doomLoopThreshold ?? 3
    const unsubGateBuffer = onAgentGateLifecycle((event) => {
      if (event.type === 'agent_gate.allowlist_changed') return
      if (event.type === 'agent_gate.asked' && event.request.sessionId !== sessionId) return
      if (event.type === 'agent_gate.replied' && event.sessionId !== sessionId) return
      gateSessionBuffer.handleEvent(event)
    })
    const onAbortCancelGate = () => {
      sessionAgentGate?.cancelSession(sessionId, 'stream aborted')
    }
    abortSignal?.addEventListener('abort', onAbortCancelGate, { once: true })

    const runtimeRecorder = new AgentSessionRuntimeRecorder()
    let runtimeInterruptedRecorded = false
    const recordRuntimeInterrupted = (reason: string) => {
      if (runtimeInterruptedRecorded) return
      runtimeInterruptedRecorded = true
      runtimeRecorder.record({
        type: 'session.interrupted',
        sessionId,
        reason,
        timestamp: Date.now()
      })
    }
    const onAbortRuntime = () => recordRuntimeInterrupted('aborted')
    abortSignal?.addEventListener('abort', onAbortRuntime, { once: true })

    const streamChatStartMs = Date.now()
    try {
      const { gate: sessionAgentGateResolved } = resolveSessionAgentGate({
        agentGate: injectedAgentGate,
        userConfig,
        persistBaishouAgentGateConfig
      })
      sessionAgentGate = sessionAgentGateResolved

      const sessionMetadata = await resolveAgentSessionMetadata({
        options,
        sessionAgentGate
      })

      const preloadedInstructionState =
        sessionMetadata.sessionObj && 'instructionState' in sessionMetadata.sessionObj
          ? sessionMetadata.sessionObj.instructionState
          : undefined

      const [{ enabledTools, builtSystemPrompt }, prefetchedContextInputs] = await Promise.all([
        buildAgentSessionToolsAndPrompt({
          options,
          sessionAgentGate,
          mergedUserConfig: sessionMetadata.mergedUserConfig,
          effectiveSystemPrompt: sessionMetadata.effectiveSystemPrompt,
          assistantKind: sessionMetadata.assistantKind,
          injectMessageTime: sessionMetadata.injectMessageTime,
          configRecentCount: sessionMetadata.configRecentCount,
          vaultId: sessionMetadata.vaultId,
          vaultName: sessionMetadata.vaultName,
          saveDiaryBeforeCompression: sessionMetadata.saveDiaryBeforeCompression,
          interruptOnGateReject,
          preloadedInstructionState
        }),
        prefetchAgentSessionContextInputs(options, sessionMetadata)
      ])

      const prepared = await prepareAgentSessionContext({
        options,
        sessionAgentGate,
        prebuiltMetadata: sessionMetadata,
        builtSystemPrompt,
        enabledTools,
        prefetchedContextInputs
      })

      if (
        attachments?.length &&
        messageHasImageAttachments(attachments) &&
        !isVisionModel(modelId, provider.config?.id ?? provider.config?.type)
      ) {
        throw new Error('VISION_NOT_SUPPORTED')
      }

      const lastUserMsg = [...prepared.messagesForModel].reverse().find((m) => m.role === 'user')
      if (lastUserMsg) {
        const content = lastUserMsg.content
        const isEmptyUserContent =
          content === '' ||
          (Array.isArray(content) && content.length === 0) ||
          (Array.isArray(content) &&
            content.every(
              (part) =>
                typeof part === 'object' &&
                part !== null &&
                'type' in part &&
                (part as { type?: string; text?: string }).type === 'text' &&
                !(part as { text?: string }).text?.trim()
            ))
        if (isEmptyUserContent) {
          throw new Error('无法发送：用户消息内容为空（附件可能未能正确读取）')
        }
      }

      runtimeRecorder.record({
        type: 'session.prompt_admitted',
        sessionId,
        userMessageId: options.userMessageId,
        sessionKind: 'companion',
        timestamp: Date.now()
      })

      const cachingCtx = {
        providerType: prepared.effectiveProviderType,
        providerId: provider.config?.id,
        modelId,
        sessionId,
        baseUrl: provider.config?.baseUrl
      }

      const reasoningEffortSetting = normalizeReasoningEffortSetting(
        prepared.mergedUserConfig?.['reasoningEffort'] ??
          prepared.mergedUserConfig?.['reasoningEffortDefault']
      ) as ReasoningEffortSetting
      const budgetRaw = prepared.mergedUserConfig?.['reasoningBudgetTokens']
      const budgetTokens =
        typeof budgetRaw === 'number'
          ? budgetRaw
          : typeof budgetRaw === 'string' && budgetRaw.trim()
            ? Number(budgetRaw)
            : undefined
      const builtReasoning = buildDefaultReasoningOptions({
        modelId,
        providerType: prepared.effectiveProviderType,
        baseUrl: provider.config?.baseUrl,
        effort: reasoningEffortSetting,
        budgetTokens,
        hasTools: Boolean(enabledTools && Object.keys(enabledTools).length > 0)
      })

      const prepareMs = Date.now() - streamChatStartMs
      logger.info(
        `[AgentSessionService] 准备就绪: session=${sessionId}, model=${modelId}, rawMsgs=${prefetchedContextInputs.sessionMessages.length}, windowMsgs=${prepared.dbHistory.length}, modelMsgs=${prepared.messagesForModel.length}, compressed=${prepared.compressedDuringPrepare}, prepare=${prepareMs}ms`
      )
      let activePrepared = prepared
      let streamed = await runAgentSessionStream({
        options,
        callbacks,
        model: activePrepared.model,
        messagesForModel: activePrepared.messagesForModel,
        builtSystemPrompt,
        enabledTools,
        builtReasoning,
        cachingCtx,
        enableRuntimeV2,
        effectiveMaxSteps,
        doomLoopThreshold,
        sessionId,
        mergedUserConfig: activePrepared.mergedUserConfig,
        gateSessionBuffer,
        runtimeRecorder,
        recordRuntimeInterrupted,
        prepareMs
      })

      // 响应式溢出自愈（对齐 opencode overflow auto-compaction）：
      // 若供应商返回上下文长度溢出且尚未向前端输出任何正文/工具片段，自动强制压缩一次并透明重试一次
      const emittedNothingYet =
        !streamed.accumulator.sanitizedText.trim() &&
        !streamed.accumulator.reasoning.trim() &&
        streamed.accumulator.toolCalls.length === 0
      if (
        streamed.streamError &&
        emittedNothingYet &&
        !abortSignal?.aborted &&
        isContextOverflowError(streamed.streamError)
      ) {
        logger.warn(
          `[AgentSessionService] Session(${sessionId}) hit provider context overflow before output; triggering single emergency compaction + retry.`
        )
        const freshInputs = await prefetchAgentSessionContextInputs(options, sessionMetadata)
        const retryPrepared = await prepareAgentSessionContext({
          options,
          sessionAgentGate,
          prebuiltMetadata: sessionMetadata,
          builtSystemPrompt,
          enabledTools,
          prefetchedContextInputs: {
            ...freshInputs,
            compressionConfig: buildOverflowRecoveryCompressionConfig(freshInputs.compressionConfig)
          }
        })
        if (
          retryPrepared.compressedDuringPrepare ||
          retryPrepared.messagesForModel.length < activePrepared.messagesForModel.length
        ) {
          activePrepared = retryPrepared
          streamed = await runAgentSessionStream({
            options,
            callbacks,
            model: activePrepared.model,
            messagesForModel: activePrepared.messagesForModel,
            builtSystemPrompt,
            enabledTools,
            builtReasoning,
            cachingCtx,
            enableRuntimeV2,
            effectiveMaxSteps,
            doomLoopThreshold,
            sessionId,
            mergedUserConfig: activePrepared.mergedUserConfig,
            gateSessionBuffer,
            runtimeRecorder,
            recordRuntimeInterrupted
          })
        }
      }

      await finishAgentSessionStream({
        options,
        callbacks,
        streamResult: streamed.streamResult,
        streamError: streamed.streamError,
        accumulator: streamed.accumulator,
        assistantCheckpoint: streamed.assistantCheckpoint,
        doomTripped: streamed.doomTripped,
        dbHistory: activePrepared.dbHistory,
        builtSystemPrompt,
        systemForModel: streamed.systemForModel,
        enabledTools,
        mergedUserConfig: activePrepared.mergedUserConfig,
        gateSessionBuffer,
        runtimeRecorder,
        recordRuntimeInterrupted
      })
    } catch (e: unknown) {
      const normalized = normalizeApiErrorObject(e)
      const err = normalized instanceof Error ? normalized : new Error(String(e))
      const aborted = !isAgentFirstOutputTimeoutError(err) && abortSignal?.aborted === true
      if (!aborted) {
        runtimeRecorder.record({
          type: 'session.stream_finished',
          sessionId,
          success: false,
          error: err.message,
          timestamp: Date.now()
        })
      }
      if (!aborted) {
        const filterDetail = readProviderContentFilterDetail(err)
        logger.error(
          '[AgentSessionService] Error in streamChat:',
          filterDetail ? `${err.message} (${filterDetail})` : err.message
        )
        if (err.stack) {
          logger.error('[AgentSessionService] Stack:', err.stack)
        }
      }
      if (!aborted && (e as { cause?: unknown })?.cause) {
        logger.error('[AgentSessionService] Cause:', {
          cause: String((e as { cause?: unknown }).cause)
        })
      }
      if ((e as { url?: string })?.url) {
        logger.error('[AgentSessionService] Failing URL:', (e as { url?: string }).url)
      }
      if ((e as { statusCode?: number })?.statusCode) {
        logger.error(
          '[AgentSessionService] HTTP status:',
          (e as { statusCode?: number }).statusCode
        )
      }
      if (!aborted && (e as { responseHeaders?: unknown })?.responseHeaders) {
        logger.error(
          '[AgentSessionService] Response headers:',
          JSON.stringify((e as { responseHeaders?: unknown }).responseHeaders)
        )
      }
      if (!aborted) {
        callbacks?.onError?.(err)
      }
      throw aborted ? createAgentStreamAbortError() : err
    } finally {
      unsubGateBuffer()
      abortSignal?.removeEventListener('abort', onAbortCancelGate)
      abortSignal?.removeEventListener('abort', onAbortRuntime)
      // 只保留用户还没答完的 companion_ask；其他挂起门控随流结束一起清掉
      sessionAgentGate?.cancelSession(sessionId, 'stream ended', {
        keepRequest: (request) => request.action === 'companion_ask'
      })
    }
  }
}
