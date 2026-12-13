import i18n from 'i18next'
import {
  type AIProviderConfig,
  type BaishouAgentGateConfig,
  type GlobalModelsConfig,
  isAgentStreamAbortError,
  logger,
  resolveDialogueModelSelection
} from '@baishou/shared'
import {
  isAgentStreamClaimDiscardingOutput,
  type AIProviderRegistry,
  type AgentSessionService,
  type IBaishouAgentGate,
  type StreamChatCallbacks,
  type StreamChatOptions,
  type ToolDiarySearcher,
  type ToolRegistry
} from '@baishou/ai'
import {
  buildMobileStreamUserConfig,
  resolveAssistantCompressionPrefs,
  resolveAssistantContextWindow,
  resolveAssistantEmojiPrefs
} from '../../services/mobile-context-at-message.service'
import {
  buildMobileCompanionStreamHost,
  resolveMobileRuntimeProvider,
  resolveMobileSystemModels
} from '../../services/mobile-companion-stream-host'
import { webFetchContent, fetchSearchPageHtml } from './web-fetch'
import { agentDbRuntimeRef } from '../../services/mobile-agent-db-runtime-ref'
import { applyMobileSessionReasoningEffort } from '../../services/mobile-reasoning-effort-session'
import {
  appendDiagnosticBreadcrumb,
  flushDiagnosticLogSyncBestEffort
} from '../../services/mobile-diagnostic-log.service'

export function createStartAgentChat(deps: {
  agentService: AgentSessionService
  toolRegistry: ToolRegistry
  registry: AIProviderRegistry
  agentDbRuntimeRef: typeof agentDbRuntimeRef
  getDiarySearcher: () => ToolDiarySearcher | undefined
  getAgentGate?: () => IBaishouAgentGate | undefined
  persistBaishouAgentGateConfig?: (config: BaishouAgentGateConfig) => Promise<void>
}) {
  const {
    agentService,
    toolRegistry,
    registry,
    getDiarySearcher,
    getAgentGate,
    persistBaishouAgentGateConfig
  } = deps
  return async (
    sessionId: string,
    userText: string,
    callbacks: StreamChatCallbacks,
    overrides?: {
      providerId?: string
      modelId?: string
      searchMode?: boolean
      reasoningEffort?: string
      abortSignal?: AbortSignal
      userMessageId?: string
      skipUserMessageRecording?: boolean
      forceRecompress?: boolean
      streamClaimGeneration?: number
      attachments?: StreamChatOptions['attachments']
    }
  ) => {
    const chatSetupStartedAt = Date.now()
    try {
      const runtime = agentDbRuntimeRef.current
      if (!runtime) {
        throw new Error(
          i18n.t(
            'auto.apps.mobile.src.providers.baishou.provider.start.agent.chat.L43',
            '数据库未就绪'
          )
        )
      }
      const [rawProviders, globalModels, preloadedSession] = await Promise.all([
        runtime.settingsManager.get<AIProviderConfig[]>('ai_providers'),
        runtime.settingsManager.get<GlobalModelsConfig>('global_models'),
        typeof runtime.sessionRepo?.getSessionById === 'function'
          ? runtime.sessionRepo.getSessionById(sessionId)
          : Promise.resolve(undefined)
      ])
      const providers = rawProviders || []

      const resolvedDialogue = resolveDialogueModelSelection({
        requestedProviderId: overrides?.providerId,
        requestedModelId: overrides?.modelId,
        globalDialogueProviderId: globalModels?.globalDialogueProviderId,
        globalDialogueModelId: globalModels?.globalDialogueModelId
      })
      const providerId = resolvedDialogue.providerId || ''
      const config = providerId
        ? providers.find((p) => p.id === providerId && p.isEnabled !== false)
        : undefined

      if (!config) {
        throw new Error(`No active provider configured (provider: ${providerId || 'unset'})`)
      }

      const modelId = resolvedDialogue.modelId || ''
      if (!modelId) throw new Error('No dialogue model configured')

      const provider = resolveMobileRuntimeProvider(registry, config)
      const systemModels = resolveMobileSystemModels(registry, providers, globalModels)

      const linkedAssistantId = preloadedSession?.assistantId?.trim()
      const preloadedAssistant =
        linkedAssistantId && typeof runtime.assistantManager?.findById === 'function'
          ? await runtime.assistantManager.findById(linkedAssistantId)
          : undefined
      const preloadedContext =
        preloadedSession !== undefined
          ? { session: preloadedSession, assistant: preloadedAssistant ?? null }
          : undefined

      const searchMode = overrides?.searchMode ?? false
      const [assistantContextWindow, assistantEmojiPrefs, assistantCompressionPrefs] =
        await Promise.all([
          resolveAssistantContextWindow(
            sessionId,
            runtime.sessionRepo,
            runtime.assistantManager,
            preloadedContext
          ),
          resolveAssistantEmojiPrefs(
            sessionId,
            runtime.sessionRepo,
            runtime.assistantManager,
            preloadedContext
          ),
          resolveAssistantCompressionPrefs(
            sessionId,
            runtime.sessionRepo,
            runtime.assistantManager,
            preloadedContext
          )
        ])
      const [rawUserConfig, companionHost] = await Promise.all([
        buildMobileStreamUserConfig(runtime.settingsManager, searchMode, {
          assistantContextWindow,
          assistantEmojiPrefs,
          assistantCompressionPrefs,
          preloadedProviders: providers,
          preloadedGlobalModels: globalModels
        }),
        buildMobileCompanionStreamHost({
          sessionId,
          runtime,
          ...(preloadedSession !== undefined ? { preloadedSession } : {}),
          embeddingProvider: systemModels?.embeddingProvider,
          embeddingModelId: systemModels?.embeddingModelId,
          getAgentGate,
          persistBaishouAgentGateConfig
        })
      ])
      const userConfig = applyMobileSessionReasoningEffort(
        rawUserConfig as Record<string, unknown>,
        overrides?.reasoningEffort
      ) as Awaited<ReturnType<typeof buildMobileStreamUserConfig>>

      appendDiagnosticBreadcrumb(
        `[SendTrace] startAgentChat.ready session=${sessionId} provider=${providerId} model=${modelId} setupMs=${Date.now() - chatSetupStartedAt}`
      )
      flushDiagnosticLogSyncBestEffort()

      await agentService.streamChat(
        {
          sessionId,
          userText,
          provider,
          modelId,
          toolRegistry,
          sessionRepo: runtime.sessionRepo,
          snapshotRepo: runtime.snapshotRepo,
          userConfig,
          systemModels: Object.keys(systemModels).length > 0 ? systemModels : undefined,
          diarySearcher: getDiarySearcher(),
          webSearchResultFetcher: webFetchContent,
          fetchSearchPage: fetchSearchPageHtml,
          abortSignal: overrides?.abortSignal,
          userMessageId: overrides?.userMessageId,
          skipUserMessageRecording: overrides?.skipUserMessageRecording,
          forceRecompress: overrides?.forceRecompress,
          streamClaimGeneration: overrides?.streamClaimGeneration,
          attachments: overrides?.attachments,
          disableTimerSmoothing: true,
          shouldDelayChunk: () => false,
          flushSessionToDisk: (id) => {
            if (
              overrides?.abortSignal?.aborted ||
              isAgentStreamClaimDiscardingOutput(id, overrides?.streamClaimGeneration) ||
              agentDbRuntimeRef.current !== runtime
            ) {
              return Promise.resolve()
            }
            // 对齐桌面端 AgentChatService：SQLite 已落库，流内仅登记 dirty + 防抖落盘，
            // 由外层 finishStream 统一合并落盘（且流式期间 shouldDeferDebouncedFlush 自动延后），避免重复全量写盘阻塞
            if (typeof runtime.sessionManager.notifySessionMutated === 'function') {
              runtime.sessionManager.notifySessionMutated(id, 'debounced')
              return Promise.resolve()
            }
            return runtime.sessionManager.flushSessionToDisk(id)
          },
          ...companionHost
        },
        callbacks
      )
    } catch (e) {
      if (!isAgentStreamAbortError(e)) {
        logger.error('Mobile Agent Chat Failed:', e as Error)
        flushDiagnosticLogSyncBestEffort()
      }
      throw e
    }
  }
}
