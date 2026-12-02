import i18n from 'i18next'
import { AIProviderRegistry, EmbeddingAdapter, HybridSearchService } from '@baishou/ai'
import {
  canonicalizeEmbedLedgerSourceId,
  clearRagDiaryEmbedFailure,
  hasRagDiaryEmbedFailure,
  LEGACY_DIARY_EMBED_GROUP_IDS,
  logger,
  markRagDiaryEmbedFailure,
  DIARY_EMBED_GROUP_ID,
  RAG_SIMILARITY_DEFAULT,
  RAG_TOP_K_DEFAULT,
  type AIProviderConfig,
  type GlobalModelsConfig,
  type RagBatchEmbedPhaseCounts,
  type RagBatchEmbedPhaseKind,
  type RagConfig
} from '@baishou/shared'
import { SqliteHybridSearchRepository } from '@baishou/database'
import type { SettingsManagerService, DiaryService } from '@baishou/core-mobile'
import { abortableMobileRagDelay, mobileRagOperationControl } from './mobile-rag-operation-control'
import type { MobileRagVaultScope } from './mobile-rag-vault-scope'
import { patchCachedMobileRagState } from './mobile-rag-runtime-cache'
import {
  resetMobileDiaryReEmbedDebounceForTests,
  runDebouncedMobileDiaryEmbed,
  setMobileDiaryReEmbedDebounceMsForTests
} from './mobile-rag-diary-embed.helpers'

export { resetMobileDiaryReEmbedDebounceForTests, setMobileDiaryReEmbedDebounceMsForTests }

const HYBRID_SEARCH_TABLE = 'memory_embeddings'
const PREPARE_DIMENSION_MAX_ATTEMPTS = 3

type StoredRagConfig = RagConfig & { totalEmbeddings?: number }
type RawSqlClient = {
  execute?: (q: { sql: string; args: unknown[] }) => Promise<{ rows: unknown[] }>
}

export type RagProgressCallback = (progress: {
  current: number
  total: number
  status: string
  phase?: RagBatchEmbedPhaseKind
  phases?: RagBatchEmbedPhaseCounts
}) => void

type RagProgressOperationType = 'batchEmbed' | 'reembed' | 'migration'

export interface MobileRagServiceDeps {
  settingsManager: SettingsManagerService
  diaryService: DiaryService
  hsRepo: SqliteHybridSearchRepository
  hybridSearchService: HybridSearchService
  registry: AIProviderRegistry
  rawSqlClient: unknown
  vaultScope?: MobileRagVaultScope
}

export type EmbedDiaryEntryParams = {
  diaryId: number
  content: string
  tags: string[]
  date: Date | string
  updatedAt: Date
  groupId?: string
  vaultName?: string
}

export type EmbedDiaryEntryOptions = {
  adapter?: EmbeddingAdapter
  skipIndexPrep?: boolean
  skipRagEnabledCheck?: boolean
  contentHash?: string
  /** 可选防抖时长（ms）；实时单篇重嵌默认 800ms，批量/单测可设 0 立即执行 */
  debounceMs?: number
}

export type ControlledDiaryBatchEmbedResult = {
  embedded: number
  failed: number
  loadSkipped?: number
  total: number
  skipped: boolean
  skipReason?: string
  lastError?: string
}

function defaultVaultScope(): MobileRagVaultScope {
  return {
    resolveActiveVaultName: async () => 'Personal',
    resolveActiveVaultId: async () => 'Personal',
    resolveVaultIdByName: async (name) => name.trim() || 'Personal',
    listVaultNames: async () => ['Personal'],
    listVaultEntries: async () => [{ id: 'Personal', name: 'Personal' }]
  }
}

export async function resolveVaultScope(deps: MobileRagServiceDeps): Promise<MobileRagVaultScope> {
  return deps.vaultScope ?? defaultVaultScope()
}

export function vaultIdListFilterSql(vaultId: string): { clause: string; args: string[] } {
  return { clause: 'vault_id = ?', args: [vaultId] }
}

/** @deprecated 使用 vaultIdListFilterSql */
export function vaultNameListFilterSql(vaultName: string): { clause: string; args: string[] } {
  return vaultIdListFilterSql(vaultName)
}

/** @deprecated 使用 vaultIdListFilterSql */
export function diaryVaultListFilterSql(vaultGroupId: string): { clause: string; args: string[] } {
  const vaultName = vaultGroupId.startsWith('diary:') ? vaultGroupId.slice(6) : vaultGroupId
  return vaultIdListFilterSql(vaultName)
}

function broadcastRagProgress(
  type: RagProgressOperationType,
  progress: {
    current: number
    total: number
    status?: string
    phase?: RagBatchEmbedPhaseKind
    phases?: RagBatchEmbedPhaseCounts
  }
): void {
  if (mobileRagOperationControl.isAborted) return
  patchCachedMobileRagState({
    isRunning: true,
    type,
    progress: progress.current,
    total: progress.total,
    statusText: progress.status ?? '',
    ...(progress.phase !== undefined ? { phase: progress.phase } : {}),
    ...(progress.phases !== undefined ? { phases: progress.phases } : {})
  })
}

export function chainRagProgressCallback(
  type: RagProgressOperationType,
  onProgress?: RagProgressCallback
): RagProgressCallback | undefined {
  if (!onProgress) {
    return (progress) => broadcastRagProgress(type, progress)
  }
  return (progress) => {
    onProgress(progress)
    broadcastRagProgress(type, progress)
  }
}

async function countEmbeddingsInDb(deps: MobileRagServiceDeps): Promise<number> {
  const client = deps.rawSqlClient as RawSqlClient | undefined
  if (!client?.execute) return 0

  const result = await client.execute({
    sql: `SELECT COUNT(*) as count FROM ${HYBRID_SEARCH_TABLE}`,
    args: []
  })
  const row = result.rows?.[0] as Record<string, number> | number[] | undefined
  return Number((row && typeof row === 'object' && !Array.isArray(row) ? row.count : row?.[0]) ?? 0)
}

/** 批量嵌入结束后一次性更新 rag_config（向量总数 + 失败标记），避免多次写入竞态。 */
export async function finalizeBatchEmbedRagConfig(
  deps: MobileRagServiceDeps,
  batchFailed: boolean
): Promise<number> {
  const totalCount = await countEmbeddingsInDb(deps)
  const ragConfig = (await deps.settingsManager.get<StoredRagConfig>('rag_config')) || {
    ragEnabled: true,
    ragTopK: RAG_TOP_K_DEFAULT,
    ragSimilarityThreshold: RAG_SIMILARITY_DEFAULT
  }

  let nextConfig: StoredRagConfig = { ...ragConfig, totalEmbeddings: totalCount }
  if (batchFailed) {
    nextConfig = markRagDiaryEmbedFailure(nextConfig)
  } else if (hasRagDiaryEmbedFailure(nextConfig)) {
    nextConfig = clearRagDiaryEmbedFailure(nextConfig)
  }

  await deps.settingsManager.set('rag_config', nextConfig)
  return totalCount
}

export async function prepareMobileEmbeddingIndex(
  deps: MobileRagServiceDeps,
  adapter: EmbeddingAdapter
): Promise<number> {
  const globalModels =
    (await deps.settingsManager.get<{ globalEmbeddingDimension?: number }>('global_models')) || {}
  let dimension = Number(globalModels.globalEmbeddingDimension || 0)

  if (dimension <= 0) {
    let vector: number[] | null = null
    for (let attempt = 1; attempt <= PREPARE_DIMENSION_MAX_ATTEMPTS; attempt++) {
      vector = await adapter.embedQuery('hi')
      if (vector?.length) break
      if (attempt < PREPARE_DIMENSION_MAX_ATTEMPTS) {
        await abortableMobileRagDelay(attempt * 1000, mobileRagOperationControl)
      }
    }
    if (!vector?.length) {
      throw new Error(
        i18n.t(
          'auto.apps.mobile.src.services.mobile.rag.core.helpers.L166',
          '嵌入 API 未返回有效向量'
        )
      )
    }
    dimension = vector.length
    globalModels.globalEmbeddingDimension = dimension
    await deps.settingsManager.patchGlobalModels({ globalEmbeddingDimension: dimension })
  }

  await deps.hsRepo.initVectorIndex(dimension)
  return dimension
}

export async function resolveEmbeddingAdapter(
  deps: MobileRagServiceDeps
): Promise<EmbeddingAdapter | null> {
  const providers = (await deps.settingsManager.get<AIProviderConfig[]>('ai_providers')) || []
  const globalModels = await deps.settingsManager.get<Partial<GlobalModelsConfig>>('global_models')
  const embeddingProviderId = globalModels?.globalEmbeddingProviderId
  const embeddingModelId = globalModels?.globalEmbeddingModelId

  if (!embeddingProviderId || !embeddingModelId) return null

  const embeddingProviderConfig = providers.find(
    (p) => p.id === embeddingProviderId && p.isEnabled !== false
  )
  if (!embeddingProviderConfig) return null

  const embeddingProvider = deps.registry.getOrUpdateProvider(embeddingProviderConfig)
  return new EmbeddingAdapter(embeddingProvider, embeddingModelId, deps.hsRepo)
}

function recordIndexedDiaryRow(
  maps: {
    embeddedIds: Set<string>
    embeddedUpdatedAtMap: Map<string, number>
    embeddedContentHashMap: Map<string, string>
    embeddedDateMap: Map<string, { contentHash?: string; updatedAt?: number }>
  },
  keys: string[],
  maxUpdatedAt: number | undefined,
  contentHash: string | undefined,
  rawDay: string | undefined
): void {
  for (const key of keys) {
    maps.embeddedIds.add(key)
    if (maxUpdatedAt !== undefined && Number.isFinite(maxUpdatedAt) && maxUpdatedAt > 0) {
      const currentMax = maps.embeddedUpdatedAtMap.get(key) ?? 0
      if (maxUpdatedAt > currentMax) maps.embeddedUpdatedAtMap.set(key, maxUpdatedAt)
    }
    if (contentHash) maps.embeddedContentHashMap.set(key, contentHash)
  }
  const day = rawDay ? (rawDay.trim().split('T')[0] ?? '') : ''
  if (/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    const prev = maps.embeddedDateMap.get(day)
    const validUpdated =
      maxUpdatedAt !== undefined && Number.isFinite(maxUpdatedAt) && maxUpdatedAt > 0
        ? maxUpdatedAt
        : undefined
    maps.embeddedDateMap.set(day, {
      contentHash: contentHash ?? prev?.contentHash,
      updatedAt:
        validUpdated !== undefined &&
        (prev?.updatedAt === undefined || validUpdated > prev.updatedAt)
          ? validUpdated
          : prev?.updatedAt
    })
  }
}

export async function loadEmbeddedDiaryIndex(
  deps: MobileRagServiceDeps,
  vaultId: string,
  options?: { skipReconcile?: boolean }
): Promise<{
  embeddedIds: Set<string>
  embeddedUpdatedAtMap: Map<string, number>
  embeddedContentHashMap: Map<string, string>
  embeddedDateMap: Map<string, { contentHash?: string; updatedAt?: number }>
}> {
  const maps = {
    embeddedIds: new Set<string>(),
    embeddedUpdatedAtMap: new Map<string, number>(),
    embeddedContentHashMap: new Map<string, string>(),
    embeddedDateMap: new Map<string, { contentHash?: string; updatedAt?: number }>()
  }
  if (!options?.skipReconcile) {
    try {
      await deps.hsRepo.reconcileEmbedLedger?.({ vaultId, sourceType: 'diary' })
    } catch (error) {
      logger.warn('[MobileRag] embed_ledger 自检失败', error as Error)
    }
  }
  const client = deps.rawSqlClient as RawSqlClient | undefined
  if (!client?.execute) return maps

  const legacyPlaceholders = LEGACY_DIARY_EMBED_GROUP_IDS.map(() => '?').join(', ')
  const result = await client.execute({
    sql: `
      SELECT
        source_id AS sourceId,
        MAX(CAST(json_extract(metadata_json, '$.updated_at') AS INTEGER)) AS maxUpdatedAt,
        MAX(COALESCE(json_extract(metadata_json, '$.content_hash'), '')) AS contentHash,
        MAX(COALESCE(NULLIF(json_extract(metadata_json, '$.date'), ''), CASE WHEN substr(chunk_text, 1, 1) = '[' AND (substr(chunk_text, 12, 5) = ' 日记:]' OR substr(chunk_text, 12, 3) = ' | ') THEN substr(chunk_text, 2, 10) ELSE '' END)) AS diaryDate
      FROM ${HYBRID_SEARCH_TABLE}
      WHERE source_type = 'diary'
        AND (group_id = ? OR group_id LIKE 'diary:%' OR group_id IN (${legacyPlaceholders}))
        AND vault_id = ?
      GROUP BY source_id
    `,
    args: [DIARY_EMBED_GROUP_ID, ...LEGACY_DIARY_EMBED_GROUP_IDS, vaultId]
  })

  for (const row of (result.rows || []) as Array<{
    sourceId?: string | number
    maxUpdatedAt?: number | string | null
    contentHash?: string | null
    diaryDate?: string | null
    metadataJson?: string
  }>) {
    if (row.sourceId == null) continue
    const rawSourceId = String(row.sourceId)
    const keys = [rawSourceId, canonicalizeEmbedLedgerSourceId('diary', rawSourceId, vaultId)]
    if (row.maxUpdatedAt !== undefined || row.contentHash !== undefined) {
      recordIndexedDiaryRow(
        maps,
        keys,
        row.maxUpdatedAt != null ? Number(row.maxUpdatedAt) : undefined,
        typeof row.contentHash === 'string' && row.contentHash.trim()
          ? row.contentHash.trim()
          : undefined,
        typeof row.diaryDate === 'string' ? row.diaryDate : undefined
      )
      continue
    }
    if (!row.metadataJson) {
      for (const key of keys) maps.embeddedIds.add(key)
      continue
    }
    try {
      const meta = JSON.parse(row.metadataJson) as {
        updated_at?: number
        content_hash?: string
        date?: string
      }
      recordIndexedDiaryRow(
        maps,
        keys,
        typeof meta.updated_at === 'number' ? meta.updated_at : undefined,
        typeof meta.content_hash === 'string' && meta.content_hash.trim()
          ? meta.content_hash.trim()
          : undefined,
        typeof meta.date === 'string' ? meta.date : undefined
      )
    } catch {
      /* ignore malformed metadata */
    }
  }

  // 合并 embed_ledger 中已合法结算为零分块（空正文）的日记记录，避免空正文日记在
  // memory_embeddings 中无行而被永久误判为“待整理 1 篇”陷入无限重跑死循环。
  try {
    const zeroChunkResult = await client.execute({
      sql: `
        SELECT
          source_id AS sourceId,
          content_hash AS contentHash,
          updated_at AS updatedAt
        FROM embed_ledger
        WHERE vault_id = ?
          AND source_type = 'diary'
          AND status = 'embedded'
          AND chunk_count = 0
      `,
      args: [vaultId]
    })
    for (const row of (zeroChunkResult.rows || []) as Array<{
      sourceId?: string | number
      contentHash?: string | null
      updatedAt?: number | string | null
    }>) {
      if (row.sourceId == null) continue
      const rawSourceId = String(row.sourceId)
      const keys = [rawSourceId, canonicalizeEmbedLedgerSourceId('diary', rawSourceId, vaultId)]
      if (keys.some((k) => maps.embeddedIds.has(k))) continue
      recordIndexedDiaryRow(
        maps,
        keys,
        row.updatedAt != null ? Number(row.updatedAt) : undefined,
        typeof row.contentHash === 'string' && row.contentHash.trim()
          ? row.contentHash.trim()
          : undefined,
        undefined
      )
    }
  } catch {
    // 旧库或单测 mock 未建 embed_ledger 时安全降级，仅使用 memory_embeddings
  }

  return maps
}

export async function embedDiaryEntry(
  deps: MobileRagServiceDeps,
  params: EmbedDiaryEntryParams,
  options?: EmbedDiaryEntryOptions
): Promise<void> {
  await runDebouncedMobileDiaryEmbed(deps, params, options, {
    resolveAdapter: resolveEmbeddingAdapter,
    prepareIndex: prepareMobileEmbeddingIndex,
    resolveVaultId: async (d, vaultName) => {
      const scope = await resolveVaultScope(d)
      return vaultName?.trim()
        ? scope.resolveVaultIdByName(vaultName)
        : scope.resolveActiveVaultId()
    }
  })
}
