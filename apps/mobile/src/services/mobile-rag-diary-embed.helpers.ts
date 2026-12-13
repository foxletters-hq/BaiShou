import type { EmbeddingAdapter } from '@baishou/ai'
import {
  buildDiaryEmbeddingGroupId,
  buildDiaryEmbeddingSourceId,
  buildDiaryEmbeddingTextArgs,
  coerceDiaryCalendarDate,
  diaryDateToSourceCreatedSeconds,
  formatAiApiCallError,
  formatLocalDate,
  hashEmbedSourceContent,
  isLegacyDiaryEmbeddingSourceId,
  isRagMemoryEnabled,
  logger,
  mergeEmbedContentHashIntoMetadata
} from '@baishou/shared'
import type {
  EmbedDiaryEntryOptions,
  EmbedDiaryEntryParams,
  MobileRagServiceDeps
} from './mobile-rag-core.helpers'

const DEFAULT_MOBILE_REEMBED_DEBOUNCE_MS = 800

type RawSqlClient = {
  execute?: (q: { sql: string; args: unknown[] }) => Promise<{ rows: unknown[] }>
}

type PendingMobileDebounce = {
  timer: ReturnType<typeof setTimeout>
  runArgs: {
    deps: MobileRagServiceDeps
    params: EmbedDiaryEntryParams
    options?: EmbedDiaryEntryOptions
  }
  waiters: Array<{ resolve: () => void; reject: (err: unknown) => void }>
}

type CoreEmbedCallbacks = {
  resolveAdapter: (deps: MobileRagServiceDeps) => Promise<EmbeddingAdapter | null>
  prepareIndex: (deps: MobileRagServiceDeps, adapter: EmbeddingAdapter) => Promise<number>
  resolveVaultId: (deps: MobileRagServiceDeps, vaultName?: string) => Promise<string>
}

let mobileReEmbedDebounceMs = DEFAULT_MOBILE_REEMBED_DEBOUNCE_MS
const mobilePendingDebounces = new Map<string, PendingMobileDebounce>()

export function setMobileDiaryReEmbedDebounceMsForTests(ms: number): void {
  mobileReEmbedDebounceMs = Math.max(0, ms)
}

export function resetMobileDiaryReEmbedDebounceForTests(): void {
  for (const entry of mobilePendingDebounces.values()) {
    clearTimeout(entry.timer)
    for (const w of entry.waiters) w.resolve()
  }
  mobilePendingDebounces.clear()
  mobileReEmbedDebounceMs = DEFAULT_MOBILE_REEMBED_DEBOUNCE_MS
}

async function isMobileDiaryUpToDateInLedger(
  deps: MobileRagServiceDeps,
  vaultId: string,
  sourceId: string,
  contentHash: string,
  modelId: string | undefined
): Promise<boolean> {
  const expectedModel = modelId?.trim()
  if (!expectedModel || !contentHash.trim()) return false
  const client = deps.rawSqlClient as RawSqlClient | undefined
  if (!client?.execute) return false
  try {
    const res = await client.execute({
      sql: `SELECT content_hash AS contentHash, model_id AS modelId, status
            FROM embed_ledger
            WHERE vault_id = ? AND source_type = 'diary' AND source_id = ?
            LIMIT 1`,
      args: [vaultId, sourceId]
    })
    const row = res.rows?.[0] as Record<string, unknown> | undefined
    if (!row || typeof row.status !== 'string') return false
    const rowHash = String(row.contentHash ?? row.content_hash ?? '').trim()
    const rowModel = String(row.modelId ?? row.model_id ?? '').trim()
    return row.status === 'embedded' && rowHash === contentHash && rowModel === expectedModel
  } catch {
    return false
  }
}

async function executeMobileEmbedDiary(
  deps: MobileRagServiceDeps,
  params: EmbedDiaryEntryParams,
  options: EmbedDiaryEntryOptions | undefined,
  callbacks: CoreEmbedCallbacks
): Promise<void> {
  if (!options?.skipRagEnabledCheck) {
    const ragConfig = (await deps.settingsManager.get<{ ragEnabled?: boolean }>('rag_config')) || {}
    if (!isRagMemoryEnabled({ ragEnabled: ragConfig.ragEnabled ?? true })) return
  }

  const adapter = options?.adapter ?? (await callbacks.resolveAdapter(deps))
  if (!adapter) return

  const resolvedVaultId = await callbacks.resolveVaultId(deps, params.vaultName)
  const sourceId = buildDiaryEmbeddingSourceId(resolvedVaultId, params.diaryId)
  const contentHash = options?.contentHash?.trim() || hashEmbedSourceContent(params.content ?? '')

  // 调 API 前核对 embed_ledger（contentHash + modelId 一致即短路）
  if (
    await isMobileDiaryUpToDateInLedger(
      deps,
      resolvedVaultId,
      sourceId,
      contentHash,
      adapter.embeddingModelId
    )
  ) {
    return
  }

  if (!options?.skipIndexPrep) {
    await callbacks.prepareIndex(deps, adapter)
  }

  const groupId = buildDiaryEmbeddingGroupId()
  const d = coerceDiaryCalendarDate(params.date)
  const metadataJson = mergeEmbedContentHashIntoMetadata(
    JSON.stringify({
      updated_at: params.updatedAt.getTime(),
      ...(d ? { date: formatLocalDate(d) } : {})
    }),
    contentHash
  )
  const { text, chunkPrefix } = buildDiaryEmbeddingTextArgs(params.content, params.date, {
    tags: params.tags
  })

  try {
    // 严禁预删旧向量或失败 catch 删旧向量；入库层 replaceExisting: true 原子替换
    await adapter.embedText({
      text,
      chunkPrefix,
      sourceType: 'diary',
      sourceId,
      groupId,
      vaultId: resolvedVaultId,
      sourceCreatedAt: d ? diaryDateToSourceCreatedSeconds(d) * 1000 : Date.now(),
      metadataJson,
      requireSuccess: true as const,
      contentHash
    })
  } catch (error) {
    try {
      await deps.hsRepo.recordEmbedFailure?.({
        vaultId: resolvedVaultId,
        sourceType: 'diary',
        sourceId,
        lastError: formatAiApiCallError(error)
      })
    } catch (ledgerError) {
      logger.warn('[MobileDiaryEmbed] embed_ledger 失败记录写入失败', ledgerError as Error)
    }
    throw error
  }

  // 成功后仅清理历史裸 numeric sourceId 遗留别名
  const legacyId = String(params.diaryId)
  if (legacyId !== sourceId && isLegacyDiaryEmbeddingSourceId(legacyId)) {
    try {
      await deps.hsRepo.deleteEmbeddingsBySource('diary', legacyId)
    } catch {
      /* 历史别名清理失败不阻塞已完成的新向量 */
    }
  }

  if (!options?.skipIndexPrep) {
    try {
      const { scheduleMobileDiaryGraphAfterEmbed } =
        await import('./mobile-diary-graph-follow-after-embed')
      await scheduleMobileDiaryGraphAfterEmbed({
        vaultId: resolvedVaultId,
        diaryId: params.diaryId,
        contentHash
      })
    } catch (followError) {
      logger.warn('[MobileDiaryEmbed] 向量完成后自动接抽图失败', followError as Error)
    }
  }
}

export async function runDebouncedMobileDiaryEmbed(
  deps: MobileRagServiceDeps,
  params: EmbedDiaryEntryParams,
  options: EmbedDiaryEntryOptions | undefined,
  callbacks: CoreEmbedCallbacks
): Promise<void> {
  const effectiveDebounceMs =
    options?.debounceMs !== undefined
      ? options.debounceMs
      : options?.skipIndexPrep
        ? 0
        : mobileReEmbedDebounceMs

  if (effectiveDebounceMs <= 0) {
    await executeMobileEmbedDiary(deps, params, options, callbacks)
    return
  }

  const resolvedVaultId = await callbacks.resolveVaultId(deps, params.vaultName)
  const key = `${resolvedVaultId}#${String(params.diaryId)}`

  return new Promise<void>((resolve, reject) => {
    const flush = (entry: PendingMobileDebounce) => {
      mobilePendingDebounces.delete(key)
      executeMobileEmbedDiary(
        entry.runArgs.deps,
        entry.runArgs.params,
        entry.runArgs.options,
        callbacks
      )
        .then(() => {
          for (const w of entry.waiters) w.resolve()
        })
        .catch((err) => {
          for (const w of entry.waiters) w.reject(err)
        })
    }

    const existing = mobilePendingDebounces.get(key)
    if (existing) {
      clearTimeout(existing.timer)
      existing.runArgs = { deps, params, options }
      existing.waiters.push({ resolve, reject })
      existing.timer = setTimeout(() => flush(existing), effectiveDebounceMs)
      return
    }

    const entry: PendingMobileDebounce = {
      runArgs: { deps, params, options },
      waiters: [{ resolve, reject }],
      timer: setTimeout(() => flush(entry), effectiveDebounceMs)
    }
    mobilePendingDebounces.set(key, entry)
  })
}
