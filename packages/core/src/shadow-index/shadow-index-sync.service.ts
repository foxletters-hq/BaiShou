import { ShadowIndexRepository } from '@baishou/database'
import { logger } from '@baishou/shared'

import type { IFileSystem } from '../fs/file-system.types'
import { collectJournalPathsByDateInTree } from '../journal/journal-files.util'
import { IStoragePathService } from '../vault/storage-path.types'
import { IVaultService } from '../vault/vault.types'
import {
  PreloadedJournalFile,
  pruneOrphanShadowRecords,
  syncJournalsChunk
} from './shadow-index-sync.batch'
import {
  IEmbeddingCallback,
  JournalSyncEvent,
  JournalSyncResult,
  ParsedJournal
} from './shadow-index-sync.types'

export type { IEmbeddingCallback, PreloadedJournalFile }

export type ShadowScanProgress = {
  indexed: number
  total: number
}

/** 严格受控的小批次分块大小，防止移动端大库恢复时并发读盘与单事务写入触发 OOM */
export const SHADOW_SYNC_CHUNK_SIZE = 20

function yieldShadowSyncEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

/**
 * 影子索引同步服务 (Shadow Index Sync Service)
 *
 * 1. `syncJournal(date)` — 单条日记的 Hash 比对与强同步（支持刚落盘内容的零重读快路径）
 * 2. `syncJournalsBatch(dates)` — 批量并行文件比对 + 批量 SQL 写入/删除/更新
 * 3. `fullScanVault()` — 全量物理磁盘扫描与孤立索引批量清退
 */
export class ShadowIndexSyncService {
  private _isScanning = false
  private _isSyncDisabled = false
  private _scanPromise: Promise<void> | null = null
  private _scanStateListeners: Array<(isScanning: boolean) => void> = []
  private _listeners: Array<(event: JournalSyncEvent) => void> = []
  private _progressListeners: Array<(progress: ShadowScanProgress) => void> = []
  private _pendingReextractHook:
    | ((filePath: string, contentHash: string) => void | Promise<void>)
    | null = null
  private _activeEmbedCount = 0
  private readonly _embedWaitQueue: Array<() => void> = []
  private readonly _primedSnapshots = new Map<string, PreloadedJournalFile>()
  private static readonly MAX_CONCURRENT_DIARY_EMBEDS = 3
  private static readonly MAX_PRIMED_SNAPSHOTS = 16

  constructor(
    private readonly shadowRepo: ShadowIndexRepository,
    private readonly pathService: IStoragePathService,
    private readonly vaultService: IVaultService,
    private readonly fileSystem: IFileSystem,
    private readonly embeddingCallback?: IEmbeddingCallback
  ) {}

  setPendingReextractHook(
    hook: ((filePath: string, contentHash: string) => void | Promise<void>) | null
  ): void {
    this._pendingReextractHook = hook
  }

  /**
   * 预注入刚由 FileSyncService 落盘的 Markdown 快照，供紧随其后的 syncJournal 一次性消费，
   * 省去同一次保存链路中的二次目录探测与磁盘重读。
   */
  primeWrittenSnapshot(dateStr: string, snapshot: PreloadedJournalFile): void {
    if (!dateStr || !snapshot.filePath) return
    if (this._primedSnapshots.size >= ShadowIndexSyncService.MAX_PRIMED_SNAPSHOTS) {
      const oldestKey = this._primedSnapshots.keys().next().value
      if (oldestKey !== undefined) this._primedSnapshots.delete(oldestKey)
    }
    this._primedSnapshots.set(dateStr, snapshot)
  }

  setSyncEnabled(enabled: boolean): void {
    this._isSyncDisabled = !enabled
    logger.info(`[ShadowSync] 同步功能已${enabled ? '启用' : '禁用'}`)
  }

  async waitForScan(): Promise<void> {
    if (this._scanPromise) {
      logger.info('[ShadowSync] 等待正在进行的扫描完成...')
      await this._scanPromise
      logger.info('[ShadowSync] 扫描已完成')
    }
  }

  onSyncEvent(listener: (event: JournalSyncEvent) => void): () => void {
    this._listeners.push(listener)
    return () => {
      const idx = this._listeners.indexOf(listener)
      if (idx !== -1) this._listeners.splice(idx, 1)
    }
  }

  onScanProgress(listener: (progress: ShadowScanProgress) => void): () => void {
    this._progressListeners.push(listener)
    return () => {
      const idx = this._progressListeners.indexOf(listener)
      if (idx !== -1) this._progressListeners.splice(idx, 1)
    }
  }

  onScanStateChange(listener: (isScanning: boolean) => void): () => void {
    this._scanStateListeners.push(listener)
    listener(this._isScanning)
    return () => {
      const idx = this._scanStateListeners.indexOf(listener)
      if (idx !== -1) this._scanStateListeners.splice(idx, 1)
    }
  }

  get isScanning(): boolean {
    return this._isScanning
  }

  private _setScanning(next: boolean): void {
    if (this._isScanning === next) return
    this._isScanning = next
    for (const listener of this._scanStateListeners) {
      try {
        listener(next)
      } catch {}
    }
  }

  private _emitScanProgress(progress: ShadowScanProgress): void {
    for (const listener of this._progressListeners) {
      try {
        listener(progress)
      } catch {}
    }
  }

  async syncJournal(
    dateStr: string,
    skipRag = false,
    options?: { knownFile?: PreloadedJournalFile }
  ): Promise<JournalSyncResult> {
    const preloadedFilesByDate = options?.knownFile
      ? new Map<string, PreloadedJournalFile>([[dateStr, options.knownFile]])
      : undefined
    const results = await this.syncJournalsBatch(
      [dateStr],
      skipRag,
      preloadedFilesByDate ? { preloadedFilesByDate } : undefined
    )
    return results[0] || { meta: null, isChanged: false }
  }

  async syncJournalsBatch(
    dateStrs: string[],
    skipRag = false,
    options?: {
      pathsByDate?: ReadonlyMap<string, string>
      preloadedFilesByDate?: ReadonlyMap<string, PreloadedJournalFile>
      /** 批量全量扫描时调用方不消费返回的 meta.content，可跳过大正文副本构造以降低内存峰值 */
      omitResults?: boolean
    }
  ): Promise<JournalSyncResult[]> {
    if (this._isSyncDisabled || dateStrs.length === 0) {
      for (const d of dateStrs) this._primedSnapshots.delete(d)
      return dateStrs.map(() => ({ meta: null, isChanged: false }))
    }

    let mergedPreloaded = options?.preloadedFilesByDate
    if (this._primedSnapshots.size > 0) {
      const combined = new Map<string, PreloadedJournalFile>(mergedPreloaded ?? [])
      for (const d of dateStrs) {
        const primed = this._primedSnapshots.get(d)
        if (primed) {
          this._primedSnapshots.delete(d)
          if (!combined.has(d)) combined.set(d, primed)
        }
      }
      if (combined.size > 0) mergedPreloaded = combined
    }

    const journalBase = await this.pathService.getJournalsBaseDirectory()
    const results: JournalSyncResult[] = []
    const shouldOmitResults = Boolean(options?.omitResults && this._listeners.length === 0)

    for (let i = 0; i < dateStrs.length; i += SHADOW_SYNC_CHUNK_SIZE) {
      if (this._isSyncDisabled) break
      const chunk = dateStrs.slice(i, i + SHADOW_SYNC_CHUNK_SIZE)
      const { chunkResults, chunkEvents } = await syncJournalsChunk({
        chunk,
        journalBase,
        skipRag,
        shadowRepo: this.shadowRepo,
        fileSystem: this.fileSystem,
        embeddingCallback: this.embeddingCallback,
        pendingReextractHook: this._pendingReextractHook,
        triggerEmbeddingAsync: (diary) => this._triggerEmbeddingAsync(diary),
        pathsByDate: options?.pathsByDate,
        preloadedFilesByDate: mergedPreloaded,
        omitResults: shouldOmitResults
      })
      if (!shouldOmitResults) {
        results.push(...chunkResults)
      }

      for (const e of chunkEvents) {
        for (const listener of this._listeners) {
          try {
            listener(e)
          } catch {}
        }
      }

      if (i + SHADOW_SYNC_CHUNK_SIZE < dateStrs.length) {
        await yieldShadowSyncEventLoop()
      }
    }

    return results
  }

  async fullScanVault(skipRag = false): Promise<void> {
    if (this._isSyncDisabled) {
      logger.info('[ShadowSync] 同步已禁用，跳过全量扫描')
      return
    }

    if (this._isScanning) {
      logger.info('[ShadowSync] 另一个扫描正在进行，跳过')
      return
    }

    this._setScanning(true)

    let resolvePromise: () => void
    this._scanPromise = new Promise<void>((resolve) => {
      resolvePromise = resolve
    })

    try {
      const activeVault = this.vaultService.getActiveVault()
      if (!activeVault) return

      const journalsDir = await this.pathService.getJournalsBaseDirectory()
      const journalsDirExists = await this.fileSystem.exists(journalsDir)
      const { pathsByDate } = journalsDirExists
        ? await collectJournalPathsByDateInTree(this.fileSystem, journalsDir)
        : { pathsByDate: new Map<string, string>() }

      const uniqueDates = [...pathsByDate.keys()]
      if (uniqueDates.length > 0) {
        logger.info(
          `[ShadowSync] 全量扫描提取到 ${uniqueDates.length} 份文件，进入流式分块流水线...`
        )
        for (let i = 0; i < uniqueDates.length; i += SHADOW_SYNC_CHUNK_SIZE) {
          if (this._isSyncDisabled) {
            logger.info('[ShadowSync] 全量扫描因同步禁用而提前中止')
            return
          }
          const chunk = uniqueDates.slice(i, i + SHADOW_SYNC_CHUNK_SIZE)
          try {
            await this.syncJournalsBatch(chunk, skipRag, {
              pathsByDate,
              omitResults: true
            })
          } catch (e: unknown) {
            const msg = e instanceof Error ? e.message : String(e)
            logger.warn(`[ShadowSync] 分块同步异常（已隔离并继续下一批）: ${msg}`)
          }
          this._emitScanProgress({
            indexed: Math.min(i + chunk.length, uniqueDates.length),
            total: uniqueDates.length
          })
          if (i + SHADOW_SYNC_CHUNK_SIZE < uniqueDates.length) {
            await yieldShadowSyncEventLoop()
          }
        }
      }

      if (this._isSyncDisabled) {
        logger.info('[ShadowSync] 同步已禁用，跳过孤立清理')
        return
      }

      if (!journalsDirExists) {
        logger.info('[ShadowSync] Journals 目录不可用，跳过孤立清理')
      } else {
        await pruneOrphanShadowRecords({
          journalsDir,
          pathsByDate,
          shadowRepo: this.shadowRepo,
          embeddingCallback: this.embeddingCallback
        })
      }
    } finally {
      this._setScanning(false)
      resolvePromise!()
      this._scanPromise = null
    }
  }

  private _triggerEmbeddingAsync(diary: ParsedJournal): void {
    if (!this.embeddingCallback) return

    const cb = this.embeddingCallback
    void (async () => {
      if (this._activeEmbedCount >= ShadowIndexSyncService.MAX_CONCURRENT_DIARY_EMBEDS) {
        await new Promise<void>((resolve) => this._embedWaitQueue.push(resolve))
      }
      this._activeEmbedCount += 1
      try {
        await cb.reEmbedDiary({
          diaryId: diary.id,
          content: diary.content,
          tags: diary.tags,
          date: diary.date,
          updatedAt: diary.updatedAt,
          vaultName: this.vaultService.getActiveVault()?.name || this.shadowRepo.vaultId
        })
        logger.info(`[ShadowSync] RAG 嵌入完成: ${diary.date}`)
      } catch (e: any) {
        logger.warn(`[ShadowSync] RAG 嵌入失败:`, e.message)
      } finally {
        this._activeEmbedCount -= 1
        const next = this._embedWaitQueue.shift()
        if (next) next()
      }
    })()
  }
}
