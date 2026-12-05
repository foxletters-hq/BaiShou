import { buildSystemPromptForSession } from '@baishou/ai'
import {
  getAgentManagers,
  toolRegistry,
  createDiarySearcher,
  createWebSearchResultFetcher,
  createFetchSearchPage,
  buildStreamConfig
} from './agent-helpers'
import { AgentChatService } from './AgentChatService'
import { buildCompanionStreamHost } from './companion-stream-host'
import {
  type GlobalModelsConfig,
  resolveDialogueModelSelection,
  resolveWebSearchEnabled
} from '@baishou/shared'
import { settingsManager } from './settings.ipc'

async function resolveSearchModeEnabled(explicit?: boolean): Promise<boolean> {
  const stored = await settingsManager.get<boolean>('search_mode_enabled')
  return resolveWebSearchEnabled(explicit, stored)
}

export async function buildAgentSystemPrompt(
  sessionId: string,
  searchMode?: boolean
): Promise<string> {
  const { realSessionRepo, realAssistantRepo } = getAgentManagers()
  const session = await realSessionRepo.getSessionById(sessionId)
  const globalModels = await settingsManager.get<GlobalModelsConfig>('global_models')
  const resolvedDialogue = resolveDialogueModelSelection({
    requestedProviderId: session?.providerId,
    requestedModelId: session?.modelId,
    globalDialogueProviderId: globalModels?.globalDialogueProviderId,
    globalDialogueModelId: globalModels?.globalDialogueModelId
  })
  const prefs = await AgentChatService.getAssistantSessionPrefs(sessionId)
  const webSearchEnabled = await resolveSearchModeEnabled(searchMode)
  const { provider, systemModels, userConfig } = await buildStreamConfig(
    resolvedDialogue.providerId ?? undefined,
    resolvedDialogue.modelId ?? undefined,
    webSearchEnabled,
    prefs.assistantContextWindow,
    prefs.assistantEmojiPrefs
  )

  const modelId = resolvedDialogue.modelId || ''
  const { desktopExtraVercelToolsFactory } = await import('../services/mcp-client-runtime')
  const companionHost = await buildCompanionStreamHost({
    sessionId,
    systemModels
  })

  return buildSystemPromptForSession({
    sessionId,
    sessionRepo: realSessionRepo,
    assistantRepo: {
      findById: async (id) => (await realAssistantRepo.findById(id)) ?? null
    },
    userConfig: userConfig as Record<string, unknown>,
    provider,
    modelId,
    systemModels: systemModels as any,
    toolRegistry,
    diarySearcher: createDiarySearcher(),
    webSearchResultFetcher: createWebSearchResultFetcher(),
    fetchSearchPage: createFetchSearchPage(),
    rawDataSourceManager: companionHost.rawDataSourceManager,
    syncGraphPendingIndex: companionHost.syncGraphPendingIndex,
    deleteGraphRecord: companionHost.deleteGraphRecord,
    graphReader: companionHost.graphReader,
    graphNodeLookup: companionHost.graphNodeLookup,
    graphEdgeLookup: companionHost.graphEdgeLookup,
    skillsWriter: companionHost.skillsWriter,
    skillsReader: companionHost.skillsReader,
    skillsCatalog: companionHost.skillsCatalog,
    extraVercelToolsFactory: desktopExtraVercelToolsFactory,
    agentGate: companionHost.agentGate as any,
    resolveVaultDisplayName: companionHost.resolveVaultDisplayName
  })
}
