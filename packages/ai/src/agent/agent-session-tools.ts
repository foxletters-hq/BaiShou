import {
  MessageRepository,
  SqliteHybridSearchRepository,
  createSqlExecutorFromDrizzleDb,
  type AppDatabase
} from '@baishou/database'
import { DatabaseAdapter } from '../tools/adapters/database.adapter'
import { EmbeddingAdapter } from '../tools/adapters/embedding.adapter'
import { MemoryDeduplicationServiceImpl } from '../rag/memory-deduplication.service'
import { SystemPromptBuilder } from './system-prompt.builder'
import { loadAndUpdateSkillsInstruction } from './instruction-state.util'
import { COMPRESSION_MESSAGE_FETCH_LIMIT } from './compression.constants'
import { ContextCompressorService } from './context-compressor.service'
import {
  estimateEnabledToolsTokens,
  resolveSessionCompressionConfig,
  usableContextTokens
} from './context-compression.utils'
import {
  prepareSystemPromptWithEpoch,
  replaceEpochBaselineAfterCompression
} from '../session-runtime/context-epoch'
import { resolveEffectiveProviderType } from '../providers/opencodego/opencodego.model-protocol'
import type { MessageWithParts } from './message.adapter'
import type { StreamChatOptions } from './agent-session.types'
import type { IBaishouAgentGate } from '../baishou-agent-gate/baishou-agent-gate.service'
import { AgentGateProfileId, type AssistantKind } from '@baishou/shared'

export async function buildAgentSessionToolsAndPrompt(input: {
  options: StreamChatOptions
  sessionAgentGate?: IBaishouAgentGate
  mergedUserConfig: Record<string, unknown>
  effectiveSystemPrompt?: string
  assistantKind: AssistantKind
  injectMessageTime: boolean
  configRecentCount: number
  vaultId: string
  vaultName: string
  saveDiaryBeforeCompression: (messages: MessageWithParts[]) => Promise<void>
  interruptOnGateReject: boolean
  preloadedInstructionState?: string | null
}): Promise<{
  enabledTools: Record<string, unknown>
  builtSystemPrompt: string
}> {
  const {
    options,
    sessionAgentGate,
    mergedUserConfig,
    effectiveSystemPrompt,
    assistantKind,
    injectMessageTime,
    configRecentCount,
    vaultId,
    vaultName,
    saveDiaryBeforeCompression,
    interruptOnGateReject,
    preloadedInstructionState
  } = input
  const {
    sessionId,
    provider,
    modelId,
    toolRegistry,
    sessionRepo,
    snapshotRepo,
    systemModels,
    userConfig,
    webSearchResultFetcher,
    userMessageId,
    flushSessionToDisk,
    rawDataSourceManager,
    syncGraphPendingIndex,
    deleteGraphRecord,
    graphReader,
    graphNodeLookup,
    graphEdgeLookup,
    diarySearcher,
    skillsWriter,
    skillsReader,
    skillsCatalog,
    extraVercelToolsFactory
  } = options

  const repoWithDb = sessionRepo as unknown as { db?: AppDatabase; database?: AppDatabase }
  const drizzleDb = repoWithDb.db ?? repoWithDb.database
  if (!drizzleDb) {
    throw new Error('Agent database connection is unavailable')
  }
  const clientExecutor = createSqlExecutorFromDrizzleDb(drizzleDb)

  const hsRepo = new SqliteHybridSearchRepository(clientExecutor)
  const msgRepo = new MessageRepository(drizzleDb)

  const dbAdapter = new DatabaseAdapter(hsRepo, msgRepo, drizzleDb, () => vaultId)
  let embAdapter: EmbeddingAdapter | undefined = undefined
  if (systemModels?.embeddingProvider && systemModels?.embeddingModelId) {
    embAdapter = new EmbeddingAdapter(
      systemModels.embeddingProvider,
      systemModels.embeddingModelId,
      hsRepo
    )
  }

  let dedupService: MemoryDeduplicationServiceImpl | undefined = undefined
  if (embAdapter && provider && modelId) {
    dedupService = new MemoryDeduplicationServiceImpl(embAdapter, dbAdapter, provider, modelId)
  }

  const resolvedLocale =
    typeof mergedUserConfig?.['locale'] === 'string'
      ? (mergedUserConfig['locale'] as string)
      : typeof userConfig?.['locale'] === 'string'
        ? (userConfig['locale'] as string)
        : undefined

  let resolvedEnabledTools: Record<string, unknown> = {}
  let resolvedBuiltSystemPrompt = effectiveSystemPrompt

  const contextCompressionRunner = {
    run: async (phase: 'upstream' | 'downstream', opts?: { force?: boolean }) => {
      const config = await resolveSessionCompressionConfig(sessionId, sessionRepo, {
        userConfig: mergedUserConfig,
        locale: resolvedLocale
      })
      const merged = { ...config, force: opts?.force }
      const usableWindow = usableContextTokens(
        merged.modelContextWindow ?? 0,
        merged.reservedTokens
      )
      if (merged.threshold <= 0 && usableWindow <= 0 && !merged.force) {
        return 'Companion auto-compression is disabled (threshold 0). Enable it in Memory settings or use force=true.'
      }
      const messagesForLifecycle = (await sessionRepo.getMessagesBySession(
        sessionId,
        COMPRESSION_MESSAGE_FETCH_LIMIT
      )) as MessageWithParts[]
      await saveDiaryBeforeCompression(messagesForLifecycle)
      const compressionModelId =
        typeof mergedUserConfig['compressionModelId'] === 'string' &&
        mergedUserConfig['compressionModelId'].trim()
          ? mergedUserConfig['compressionModelId'].trim()
          : undefined
      const systemPromptForCompaction = resolvedBuiltSystemPrompt
        ? prepareSystemPromptWithEpoch({
            sessionId,
            fullSystemPrompt: resolvedBuiltSystemPrompt
          }).systemPrompt
        : effectiveSystemPrompt
      const ok = await ContextCompressorService.tryCompress(
        provider,
        modelId,
        sessionRepo,
        snapshotRepo,
        sessionId,
        merged,
        resolveEffectiveProviderType(provider.config?.type ?? '', modelId),
        {
          ...(userMessageId ? { triggerUserMessageId: userMessageId } : {}),
          wrapMessageTime: injectMessageTime,
          recentCount: configRecentCount,
          systemPrompt: systemPromptForCompaction,
          enabledTools: resolvedEnabledTools,
          toolsTokens: estimateEnabledToolsTokens(resolvedEnabledTools),
          userConfig: mergedUserConfig,
          dialogueModelId: modelId,
          compressionModelId,
          calibrateWithLastRoundUsage: true
        }
      )
      if (ok) {
        const allForPrune = (await sessionRepo.getMessagesBySession(
          sessionId,
          COMPRESSION_MESSAGE_FETCH_LIMIT
        )) as MessageWithParts[]
        await ContextCompressorService.runPrune(sessionRepo, sessionId, allForPrune, {
          flushSessionToDisk
        })
        replaceEpochBaselineAfterCompression(sessionId, '')
      }
      const phaseLabel =
        phase === 'upstream' ? 'upstream / before model request' : 'downstream / after reply saved'
      return ok
        ? `Context compression (${phaseLabel}) completed. Rolling summary updated.`
        : `No compression (${phaseLabel}): below threshold (use force=true) or not enough history.`
    }
  }

  const toolContext = {
    userConfig: mergedUserConfig,
    sessionId,
    vaultId,
    vaultName,
    modelId,
    providerId: provider?.config?.type || provider?.config?.id,
    embeddingService: embAdapter,
    vectorStore: dbAdapter,
    messageSearcher: dbAdapter,
    summaryReader: dbAdapter,
    deduplicationService: dedupService,
    diarySearcher,
    webSearchResultFetcher: webSearchResultFetcher,
    fetchSearchPage: options.fetchSearchPage,
    contextCompressionRunner,
    agentGate: sessionAgentGate,
    gateProfile: AgentGateProfileId.Companion,
    rawDataSourceManager,
    syncGraphPendingIndex,
    deleteGraphRecord,
    graphReader,
    graphNodeLookup,
    graphEdgeLookup,
    skillsWriter,
    skillsReader,
    interruptOnGateReject
  } as Parameters<typeof toolRegistry.getEnabledToolsAsVercel>[0]

  const enabledTools = toolRegistry.getEnabledToolsAsVercel(toolContext)
  if (extraVercelToolsFactory) {
    try {
      const extra = await extraVercelToolsFactory(toolContext)
      Object.assign(enabledTools, extra)
    } catch (error) {
      console.warn('[AgentSession] extra vercel tools failed', error)
    }
  }
  resolvedEnabledTools = enabledTools

  const skillsInstruction = await loadAndUpdateSkillsInstruction({
    sessionRepo: sessionRepo as Parameters<typeof loadAndUpdateSkillsInstruction>[0]['sessionRepo'],
    sessionId,
    skillsCatalog,
    preloadedInstructionState
  })

  const builtSystemPrompt = SystemPromptBuilder.build({
    vaultName,
    tools: enabledTools,
    customPersona: effectiveSystemPrompt,
    assistantKind,
    userProfileBlock:
      typeof userConfig?.['userCard'] === 'string' ? userConfig['userCard'] : undefined,
    diaryAiWritingPrompt:
      typeof userConfig?.['diaryAiWritingPrompt'] === 'string'
        ? userConfig['diaryAiWritingPrompt']
        : undefined,
    injectCurrentTime: injectMessageTime,
    customGuidelines:
      typeof userConfig?.['agentGuidelines'] === 'string'
        ? userConfig['agentGuidelines'].trim() || undefined
        : undefined,
    locale:
      typeof mergedUserConfig?.['locale'] === 'string'
        ? (mergedUserConfig['locale'] as string)
        : typeof userConfig?.['locale'] === 'string'
          ? (userConfig['locale'] as string)
          : undefined,
    skillsInstruction
  })
  resolvedBuiltSystemPrompt = builtSystemPrompt

  return { enabledTools, builtSystemPrompt }
}
