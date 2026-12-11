import i18n from 'i18next'
import {
  EmbeddingAdapter,
  EmbeddingService,
  type IEmbeddingConfig,
  type IEmbeddingStorage
} from '@baishou/ai'
import {
  buildMigrationStreamResult,
  embeddingVectorToBytes,
  graphNodeCardText,
  logger,
  RAG_MIGRATION_STATUS,
  type EmbeddingMigrationRollbackConfig,
  type RagMigrationStatusKey
} from '@baishou/shared'
import { MobileRagAbortError, mobileRagOperationControl } from './mobile-rag-operation-control'
import {
  chainRagProgressCallback,
  finalizeBatchEmbedRagConfig,
  resolveEmbeddingAdapter,
  type MobileRagServiceDeps,
  type RagProgressCallback
} from './mobile-rag-core.helpers'
import {
  resolveControlledDiaryBatchEmbedCount,
  runControlledDiaryBatchEmbedCore
} from './mobile-rag-batch-embed.helpers'
import type { RawSqlClient } from './mobile-rag-entry.helpers'
import { notifyMobilePendingEmbedCountsChanged } from './mobile-pending-embed-counts'
import { notifyGraphDataChanged } from './mobile-graph-data-changed'

const GRAPH_ROLLBACK_TABLE = '_graph_nodes_embed_rollback'
const GRAPH_REEMBED_BATCH_SIZE = 24

let activeMigrationService: EmbeddingService | null = null

export function requestMobileMigrationAbort(): void {
  activeMigrationService?.requestMigrationAbort()
}

export type MobileReembedAllOptions = {
  rollbackConfig?: EmbeddingMigrationRollbackConfig
}

class MobileEmbeddingConfigBridge implements IEmbeddingConfig {
  private cachedModels: Record<string, any> = {}

  constructor(private readonly deps: MobileRagServiceDeps) {}

  async load(): Promise<void> {
    this.cachedModels = (await this.deps.settingsManager.get<any>('global_models')) || {}
  }

  getGlobalEmbeddingModelId(): string {
    return String(this.cachedModels.globalEmbeddingModelId || '')
  }

  getGlobalEmbeddingProviderId(): string {
    return String(this.cachedModels.globalEmbeddingProviderId || '')
  }

  getGlobalEmbeddingDimension(): number {
    return Number(this.cachedModels.globalEmbeddingDimension || 0)
  }

  async setGlobalEmbeddingDimension(dimension: number): Promise<void> {
    const next = await this.deps.settingsManager.patchGlobalModels({
      globalEmbeddingDimension: dimension
    })
    this.cachedModels = next
  }

  async restoreEmbeddingModelConfig(config: EmbeddingMigrationRollbackConfig): Promise<void> {
    const next = await this.deps.settingsManager.patchGlobalModels({
      globalEmbeddingProviderId: config.globalEmbeddingProviderId,
      globalEmbeddingModelId: config.globalEmbeddingModelId,
      globalEmbeddingDimension: config.globalEmbeddingDimension
    })
    this.cachedModels = next
  }

  async getProviderInstance(): Promise<any> {
    await this.load()
    const providerId = this.getGlobalEmbeddingProviderId()
    if (!providerId) return null
    const providers = (await this.deps.settingsManager.get<any[]>('ai_providers')) || []
    const found = providers.find((p) => p?.id === providerId && p?.isEnabled !== false)
    if (!found) return null
    return this.deps.registry.getOrUpdateProvider(found)
  }
}

function isMissingTableError(error: unknown): boolean {
  const msg = String((error as { message?: string } | null)?.message ?? error ?? '').toLowerCase()
  return msg.includes('no such table')
}

export async function repairLegacyBlankGraphNodeModelIds(
  rawClient: RawSqlClient | undefined,
  currentModelId: string,
  expectedDimension: number
): Promise<boolean> {
  const normalizedModelId = currentModelId.trim()
  if (!rawClient?.execute || !normalizedModelId) return false
  try {
    const probe = await rawClient.execute({
      sql: `SELECT 1 as hit FROM graph_nodes
            WHERE deleted_at IS NULL AND embedding IS NOT NULL
              AND TRIM(COALESCE(model_id, '')) = ''
            LIMIT 1`,
      args: []
    })
    if ((probe.rows?.length ?? 0) === 0) return false

    if (expectedDimension > 0) {
      await rawClient.execute({
        sql: `UPDATE graph_nodes
              SET model_id = ?
              WHERE deleted_at IS NULL AND embedding IS NOT NULL
                AND TRIM(COALESCE(model_id, '')) = ''
                AND dimension = ?`,
        args: [normalizedModelId, expectedDimension]
      })
    }
    await rawClient.execute({
      sql: `UPDATE graph_nodes
            SET embedding = NULL, dimension = NULL, model_id = ''
            WHERE deleted_at IS NULL AND embedding IS NOT NULL
              AND TRIM(COALESCE(model_id, '')) = ''`,
      args: []
    })
    logger.info('[MobileRag] repaired legacy graph_nodes with blank model_id', {
      modelId: normalizedModelId,
      expectedDimension
    })
    notifyMobilePendingEmbedCountsChanged()
    return true
  } catch (e) {
    if (!isMissingTableError(e)) {
      logger.warn('[MobileRag] repair legacy blank graph_nodes model_id failed', e as Error)
    }
    return false
  }
}

export async function hasHeterogeneousGraphNodeEmbeddings(
  rawClient: RawSqlClient | undefined,
  currentModelId: string,
  configuredDim: number
): Promise<boolean> {
  const normalizedModelId = currentModelId.trim()
  if (!rawClient?.execute || !normalizedModelId) return false
  try {
    const res = await rawClient.execute({
      sql: `SELECT 1 as hit FROM graph_nodes
            WHERE deleted_at IS NULL AND embedding IS NOT NULL
              AND (TRIM(model_id) != ? OR (? > 0 AND dimension IS NOT NULL AND dimension != ?))
            LIMIT 1`,
      args: [normalizedModelId, configuredDim, configuredDim]
    })
    return (res.rows?.length ?? 0) > 0
  } catch (e) {
    if (!isMissingTableError(e)) {
      logger.warn('[MobileRag] check heterogeneous graph_nodes failed', e as Error)
    }
    return false
  }
}

async function snapshotGraphNodeEmbeddings(rawClient: RawSqlClient | undefined): Promise<boolean> {
  if (!rawClient?.execute) return false
  try {
    await rawClient.execute({ sql: `DROP TABLE IF EXISTS ${GRAPH_ROLLBACK_TABLE}`, args: [] })
    await rawClient.execute({
      sql: `CREATE TABLE ${GRAPH_ROLLBACK_TABLE} AS
            SELECT id, embedding, dimension, model_id FROM graph_nodes
            WHERE deleted_at IS NULL AND embedding IS NOT NULL`,
      args: []
    })
    return true
  } catch (e) {
    if (!isMissingTableError(e)) {
      logger.warn('[MobileRag] snapshot graph_nodes failed', e as Error)
    }
    return false
  }
}

async function restoreGraphNodeEmbeddings(rawClient: RawSqlClient | undefined): Promise<void> {
  if (!rawClient?.execute) return
  try {
    await rawClient.execute({
      sql: `UPDATE graph_nodes SET
              embedding = (SELECT r.embedding FROM ${GRAPH_ROLLBACK_TABLE} r WHERE r.id = graph_nodes.id),
              dimension = (SELECT r.dimension FROM ${GRAPH_ROLLBACK_TABLE} r WHERE r.id = graph_nodes.id),
              model_id = (SELECT r.model_id FROM ${GRAPH_ROLLBACK_TABLE} r WHERE r.id = graph_nodes.id)
            WHERE id IN (SELECT id FROM ${GRAPH_ROLLBACK_TABLE})`,
      args: []
    })
    await rawClient.execute({ sql: `DROP TABLE IF EXISTS ${GRAPH_ROLLBACK_TABLE}`, args: [] })
  } catch (e) {
    if (!isMissingTableError(e)) {
      logger.warn('[MobileRag] restore graph_nodes failed', e as Error)
    }
  }
}

async function dropGraphNodeSnapshot(rawClient: RawSqlClient | undefined): Promise<void> {
  if (!rawClient?.execute) return
  try {
    await rawClient.execute({ sql: `DROP TABLE IF EXISTS ${GRAPH_ROLLBACK_TABLE}`, args: [] })
  } catch {
    // ignore cleanup error
  }
}

async function clearAndReembedLiveGraphNodes(
  deps: MobileRagServiceDeps,
  adapter: EmbeddingAdapter,
  reportProgress?: RagProgressCallback
): Promise<number> {
  const rawClient = deps.rawSqlClient as RawSqlClient | undefined
  if (!rawClient?.execute) return 0

  let rows: Array<{ id: string; name: string; summary: string }> = []
  try {
    await rawClient.execute({
      sql: `UPDATE graph_nodes SET embedding = NULL, dimension = NULL, model_id = '' WHERE deleted_at IS NULL`,
      args: []
    })
    const res = await rawClient.execute({
      sql: `SELECT id, name, summary FROM graph_nodes WHERE deleted_at IS NULL AND embedding IS NULL`,
      args: []
    })
    rows = (res.rows ?? [])
      .map((raw) => {
        const obj = raw as Record<string, unknown>
        return {
          id: String(obj.id ?? ''),
          name: String(obj.name ?? ''),
          summary: String(obj.summary ?? '')
        }
      })
      .filter((r) => Boolean(r.id && r.name.trim()))
  } catch (e) {
    if (isMissingTableError(e)) return 0
    throw e
  }

  if (rows.length === 0) return 0

  let updated = 0
  for (let i = 0; i < rows.length; i += GRAPH_REEMBED_BATCH_SIZE) {
    if (mobileRagOperationControl.isAborted) {
      throw new MobileRagAbortError(updated)
    }
    const batch = rows.slice(i, i + GRAPH_REEMBED_BATCH_SIZE)
    const texts = batch.map((r) => graphNodeCardText(r.name, r.summary))
    const vectors = await adapter.embedBatch(texts)
    const nowMs = Date.now()
    for (let idx = 0; idx < batch.length; idx++) {
      const vec = vectors[idx]
      const node = batch[idx]!
      if (!vec?.length) continue
      await rawClient.execute({
        sql: `UPDATE graph_nodes SET embedding = ?, dimension = ?, model_id = ?, updated_at = ? WHERE id = ?`,
        args: [
          embeddingVectorToBytes(vec),
          vec.length,
          adapter.embeddingModelId.trim(),
          nowMs,
          node.id
        ]
      })
      updated += 1
    }
    reportProgress?.({
      current: updated,
      total: rows.length,
      status: i18n.t('settings.rag_indexing_graph_node_progress', {
        completed: updated,
        total: rows.length,
        defaultValue: `正在嵌入图谱节点（${updated}/${rows.length}）`
      }),
      phase: 'graph_node'
    })
  }
  notifyGraphDataChanged()
  return updated
}

async function resolveRollbackFallback(
  deps: MobileRagServiceDeps,
  explicit?: EmbeddingMigrationRollbackConfig
): Promise<EmbeddingMigrationRollbackConfig | undefined> {
  if (explicit?.globalEmbeddingModelId) return explicit
  try {
    const meta = await deps.hsRepo.getCurrentEmbeddingMeta()
    if (!meta?.modelId) return undefined
    const gm = (await deps.settingsManager.get<any>('global_models')) || {}
    return {
      globalEmbeddingProviderId: String(gm.globalEmbeddingProviderId || ''),
      globalEmbeddingModelId: meta.modelId,
      globalEmbeddingDimension: Number(meta.dimension || gm.globalEmbeddingDimension || 0)
    }
  } catch {
    return undefined
  }
}

export async function runMobileSafeReembedAll(
  deps: MobileRagServiceDeps,
  detectDimensionFn: () => Promise<number>,
  onProgress?: RagProgressCallback,
  options?: MobileReembedAllOptions
): Promise<number> {
  mobileRagOperationControl.reset()
  const reportProgress = chainRagProgressCallback('reembed', onProgress)
  const rawClient = deps.rawSqlClient as RawSqlClient | undefined
  const storage = deps.hsRepo as unknown as IEmbeddingStorage
  const supportsSafeMigration =
    typeof storage.createRollbackSnapshot === 'function' &&
    typeof storage.createMigrationBackup === 'function'

  if (!supportsSafeMigration) {
    reportProgress?.({ current: 0, total: 1, status: 'detect-dimension' })
    await detectDimensionFn()
    if (mobileRagOperationControl.isAborted) throw new MobileRagAbortError(0)
    await deps.hsRepo.clearEmbeddings()
    await detectDimensionFn()
    const result = await runControlledDiaryBatchEmbedCore(deps, {
      onProgress,
      progressType: 'reembed',
      groupId: 'diary_batch'
    })
    return resolveControlledDiaryBatchEmbedCount(result)
  }

  const configBridge = new MobileEmbeddingConfigBridge(deps)
  await configBridge.load()
  const rollbackConfig = await resolveRollbackFallback(deps, options?.rollbackConfig)
  const hasGraphSnapshot = await snapshotGraphNodeEmbeddings(rawClient)
  const embeddingService = new EmbeddingService(configBridge, storage)
  activeMigrationService = embeddingService

  let migratedCount = 0
  let lastStatusKey: RagMigrationStatusKey | undefined
  let lastStatusParams: Record<string, string | number> | undefined
  let aborted = false

  try {
    for await (const step of embeddingService.migrateEmbeddings(rollbackConfig)) {
      if (step.statusKey) {
        lastStatusKey = step.statusKey as RagMigrationStatusKey
        lastStatusParams = step.statusParams
      }
      if (step.aborted) aborted = true
      migratedCount = step.completed || migratedCount
      const statusText = step.statusKey
        ? step.statusKey === RAG_MIGRATION_STATUS.detectingDimension
          ? 'detect-dimension'
          : i18n.t(step.statusKey, step.statusParams as Record<string, unknown>)
        : ''
      reportProgress?.({
        current: step.completed,
        total: Math.max(1, step.total),
        status: statusText
      })
    }

    const streamResult = buildMigrationStreamResult(aborted, lastStatusKey, lastStatusParams)
    if (streamResult.outcome === 'aborted' || mobileRagOperationControl.isAborted) {
      if (hasGraphSnapshot) await restoreGraphNodeEmbeddings(rawClient)
      throw new MobileRagAbortError(0)
    }

    if (streamResult.outcome === 'failed' || streamResult.outcome === 'interrupted') {
      if (hasGraphSnapshot) await restoreGraphNodeEmbeddings(rawClient)
      const errMsg = streamResult.statusKey
        ? i18n.t(streamResult.statusKey, streamResult.statusParams as Record<string, unknown>)
        : i18n.t('settings.rag_operation_failed', '向量迁移失败')
      throw new Error(errMsg)
    }

    if (streamResult.outcome === 'no_data') {
      await configBridge.setGlobalEmbeddingDimension(0)
      reportProgress?.({ current: 0, total: 1, status: 'detect-dimension' })
      try {
        await detectDimensionFn()
      } catch (probeErr) {
        if (rollbackConfig) await configBridge.restoreEmbeddingModelConfig(rollbackConfig)
        if (hasGraphSnapshot) await restoreGraphNodeEmbeddings(rawClient)
        throw probeErr
      }
    }

    const adapter = await resolveEmbeddingAdapter(deps)
    let graphCount = 0
    if (adapter) {
      try {
        graphCount = await clearAndReembedLiveGraphNodes(deps, adapter, reportProgress)
      } catch (graphErr) {
        if (streamResult.outcome === 'no_data') {
          if (hasGraphSnapshot) await restoreGraphNodeEmbeddings(rawClient)
          if (rollbackConfig) await configBridge.restoreEmbeddingModelConfig(rollbackConfig)
        }
        throw graphErr
      }
    }
    if (hasGraphSnapshot) await dropGraphNodeSnapshot(rawClient)

    const batchRes = await runControlledDiaryBatchEmbedCore(deps, {
      onProgress,
      progressType: 'reembed',
      groupId: 'diary_batch'
    })
    const batchCount = resolveControlledDiaryBatchEmbedCount(batchRes)
    await finalizeBatchEmbedRagConfig(deps, false)
    notifyMobilePendingEmbedCountsChanged()
    return migratedCount + graphCount + batchCount
  } finally {
    if (activeMigrationService === embeddingService) {
      activeMigrationService = null
    }
  }
}
