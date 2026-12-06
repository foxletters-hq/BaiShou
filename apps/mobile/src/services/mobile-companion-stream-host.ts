import {
  type AIProviderConfig,
  type BaishouAgentGateConfig,
  type GlobalModelsConfig,
  deriveLegacyVaultId,
  isConfiguredDialogueModelId,
  isConfiguredProviderId,
  prepareProviderConfigForRuntime,
  resolveReasoningEffortForSlot,
  resolveVaultIdentity
} from '@baishou/shared'
import {
  type AIProviderRegistry,
  EmbeddingAdapter,
  GraphReaderAdapter,
  type IAIProvider,
  type IBaishouAgentGate,
  type StreamChatOptions,
  createCompanionGraphLookups,
  filterSkillsCatalogByGate
} from '@baishou/ai'
import { GraphRagService } from '@baishou/core-mobile'
import { GraphRepository } from '@baishou/database'
import type { AgentDbRuntime } from './mobile-agent-db-runtime'
import { refreshMobileAttachmentPathRemapper } from './mobile-attachment-path-remapper'
import {
  createMobileSkillsReader,
  createMobileSkillsWriter,
  mobileListSkillsCatalog
} from './mobile-agent-skills.service'
import { pickBareGraphNameHit } from './graph-name-candidates.util'

export function resolveMobileRuntimeProvider(
  registry: AIProviderRegistry,
  config: AIProviderConfig
): IAIProvider {
  return registry.getOrUpdateProvider(prepareProviderConfigForRuntime(config))
}

export function resolveMobileSystemModels(
  registry: AIProviderRegistry,
  providers: AIProviderConfig[],
  globalModels?: GlobalModelsConfig | null
): StreamChatOptions['systemModels'] & {
  summaryModelConfigured?: boolean
  summaryReasoningEffort?: ReturnType<typeof resolveReasoningEffortForSlot>
} {
  const embeddingProviderId = globalModels?.globalEmbeddingProviderId
  const embeddingModelId = globalModels?.globalEmbeddingModelId
  let embeddingProvider: IAIProvider | undefined
  if (embeddingProviderId && embeddingModelId && embeddingModelId !== 'off') {
    const embConfig = providers.find((p) => p.id === embeddingProviderId && p.isEnabled !== false)
    if (embConfig) {
      embeddingProvider = resolveMobileRuntimeProvider(registry, embConfig)
    }
  }

  const namingModelConfigured =
    isConfiguredProviderId(globalModels?.globalNamingProviderId) &&
    isConfiguredDialogueModelId(globalModels?.globalNamingModelId)
  let namingProvider: IAIProvider | undefined
  let namingModelId: string | undefined
  if (namingModelConfigured && globalModels) {
    const namingConfig = providers.find(
      (p) => p.id === globalModels.globalNamingProviderId && p.isEnabled !== false
    )
    if (namingConfig) {
      namingProvider = resolveMobileRuntimeProvider(registry, namingConfig)
      namingModelId = globalModels.globalNamingModelId
    }
  }

  const summaryModelConfigured =
    isConfiguredProviderId(globalModels?.globalSummaryProviderId) &&
    isConfiguredDialogueModelId(globalModels?.globalSummaryModelId)
  let summaryProvider: IAIProvider | undefined
  let summaryModelId: string | undefined
  if (summaryModelConfigured && globalModels) {
    const summaryConfig = providers.find(
      (p) => p.id === globalModels.globalSummaryProviderId && p.isEnabled !== false
    )
    if (summaryConfig) {
      summaryProvider = resolveMobileRuntimeProvider(registry, summaryConfig)
      summaryModelId = globalModels.globalSummaryModelId
    }
  }

  return {
    namingModelConfigured,
    namingReasoningEffort: resolveReasoningEffortForSlot(
      globalModels?.reasoningEffortBySlot,
      'naming'
    ),
    summaryModelConfigured,
    summaryReasoningEffort: resolveReasoningEffortForSlot(
      globalModels?.reasoningEffortBySlot,
      'summary'
    ),
    ...(namingProvider && namingModelId ? { namingProvider, namingModelId } : {}),
    ...(summaryProvider && summaryModelId ? { summaryProvider, summaryModelId } : {}),
    ...(embeddingProvider && embeddingModelId ? { embeddingProvider, embeddingModelId } : {})
  }
}

export async function buildMobileCompanionStreamHost(params: {
  sessionId: string
  runtime: Pick<AgentDbRuntime, 'sessionRepo' | 'drizzleDb'> &
    Partial<Pick<AgentDbRuntime, 'pathService'>>
  preloadedSession?: Awaited<ReturnType<AgentDbRuntime['sessionRepo']['getSessionById']>> | null
  embeddingProvider?: IAIProvider
  embeddingModelId?: string
  getAgentGate?: () => IBaishouAgentGate | undefined
  persistBaishouAgentGateConfig?: (config: BaishouAgentGateConfig) => Promise<void>
  vaultService?: {
    getAllVaults?: () => Array<{ id?: string; name?: string }>
    getActiveVault?: () => { id?: string; name?: string } | null
  }
}): Promise<
  Pick<
    StreamChatOptions,
    | 'agentGate'
    | 'persistBaishouAgentGateConfig'
    | 'rawDataSourceManager'
    | 'deleteGraphRecord'
    | 'syncGraphPendingIndex'
    | 'graphReader'
    | 'graphNodeLookup'
    | 'graphEdgeLookup'
    | 'skillsWriter'
    | 'skillsReader'
    | 'skillsCatalog'
    | 'resolveVaultDisplayName'
    | 'extraVercelToolsFactory'
  >
> {
  const {
    sessionId,
    runtime,
    preloadedSession,
    embeddingProvider,
    embeddingModelId,
    getAgentGate,
    persistBaishouAgentGateConfig,
    vaultService
  } = params

  const [, session, activeVaultNameRaw, rawCatalogLoaded, rawDataModule] = await Promise.all([
    runtime.pathService?.getRootDirectory
      ? refreshMobileAttachmentPathRemapper(() => runtime.pathService!.getRootDirectory()).catch(
          () => undefined
        )
      : Promise.resolve(undefined),
    preloadedSession !== undefined
      ? Promise.resolve(preloadedSession)
      : runtime.sessionRepo.getSessionById(sessionId),
    runtime.pathService?.getActiveVaultNameForContext?.().catch(() => '') ?? Promise.resolve(''),
    mobileListSkillsCatalog().catch(() => undefined),
    import('./mobile-raw-data-source.runtime')
  ])

  const activeVaultNameFromPath = activeVaultNameRaw?.trim()
  const fallbackVaultName =
    session?.vaultName ||
    vaultService?.getActiveVault?.()?.name ||
    activeVaultNameFromPath ||
    'Personal'
  const resolveSessionVaultId = async (): Promise<string> => {
    const latest = (await runtime.sessionRepo.getSessionById(sessionId)) ?? session
    return resolveVaultIdentity({
      vaultId: latest?.vaultId,
      vaultName: latest?.vaultName || fallbackVaultName
    }).id
  }

  let embedQuery: ((text: string) => Promise<number[] | null>) | undefined
  if (embeddingProvider && embeddingModelId) {
    try {
      const adapter = new EmbeddingAdapter(embeddingProvider, embeddingModelId)
      if (adapter.isConfigured) {
        embedQuery = (text) => adapter.embedQuery(text)
      }
    } catch {
      embedQuery = undefined
    }
  }

  const agentGate = getAgentGate?.()
  const rawCatalog = rawCatalogLoaded ?? []
  const skillsCatalog = filterSkillsCatalogByGate(rawCatalog, { agentGate })

  const resolveVaultDisplayName = (vaultId: string): string | null | undefined => {
    const target = vaultId?.trim()
    if (!target) return fallbackVaultName
    const allVaults = vaultService?.getAllVaults?.() ?? []
    for (const v of allVaults) {
      const vid = v.id?.trim()
      const vname = v.name?.trim()
      if (!vname) continue
      if (vid === target || vname === target || deriveLegacyVaultId(vname) === target) {
        return vname
      }
    }
    if (session?.vaultId === target && session.vaultName?.trim()) {
      return session.vaultName.trim()
    }
    if (
      activeVaultNameFromPath &&
      (target === activeVaultNameFromPath ||
        deriveLegacyVaultId(activeVaultNameFromPath) === target)
    ) {
      return activeVaultNameFromPath
    }
    return undefined
  }

  const rawDataSourceManager = rawDataModule.getMobileRawDataSourceManager() ?? undefined

  return {
    agentGate,
    persistBaishouAgentGateConfig,
    rawDataSourceManager,
    deleteGraphRecord: async ({ kind, id }) => {
      const { getMobileGraphRawManager } = await import('./mobile-raw-data-source.runtime')
      const { applyDiaryGraphSurgicalDelete } = await import('@baishou/core-mobile')
      const graphManager = getMobileGraphRawManager()
      if (!graphManager) {
        throw new Error('Graph raw manager not ready')
      }
      const vaultId = await resolveSessionVaultId()
      await applyDiaryGraphSurgicalDelete({
        kind,
        id,
        vaultId,
        manager: graphManager,
        repo: new GraphRepository(runtime.drizzleDb)
      })
    },
    syncGraphPendingIndex: async () => {
      const { syncMobileGraphPendingIndex } = await import('./mobile-raw-data-source.runtime')
      await syncMobileGraphPendingIndex({
        drizzleDb: runtime.drizzleDb,
        embeddingProvider: embeddingProvider ?? null,
        embeddingModelId: embeddingModelId ?? null
      })
    },
    graphReader: new GraphReaderAdapter(async (opts) => {
      const vaultId = await resolveSessionVaultId()
      const rag = new GraphRagService(new GraphRepository(runtime.drizzleDb))
      const result = await rag.recallRelations({
        vaultId,
        entity: opts.entity,
        mode: opts.mode,
        depth: opts.depth,
        nodeType: opts.nodeType,
        limit: opts.limit,
        embedQuery,
        embedModelId: embeddingModelId,
        includeHistorical: opts.includeHistorical,
        asOfDate: opts.asOfDate
      })
      return {
        anchors: result.anchors.map((a) => ({
          id: a.id,
          name: a.name,
          nodeType: a.nodeType,
          summary: a.summary
        })),
        subgraph: result.subgraph.map((e) => ({
          id: e.id,
          fromId: e.fromId,
          toId: e.toId,
          edgeType: e.edgeType,
          sourceRef: e.sourceRef,
          sourceExcerpt: e.sourceExcerpt,
          validFrom: e.validFrom,
          validTo: e.validTo,
          isCurrent: e.isCurrent
        })),
        timeline: result.timeline?.map((e) => ({
          id: e.id,
          fromId: e.fromId,
          toId: e.toId,
          edgeType: e.edgeType,
          sourceRef: e.sourceRef,
          sourceExcerpt: e.sourceExcerpt,
          validFrom: e.validFrom,
          validTo: e.validTo,
          isCurrent: e.isCurrent
        })),
        nodes: result.nodes.map((n) => ({
          id: n.id,
          name: n.name,
          nodeType: n.nodeType,
          summary: n.summary
        })),
        paths: (result.paths ?? []).map((p) => ({
          nodeIds: p.nodeIds,
          nodeNames: p.nodeNames,
          edges: p.edges.map((e) => ({
            id: e.id,
            fromId: e.fromId,
            toId: e.toId,
            edgeType: e.edgeType,
            sourceRef: e.sourceRef,
            sourceExcerpt: e.sourceExcerpt,
            validFrom: e.validFrom,
            validTo: e.validTo,
            isCurrent: e.isCurrent
          })),
          edgeDirections: p.edgeDirections
        }))
      }
    }),
    ...createCompanionGraphLookups(async () => {
      const vaultId = await resolveSessionVaultId()
      const repo = new GraphRepository(runtime.drizzleDb)
      return {
        findByNameOrAlias: async (name, nodeType) => {
          const hits = await repo.findNodesByNameOrAlias(vaultId, name, nodeType)
          return pickBareGraphNameHit(hits).hit
        },
        findNodesByNameOrAlias: (name, nodeType) =>
          repo.findNodesByNameOrAlias(vaultId, name, nodeType),
        getNodeById: (id) => repo.getNodeById(id, vaultId),
        getEdgeById: (id) => repo.getEdgeById(id, vaultId)
      }
    }),
    skillsWriter: createMobileSkillsWriter(),
    skillsReader: createMobileSkillsReader(),
    skillsCatalog,
    resolveVaultDisplayName,
    extraVercelToolsFactory: async (toolContext) => {
      const { mobileExtraVercelToolsFactory } = await import('./mobile-mcp-client-runtime')
      return mobileExtraVercelToolsFactory(toolContext)
    }
  }
}
