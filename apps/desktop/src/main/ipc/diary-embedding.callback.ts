import { BrowserWindow } from 'electron'
import type { IEmbeddingCallback } from '@baishou/core-desktop'
import { embedLedgerTable } from '@baishou/database-desktop'
import { and, eq } from 'drizzle-orm'
import {
  buildDiaryEmbeddingSourceId,
  buildDiaryEmbeddingTextArgs,
  clearRagDiaryEmbedFailure,
  formatAiApiCallError,
  hashEmbedSourceContent,
  hasRagDiaryEmbedFailure,
  isLegacyDiaryEmbeddingSourceId,
  isRagMemoryEnabled,
  markRagDiaryEmbedFailure,
  type RagConfig
} from '@baishou/shared'
import { getAppDb } from '../db'
import { buildDesktopDiaryReEmbedArgs } from '../services/diary-embed-text.util'
import { vaultService, resolveActiveVaultId, resolveVaultIdByName } from './vault.ipc'

type ReEmbedDiaryParams = Parameters<IEmbeddingCallback['reEmbedDiary']>[0]

interface PendingDebounceEntry {
  timer: ReturnType<typeof setTimeout>
  params: ReEmbedDiaryParams
  resolvers: Array<(value: boolean) => void>
}

const DEFAULT_REEMBED_DEBOUNCE_MS = 800
let reEmbedDebounceMs = DEFAULT_REEMBED_DEBOUNCE_MS

const pendingDebounces = new Map<string, PendingDebounceEntry>()
const inFlightKeys = new Set<string>()
const trailingQueued = new Map<
  string,
  { params: ReEmbedDiaryParams; resolvers: Array<(value: boolean) => void> }
>()

export function setDesktopDiaryReEmbedDebounceMsForTests(ms: number): void {
  reEmbedDebounceMs = Math.max(0, ms)
}

export function resetDesktopDiaryReEmbedDebounceForTests(): void {
  for (const entry of pendingDebounces.values()) {
    clearTimeout(entry.timer)
    for (const resolve of entry.resolvers) resolve(false)
  }
  pendingDebounces.clear()
  inFlightKeys.clear()
  for (const entry of trailingQueued.values()) {
    for (const resolve of entry.resolvers) resolve(false)
  }
  trailingQueued.clear()
  reEmbedDebounceMs = DEFAULT_REEMBED_DEBOUNCE_MS
}

function broadcastDiaryEmbedFailed(message: string): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send('diary:sync-event', { type: 'embed-failed', message })
  }
}

async function persistDiaryEmbedFailure(error: unknown): Promise<void> {
  const { settingsManager } = await import('./settings.ipc')
  const ragConfig = (await settingsManager.get<RagConfig>('rag_config')) || ({} as RagConfig)
  if (!isRagMemoryEnabled(ragConfig)) return
  const message = formatAiApiCallError(error)
  await settingsManager.set('rag_config', markRagDiaryEmbedFailure(ragConfig, message))
  broadcastDiaryEmbedFailed(message)
}

async function clearDiaryEmbedFailureIfSet(): Promise<void> {
  const { settingsManager } = await import('./settings.ipc')
  const ragConfig = (await settingsManager.get<RagConfig>('rag_config')) || ({} as RagConfig)
  if (!hasRagDiaryEmbedFailure(ragConfig)) return
  await settingsManager.set('rag_config', clearRagDiaryEmbedFailure(ragConfig))
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send('diary:sync-event', { type: 'embed-failure-cleared' })
  }
}

function resolveVaultId(explicit?: string): string {
  if (explicit?.trim()) {
    const trimmed = explicit.trim()
    const fromRegistry = vaultService
      .getAllVaults()
      .find((v) => v.id === trimmed || v.name === trimmed)
    return fromRegistry?.id ?? resolveVaultIdByName(trimmed)
  }
  return resolveActiveVaultId()
}

async function isDiaryUpToDateInLedger(
  vaultId: string,
  sourceId: string,
  contentHash: string,
  currentModelId: string
): Promise<boolean> {
  const modelId = currentModelId.trim()
  if (!modelId || !contentHash.trim()) return false
  try {
    const db = getAppDb()
    const rows = await db
      .select({
        contentHash: embedLedgerTable.contentHash,
        modelId: embedLedgerTable.modelId,
        status: embedLedgerTable.status
      })
      .from(embedLedgerTable)
      .where(
        and(
          eq(embedLedgerTable.vaultId, vaultId),
          eq(embedLedgerTable.sourceType, 'diary'),
          eq(embedLedgerTable.sourceId, sourceId)
        )
      )
      .limit(1)
    const row = rows[0]
    if (!row) return false
    return (
      row.status === 'embedded' &&
      row.contentHash.trim() === contentHash &&
      row.modelId.trim() === modelId
    )
  } catch {
    return false
  }
}

async function cleanupLegacyDiaryAliasAfterSuccess(
  vaultId: string,
  diaryId: number | string
): Promise<void> {
  const scoped = buildDiaryEmbeddingSourceId(vaultId, diaryId)
  const legacy = String(diaryId)
  if (legacy === scoped || !isLegacyDiaryEmbeddingSourceId(legacy)) return
  try {
    const { DesktopEmbeddingStorage } = await import('./rag.storage')
    await new DesktopEmbeddingStorage().deleteEmbeddingsBySource('diary', legacy)
  } catch {
    /* 历史别名清理失败不阻塞已完成的新向量 */
  }
}

async function executeReEmbedDiary(params: ReEmbedDiaryParams): Promise<boolean> {
  const vaultId = resolveVaultId(params.vaultName)
  const contentHash = hashEmbedSourceContent(params.content)
  try {
    const { settingsManager } = await import('./settings.ipc')
    const ragConfig = (await settingsManager.get<RagConfig>('rag_config')) || ({} as RagConfig)

    const { getEmbeddingService, getEmbeddingConfig } = await import('./rag.ipc')
    const embeddingConfig = getEmbeddingConfig()
    const embeddingService = getEmbeddingService()

    if (!isRagMemoryEnabled(ragConfig) || !embeddingService.isConfigured) {
      return false
    }

    const scopedSourceId = buildDiaryEmbeddingSourceId(vaultId, params.diaryId)
    const currentModelId =
      embeddingService.embeddingModelId || embeddingConfig.getGlobalEmbeddingModelId()
    if (await isDiaryUpToDateInLedger(vaultId, scopedSourceId, contentHash, currentModelId)) {
      return true
    }

    const baseArgs = buildDesktopDiaryReEmbedArgs({
      content: params.content,
      date: params.date,
      vaultId,
      diaryId: params.diaryId,
      updatedAt: params.updatedAt,
      contentHash
    })
    const { chunkPrefix } = buildDiaryEmbeddingTextArgs(params.content, params.date, {
      tags: params.tags
    })

    // 严禁在调 API 前预删库内旧向量；reEmbedText 内部在全部分块成功后以 replaceExisting: true 原子替换
    await embeddingService.reEmbedText({
      ...baseArgs,
      chunkPrefix
    })

    await cleanupLegacyDiaryAliasAfterSuccess(vaultId, params.diaryId)
    await clearDiaryEmbedFailureIfSet()
    const { invalidatePendingEmbedCountsCache } =
      await import('../services/pending-embed-counts.service')
    invalidatePendingEmbedCountsCache()
    try {
      const { scheduleDiaryGraphAfterEmbed } =
        await import('../services/diary-graph-follow-after-embed.service')
      await scheduleDiaryGraphAfterEmbed({
        vaultId,
        diaryId: params.diaryId,
        contentHash
      })
    } catch {
      /* 接续失败不回滚已完成的向量 */
    }
    return true
  } catch (e: unknown) {
    console.error('[DiaryIPC] RAG 嵌入发生异常:', e)
    await persistDiaryEmbedFailure(e)
    return false
  }
}

async function runWithInFlightCoalescing(
  debounceKey: string,
  params: ReEmbedDiaryParams,
  resolvers: Array<(value: boolean) => void>
): Promise<void> {
  inFlightKeys.add(debounceKey)
  let ok = false
  try {
    ok = await executeReEmbedDiary(params)
  } finally {
    inFlightKeys.delete(debounceKey)
    for (const resolve of resolvers) resolve(ok)
  }

  const next = trailingQueued.get(debounceKey)
  if (next) {
    trailingQueued.delete(debounceKey)
    void runWithInFlightCoalescing(debounceKey, next.params, next.resolvers)
  }
}

function scheduleDebouncedReEmbed(params: ReEmbedDiaryParams): Promise<boolean> {
  const vaultId = resolveVaultId(params.vaultName)
  const debounceKey = `${vaultId}#${String(params.diaryId)}`

  if (reEmbedDebounceMs <= 0) {
    if (inFlightKeys.has(debounceKey)) {
      return new Promise<boolean>((resolve) => {
        const queued = trailingQueued.get(debounceKey)
        if (queued) {
          queued.params = params
          queued.resolvers.push(resolve)
        } else {
          trailingQueued.set(debounceKey, { params, resolvers: [resolve] })
        }
      })
    }
    return new Promise<boolean>((resolve) => {
      void runWithInFlightCoalescing(debounceKey, params, [resolve])
    })
  }

  return new Promise<boolean>((resolve) => {
    const existing = pendingDebounces.get(debounceKey)
    if (existing) {
      clearTimeout(existing.timer)
      existing.params = params
      existing.resolvers.push(resolve)
      existing.timer = setTimeout(() => {
        pendingDebounces.delete(debounceKey)
        if (inFlightKeys.has(debounceKey)) {
          const queued = trailingQueued.get(debounceKey)
          if (queued) {
            queued.params = existing.params
            queued.resolvers.push(...existing.resolvers)
          } else {
            trailingQueued.set(debounceKey, {
              params: existing.params,
              resolvers: existing.resolvers
            })
          }
          return
        }
        void runWithInFlightCoalescing(debounceKey, existing.params, existing.resolvers)
      }, reEmbedDebounceMs)
      return
    }

    const entry: PendingDebounceEntry = {
      params,
      resolvers: [resolve],
      timer: setTimeout(() => {
        pendingDebounces.delete(debounceKey)
        if (inFlightKeys.has(debounceKey)) {
          const queued = trailingQueued.get(debounceKey)
          if (queued) {
            queued.params = entry.params
            queued.resolvers.push(...entry.resolvers)
          } else {
            trailingQueued.set(debounceKey, {
              params: entry.params,
              resolvers: entry.resolvers
            })
          }
          return
        }
        void runWithInFlightCoalescing(debounceKey, entry.params, entry.resolvers)
      }, reEmbedDebounceMs)
    }
    pendingDebounces.set(debounceKey, entry)
  })
}

export const embeddingCallback: IEmbeddingCallback = {
  reEmbedDiary(params) {
    return scheduleDebouncedReEmbed(params)
  },

  async enqueueDiaryEmbed(_params) {
    // diary_embed_jobs 已退休：待嵌入由账本检测，不再入队
  },

  async deleteEmbeddingsBySource(sourceType, sourceId) {
    try {
      const { DesktopEmbeddingStorage } = await import('./rag.storage')
      const storage = new DesktopEmbeddingStorage()
      await storage.deleteEmbeddingsBySource(sourceType, sourceId)
    } catch (e: unknown) {
      console.error('[DiaryIPC] RAG 清理发生异常:', e)
    }
  }
}
