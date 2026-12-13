import i18n from 'i18next'
import {
  ContextAtMessageService,
  buildSystemPromptForSession,
  type ContextAtMessageResult,
  type ToolContext,
  AIProviderRegistry,
  ToolRegistry,
  webSearchConfigToUserConfig
} from '@baishou/ai'
import {
  type AIProviderConfig,
  BAISHOU_AGENT_GATE_CONFIG_KEY,
  DEFAULT_ASSISTANT_COMPRESS_KEEP_TURNS,
  DEFAULT_ASSISTANT_COMPRESS_TOKEN_THRESHOLD,
  DEFAULT_BAISHOU_AGENT_GATE_CONFIG,
  DEFAULT_LATTE_ASSISTANT_ID,
  SYSTEM_LATTE_ASSISTANT_ID,
  type BaishouAgentGateConfig,
  type GlobalModelsConfig,
  type ToolManagementConfig,
  buildDiaryWritingGuidelinesForSystemPrompt,
  formatUserCardFromProfile,
  getUserProfileFromSettings,
  isAutoInjectCurrentTimeEnabled,
  normalizeEmojiToolConfig,
  normalizeToolManagementConfig,
  resolveAssistantEmojiConfig,
  assistantRowToEmojiPrefs,
  type AssistantEmojiPrefs,
  DEFAULT_TOOL_MANAGEMENT_CONFIG,
  resolveReasoningEffortForSlot,
  resolveDialogueModelSelection,
  clampRagSimilarityThreshold,
  clampRagTopK,
  type DiaryTemplateConfig
} from '@baishou/shared'
import {
  DEFAULT_WEB_SEARCH_CONFIG,
  type SessionRepository,
  type SnapshotRepository
} from '@baishou/database'
import type { AssistantManagerService, SettingsManagerService } from '@baishou/core-mobile'
import { resolveAppUiLanguage } from '../lib/device-locale'
import { agentDbRuntimeRef } from './mobile-agent-db-runtime-ref'
import {
  buildMobileCompanionStreamHost,
  resolveMobileRuntimeProvider,
  resolveMobileSystemModels
} from './mobile-companion-stream-host'

export interface MappedCallChainFlatEntry {
  kind: 'system-prompt' | 'compression-summary' | 'round-header' | 'message'
  roundIndex?: number
  summaryText?: string
  reasoningText?: string
  item?: {
    id: string
    role: 'system' | 'user' | 'assistant' | 'tool'
    content?: string
    label?: string
  }
}

export interface MobileContextAtMessageDeps {
  sessionRepo: SessionRepository
  snapshotRepo: SnapshotRepository
  assistantManager: AssistantManagerService
  settingsManager: SettingsManagerService
  toolRegistry: ToolRegistry
  diarySearcher?: Parameters<typeof buildSystemPromptForSession>[0]['diarySearcher']
  webSearchResultFetcher?: (url: string) => Promise<string>
  fetchSearchPage?: (url: string) => Promise<string>
  getAgentGate?: () => import('@baishou/ai').IBaishouAgentGate | undefined
}

export interface MobileContextAtMessagePayload {
  result: ContextAtMessageResult
  flatEntries: MappedCallChainFlatEntry[]
}

export interface MobileAssistantCompressionPrefs {
  compressTokenThreshold?: number
  compressKeepTurns?: number
  compressSystemPrompt?: string | null
  compressModelContextWindow?: number | null
  compressPreserveRecentTokens?: number | null
}

export interface PreloadedMobileSessionAssistant {
  session?: Awaited<ReturnType<SessionRepository['getSessionById']>> | null
  assistant?: Awaited<ReturnType<AssistantManagerService['findById']>> | null
}

async function findMobileSessionAssistant(
  sessionId: string,
  sessionRepo: SessionRepository,
  assistantManager: AssistantManagerService,
  preloaded?: PreloadedMobileSessionAssistant
) {
  if (preloaded && 'assistant' in preloaded && preloaded.assistant) {
    return preloaded.assistant
  }
  const session =
    preloaded && 'session' in preloaded
      ? preloaded.session
      : await sessionRepo.getSessionById(sessionId)
  const linkedId = session?.assistantId?.trim()
  if (linkedId) {
    const direct = await assistantManager.findById(linkedId)
    if (direct) return direct
  }
  const sysLatte =
    (await assistantManager.findById(SYSTEM_LATTE_ASSISTANT_ID)) ??
    (await assistantManager.findById(DEFAULT_LATTE_ASSISTANT_ID))
  if (sysLatte) return sysLatte
  const all = await assistantManager.findAll()
  return all.find((row) => row.isDefault) ?? all[0]
}

export async function resolveAssistantContextWindow(
  sessionId: string,
  sessionRepo: SessionRepository,
  assistantManager: AssistantManagerService,
  preloaded?: PreloadedMobileSessionAssistant
): Promise<number | undefined> {
  try {
    const assistant = await findMobileSessionAssistant(
      sessionId,
      sessionRepo,
      assistantManager,
      preloaded
    )
    if (assistant?.contextWindow !== undefined) {
      return assistant.contextWindow
    }
  } catch {
    // ignore
  }
  return undefined
}

export async function resolveAssistantEmojiPrefs(
  sessionId: string,
  sessionRepo: SessionRepository,
  assistantManager: AssistantManagerService,
  preloaded?: PreloadedMobileSessionAssistant
): Promise<AssistantEmojiPrefs | undefined> {
  try {
    const session =
      preloaded && 'session' in preloaded
        ? preloaded.session
        : await sessionRepo.getSessionById(sessionId)
    if (!session?.assistantId) return undefined
    const assistant =
      preloaded && 'assistant' in preloaded && preloaded.assistant?.id === session.assistantId
        ? preloaded.assistant
        : await assistantManager.findById(session.assistantId)
    if (!assistant) return undefined
    return assistantRowToEmojiPrefs(assistant)
  } catch {
    return undefined
  }
}

export async function resolveAssistantCompressionPrefs(
  sessionId: string,
  sessionRepo: SessionRepository,
  assistantManager: AssistantManagerService,
  preloaded?: PreloadedMobileSessionAssistant
): Promise<MobileAssistantCompressionPrefs | undefined> {
  try {
    const assistant = await findMobileSessionAssistant(
      sessionId,
      sessionRepo,
      assistantManager,
      preloaded
    )
    if (!assistant) return undefined
    const rawThreshold = assistant.compressTokenThreshold
    return {
      compressTokenThreshold:
        rawThreshold != null && rawThreshold > 0
          ? rawThreshold
          : DEFAULT_ASSISTANT_COMPRESS_TOKEN_THRESHOLD,
      compressKeepTurns: assistant.compressKeepTurns ?? DEFAULT_ASSISTANT_COMPRESS_KEEP_TURNS,
      compressSystemPrompt: assistant.compressSystemPrompt ?? null,
      compressModelContextWindow: assistant.compressModelContextWindow ?? null,
      compressPreserveRecentTokens: assistant.compressPreserveRecentTokens ?? null
    }
  } catch {
    return undefined
  }
}

export interface BuildMobileStreamUserConfigOptions {
  assistantContextWindow?: number
  assistantEmojiPrefs?: AssistantEmojiPrefs
  assistantCompressionPrefs?: MobileAssistantCompressionPrefs
  preloadedProviders?: AIProviderConfig[]
  preloadedGlobalModels?: GlobalModelsConfig | null
}

interface MobileRagConfig {
  ragEnabled?: boolean
  ragTopK?: number
  ragSimilarityThreshold?: number
}

interface MobileBehaviorConfig {
  agentContextWindowSize?: number
  agentGuidelines?: string
}

export async function buildMobileStreamUserConfig(
  settingsManager: SettingsManagerService,
  searchMode: boolean,
  options?: BuildMobileStreamUserConfigOptions
): Promise<Record<string, unknown>> {
  const assistantEmojiPrefs = options?.assistantEmojiPrefs
  const compPrefs = options?.assistantCompressionPrefs
  const [
    ragConfig,
    rawToolManagementConfig,
    rawBehaviorConfig,
    legacyBehaviorConfig,
    webSearchConfig,
    globalModels,
    rawDiaryTemplateConfig,
    userProfile,
    rawProviders,
    rawAppSettings,
    rawFeatureSettings,
    rawAgentGateStored
  ] = await Promise.all([
    settingsManager.get<MobileRagConfig>('rag_config'),
    settingsManager.get<ToolManagementConfig>('tool_management_config'),
    settingsManager.get<MobileBehaviorConfig>('agent_behavior'),
    settingsManager.get<MobileBehaviorConfig>('agent_behavior_config'),
    settingsManager.get<Partial<typeof DEFAULT_WEB_SEARCH_CONFIG>>('web_search_config'),
    options?.preloadedGlobalModels !== undefined
      ? Promise.resolve(options.preloadedGlobalModels)
      : settingsManager.get<GlobalModelsConfig>('global_models'),
    settingsManager.get<DiaryTemplateConfig>('diary_template_config'),
    getUserProfileFromSettings(settingsManager),
    options?.preloadedProviders !== undefined
      ? Promise.resolve(options.preloadedProviders)
      : settingsManager.get<AIProviderConfig[]>('ai_providers'),
    settingsManager.get<{ language?: string }>('settings'),
    settingsManager.get<{ language?: string }>('feature_settings'),
    settingsManager.get<BaishouAgentGateConfig>(BAISHOU_AGENT_GATE_CONFIG_KEY)
  ])

  const toolManagementConfig = normalizeToolManagementConfig(
    rawToolManagementConfig ?? DEFAULT_TOOL_MANAGEMENT_CONFIG
  )
  const behaviorConfig = rawBehaviorConfig ?? legacyBehaviorConfig
  const diaryTemplateConfig = rawDiaryTemplateConfig || {}
  const providers = rawProviders || []

  const embeddingProviderId = globalModels?.globalEmbeddingProviderId
  const embeddingModelId = globalModels?.globalEmbeddingModelId
  const hasEmbeddingModel =
    Boolean(embeddingProviderId) &&
    Boolean(embeddingModelId) &&
    embeddingModelId !== 'off' &&
    providers.some((p) => p.id === embeddingProviderId && p.isEnabled !== false)

  const appSettings = rawAppSettings || {}
  const featureSettings = rawFeatureSettings || {}
  const locale = resolveAppUiLanguage(
    featureSettings.language || appSettings.language,
    i18n.language
  )
  const agentGateStored = rawAgentGateStored ?? DEFAULT_BAISHOU_AGENT_GATE_CONFIG
  const baishou_agent_gate_config: BaishouAgentGateConfig = {
    ...agentGateStored,
    exclusionList: [...(agentGateStored.exclusionList ?? [])],
    allowlist: [...(agentGateStored.allowlist ?? [])]
  }

  return {
    ragEnabled: ragConfig?.ragEnabled ?? true,
    rag_top_k: clampRagTopK(ragConfig?.ragTopK),
    rag_similarity_threshold: clampRagSimilarityThreshold(ragConfig?.ragSimilarityThreshold),
    hasEmbeddingModel,
    disabledToolIds: [...toolManagementConfig.disabledToolIds],
    customConfigs: toolManagementConfig.customConfigs,
    recentCount: 0,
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
    web_search_enabled: searchMode,
    ...webSearchConfigToUserConfig(
      {
        ...DEFAULT_WEB_SEARCH_CONFIG,
        ...(webSearchConfig || {})
      },
      { providers }
    ),
    diaryAiWritingPrompt: buildDiaryWritingGuidelinesForSystemPrompt(diaryTemplateConfig),
    userCard: formatUserCardFromProfile(userProfile),
    agentGuidelines:
      typeof behaviorConfig?.agentGuidelines === 'string' &&
      behaviorConfig.agentGuidelines.trim().length > 0
        ? behaviorConfig.agentGuidelines.trim()
        : undefined,
    emojiConfig: resolveAssistantEmojiConfig(
      normalizeEmojiToolConfig(toolManagementConfig.emojiConfig),
      assistantEmojiPrefs
    ),
    locale,
    baishou_agent_gate_config,
    reasoningEffort: resolveReasoningEffortForSlot(globalModels?.reasoningEffortBySlot, 'dialogue'),
    reasoningEffortDefault: resolveReasoningEffortForSlot(
      globalModels?.reasoningEffortBySlot,
      'dialogue'
    )
  }
}

export function mapContextResultToFlatEntries(
  result: ContextAtMessageResult,
  _sessionId: string,
  sourceMessageId: string
): MappedCallChainFlatEntry[] {
  const vm = result.viewModel
  return (vm?.flatEntries ?? []).map((entry, i) => {
    if (entry.kind === 'round-header') {
      return { kind: 'round-header' as const, roundIndex: entry.roundIndex }
    }
    if (entry.kind === 'compression-summary') {
      return {
        kind: 'compression-summary' as const,
        summaryText: entry.summaryText ?? result.compressedContent ?? '',
        reasoningText: entry.reasoningText ?? vm?.compressionReasoning ?? ''
      }
    }
    if (entry.kind === 'system-prompt') {
      return {
        kind: 'system-prompt' as const,
        item: {
          id: `ctx-sys-${sourceMessageId}`,
          role: 'system',
          content: entry.item?.content ?? result.systemPrompt,
          label: i18n.t(
            'auto.apps.mobile.src.services.mobile.context.at.message.service.L179',
            '系统提示词'
          )
        }
      }
    }
    return {
      kind: 'message' as const,
      roundIndex: entry.roundIndex,
      item: {
        id: `ctx-${sourceMessageId}-${i}`,
        role: entry.item?.role ?? 'user',
        content: entry.item?.content,
        label: entry.item?.label
      }
    }
  })
}

export async function buildMobilePartnerSystemPrompt(
  deps: Omit<MobileContextAtMessageDeps, 'snapshotRepo'> & { registry?: AIProviderRegistry },
  sessionId: string,
  searchMode = false,
  preloadedUserConfig?: Record<string, unknown>
): Promise<{
  systemPrompt: string
  userConfig: Record<string, unknown>
  provider?: import('@baishou/ai').IAIProvider
  modelId: string
}> {
  const userConfig =
    preloadedUserConfig ??
    (await (async () => {
      const [assistantContextWindow, emojiPrefs, compressionPrefs] = await Promise.all([
        resolveAssistantContextWindow(sessionId, deps.sessionRepo, deps.assistantManager),
        resolveAssistantEmojiPrefs(sessionId, deps.sessionRepo, deps.assistantManager),
        resolveAssistantCompressionPrefs(sessionId, deps.sessionRepo, deps.assistantManager)
      ])
      return buildMobileStreamUserConfig(deps.settingsManager, searchMode, {
        assistantContextWindow,
        assistantEmojiPrefs: emojiPrefs,
        assistantCompressionPrefs: compressionPrefs
      })
    })())

  const session = await deps.sessionRepo.getSessionById(sessionId)
  const providers = (await deps.settingsManager.get<AIProviderConfig[]>('ai_providers')) || []
  const globalModels = await deps.settingsManager.get<GlobalModelsConfig>('global_models')
  const resolvedDialogue = resolveDialogueModelSelection({
    requestedProviderId: session?.providerId,
    requestedModelId: session?.modelId,
    globalDialogueProviderId: globalModels?.globalDialogueProviderId,
    globalDialogueModelId: globalModels?.globalDialogueModelId
  })
  const providerId = resolvedDialogue.providerId || ''
  const providerConfig = providerId
    ? providers.find((p) => p.id === providerId && p.isEnabled !== false)
    : undefined
  const registry = deps.registry ?? AIProviderRegistry.getInstance()
  const provider = providerConfig
    ? resolveMobileRuntimeProvider(registry, providerConfig)
    : undefined
  const modelId = resolvedDialogue.modelId || ''

  if (!provider) {
    return { systemPrompt: '', userConfig, provider, modelId }
  }

  const systemModels = resolveMobileSystemModels(registry, providers, globalModels)
  const liveRuntime = agentDbRuntimeRef.current
  const hostFields = liveRuntime?.drizzleDb
    ? await buildMobileCompanionStreamHost({
        sessionId,
        runtime: {
          sessionRepo: deps.sessionRepo,
          drizzleDb: liveRuntime.drizzleDb,
          pathService: liveRuntime.pathService
        },
        embeddingProvider: systemModels?.embeddingProvider,
        embeddingModelId: systemModels?.embeddingModelId,
        getAgentGate: deps.getAgentGate
      })
    : await (async () => {
        const { createMobileSkillsReader, createMobileSkillsWriter, mobileListSkillsCatalog } =
          await import('./mobile-agent-skills.service')
        const { filterSkillsCatalogByGate } = await import('@baishou/ai')
        const agentGate = deps.getAgentGate?.()
        const rawCatalog = (await mobileListSkillsCatalog().catch(() => undefined)) ?? []
        return {
          agentGate,
          skillsWriter: createMobileSkillsWriter(),
          skillsReader: createMobileSkillsReader(),
          skillsCatalog: filterSkillsCatalogByGate(rawCatalog, { agentGate }),
          extraVercelToolsFactory: async (toolContext: ToolContext) => {
            const { mobileExtraVercelToolsFactory } = await import('./mobile-mcp-client-runtime')
            return mobileExtraVercelToolsFactory(toolContext)
          }
        }
      })()

  const systemPrompt = await buildSystemPromptForSession({
    sessionId,
    sessionRepo: deps.sessionRepo,
    assistantRepo: {
      findById: async (id) => (await deps.assistantManager.findById(id)) ?? null
    },
    userConfig,
    provider,
    modelId,
    systemModels: systemModels && Object.keys(systemModels).length > 0 ? systemModels : undefined,
    toolRegistry: deps.toolRegistry,
    diarySearcher: deps.diarySearcher,
    webSearchResultFetcher: deps.webSearchResultFetcher,
    fetchSearchPage: deps.fetchSearchPage,
    ...hostFields
  })

  return { systemPrompt, userConfig, provider, modelId }
}

export async function loadContextAtMessage(
  deps: MobileContextAtMessageDeps,
  sessionId: string,
  messageId: string,
  searchMode = false
): Promise<MobileContextAtMessagePayload> {
  const { systemPrompt, userConfig, provider, modelId } = await buildMobilePartnerSystemPrompt(
    deps,
    sessionId,
    searchMode
  )

  const recentCount = 0

  const result = await ContextAtMessageService.getContextAtMessage(
    sessionId,
    messageId,
    deps.sessionRepo,
    deps.snapshotRepo,
    {
      recentCount,
      modelId,
      providerType: provider?.config?.type,
      systemPrompt,
      wrapMessageTime: isAutoInjectCurrentTimeEnabled(
        Array.isArray(userConfig.disabledToolIds)
          ? (userConfig.disabledToolIds as string[])
          : undefined
      )
    }
  )

  const flatEntries = mapContextResultToFlatEntries(result, sessionId, messageId)

  return { result, flatEntries }
}
