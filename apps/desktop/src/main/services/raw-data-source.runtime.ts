import {
  createRawDataSourceManager,
  MemoryJsonlBackfillService,
  LegacyManualMemoryCopyService,
  MemoryRawManager,
  DerivedFreshnessService,
  MemorySyncService,
  GraphSyncService,
  FsVersionManager,
  bindPendingReextractCollaborators,
  hasVaultBackfillCompleted,
  loadDerivedHydrationState,
  markVaultBackfillCompleted,
  saveDerivedHydrationState,
  type GraphAbsentSweepMode,
  type IVersionManager,
  type RawDataSourceManager,
  type GraphRawManager,
  type IStoragePathService
} from '@baishou/core-desktop'
import { VaultScopedStoragePathService } from './vault-scoped-path.service'
import { diaryLocalHistoryService } from './diary-local-history.service'
import {
  connectionManager,
  createSqlExecutorFromDrizzleDb,
  GraphRepository,
  SqliteHybridSearchRepository
} from '@baishou/database-desktop'
import { EmbeddingAdapter } from '@baishou/ai'
import { logger, MEMORY_EMBED_GROUP_ID } from '@baishou/shared'
import {
  fileSystem,
  getActiveVaultShadowRepo,
  pathService,
  vaultService,
  resolveVaultIdByName,
  resolveActiveVaultId
} from '../ipc/vault.ipc'

export type RawDataRuntimeEntry = {
  manager: RawDataSourceManager
  memoryManager: MemoryRawManager
  graphManager: GraphRawManager
  freshness: DerivedFreshnessService
  versionManager: IVersionManager
}

let runtime: RawDataRuntimeEntry | null = null
const vaultScopedRuntimes = new Map<string, RawDataRuntimeEntry>()

function ensureVaultScopedRawDataRuntime(vaultName: string): RawDataRuntimeEntry {
  const activeName = vaultService.getActiveVault()?.name
  if (!vaultName || (activeName && activeName === vaultName)) {
    return ensureRawDataRuntime()
  }
  const existing = vaultScopedRuntimes.get(vaultName)
  if (existing) return existing
  const scopedPath: IStoragePathService = new VaultScopedStoragePathService(pathService, vaultName)
  const versionManager = new FsVersionManager(scopedPath, fileSystem)
  const created = createRawDataSourceManager({
    pathService: scopedPath,
    fs: fileSystem,
    versionManager,
    journalMaxVersionsPerFile: async () =>
      Math.max(0, (await diaryLocalHistoryService.getMaxSnapshots()) - 1)
  })
  const entry: RawDataRuntimeEntry = {
    manager: created.manager,
    memoryManager: created.memoryManager,
    graphManager: created.graphManager,
    freshness: created.freshness,
    versionManager
  }
  vaultScopedRuntimes.set(vaultName, entry)
  return entry
}

export function getVersionManager(): IVersionManager {
  return ensureRawDataRuntime().versionManager
}

export function getRawDataSourceManager(): RawDataSourceManager {
  return ensureRawDataRuntime().manager
}

export function getRawDataSourceManagerForVault(vaultName?: string): RawDataSourceManager {
  if (!vaultName) return getRawDataSourceManager()
  return ensureVaultScopedRawDataRuntime(vaultName).manager
}

export function getMemoryRawManager(): MemoryRawManager {
  return ensureRawDataRuntime().memoryManager
}

export function getGraphRawManager(): GraphRawManager {
  return ensureRawDataRuntime().graphManager
}

export function getGraphRawManagerForVault(vaultName?: string): GraphRawManager {
  if (!vaultName) return getGraphRawManager()
  return ensureVaultScopedRawDataRuntime(vaultName).graphManager
}

export function ensureRawDataRuntime(): RawDataRuntimeEntry {
  if (!runtime) {
    const versionManager = new FsVersionManager(pathService, fileSystem)
    const created = createRawDataSourceManager({
      pathService,
      fs: fileSystem,
      versionManager,
      journalMaxVersionsPerFile: async () =>
        Math.max(0, (await diaryLocalHistoryService.getMaxSnapshots()) - 1)
    })
    runtime = {
      manager: created.manager,
      memoryManager: created.memoryManager,
      graphManager: created.graphManager,
      freshness: created.freshness,
      versionManager
    }
    try {
      const shadowRepo = getActiveVaultShadowRepo()
      bindPendingReextractCollaborators({
        freshness: created.freshness,
        graphManager: created.graphManager,
        shadowRepo,
        getVaultName: () => vaultService.getActiveVault()?.name || 'Personal',
        getVaultId: () => resolveActiveVaultId()
      })
    } catch (e) {
      logger.warn('[RawData] bind pending-reextract skipped:', e as Error)
    }
  }
  return runtime
}

export function getDerivedFreshness(): DerivedFreshnessService {
  const { freshness } = ensureRawDataRuntime()
  // 冷启动时 vault 可能尚未就绪导致首次 bind 跳过；每次取用时再尝试绑定
  rebindPendingReextractCollaborators()
  return freshness
}

/** Re-bind extract collaborators after vault switch (shadow repo changes). */
export function rebindPendingReextractCollaborators(): void {
  const { freshness, graphManager } = ensureRawDataRuntime()
  try {
    const shadowRepo = getActiveVaultShadowRepo()
    bindPendingReextractCollaborators({
      freshness,
      graphManager,
      shadowRepo,
      getVaultName: () => vaultService.getActiveVault()?.name || 'Personal',
      getVaultId: () => resolveActiveVaultId()
    })
  } catch (e) {
    logger.warn('[RawData] rebind pending-reextract failed:', e as Error)
  }
}

/** Call after vault switch so Memory/Graph roots re-resolve. */
export function resetRawDataRuntime(): void {
  runtime?.memoryManager.resetCache()
  runtime?.graphManager.resetCache()
  runtime = null
  for (const scoped of vaultScopedRuntimes.values()) {
    scoped.memoryManager.resetCache()
    scoped.graphManager.resetCache()
  }
  vaultScopedRuntimes.clear()
  void import('./pending-embed-counts.service').then((m) => m.invalidatePendingEmbedCountsCache())
}

function createMemoryEmbedSink(
  hsRepo: SqliteHybridSearchRepository,
  embeddingAdapter?: EmbeddingAdapter | null
) {
  return {
    embedText: async (opts: {
      text: string
      sourceType: string
      sourceId: string
      groupId: string
      vaultId: string
      metadataJson?: string
      sourceCreatedAt?: number
    }) => {
      if (!embeddingAdapter?.isConfigured) {
        throw new Error('Embedding adapter not configured')
      }
      await embeddingAdapter.embedText({
        ...opts,
        groupId: MEMORY_EMBED_GROUP_ID,
        vaultId: opts.vaultId
      })
    },
    embedTextsBatch: async (
      items: Array<{
        text: string
        sourceType: string
        sourceId: string
        groupId: string
        vaultId: string
        metadataJson?: string
        sourceCreatedAt?: number
      }>
    ) => {
      if (!embeddingAdapter?.isConfigured) {
        throw new Error('Embedding adapter not configured')
      }
      await embeddingAdapter.embedTextsBatch(
        items.map((item) => ({
          ...item,
          groupId: MEMORY_EMBED_GROUP_ID,
          vaultId: item.vaultId
        }))
      )
    },
    deleteBySource: (sourceType: string, sourceId: string) =>
      hsRepo.deleteEmbeddingsBySource(sourceType, sourceId),
    listLedgerBySource: (sourceType: string, options?: { vaultId?: string }) =>
      hsRepo.listLedgerBySource(sourceType, options),
    listSourceIdsByType: (sourceType: string, options?: { groupId?: string; vaultId?: string }) => {
      if (
        options &&
        typeof options === 'object' &&
        ('groupId' in options || 'vaultId' in options)
      ) {
        return hsRepo.listSourceIdsByType(sourceType, {
          groupId: options.groupId ?? MEMORY_EMBED_GROUP_ID,
          vaultId: options.vaultId
        })
      }
      // legacy string arg: memory:<name> or bare vault name / id
      const legacy = options as unknown as string | undefined
      if (typeof legacy === 'string' && legacy.startsWith('memory:')) {
        const vaultName = legacy.slice('memory:'.length)
        return hsRepo.listSourceIdsByType(sourceType, {
          groupId: MEMORY_EMBED_GROUP_ID,
          vaultId: resolveVaultIdByName(vaultName)
        })
      }
      return hsRepo.listSourceIdsByType(sourceType, {
        groupId: MEMORY_EMBED_GROUP_ID,
        vaultId: typeof legacy === 'string' ? resolveVaultIdByName(legacy) : undefined
      })
    }
  }
}

function createVaultScopedMemoryManager(vaultName: string): MemoryRawManager {
  const scoped: IStoragePathService = new VaultScopedStoragePathService(pathService, vaultName)
  // 独立 freshness，避免覆盖活跃仓库 Memory 在 DerivedFreshnessService 上的注册
  return new MemoryRawManager(scoped, fileSystem, new DerivedFreshnessService())
}

export async function syncMemoryPendingIndex(options: {
  hsRepo: SqliteHybridSearchRepository
  embeddingAdapter?: EmbeddingAdapter | null
  memoryManager?: MemoryRawManager
  vaultId?: string
  vaultName?: string
  embedMissing?: boolean
  onBeforeItem?: () => Promise<void>
}): Promise<{ shards: number; upserted: number; deleted: number }> {
  const memoryManager = options.memoryManager ?? ensureRawDataRuntime().memoryManager
  const { hsRepo, embeddingAdapter } = options
  const embedMissing = options.embedMissing !== false
  if (embedMissing && !embeddingAdapter?.isConfigured) {
    return { shards: 0, upserted: 0, deleted: 0 }
  }
  const sync = new MemorySyncService(memoryManager, createMemoryEmbedSink(hsRepo, embeddingAdapter))
  return sync.syncPendingIndex({
    vaultId: options.vaultId,
    vaultName: options.vaultName,
    embedMissing: options.embedMissing,
    onBeforeItem: options.onBeforeItem
  })
}

/** V2.0：遗留手动记忆复制到除原件外的各仓库；复制出的记忆留待手动补齐嵌入。 */
async function copyLegacyManualMemoriesAcrossVaults(options: {
  hsRepo: SqliteHybridSearchRepository
  embeddingAdapter?: EmbeddingAdapter | null
}): Promise<{ originals: number; copied: number; skipped: number }> {
  const vaults = vaultService
    .getAllVaults()
    .map((v) => ({ id: v.id, name: v.name }))
    .filter((v) => v.id && v.name)
  if (vaults.length <= 1) {
    return { originals: 0, copied: 0, skipped: 0 }
  }

  const { memoryManager } = ensureRawDataRuntime()
  const active = vaultService.getActiveVault()
  const service = new LegacyManualMemoryCopyService()

  return service.copyToOtherVaults({
    vaults,
    getManager: (vault) => {
      if (active && vault.id === active.id) return memoryManager
      return createVaultScopedMemoryManager(vault.name)
    },
    afterWrite: async (vault, manager) => {
      if (!options.embeddingAdapter?.isConfigured) return
      await syncMemoryPendingIndex({
        hsRepo: options.hsRepo,
        embeddingAdapter: options.embeddingAdapter,
        memoryManager: manager,
        vaultId: vault.id,
        vaultName: vault.name,
        embedMissing: false
      })
    }
  })
}

export async function backfillMemoryJsonlFromEmbeddings(options: {
  hsRepo: SqliteHybridSearchRepository
  vaultId: string
}): Promise<{ written: number; skipped: number; normalized: number; metadataPatched: number }> {
  const { memoryManager } = ensureRawDataRuntime()
  const service = new MemoryJsonlBackfillService(memoryManager)
  const chatChunks = await options.hsRepo.listEmbeddingChunksByType('chat', {
    vaultId: options.vaultId
  })
  const memoryChunks = await options.hsRepo.listEmbeddingChunksByType('memory', {
    vaultId: options.vaultId
  })
  const manualChunks = await options.hsRepo.listEmbeddingChunksByType('manual', {
    vaultId: options.vaultId
  })
  const r1 = await service.backfillFromChunks(chatChunks, options.vaultId)
  const r2 = await service.backfillFromChunks(memoryChunks, options.vaultId)
  const manual = await service.migrateManualAndPatchMetadata(manualChunks, options.vaultId, {
    normalizeManualToMemory: ({ vaultName, sourceIds }) =>
      options.hsRepo.normalizeManualToMemory({ vaultId: vaultName, sourceIds }),
    updateMetadataBySource: (sourceType, sourceId, metadataJson) =>
      options.hsRepo.updateMetadataBySource(sourceType, sourceId, metadataJson)
  })
  // 仅当 chat/memory 本次实际补写了 JSONL 且 manual 为空时补写一次元数据，避免每次启动全表刷 UPDATE
  let metadataPatched = manual.metadataPatched
  if (manualChunks.length === 0 && (r1.written > 0 || r2.written > 0)) {
    metadataPatched = await service.patchMetadataFromJsonl((sourceType, sourceId, metadataJson) =>
      options.hsRepo.updateMetadataBySource(sourceType, sourceId, metadataJson)
    )
  }
  // Catch any remaining manual rows (e.g. empty chunk text skipped from JSONL write)
  const leftoverNormalized = await options.hsRepo.normalizeManualToMemory({
    vaultId: options.vaultId
  })
  return {
    written: r1.written + r2.written + manual.written,
    skipped: r1.skipped + r2.skipped + manual.skipped,
    normalized: manual.normalized + leftoverNormalized,
    metadataPatched
  }
}

export async function syncGraphPendingIndexWithDeps(options: {
  graphRepo: GraphRepository
  graphManager?: GraphRawManager
  embeddingAdapter?: EmbeddingAdapter | null
  vaultId?: string
  absentSweep?: GraphAbsentSweepMode
  deletedShardPaths?: string[]
  /**
   * 默认 true，保持代理写入图谱后仍即时嵌入新节点。
   * 同步下载传 false：节点照常入库，但不调用嵌入接口，留给手动补齐。
   * 不传嵌入器时 upsertNode 不会写 embedding/dimension/model_id，已有节点的向量不受影响。
   */
  embedMissing?: boolean
}): Promise<{
  shards: number
  nodesUpserted: number
  edgesUpserted: number
  deleted: number
  skippedNoVaultId: number
}> {
  const graphManager = options.graphManager ?? ensureRawDataRuntime().graphManager
  const embedMissing = options.embedMissing !== false
  const sync = new GraphSyncService(graphManager, options.graphRepo, {
    embedQuery:
      embedMissing && options.embeddingAdapter?.isConfigured
        ? (text) => options.embeddingAdapter!.embedQuery(text)
        : undefined,
    modelId: embedMissing ? options.embeddingAdapter?.embeddingModelId : undefined
  })
  return sync.syncPendingIndex({
    vaultId: options.vaultId,
    absentSweep: options.absentSweep,
    deletedShardPaths: options.deletedShardPaths
  })
}

/** Tool-context hook: hydrate graph pending-index using current agent DB + embedding. */
export async function syncGraphPendingIndex(opts?: {
  absentSweep?: GraphAbsentSweepMode
  deletedShardPaths?: string[]
  embedMissing?: boolean
  vaultId?: string
  vaultName?: string
}): Promise<void> {
  if (!connectionManager.isConnected()) return
  const drizzleDb = connectionManager.getDb()
  const clientExecutor = createSqlExecutorFromDrizzleDb(drizzleDb)
  const hsRepo = new SqliteHybridSearchRepository(clientExecutor)
  const graphRepo = new GraphRepository(drizzleDb)
  let embeddingAdapter: EmbeddingAdapter | null = null
  try {
    const { resolveEmbeddingSystemModels } = await import('../ipc/agent-helpers')
    const { embeddingProvider, embeddingModelId } = await resolveEmbeddingSystemModels()
    if (embeddingProvider && embeddingModelId) {
      embeddingAdapter = new EmbeddingAdapter(embeddingProvider, embeddingModelId, hsRepo)
    }
  } catch {
    // optional
  }
  await syncGraphPendingIndexWithDeps({
    graphRepo,
    graphManager: getGraphRawManagerForVault(opts?.vaultName),
    embeddingAdapter,
    vaultId: opts?.vaultId || resolveActiveVaultId(),
    absentSweep: opts?.absentSweep,
    deletedShardPaths: opts?.deletedShardPaths,
    embedMissing: opts?.embedMissing
  })
}

/**
 * Cold start / vault switch / sync-complete: backfill Memory JSONL, then pending-index for memory + graph.
 */
export async function runDerivedIndexHydration(
  reason: string,
  opts?: { deletedShardPaths?: string[] }
): Promise<void> {
  try {
    if (!connectionManager.isConnected()) {
      logger.warn(`[RawData] skip derived hydration (${reason}): agent db not connected`)
      return
    }
    const activeVault = vaultService.getActiveVault()
    if (!activeVault) {
      logger.warn(`[RawData] skip derived hydration (${reason}): no active vault`)
      return
    }

    const drizzleDb = connectionManager.getDb()
    const clientExecutor = createSqlExecutorFromDrizzleDb(drizzleDb)
    const hsRepo = new SqliteHybridSearchRepository(clientExecutor)
    const graphRepo = new GraphRepository(drizzleDb)

    let embeddingAdapter: EmbeddingAdapter | null = null
    try {
      const { resolveEmbeddingSystemModels } = await import('../ipc/agent-helpers')
      const { embeddingProvider, embeddingModelId } = await resolveEmbeddingSystemModels()
      if (embeddingProvider && embeddingModelId) {
        embeddingAdapter = new EmbeddingAdapter(embeddingProvider, embeddingModelId, hsRepo)
      }
    } catch (e) {
      logger.warn(`[RawData] embedding adapter unavailable (${reason}):`, e as Error)
    }

    let hydrationState = await loadDerivedHydrationState(clientExecutor)
    let hydrationStateDirty = false
    let backfill = { written: 0, skipped: 0, normalized: 0, metadataPatched: 0 }
    if (!hasVaultBackfillCompleted(hydrationState, activeVault.id)) {
      backfill = await backfillMemoryJsonlFromEmbeddings({
        hsRepo,
        vaultId: activeVault.id
      })
      hydrationState = markVaultBackfillCompleted(hydrationState, activeVault.id)
      hydrationStateDirty = true
    }

    let legacyCopy = { originals: 0, copied: 0, skipped: 0 }
    const multiVaultCount = vaultService.getAllVaults().filter((v) => v.id && v.name).length
    if (
      multiVaultCount > 1 &&
      (!hydrationState.legacyManualCopyDone || backfill.written > 0 || backfill.normalized > 0)
    ) {
      legacyCopy = await copyLegacyManualMemoriesAcrossVaults({
        hsRepo,
        embeddingAdapter
      })
      hydrationState = { ...hydrationState, legacyManualCopyDone: true }
      hydrationStateDirty = true
    }

    if (hydrationStateDirty) {
      await saveDerivedHydrationState(clientExecutor, hydrationState)
    }
    const memory = await syncMemoryPendingIndex({
      hsRepo,
      embeddingAdapter,
      vaultId: activeVault.id,
      vaultName: activeVault.name,
      embedMissing: false
    })
    const graph = await syncGraphPendingIndexWithDeps({
      graphRepo,
      embeddingAdapter,
      vaultId: activeVault.id,
      deletedShardPaths: opts?.deletedShardPaths,
      embedMissing: false
    })

    logger.info(
      `[RawData] derived hydration done (${reason}): backfill=${backfill.written}/${backfill.skipped} normalized=${backfill.normalized} meta=${backfill.metadataPatched} legacyCopy=${legacyCopy.copied}/${legacyCopy.skipped} memoryShards=${memory.shards} graphShards=${graph.shards}`
    )
  } catch (e) {
    logger.warn(`[RawData] derived hydration failed (${reason}):`, e as Error)
  }
}
