import { BrowserWindow } from 'electron'
import * as fs from 'fs'
import * as path from 'path'
import { isJournalPathUnderSkippedDir } from '@baishou/core/shared'
import { getShadowSync } from '../ipc/diary.ipc'
import { logger } from '@baishou/shared'
import * as chokidar from 'chokidar'

const DIARY_ATTACHMENT_YEAR_MONTH_RE = /(?:^|\/)(\d{4})\/(\d{2})\/attachment\/[^/]+$/i
const DIARY_ATTACHMENT_DIR_RE = /(?:^|\/)attachment\/[^/]+$/i
const DATE_FILE_REGEX = /^(\d{4}-\d{2}-\d{2})\.md$/i

/** 检查相对于监听根目录的路径是否含隐藏目录或隐藏文件段，避免外部根目录父级含点目录时被整体忽略 */
export function isHiddenRelativeWatchPath(journalsRoot: string, targetPath: string): boolean {
  const rel = path.relative(journalsRoot, targetPath)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    return false
  }
  return rel.split(/[\\/]/).some((segment) => segment.length > 0 && segment.startsWith('.'))
}

/** 识别日记附件落盘路径，返回归属年月（`YYYY-MM`）或空串（无法提取年月时），非附件返回 null */
export function matchDiaryAttachmentWatchPath(filePath: string): string | null {
  const normalized = filePath.replace(/\\/g, '/')
  const baseName = normalized.slice(normalized.lastIndexOf('/') + 1)
  if (!baseName || baseName.startsWith('.') || /\.tmp$/i.test(baseName)) {
    return null
  }
  const ymMatch = DIARY_ATTACHMENT_YEAR_MONTH_RE.exec(normalized)
  if (ymMatch) {
    return `${ymMatch[1]}-${ymMatch[2]}`
  }
  if (DIARY_ATTACHMENT_DIR_RE.test(normalized)) {
    return ''
  }
  return null
}

/**
 * 日记文件变动监听服务
 *
 * 现已使用 Chokidar 管理文件监听，替代了原来的高能耗轮询。
 * 支持增量同步窗口期通过 `suspendRagSync()` 抑制在线重嵌（置 `skipRag=true`），
 * 防止批量同步落盘诱发在线 Embedding API 风暴。
 */
export class DiaryWatcherService {
  private watcher: chokidar.FSWatcher | null = null
  private journalsPath: string | null = null
  /** 收集短期内发生变动的文件路径及其是否处于 RAG 抑制窗口（skipRag） */
  private pendingPaths = new Map<string, boolean>()
  private pendingAttachmentYearMonths = new Set<string>()
  private pendingAttachmentHasGlobal = false
  private ragSuspendDepth = 0
  private isProcessing = false
  private globalDebounceTimer: NodeJS.Timeout | null = null
  private attachmentDebounceTimer: NodeJS.Timeout | null = null

  public isWatching(journalsPath: string): boolean {
    return Boolean(
      this.watcher &&
      this.journalsPath &&
      path.normalize(this.journalsPath) === path.normalize(journalsPath)
    )
  }

  /**
   * 增量同步写盘窗口期抑制在线重嵌计数锁：
   * 返回幂等释放函数，窗口期间检测到的文件变更一律走 `skipRag=true`（仅刷新影子索引，不触发在线重嵌）。
   */
  public suspendRagSync(): () => void {
    this.ragSuspendDepth += 1
    let released = false
    return () => {
      if (released) return
      released = true
      this.ragSuspendDepth = Math.max(0, this.ragSuspendDepth - 1)
    }
  }

  public isRagSyncSuspended(): boolean {
    return this.ragSuspendDepth > 0
  }

  public start(journalsPath: string, options?: { createIfMissing?: boolean }) {
    if (this.isWatching(journalsPath)) {
      return
    }
    this.stop()
    this.journalsPath = journalsPath
    const createIfMissing = options?.createIfMissing ?? true

    logger.info(`[DiaryWatcher] 🚀 journalsPath = ${this.journalsPath}`)

    if (!fs.existsSync(this.journalsPath)) {
      if (createIfMissing) {
        try {
          fs.mkdirSync(this.journalsPath, { recursive: true })
          logger.info(`[DiaryWatcher] 📁 日记目录已创建`)
        } catch (e: unknown) {
          logger.error(`[DiaryWatcher] ❌ 无法创建日记目录:`, e as Error)
        }
      } else {
        logger.warn(`[DiaryWatcher] 外部日记目录不存在，跳过监听: ${this.journalsPath}`)
        return
      }
    }

    // 初始化 Chokidar 监听 (去除 awaitWriteFinish 防止因体积未变导致的响应延迟或者漏事件，去除 cwd 防止路径匹配失效)
    const watchedRoot = this.journalsPath
    const watchOptions: NonNullable<Parameters<typeof chokidar.watch>[1]> & {
      disableGlobbing?: boolean
    } = {
      ignored: (filePath: string) =>
        isHiddenRelativeWatchPath(watchedRoot, filePath) || isJournalPathUnderSkippedDir(filePath),
      ignoreInitial: true,
      disableGlobbing: true
    }
    this.watcher = chokidar.watch(this.journalsPath, watchOptions)

    this.watcher.on('all', (eventName, fullPath) => {
      if (isJournalPathUnderSkippedDir(fullPath)) return
      if (fullPath.endsWith('.md')) {
        if (eventName === 'add' || eventName === 'change' || eventName === 'unlink') {
          logger.info(`[DiaryWatcher] 📄 检测到文件变动: ${eventName} → ${fullPath}`)
          this.scheduleSync(fullPath)
        }
        return
      }
      if (eventName === 'add' || eventName === 'change') {
        const attachmentYearMonth = matchDiaryAttachmentWatchPath(fullPath)
        if (attachmentYearMonth !== null) {
          this.scheduleAttachmentNotify(attachmentYearMonth)
        }
      }
    })

    logger.info(`[DiaryWatcher] ✅ Chokidar 监听已启动（最高速响应模式）`)
  }

  public stop() {
    if (this.watcher) {
      this.watcher.close()
      this.watcher = null
    }
    if (this.globalDebounceTimer) clearTimeout(this.globalDebounceTimer)
    if (this.attachmentDebounceTimer) {
      clearTimeout(this.attachmentDebounceTimer)
      this.attachmentDebounceTimer = null
    }
    this.pendingPaths.clear()
    this.pendingAttachmentYearMonths.clear()
    this.pendingAttachmentHasGlobal = false
    this.isProcessing = false
    this.journalsPath = null
    logger.info(`[DiaryWatcher] 🛑 监听已停止`)
  }

  // ── 内部方法 ──────────────────────────────────────

  private scheduleAttachmentNotify(yearMonth: string) {
    if (yearMonth) {
      this.pendingAttachmentYearMonths.add(yearMonth)
    } else {
      this.pendingAttachmentHasGlobal = true
    }
    if (this.attachmentDebounceTimer) {
      clearTimeout(this.attachmentDebounceTimer)
    }
    this.attachmentDebounceTimer = setTimeout(() => {
      this.attachmentDebounceTimer = null
      const yearMonths = this.pendingAttachmentHasGlobal
        ? []
        : Array.from(this.pendingAttachmentYearMonths)
      this.pendingAttachmentYearMonths.clear()
      this.pendingAttachmentHasGlobal = false
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send('diary:sync-event', {
            type: 'attachment-changed',
            yearMonths
          })
        }
      }
    }, 250)
  }

  private scheduleSync(changedPath: string) {
    const suspended = this.ragSuspendDepth > 0
    const prev = this.pendingPaths.get(changedPath)
    // 若任意一次触发落在同步抑制窗口内，则保持 skipRag=true，避免云同步落盘诱发在线重嵌
    this.pendingPaths.set(changedPath, prev === true || suspended)
    if (this.globalDebounceTimer) {
      clearTimeout(this.globalDebounceTimer)
    }
    // 延迟更长一点，收集一波连续的文件变动
    this.globalDebounceTimer = setTimeout(async () => {
      await this.processQueue()
    }, 500)
  }

  private async processQueue() {
    if (this.isProcessing) {
      return
    }
    this.isProcessing = true

    try {
      while (this.pendingPaths.size > 0) {
        const batchEntries = Array.from(this.pendingPaths.entries())
        this.pendingPaths.clear()

        // 按日期合并路径与 skipRag 标记（同日任意一次被抑制则走 skipRag=true）
        const entryByDate = new Map<string, { filePath: string; skipRag: boolean }>()
        for (const [changedPath, skipRag] of batchEntries) {
          if (isJournalPathUnderSkippedDir(changedPath)) continue
          const fileName = path.basename(changedPath)
          const match = DATE_FILE_REGEX.exec(fileName)
          if (!match || !match[1]) continue
          const dateStr = match[1]
          const prev = entryByDate.get(dateStr)
          entryByDate.set(dateStr, {
            filePath: changedPath,
            skipRag: prev?.skipRag === true || skipRag || this.ragSuspendDepth > 0
          })
        }

        if (entryByDate.size === 0) continue

        const normalDates: string[] = []
        const normalPathsByDate = new Map<string, string>()
        const suppressedDates: string[] = []
        const suppressedPathsByDate = new Map<string, string>()

        for (const [dateStr, info] of entryByDate.entries()) {
          if (info.skipRag) {
            suppressedDates.push(dateStr)
            suppressedPathsByDate.set(dateStr, info.filePath)
          } else {
            normalDates.push(dateStr)
            normalPathsByDate.set(dateStr, info.filePath)
          }
        }

        logger.info(
          `[DiaryWatcher] 🔍 提取到 ${entryByDate.size} 个日期 (normal=${normalDates.length}, skipRag=${suppressedDates.length})`
        )

        try {
          const shadowSync = getShadowSync()
          const syncedItems: Array<{
            date: string
            filePath: string
            result: Awaited<ReturnType<typeof shadowSync.syncJournalsBatch>>[number]
          }> = []

          if (suppressedDates.length > 0) {
            const results = await shadowSync.syncJournalsBatch(suppressedDates, true, {
              pathsByDate: suppressedPathsByDate
            })
            for (let i = 0; i < suppressedDates.length; i++) {
              const dateStr = suppressedDates[i]!
              syncedItems.push({
                date: dateStr,
                filePath: suppressedPathsByDate.get(dateStr)!,
                result: results[i]!
              })
            }
          }

          if (normalDates.length > 0) {
            const results = await shadowSync.syncJournalsBatch(normalDates, false, {
              pathsByDate: normalPathsByDate
            })
            for (let i = 0; i < normalDates.length; i++) {
              const dateStr = normalDates[i]!
              syncedItems.push({
                date: dateStr,
                filePath: normalPathsByDate.get(dateStr)!,
                result: results[i]!
              })
            }
          }

          logger.info(
            `[DiaryWatcher] ✅ syncJournalsBatch 返回 ${syncedItems.length} 条结果`,
            JSON.stringify(
              syncedItems.map((item) => ({
                isChanged: item.result?.isChanged,
                hasMeta: !!item.result?.meta
              }))
            )
          )

          if (syncedItems.some((item) => item.result?.isChanged)) {
            const { emitDiaryWatcherMutation } = await import('../cache/domain-mutation-bridge')
            emitDiaryWatcherMutation(
              normalDates.length === 0 ? 'diary-watcher-sync-echo' : 'diary-watcher-batch'
            )
          }

          const wins = BrowserWindow.getAllWindows()
          wins.forEach((w) => {
            if (w.isDestroyed()) return
            for (const item of syncedItems) {
              w.webContents.send('diary:sync-event', {
                path: item.filePath,
                date: item.date,
                result: item.result,
                forced: true
              })
            }
          })
        } catch (e: unknown) {
          logger.error('[DiaryWatcher] ❌ 批量同步失败:', e as Error)
        }
      }
    } finally {
      this.isProcessing = false
      if (this.pendingPaths.size > 0) {
        this.scheduleRetry()
      }
    }
  }

  private scheduleRetry() {
    if (this.globalDebounceTimer) {
      clearTimeout(this.globalDebounceTimer)
    }
    this.globalDebounceTimer = setTimeout(async () => {
      await this.processQueue()
    }, 200)
  }
}

export const diaryWatcher = new DiaryWatcherService()
