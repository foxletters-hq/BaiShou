import { app } from 'electron'
import { connectionManager, UserProfileRepository } from '@baishou/database-desktop'
import { AIProviderRegistry, webSearchConfigToUserConfig } from '@baishou/ai'
import {
  AIProviderConfig,
  GlobalModelsConfig,
  buildDiaryWritingGuidelinesForSystemPrompt,
  logger,
  formatUserCardFromProfile,
  isConfiguredProviderId,
  normalizeToolManagementConfig,
  normalizeEmojiToolConfig,
  resolveAssistantEmojiConfig,
  resolveAppUiLanguageFromSystemLocale,
  type AssistantEmojiPrefs,
  type DiaryTemplateConfig,
  type ToolManagementConfig,
  DEFAULT_TOOL_MANAGEMENT_CONFIG,
  resolveWebSearchEnabled,
  BAISHOU_AGENT_GATE_CONFIG_KEY,
  DEFAULT_BAISHOU_AGENT_GATE_CONFIG,
  type BaishouAgentGateConfig,
  requireResolvedDialogueModel,
  resolveReasoningEffortForSlot,
  resolveProviderModelSlot,
  prepareProviderConfigForRuntime,
  type ResolvedDialogueModel,
  clampRagSimilarityThreshold,
  clampRagTopK,
  deriveLegacyVaultId
} from '@baishou/shared'
import { settingsManager } from './settings.ipc'
import { getAgentManagers } from './agent-managers'
import { resolveActiveVault, resolveActiveVaultId, vaultService } from './vault.ipc'

export interface AssistantCompressionUserConfigPrefs {
  compressTokenThreshold?: number
  compressKeepTurns?: number
  compressSystemPrompt?: string | null
  compressModelContextWindow?: number | null
  compressPreserveRecentTokens?: number | null
  activeVaultId?: string | null
}

interface StoredRagConfig {
  ragEnabled?: boolean
  ragTopK?: number
  ragSimilarityThreshold?: number
}

interface StoredBehaviorConfig {
  agentContextWindowSize?: number
  agentGuidelines?: string
}

export async function getActiveProvider(requestedProviderId?: string) {
  const providers = (await settingsManager.get<AIProviderConfig[]>('ai_providers')) || []
  const globalModels = await settingsManager.get<GlobalModelsConfig>('global_models')

  const explicitId = isConfiguredProviderId(requestedProviderId) ? requestedProviderId!.trim() : ''
  const providerId =
    explicitId ||
    (isConfiguredProviderId(globalModels?.globalDialogueProviderId)
      ? globalModels!.globalDialogueProviderId.trim()
      : '')
  if (!providerId) throw new Error('No active provider configured')
  const actualConfig = providers.find(
    (p: AIProviderConfig) => p.id === providerId && p.isEnabled !== false
  )
  if (!actualConfig) {
    throw new Error(`No active provider configured (provider: ${providerId})`)
  }

  const registry = AIProviderRegistry.getInstance()
  const provider = registry.getOrUpdateProvider(prepareProviderConfigForRuntime(actualConfig))
  if (!provider) throw new Error(`Failed to instantiate provider ${actualConfig.id}`)
  return provider
}

type ResolvedProvider = Awaited<ReturnType<typeof getActiveProvider>>

export async function resolveEmbeddingSystemModels(
  globalModels?: GlobalModelsConfig | null
): Promise<{
  hasEmbeddingModel: boolean
  embeddingProvider?: ResolvedProvider
  embeddingModelId?: string
}> {
  const models = globalModels ?? (await settingsManager.get<GlobalModelsConfig>('global_models'))
  const embeddingProviderId = models?.globalEmbeddingProviderId
  let embeddingModelId = models?.globalEmbeddingModelId
  let embeddingProvider: ResolvedProvider | undefined

  if (embeddingProviderId && embeddingModelId && embeddingModelId !== 'off') {
    try {
      embeddingProvider = await getActiveProvider(embeddingProviderId)
    } catch {
      embeddingModelId = undefined
    }
  } else {
    embeddingModelId = undefined
  }

  return {
    hasEmbeddingModel: Boolean(embeddingProvider && embeddingModelId),
    embeddingProvider,
    embeddingModelId
  }
}

/** 从设置构建 Agent/MCP 工具上下文用的 userConfig，不依赖对话模型 Provider */
export async function buildAgentUserConfigFromSettings(options?: {
  assistantContextWindow?: number
  searchMode?: boolean
  globalModels?: GlobalModelsConfig | null
  hasEmbeddingModel?: boolean
  emojiGroupId?: string | null
  assistantEmojiPrefs?: AssistantEmojiPrefs
  assistantCompressionPrefs?: AssistantCompressionUserConfigPrefs
}): Promise<Record<string, unknown>> {
  const [
    ragConfig,
    rawToolManagementConfig,
    primaryBehaviorConfig,
    webSearchConfig,
    aiProviders,
    rawDiaryTemplateConfig,
    storedSearchMode,
    rawAppSettings,
    rawFeatureSettings,
    rawAgentGateStored,
    globalModelsForEffort,
    userCard
  ] = await Promise.all([
    settingsManager.get<StoredRagConfig>('rag_config'),
    settingsManager.get<ToolManagementConfig>('tool_management_config'),
    settingsManager.get<StoredBehaviorConfig>('agent_behavior'),
    settingsManager.get<Parameters<typeof webSearchConfigToUserConfig>[0]>('web_search_config'),
    settingsManager.get<AIProviderConfig[]>('ai_providers'),
    settingsManager.get<DiaryTemplateConfig>('diary_template_config'),
    settingsManager.get<boolean>('search_mode_enabled'),
    settingsManager.get<{ language?: string }>('settings'),
    settingsManager.get<{ language?: string }>('feature_settings'),
    settingsManager.get<BaishouAgentGateConfig>(BAISHOU_AGENT_GATE_CONFIG_KEY),
    options?.globalModels !== undefined
      ? Promise.resolve(options.globalModels)
      : settingsManager.get<GlobalModelsConfig>('global_models'),
    (async (): Promise<string | undefined> => {
      try {
        const db = connectionManager.getDb()
        const profileRepo = new UserProfileRepository(
          db,
          () => resolveActiveVaultId(),
          () => deriveLegacyVaultId(resolveActiveVault().name),
          () => vaultService.getAllVaults().map((v) => v.id)
        )
        const profile = await profileRepo.getProfile()
        return formatUserCardFromProfile(profile)
      } catch (e: unknown) {
        logger.warn(
          '[buildAgentUserConfigFromSettings] Failed to load user profile:',
          e instanceof Error ? e.message : String(e)
        )
        return undefined
      }
    })()
  ])

  const toolManagementConfig = normalizeToolManagementConfig(
    rawToolManagementConfig ?? DEFAULT_TOOL_MANAGEMENT_CONFIG
  )
  const behaviorConfig =
    primaryBehaviorConfig ??
    (await settingsManager.get<StoredBehaviorConfig>('agent_behavior_config'))
  const diaryTemplateConfig = rawDiaryTemplateConfig || {}

  const hasEmbeddingModel =
    options?.hasEmbeddingModel ??
    (await resolveEmbeddingSystemModels(globalModelsForEffort)).hasEmbeddingModel

  const appSettings = rawAppSettings || {}
  const featureSettings = rawFeatureSettings || {}
  const rawLanguage = featureSettings.language || appSettings.language
  const locale =
    !rawLanguage || rawLanguage === 'system'
      ? resolveAppUiLanguageFromSystemLocale(app.getLocale())
      : rawLanguage

  const agentGateStored = rawAgentGateStored ?? DEFAULT_BAISHOU_AGENT_GATE_CONFIG
  const baishou_agent_gate_config: BaishouAgentGateConfig = {
    ...agentGateStored,
    exclusionList: [...(agentGateStored.exclusionList ?? [])],
    allowlist: [...(agentGateStored.allowlist ?? [])]
  }

  const dialogueEffort = resolveReasoningEffortForSlot(
    globalModelsForEffort?.reasoningEffortBySlot,
    'dialogue'
  )

  let activeVaultId = options?.assistantCompressionPrefs?.activeVaultId ?? undefined
  if (!activeVaultId) {
    try {
      activeVaultId = resolveActiveVaultId()
    } catch {
      activeVaultId = undefined
    }
  }
  const compPrefs = options?.assistantCompressionPrefs

  return {
    ragEnabled: ragConfig?.ragEnabled ?? true,
    rag_top_k: clampRagTopK(ragConfig?.ragTopK),
    rag_similarity_threshold: clampRagSimilarityThreshold(ragConfig?.ragSimilarityThreshold),
    hasEmbeddingModel,
    disabledToolIds: toolManagementConfig.disabledToolIds,
    customConfigs: toolManagementConfig.customConfigs,
    recentCount: 0,
    ...(activeVaultId ? { activeVaultId } : {}),
    ...(compPrefs?.compressTokenThreshold !== undefined
      ? { compressTokenThreshold: compPrefs.compressTokenThreshold }
      : {}),
    ...(compPrefs?.compressKeepTurns !== undefined
      ? { compressKeepTurns: compPrefs.compressKeepTurns }
      : {}),
    ...(typeof compPrefs?.compressSystemPrompt === 'string'
      ? { compressSystemPrompt: compPrefs.compressSystemPrompt }
      : {}),
    ...(typeof compPrefs?.compressModelContextWindow === 'number'
      ? { compressModelContextWindow: compPrefs.compressModelContextWindow }
      : {}),
    ...(typeof compPrefs?.compressPreserveRecentTokens === 'number'
      ? { compressPreserveRecentTokens: compPrefs.compressPreserveRecentTokens }
      : {}),
    web_search_enabled: resolveWebSearchEnabled(options?.searchMode, storedSearchMode),
    ...webSearchConfigToUserConfig(webSearchConfig, { providers: aiProviders }),
    userCard,
    diaryAiWritingPrompt: buildDiaryWritingGuidelinesForSystemPrompt(diaryTemplateConfig),
    agentGuidelines:
      typeof behaviorConfig?.agentGuidelines === 'string' &&
      behaviorConfig.agentGuidelines.trim().length > 0
        ? behaviorConfig.agentGuidelines.trim()
        : undefined,
    emojiConfig: resolveAssistantEmojiConfig(
      normalizeEmojiToolConfig(toolManagementConfig.emojiConfig),
      options?.assistantEmojiPrefs ?? { emojiGroupId: options?.emojiGroupId }
    ),
    locale,
    baishou_agent_gate_config,
    reasoningEffort: dialogueEffort,
    reasoningEffortDefault: dialogueEffort
  }
}

/** 流式对话权威模型链：请求 → 全局 → 错误（不伪造默认模型；伙伴不再绑定模型） */
export async function resolveStreamDialogueSelection(params: {
  sessionId?: string
  requestedProviderId?: string
  requestedModelId?: string
}): Promise<ResolvedDialogueModel & { providerId: string; modelId: string }> {
  const globalModels = await settingsManager.get<GlobalModelsConfig>('global_models')
  let assistantProviderId: string | undefined
  let assistantModelId: string | undefined

  if (params.sessionId) {
    try {
      const { realSessionRepo, realAssistantRepo } = getAgentManagers()
      const session = await realSessionRepo.getSessionById(params.sessionId)
      if (session?.assistantId) {
        const assistant = await realAssistantRepo.findById(session.assistantId)
        assistantProviderId = assistant?.providerId ?? undefined
        assistantModelId = assistant?.modelId ?? undefined
      }
    } catch (e: unknown) {
      logger.warn(
        '[resolveStreamDialogueSelection] failed to load assistant:',
        e instanceof Error ? e.message : String(e)
      )
    }
  }

  return requireResolvedDialogueModel({
    assistantProviderId,
    assistantModelId,
    requestedProviderId: params.requestedProviderId,
    requestedModelId: params.requestedModelId,
    globalDialogueProviderId: globalModels?.globalDialogueProviderId,
    globalDialogueModelId: globalModels?.globalDialogueModelId
  })
}

/**
 * 构建 Agent 流式调用所需的通用配置
 * @param assistantContextWindow 助手的上下文轮数配置，优先于全局配置
 */
export async function buildStreamConfig(
  requestedProviderId?: string,
  _requestedModelId?: string,
  searchMode?: boolean,
  assistantContextWindow?: number,
  assistantEmojiPrefs?: AssistantEmojiPrefs,
  assistantCompressionPrefs?: AssistantCompressionUserConfigPrefs
) {
  const provider = await getActiveProvider(requestedProviderId)
  const globalModels = await settingsManager.get<GlobalModelsConfig>('global_models')
  const providers = (await settingsManager.get<AIProviderConfig[]>('ai_providers')) || []

  const namingHit = resolveProviderModelSlot(providers, [
    {
      providerId: globalModels?.globalNamingProviderId,
      modelId: globalModels?.globalNamingModelId
    }
  ])
  const namingProvider = namingHit ? await getActiveProvider(namingHit.providerId) : undefined
  const namingModelId = namingHit?.modelId

  const summaryHit = resolveProviderModelSlot(providers, [
    {
      providerId: globalModels?.globalSummaryProviderId,
      modelId: globalModels?.globalSummaryModelId
    }
  ])
  const summaryProvider = summaryHit ? await getActiveProvider(summaryHit.providerId) : undefined
  const summaryModelId = summaryHit?.modelId

  const { hasEmbeddingModel, embeddingProvider, embeddingModelId } =
    await resolveEmbeddingSystemModels(globalModels)

  const userConfig = await buildAgentUserConfigFromSettings({
    assistantContextWindow,
    searchMode,
    globalModels,
    hasEmbeddingModel,
    assistantEmojiPrefs,
    assistantCompressionPrefs
  })

  const namingModelConfigured = Boolean(namingHit)

  return {
    provider,
    globalModels,
    systemModels: {
      namingProvider,
      namingModelId,
      namingModelConfigured,
      namingReasoningEffort: resolveReasoningEffortForSlot(
        globalModels?.reasoningEffortBySlot,
        'naming'
      ),
      summaryProvider,
      summaryModelId,
      embeddingProvider,
      embeddingModelId
    },
    userConfig
  }
}
