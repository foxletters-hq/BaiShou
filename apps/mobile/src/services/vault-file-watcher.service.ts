import { AppState, type AppStateStatus } from 'react-native'
import { collectJournalPathsByDateInTree } from '@baishou/core-mobile'
import type { IFileSystem, ShadowIndexSyncService } from '@baishou/core-mobile'
import { limitExecute, logger } from '@baishou/shared'

const SCAN_INTERVAL_MS = 8000
const DEBOUNCE_MS = 500
const DATE_FILE_RE = /(\d{4}-\d{2}-\d{2})\.md$/i

export interface VaultFileWatcherDeps {
  shadowIndexSyncService: ShadowIndexSyncService
  fileSystem: IFileSystem
}

function extractDateFromWatchPath(filePath: string): string | null {
  const m = DATE_FILE_RE.exec(filePath.replace(/\\/g, '/'))
  return m?.[1] ?? null
}

/**
 * Polls nested journal markdown files under Journals while app is active (no chokidar on mobile).
 * - 使用 `baselineSeeded` 标志区分首轮建基线与后续新建文件，避免外部新建日记漏检；
 * - 每轮通过 `lastMtimes` 差集检测外部删除的日记并同步清退影子索引；
 * - 支持增量同步窗口期通过 `suspendRagSync()` 抑制在线重嵌（置 `skipRag=true`）。
 */
export class VaultFileWatcherService {
  private journalsPath: string | null = null
  private deps: VaultFileWatcherDeps | null = null
  private createIfMissing = true
  private intervalId: ReturnType<typeof setInterval> | null = null
  private debounceTimer: ReturnType<typeof setTimeout> | null = null
  private appStateSub: { remove: () => void } | null = null
  private lastMtimes = new Map<string, number>()
  private pathToDate = new Map<string, string>()
  /** dateStr -> skipRag（同步期检测到的变更标记 skipRag=true，避免触发在线重嵌风暴） */
  private pendingDates = new Map<string, boolean>()
  /** dateStr -> 已知磁盘路径（仅针对本次扫描确认存在的物理文件，对齐自定义子目录） */
  private pendingPathsByDate = new Map<string, string>()
  private baselineSeeded = false
  private ragSuspendDepth = 0
  private isProcessing = false
  private scanInFlight = false

  start(
    journalsBasePath: string,
    deps: VaultFileWatcherDeps,
    options?: { createIfMissing?: boolean }
  ): void {
    this.stop()
    this.journalsPath = journalsBasePath
    this.deps = deps
    this.createIfMissing = options?.createIfMissing ?? true
    this.lastMtimes.clear()
    this.pathToDate.clear()
    this.baselineSeeded = false

    logger.info(`[VaultFileWatcher] Starting for ${journalsBasePath}`)

    this.appStateSub = AppState.addEventListener('change', this.onAppStateChange)
    if (AppState.currentState === 'active') {
      this.startPolling()
      void this.scanOnce()
    }
  }

  stop(): void {
    if (this.appStateSub) {
      this.appStateSub.remove()
      this.appStateSub = null
    }
    this.stopPolling()
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
    this.pendingDates.clear()
    this.pendingPathsByDate.clear()
    this.lastMtimes.clear()
    this.pathToDate.clear()
    this.baselineSeeded = false
    this.journalsPath = null
    this.deps = null
    this.createIfMissing = true
    logger.info('[VaultFileWatcher] Stopped')
  }

  /**
   * 增量同步写盘窗口期抑制在线重嵌计数锁：
   * 返回幂等释放函数，窗口期间检测到的文件变更一律走 `skipRag=true`（仅刷新影子索引，不触发在线 Embedding API）。
   */
  suspendRagSync(): () => void {
    this.ragSuspendDepth += 1
    let released = false
    return () => {
      if (released) return
      released = true
      this.ragSuspendDepth = Math.max(0, this.ragSuspendDepth - 1)
    }
  }

  isRagSyncSuspended(): boolean {
    return this.ragSuspendDepth > 0
  }

  /** 等待进行中的增量同步结束（切换 Vault 前调用） */
  async waitUntilIdle(): Promise<void> {
    while (this.isProcessing) {
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
  }

  private enqueuePendingDate(dateStr: string, filePath?: string): void {
    const suspended = this.ragSuspendDepth > 0
    const prev = this.pendingDates.get(dateStr)
    // 若任意一次触发落在同步抑制窗口内，则保持 skipRag=true，避免云同步落盘诱发在线重嵌
    this.pendingDates.set(dateStr, prev === true || suspended)
    if (filePath) {
      this.pendingPathsByDate.set(dateStr, filePath)
    } else {
      this.pendingPathsByDate.delete(dateStr)
    }
  }

  private onAppStateChange = (next: AppStateStatus) => {
    if (next === 'active') {
      this.startPolling()
      void this.scanOnce()
    } else {
      this.stopPolling()
    }
  }

  private startPolling(): void {
    if (this.intervalId) return
    this.intervalId = setInterval(() => {
      void this.scanOnce()
    }, SCAN_INTERVAL_MS)
  }

  private stopPolling(): void {
    if (this.intervalId) {
      clearInterval(this.intervalId)
      this.intervalId = null
    }
  }

  /** 公开供单测与前后台切换调用的单轮扫描 */
  async scanOnce(): Promise<void> {
    if (!this.journalsPath || !this.deps || this.scanInFlight) return
    this.scanInFlight = true

    const journalsPath = this.journalsPath
    const { fileSystem } = this.deps

    try {
      const exists = await fileSystem.exists(journalsPath)
      if (!exists) {
        if (this.createIfMissing) {
          await fileSystem.mkdir(journalsPath, { recursive: true })
        } else {
          logger.warn(
            `[VaultFileWatcher] External journals directory missing, skipping scan: ${journalsPath}`
          )
        }
        return
      }

      const { pathsByDate } = await collectJournalPathsByDateInTree(fileSystem, journalsPath)
      const currentPaths = new Set<string>()
      const isSeeded = this.baselineSeeded

      await limitExecute([...pathsByDate.entries()], 16, async ([dateStr, fullPath]) => {
        currentPaths.add(fullPath)
        this.pathToDate.set(fullPath, dateStr)
        try {
          const stat = await fileSystem.stat(fullPath)
          if (!stat.isFile) return
          const mtime = (stat as { mtimeMs?: number }).mtimeMs ?? 0
          const prev = this.lastMtimes.get(fullPath)
          if (prev === undefined) {
            this.lastMtimes.set(fullPath, mtime)
            if (isSeeded) {
              this.enqueuePendingDate(dateStr, fullPath)
            }
            return
          }
          if (mtime !== prev) {
            this.lastMtimes.set(fullPath, mtime)
            this.enqueuePendingDate(dateStr, fullPath)
          }
        } catch {
          this.lastMtimes.delete(fullPath)
          this.pathToDate.delete(fullPath)
          if (isSeeded) {
            this.enqueuePendingDate(dateStr)
          }
        }
      })

      // 差集检测已被外部删除的日记文件
      if (isSeeded) {
        for (const trackedPath of Array.from(this.lastMtimes.keys())) {
          if (currentPaths.has(trackedPath)) continue
          this.lastMtimes.delete(trackedPath)
          const removedDate =
            this.pathToDate.get(trackedPath) ?? extractDateFromWatchPath(trackedPath)
          this.pathToDate.delete(trackedPath)
          if (removedDate) {
            this.enqueuePendingDate(removedDate)
          }
        }
      }

      this.baselineSeeded = true

      if (this.pendingDates.size > 0) {
        this.scheduleProcess()
      }
    } catch (e) {
      logger.warn('[VaultFileWatcher] scan failed:', e as Error)
    } finally {
      this.scanInFlight = false
    }
  }

  private scheduleProcess(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    this.debounceTimer = setTimeout(() => {
      void this.processPending()
    }, DEBOUNCE_MS)
  }

  private async processPending(): Promise<void> {
    if (!this.deps || this.isProcessing || this.pendingDates.size === 0) return
    this.isProcessing = true
    const entries = Array.from(this.pendingDates.entries())
    const snapshotPaths = new Map(this.pendingPathsByDate)
    this.pendingDates.clear()
    this.pendingPathsByDate.clear()

    const forceSkipRag = this.ragSuspendDepth > 0
    const suppressedDates: string[] = []
    const suppressedPathsByDate = new Map<string, string>()
    const normalDates: string[] = []
    const normalPathsByDate = new Map<string, string>()
    for (const [dateStr, skipRag] of entries) {
      const knownPath = snapshotPaths.get(dateStr)
      if (forceSkipRag || skipRag) {
        suppressedDates.push(dateStr)
        if (knownPath) suppressedPathsByDate.set(dateStr, knownPath)
      } else {
        normalDates.push(dateStr)
        if (knownPath) normalPathsByDate.set(dateStr, knownPath)
      }
    }

    try {
      if (suppressedDates.length > 0) {
        if (suppressedPathsByDate.size > 0) {
          await this.deps.shadowIndexSyncService.syncJournalsBatch(suppressedDates, true, {
            pathsByDate: suppressedPathsByDate
          })
        } else {
          await this.deps.shadowIndexSyncService.syncJournalsBatch(suppressedDates, true)
        }
        logger.info(`[VaultFileWatcher] synced ${suppressedDates.length} journal(s) (skipRag=true)`)
      }
      if (normalDates.length > 0) {
        if (normalPathsByDate.size > 0) {
          await this.deps.shadowIndexSyncService.syncJournalsBatch(normalDates, false, {
            pathsByDate: normalPathsByDate
          })
        } else {
          await this.deps.shadowIndexSyncService.syncJournalsBatch(normalDates, false)
        }
        logger.info(`[VaultFileWatcher] synced ${normalDates.length} journal(s)`)
      }
    } catch (e) {
      logger.error('[VaultFileWatcher] syncJournalsBatch failed:', e as Error)
      for (const [dateStr, skipRag] of entries) {
        this.pendingDates.set(dateStr, skipRag)
        const knownPath = snapshotPaths.get(dateStr)
        if (knownPath) this.pendingPathsByDate.set(dateStr, knownPath)
      }
    } finally {
      this.isProcessing = false
      if (this.pendingDates.size > 0) {
        this.scheduleProcess()
      }
    }
  }
}

export const vaultFileWatcher = new VaultFileWatcherService()
