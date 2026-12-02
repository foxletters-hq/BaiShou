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
      const providers =
        (await runtime.settingsManager.get<AIProviderConfig[]>('ai_providers')) || []
      const globalModels = await runtime.settingsManager.get<GlobalModelsConfig>('global_models')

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

      const provider = resolveMobileRuntimeProvider(registry, config)

      const searchMode = overrides?.searchMode ?? false
      const [assistantContextWindow, assistantEmojiPrefs, assistantCompressionPrefs] =
        await Promise.all([
          resolveAssistantContextWindow(sessionId, runtime.sessionRepo, runtime.assistantManager),
          resolveAssistantEmojiPrefs(sessionId, runtime.sessionRepo, runtime.assistantManager),
          resolveAssistantCompressionPrefs(sessionId, runtime.sessionRepo, runtime.assistantManager)
        ])
      const userConfig = applyMobileSessionReasoningEffort(
        (await buildMobileStreamUserConfig(runtime.settingsManager, searchMode, {
          assistantContextWindow,
          assistantEmojiPrefs,
          assistantCompressionPrefs
        })) as Record<string, unknown>,
        overrides?.reasoningEffort
      ) as Awaited<ReturnType<typeof buildMobileStreamUserConfig>>

      const modelId = resolvedDialogue.modelId || ''
      if (!modelId) throw new Error('No dialogue model configured')

      const systemModels = resolveMobileSystemModels(registry, providers, globalModels)
      const companionHost = await buildMobileCompanionStreamHost({
        sessionId,
        runtime,
        embeddingProvider: systemModels?.embeddingProvider,
        embeddingModelId: systemModels?.embeddingModelId,
        getAgentGate,
        persistBaishouAgentGateConfig
      })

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
            return runtime.sessionManager.flushSessionToDisk(id)
          },
          ...companionHost
        },
        callbacks
      )
    } catch (e) {
      if (!isAgentStreamAbortError(e)) {
        logger.error('Mobile Agent Chat Failed:', e as Error)
      }
      throw e
    }
  }
}
