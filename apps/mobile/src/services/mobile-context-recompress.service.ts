import {
  AIProviderRegistry,
  ContextCompressorService,
  ToolRegistry,
  resolveSessionCompressionConfig,
  type IBaishouAgentGate,
  type ToolDiarySearcher
} from '@baishou/ai'
import type { SessionRepository, SnapshotRepository } from '@baishou/database'
import type {
  AssistantManagerService,
  SessionManagerService,
  SettingsManagerService
} from '@baishou/core-mobile'
import {
  type AIProviderConfig,
  type GlobalModelsConfig,
  isAutoInjectCurrentTimeEnabled,
  isConfiguredDialogueModelId,
  resolveDialogueModelSelection,
  resolveVaultIdentity
} from '@baishou/shared'
import type { RecompressResult } from '@baishou/store'
import { fetchSearchPageHtml, webFetchContent } from '../providers/baishou-provider/web-fetch'
import { agentDbRuntimeRef } from './mobile-agent-db-runtime-ref'
import { resolveMobileRuntimeProvider } from './mobile-companion-stream-host'
import {
  acquireAgentStreamKeepAlive,
  releaseAgentStreamKeepAlive
} from './mobile-agent-keep-alive.service'
import {
  buildMobilePartnerSystemPrompt,
  buildMobileStreamUserConfig,
  resolveAssistantCompressionPrefs,
  resolveAssistantContextWindow,
  resolveAssistantEmojiPrefs
} from './mobile-context-at-message.service'

export type MobileContextRecompressDeps = {
  sessionRepo: SessionRepository
  snapshotRepo: SnapshotRepository
  settingsManager: SettingsManagerService
  registry: AIProviderRegistry
  assistantManager?: AssistantManagerService
  sessionManager?: Pick<SessionManagerService, 'flushSessionToDisk'>
  toolRegistry?: ToolRegistry
  diarySearcher?: ToolDiarySearcher
  getAgentGate?: () => IBaishouAgentGate | undefined
  activeVaultId?: string | null
}

/** 对齐 desktop agent:recompress-context IPC：按当前快照范围重新生成伙伴自压缩手札并落盘。 */
export async function recompressSessionContext(
  deps: MobileContextRecompressDeps,
  sessionId: string
): Promise<RecompressResult> {
  const session = await deps.sessionRepo.getSessionById(sessionId)
  if (!session) {
    return { ok: false, error: 'Session not found' }
  }

  const providers = (await deps.settingsManager.get<AIProviderConfig[]>('ai_providers')) || []
  const globalModels = await deps.settingsManager.get<GlobalModelsConfig>('global_models')

  const resolvedDialogue = resolveDialogueModelSelection({
    requestedProviderId: session.providerId,
    requestedModelId: session.modelId,
    globalDialogueProviderId: globalModels?.globalDialogueProviderId,
    globalDialogueModelId: globalModels?.globalDialogueModelId
  })
  const providerId = resolvedDialogue.providerId || ''
  const resolvedModelId = resolvedDialogue.modelId || ''

  const config = providerId
    ? providers.find((p) => p.id === providerId && p.isEnabled !== false)
    : undefined

  if (!config) {
    return { ok: false, error: 'No active provider configured' }
  }

  if (!resolvedModelId || !isConfiguredDialogueModelId(resolvedModelId)) {
    return { ok: false, error: 'No model configured for this session' }
  }

  const provider = resolveMobileRuntimeProvider(deps.registry, config)
  const runtime = agentDbRuntimeRef.current
  const assistantManager = deps.assistantManager ?? runtime?.assistantManager
  const sessionManager = deps.sessionManager ?? runtime?.sessionManager

  const [assistantContextWindow, assistantEmojiPrefs, assistantCompressionPrefs] = assistantManager
    ? await Promise.all([
        resolveAssistantContextWindow(sessionId, deps.sessionRepo, assistantManager),
        resolveAssistantEmojiPrefs(sessionId, deps.sessionRepo, assistantManager),
        resolveAssistantCompressionPrefs(sessionId, deps.sessionRepo, assistantManager)
      ])
    : [undefined, undefined, undefined]

  const userConfig = await buildMobileStreamUserConfig(deps.settingsManager, false, {
    assistantContextWindow,
    assistantEmojiPrefs,
    assistantCompressionPrefs
  })

  const wrapMessageTime = isAutoInjectCurrentTimeEnabled(
    Array.isArray(userConfig.disabledToolIds) ? (userConfig.disabledToolIds as string[]) : undefined
  )

  const activeVaultNameFromPath = (
    await runtime?.pathService?.getActiveVaultNameForContext?.().catch(() => '')
  )?.trim()
  const activeVaultId =
    deps.activeVaultId ||
    resolveVaultIdentity({
      vaultId: session.vaultId,
      vaultName: session.vaultName || activeVaultNameFromPath || 'Personal'
    }).id

  const compressionConfig = await resolveSessionCompressionConfig(sessionId, deps.sessionRepo, {
    session,
    userConfig,
    activeVaultId,
    ...(assistantManager
      ? {
          assistantRepo: {
            findById: async (id: string) => (await assistantManager.findById(id)) ?? null
          }
        }
      : {})
  })

  let partnerSystemPrompt: string | undefined
  if (assistantManager) {
    try {
      const built = await buildMobilePartnerSystemPrompt(
        {
          sessionRepo: deps.sessionRepo,
          assistantManager,
          settingsManager: deps.settingsManager,
          toolRegistry: deps.toolRegistry ?? new ToolRegistry(),
          diarySearcher: deps.diarySearcher,
          webSearchResultFetcher: webFetchContent,
          fetchSearchPage: fetchSearchPageHtml,
          getAgentGate: deps.getAgentGate,
          registry: deps.registry
        },
        sessionId,
        false,
        userConfig
      )
      partnerSystemPrompt = built.systemPrompt || undefined
    } catch {
      partnerSystemPrompt = undefined
    }
  }

  const keepAliveKey = `recompress:${sessionId}`
  acquireAgentStreamKeepAlive(keepAliveKey)
  let result: RecompressResult
  try {
    result = await ContextCompressorService.recompressCurrentSnapshot(
      provider,
      resolvedModelId,
      deps.sessionRepo,
      deps.snapshotRepo,
      sessionId,
      compressionConfig,
      provider.config?.type ?? config.type ?? '',
      {
        wrapMessageTime,
        partnerSystemPrompt,
        dialogueModelId: resolvedModelId
      }
    )
  } finally {
    releaseAgentStreamKeepAlive(keepAliveKey)
  }

  if (result.ok && sessionManager) {
    await sessionManager.flushSessionToDisk(sessionId)
  }

  return result
}
