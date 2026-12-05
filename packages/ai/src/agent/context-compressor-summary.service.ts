import { stepCountIs, streamText, type ToolSet } from 'ai'
import { IAIProvider } from '../providers/provider.interface'
import { isAgentStreamAbortError, logger, resolveTemperatureForModel } from '@baishou/shared'
import { buildSmallTaskReasoningOptions, isOfficialOpenAiBaseUrl } from '../providers/reasoning'
import {
  encodeOpenAiThinkingInjectHeaders,
  runWithOpenAiThinkingInjectAsync
} from '../providers/reasoning/openai-thinking-inject'
import { extractApiErrorMessage } from '../providers/provider-api-error.util'
import { MessageWithParts } from './message.adapter'
import {
  estimateEnabledToolsTokens,
  extractMessageText,
  usableContextTokens,
  type SessionCompressionConfig
} from './context-compression.utils'
import { SUMMARY_OUTPUT_RESERVE_TOKENS } from './compression.constants'
import { isContextOverflowError } from './compression-overflow.util'
import { consumeCompressionModelStream } from './compression-stream.utils'
import { consumeSilentCompressionStream } from './silent-compression-stream.helper'
import { isNoOutputGeneratedError } from './no-output-generated-error.util'
import {
  AGENT_STREAM_FIRST_OUTPUT_TIMEOUT_MS,
  isAgentFirstOutputTimeoutError,
  runWithFirstOutputTimeout
} from './agent-stream-timeout'
import { abortAgentStreamSession } from './stream-session-guard'
import {
  wrapLanguageModelWithMiddlewares,
  buildCachedSystemForStream
} from '../middleware/middleware-factory'
import {
  buildHeterogeneousCompressionRequest,
  buildPartnerSelfCompactionRequest,
  shouldUsePartnerSelfCompaction,
  stripPartnerSessionMemoryEnvelope,
  type BuiltCompactionModelRequest
} from './partner-self-compaction.helper'

/** 压缩模型流式生成的结果；null 表示模型没有产出可用的摘要。 */
export type GeneratedCompressionSummary = {
  text: string
  reasoning?: string
  completionTokens: number
  thoughtDurationMs: number
  summaryDurationMs: number
}

export interface GenerateCompressionSummaryOptions {
  wrapMessageTime?: boolean
  streamClaimGeneration?: number
  /** 当前会话伙伴完整系统提示词（Partner Self-Compaction 直接复用以命中 Prompt Cache） */
  partnerSystemPrompt?: string
  /** 与主对话一致的工具定义（Partner Self-Compaction 透传纯 Schema 以命中 tools+system+messages 前缀缓存） */
  enabledTools?: Record<string, unknown>
  /** 当前主对话模型 ID（用于判定是否启用伙伴自压缩） */
  dialogueModelId?: string
  /** 显式指定的压缩模型 ID（若与 dialogueModelId 不同则走异构压缩兼容分支） */
  compressionModelId?: string
  /** 上一份快照元信息（用于增量自压缩构造一致的 `<partner-session-memory>` 前缀） */
  priorSnapshot?: {
    id?: number | string | null
    coveredUpToMessageId?: string | null
    createdAt?: Date | string | number | null
  } | null
  /** 后台静默预压缩：不广播前端压缩进度生命周期事件 */
  silentLifecycle?: boolean
}

/** 构造与主对话逐字段一致但剥离 execute 的纯 Schema 工具集，对齐前缀缓存且杜绝压缩期间误执行工具 */
export function buildSchemaOnlyToolsForCompaction(
  enabledTools?: Record<string, unknown>
): ToolSet | undefined {
  if (!enabledTools) return undefined
  const entries = Object.entries(enabledTools)
  if (entries.length === 0) return undefined
  const schemaOnly: Record<string, unknown> = {}
  for (const [name, definition] of entries) {
    if (!definition || typeof definition !== 'object') continue
    const { execute: _execute, ...rest } = definition as Record<string, unknown>
    schemaOnly[name] = rest
  }
  return Object.keys(schemaOnly).length > 0 ? (schemaOnly as ToolSet) : undefined
}

/** 仅对 Anthropic / OpenAI 官方接口透传 toolChoice: 'none'，避免兼容网关与推理模型因不支持该字段报错 */
export function shouldPassToolChoiceNoneForCompaction(
  providerType: string,
  baseUrl?: string
): boolean {
  const type = (providerType || '').toLowerCase()
  if (type === 'anthropic' || type === 'openai-responses') return true
  if (!type || type === 'openai') {
    return isOfficialOpenAiBaseUrl(baseUrl)
  }
  return false
}

function readErrorStatusCode(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined
  const record = error as { statusCode?: unknown; status?: unknown; cause?: unknown }
  if (typeof record.statusCode === 'number' && Number.isFinite(record.statusCode)) {
    return record.statusCode
  }
  if (typeof record.status === 'number' && Number.isFinite(record.status)) {
    return record.status
  }
  if (record.cause && typeof record.cause === 'object') {
    return readErrorStatusCode(record.cause)
  }
  return undefined
}

/** 判定是否为兼容网关因 tools / toolChoice 参数触发的 400 类请求拒绝（排除中断、超时与上下文溢出） */
export function isCompactionToolsParamError(error: unknown): boolean {
  if (
    !error ||
    isAgentStreamAbortError(error) ||
    isAgentFirstOutputTimeoutError(error) ||
    isContextOverflowError(error)
  ) {
    return false
  }
  const statusCode = readErrorStatusCode(error)
  if (statusCode === 400 || statusCode === 422) {
    return true
  }
  const detail = [extractApiErrorMessage(error), error instanceof Error ? error.message : ''].join(
    ' '
  )
  return /\b(tool[_ ]?choice|toolChoice)\b|\btools?\b[^.\n]{0,60}\b(not supported|unsupported|invalid|unknown|unexpected|rejected|disallowed)\b|\b(invalid|unsupported|unexpected|unknown)\b[^.\n]{0,60}\btools?\b/i.test(
    detail
  )
}

/**
 * 调用压缩模型生成记忆手札 / 摘要文本。
 * - 默认（`!compressionModelId || compressionModelId === dialogueModelId`）启用 Partner Self-Compaction：
 *   100% 复用伙伴 `builtSystemPrompt`、`tools` 定义与 `MessageAdapter` 消息前缀（含真实窗口图片），以伙伴第一视角撰写手札；
 * - 异构压缩小模型（`compressionModelId !== dialogueModelId`）保留兼容分支并升级提示词与图片回溯索引。
 */
export async function generateCompressionSummaryText(
  provider: IAIProvider,
  modelId: string,
  sessionId: string,
  toCompress: MessageWithParts[],
  compressionConfig: SessionCompressionConfig,
  priorSummaryText: string | null,
  providerType: string,
  abortSignal?: AbortSignal,
  options?: GenerateCompressionSummaryOptions
): Promise<GeneratedCompressionSummary | null> {
  const providerId = provider.config?.id
  const baseUrl = provider.config?.baseUrl
  const baseModel = provider.getLanguageModel(modelId, { sessionId })
  const model = wrapLanguageModelWithMiddlewares(baseModel, {
    providerType,
    providerId,
    modelId,
    sessionId,
    baseUrl
  })
  const wrapMessageTime = options?.wrapMessageTime !== false

  const usableWindow = usableContextTokens(
    compressionConfig.modelContextWindow ?? 0,
    compressionConfig.reservedTokens
  )
  const maxInputTokens =
    usableWindow > SUMMARY_OUTPUT_RESERVE_TOKENS
      ? usableWindow - SUMMARY_OUTPUT_RESERVE_TOKENS
      : undefined

  const usePartnerSelf = shouldUsePartnerSelfCompaction({
    modelId,
    dialogueModelId: options?.dialogueModelId,
    compressionModelId: options?.compressionModelId
  })
  const compactionTools = usePartnerSelf
    ? buildSchemaOnlyToolsForCompaction(options?.enabledTools)
    : undefined
  const toolsTokens = compactionTools ? estimateEnabledToolsTokens(options?.enabledTools) : 0

  const builtRequest = usePartnerSelf
    ? await buildPartnerSelfCompactionRequest({
        sessionId,
        modelId,
        providerType,
        partnerSystemPrompt: options?.partnerSystemPrompt,
        toCompress,
        priorSummaryText,
        priorSnapshot: options?.priorSnapshot,
        compressionConfig,
        wrapMessageTime,
        maxInputTokens,
        toolsTokens
      })
    : buildHeterogeneousCompressionRequest({
        toCompress,
        priorSummaryText,
        compressionConfig,
        wrapMessageTime,
        maxInputTokens
      })

  if (!builtRequest) return null

  const builtReasoning = buildSmallTaskReasoningOptions({
    modelId,
    providerType,
    baseUrl
  })
  const activeCompactionTools = builtRequest.mode === 'partner-self' ? compactionTools : undefined
  const passToolChoiceNone =
    Boolean(activeCompactionTools) && shouldPassToolChoiceNoneForCompaction(providerType, baseUrl)

  let streamed: Awaited<ReturnType<typeof consumeCompressionModelStream>>
  const localAbortController = new AbortController()
  const onCallerAbort = () => localAbortController.abort()
  if (abortSignal) {
    if (abortSignal.aborted) {
      localAbortController.abort()
    } else {
      abortSignal.addEventListener('abort', onCallerAbort, { once: true })
    }
  }

  const runCompactionAttempt = (request: BuiltCompactionModelRequest, attachTools: boolean) =>
    runWithFirstOutputTimeout({
      timeoutMs: AGENT_STREAM_FIRST_OUTPUT_TIMEOUT_MS,
      abort: () => {
        localAbortController.abort()
        if (options?.streamClaimGeneration !== undefined) {
          abortAgentStreamSession(sessionId, options.streamClaimGeneration)
        }
      },
      run: async (markFirstOutput) => {
        const injectHeaders = encodeOpenAiThinkingInjectHeaders(builtReasoning.openAiThinkingInject)
        return runWithOpenAiThinkingInjectAsync(builtReasoning.openAiThinkingInject, async () => {
          const streamResult = streamText({
            model,
            system: buildCachedSystemForStream(request.system, {
              providerType,
              providerId,
              modelId,
              sessionId,
              baseUrl
            }),
            allowSystemInMessages: true,
            messages: request.messages,
            ...(attachTools && activeCompactionTools
              ? {
                  tools: activeCompactionTools,
                  ...(passToolChoiceNone ? { toolChoice: 'none' as const } : {})
                }
              : {}),
            stopWhen: stepCountIs(1),
            temperature: resolveTemperatureForModel(modelId, 0.1),
            abortSignal: localAbortController.signal,
            experimental_telemetry: { isEnabled: false },
            onError: () => {},
            ...(injectHeaders ? { headers: injectHeaders } : {}),
            ...(builtReasoning.providerOptions
              ? { providerOptions: builtReasoning.providerOptions as never }
              : {})
          })
          if (options?.silentLifecycle) {
            return consumeSilentCompressionStream(streamResult, localAbortController.signal, {
              onFirstOutput: markFirstOutput
            })
          }
          return consumeCompressionModelStream(
            streamResult,
            sessionId,
            localAbortController.signal,
            {
              onFirstOutput: markFirstOutput
            }
          )
        })
      }
    })

  const runWithToolsFallback = async (
    request: BuiltCompactionModelRequest,
    tools: ToolSet | undefined
  ) => {
    if (!tools) {
      return runCompactionAttempt(request, false)
    }
    try {
      const res = await runCompactionAttempt(request, true)
      if (
        !stripPartnerSessionMemoryEnvelope(res.summaryText) &&
        !localAbortController.signal.aborted
      ) {
        logger.warn(
          `[ContextCompressor] Session(${sessionId}) empty summary with tools attached; retrying without tools.`
        )
        return runCompactionAttempt(request, false)
      }
      return res
    } catch (firstErr: unknown) {
      if (
        !localAbortController.signal.aborted &&
        (isCompactionToolsParamError(firstErr) || isNoOutputGeneratedError(firstErr))
      ) {
        const detail = firstErr instanceof Error ? firstErr.message : String(firstErr)
        logger.warn(
          `[ContextCompressor] Session(${sessionId}) compaction with tools rejected (${detail}); retrying without tools.`
        )
        return runCompactionAttempt(request, false)
      }
      throw firstErr
    }
  }

  try {
    try {
      streamed = await runWithToolsFallback(builtRequest, activeCompactionTools)
    } catch (primaryErr: unknown) {
      if (!localAbortController.signal.aborted && isContextOverflowError(primaryErr)) {
        const fallbackMaxInputTokens = Math.max(
          8_000,
          Math.min(Math.floor((maxInputTokens ?? 128_000) * 0.4), 48_000)
        )
        const compactFallback = buildHeterogeneousCompressionRequest({
          toCompress,
          priorSummaryText,
          compressionConfig,
          wrapMessageTime,
          maxInputTokens: fallbackMaxInputTokens
        })
        if (compactFallback) {
          logger.warn(
            `[ContextCompressor] Session(${sessionId}) compaction hit provider context overflow; retrying once with compact text-only fallback (budget=${fallbackMaxInputTokens} tokens).`
          )
          streamed = await runCompactionAttempt(compactFallback, false)
        } else {
          throw primaryErr
        }
      } else {
        throw primaryErr
      }
    }
  } catch (streamErr: unknown) {
    if (isNoOutputGeneratedError(streamErr)) {
      logger.error(`[ContextCompressor] Session(${sessionId}) empty summary (no output generated).`)
      return null
    }
    const aborted = isAgentStreamAbortError(streamErr)
    if (!aborted && !isAgentFirstOutputTimeoutError(streamErr)) {
      const detail = streamErr instanceof Error ? streamErr.message : String(streamErr)
      logger.error(`[ContextCompressor] Session(${sessionId}) model stream failed: ${detail}`)
    }
    throw streamErr
  } finally {
    abortSignal?.removeEventListener('abort', onCallerAbort)
  }

  const cleanedSummary = stripPartnerSessionMemoryEnvelope(streamed.summaryText)
  if (!cleanedSummary) {
    logger.error(
      `[ContextCompressor] Session(${sessionId}) empty summary (API may have returned an error).`
    )
    return null
  }
  const lastAssistant = [...toCompress].reverse().find((m) => m.role === 'assistant')
  const lastAssistantText = lastAssistant ? extractMessageText(lastAssistant).trim() : ''
  if (lastAssistantText.length > 40 && cleanedSummary === lastAssistantText) {
    return null
  }

  return {
    text: cleanedSummary,
    reasoning: streamed.reasoningText || undefined,
    completionTokens: streamed.completionTokens,
    thoughtDurationMs: streamed.thoughtDurationMs,
    summaryDurationMs: streamed.summaryDurationMs
  }
}

/** 重新压缩时优先更新已有触发用户消息上的 compaction 标记。 */
export function resolveRecompressMarkerMessageId(
  allMessages: MessageWithParts[],
  snapshotId: number,
  fallbackMessageId: string
): string {
  for (const msg of allMessages) {
    const part = msg.parts?.find((p) => p.type === 'compaction')
    const data = part?.data as { snapshotId?: number } | undefined
    if (data?.snapshotId === snapshotId) {
      return msg.id
    }
  }
  return fallbackMessageId
}
