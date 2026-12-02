import { BrowserWindow } from 'electron'
import * as fs from 'fs'
import * as path from 'path'
import { isAgentStreamSessionBusy } from '@baishou/ai'
import {
  extractSessionIdFromSessionJsonFileName,
  isSessionColdShardFileName,
  logger
} from '@baishou/shared'
import * as chokidar from 'chokidar'
import { SessionSyncService, SessionFileService } from '@baishou/core-desktop'
import { SessionRepository, connectionManager } from '@baishou/database-desktop'
import { getAgentManagers } from '../ipc/agent-managers'
import { getActiveMainStreamSnapshot } from '../ipc/electron-stream-emitter'
import { pathService } from '../ipc/vault.ipc'
import { fileSystem } from './node-file-system'
import { getRawDataSourceManager } from './raw-data-source.runtime'
import { isSessionInboxDraining } from './session-inbox-drain'
import { onAppDbReset } from '../db'

/**
 * 会话文件变动监听服务
 *
 * 监听 Sessions/ 目录下所有 .json 文件（含热主文件与 .part-XXXX.json 冷分片）的增删改，
 * 自动归并映射至主 sessionId 并触发 SessionSyncService 同步到 SQLite 缓存表。
 */
export class SessionWatcherService {
  private watcher: chokidar.FSWatcher | null = null
  private sessionsPath: string | null = null
  private pendingPaths = new Set<string>()
  private isProcessing = false
  private globalDebounceTimer: NodeJS.Timeout | null = null
  private sessionSync: SessionSyncService | null = null
  private boundDb: unknown = null
  /** 写入抑制表：path → 过期时间戳。防止自身写入触发循环同步。 */
  private suppressedPaths = new Map<string, number>()
  /** 会话级抑制表：sessionId → 过期时间戳（覆盖主文件及关联 .part-XXXX.json 冷分片）。 */
  private suppressedSessions = new Map<string, number>()

  public invalidateDbBinding(): void {
    this.sessionSync = null
    this.boundDb = null
  }

  private getLiveSessionSync(): SessionSyncService | null {
    if (!connectionManager.isConnected()) {
      this.invalidateDbBinding()
      return null
    }
    const db = connectionManager.getDb()
    if (!this.sessionSync || this.boundDb !== db) {
      const sessionRepo = new SessionRepository(db)
      const sessionFileService = new SessionFileService(
        pathService,
        fileSystem,
        getRawDataSourceManager()
      )
      this.sessionSync = new SessionSyncService(sessionRepo, sessionFileService)
      this.boundDb = db
    }
    return this.sessionSync
  }

  public isWatching(vaultPath: string): boolean {
    if (!this.watcher || !this.sessionsPath) return false
    const nextSessionsPath = path.join(vaultPath, 'Sessions')
    return path.normalize(this.sessionsPath) === path.normalize(nextSessionsPath)
  }

  public start(vaultPath: string) {
    if (this.isWatching(vaultPath)) {
      this.getLiveSessionSync()
      return
    }
    this.stop()
    this.sessionsPath = path.join(vaultPath, 'Sessions')

    if (!fs.existsSync(this.sessionsPath)) {
      try {
        fs.mkdirSync(this.sessionsPath, { recursive: true })
      } catch (e) {
        logger.error(`[SessionWatcher] 无法创建 Sessions 目录:`, e as any)
      }
    }

    this.getLiveSessionSync()

    this.watcher = chokidar.watch(this.sessionsPath, {
      ignored: /(^|[\/\\])\../,
      ignoreInitial: true
    })

    this.watcher.on('all', (eventName, fullPath) => {
      if (!fullPath.endsWith('.json')) return
      if (eventName === 'add' || eventName === 'change' || eventName === 'unlink') {
        this.scheduleSync(fullPath, eventName)
      }
    })

    logger.info(`[SessionWatcher] 监听已启动: ${this.sessionsPath}`)
  }

  public stop() {
    if (this.watcher) {
      this.watcher.close()
      this.watcher = null
    }
    if (this.globalDebounceTimer) clearTimeout(this.globalDebounceTimer)
    this.pendingPaths.clear()
    this.suppressedPaths.clear()
    this.suppressedSessions.clear()
    this.isProcessing = false
    this.sessionsPath = null
    this.invalidateDbBinding()
    logger.info(`[SessionWatcher] 监听已停止`)
  }

  /**
   * 抑制指定会话及其全部分片的 Watcher 事件
   */
  public suppressSession(sessionId: string, durationMs: number = 2000) {
    if (!sessionId) return
    this.suppressedSessions.set(sessionId, Date.now() + durationMs)
  }

  /**
   * 抑制指定路径的 Watcher 事件（同时自动抑制对应主 sessionId 下的冷分片写盘事件）
   */
  public suppressPath(filePath: string, durationMs: number = 2000) {
    this.suppressedPaths.set(path.normalize(filePath), Date.now() + durationMs)
    const sessionId = extractSessionIdFromSessionJsonFileName(filePath)
    if (sessionId) {
      this.suppressSession(sessionId, durationMs)
    }
  }

  private isSessionSuppressed(sessionId: string): boolean {
    const expiry = this.suppressedSessions.get(sessionId)
    if (!expiry) return false
    if (Date.now() > expiry) {
      this.suppressedSessions.delete(sessionId)
      return false
    }
    return true
  }

  private isSuppressed(filePath: string): boolean {
    const norm = path.normalize(filePath)
    const expiry = this.suppressedPaths.get(norm)
    if (expiry) {
      if (Date.now() <= expiry) return true
      this.suppressedPaths.delete(norm)
    }
    const sessionId = extractSessionIdFromSessionJsonFileName(filePath)
    return sessionId ? this.isSessionSuppressed(sessionId) : false
  }

  private isSessionLocallyActive(sessionId: string): boolean {
    if (!sessionId) return false
    if (
      isAgentStreamSessionBusy(sessionId) ||
      isSessionInboxDraining(sessionId) ||
      Boolean(getActiveMainStreamSnapshot(sessionId))
    ) {
      return true
    }
    try {
      return getAgentManagers().sessionManager.hasPendingDiskPersistence(sessionId)
    } catch {
      return false
    }
  }

  private scheduleSync(changedPath: string, eventName: 'add' | 'change' | 'unlink') {
    if (this.isSuppressed(changedPath)) return
    const sessionId = extractSessionIdFromSessionJsonFileName(changedPath)
    if (!sessionId) return
    if (this.isSessionLocallyActive(sessionId)) return

    if (eventName !== 'unlink' && isSessionColdShardFileName(changedPath)) {
      const mainPath = path.join(path.dirname(changedPath), `${sessionId}.json`)
      if (!fs.existsSync(mainPath)) {
        // 冷分片先于主文件到达时等待主文件到达后再合并同步
        return
      }
    }

    this.pendingPaths.add(changedPath)
    if (this.globalDebounceTimer) {
      clearTimeout(this.globalDebounceTimer)
    }
    this.globalDebounceTimer = setTimeout(async () => {
      await this.processQueue()
    }, 500)
  }

  private async processQueue() {
    if (this.isProcessing) return
    const initialSync = this.getLiveSessionSync()
    if (!initialSync) return
    this.isProcessing = true

    try {
      let syncedAny = false
      while (this.pendingPaths.size > 0) {
        const pathsToProcess = Array.from(this.pendingPaths)
        this.pendingPaths.clear()

        const processedSessionsInBatch = new Set<string>()
        for (const changedPath of pathsToProcess) {
          if (this.isSuppressed(changedPath)) continue
          const sessionId = extractSessionIdFromSessionJsonFileName(changedPath)
          if (!sessionId || processedSessionsInBatch.has(sessionId)) continue
          if (this.isSessionLocallyActive(sessionId)) continue

          if (isSessionColdShardFileName(changedPath)) {
            const mainPath = path.join(path.dirname(changedPath), `${sessionId}.json`)
            if (!fs.existsSync(mainPath) && fs.existsSync(changedPath)) {
              continue
            }
          }

          const liveSync = this.getLiveSessionSync()
          if (!liveSync) break

          processedSessionsInBatch.add(sessionId)
          try {
            await liveSync.syncSessionFile(sessionId)
            syncedAny = true
          } catch (e) {
            logger.error(`[SessionWatcher] 同步失败: ${changedPath}`, e as any)
          }
        }
      }

      if (syncedAny) {
        const wins = BrowserWindow.getAllWindows()
        wins.forEach((w) => {
          w.webContents.send('session:file-changed')
        })
      }
    } finally {
      this.isProcessing = false
    }
  }
}

export const sessionWatcher = new SessionWatcherService()

if (typeof onAppDbReset === 'function') {
  onAppDbReset(() => {
    sessionWatcher.invalidateDbBinding()
  })
}
if (typeof connectionManager?.onDisconnect === 'function') {
  connectionManager.onDisconnect(() => {
    sessionWatcher.invalidateDbBinding()
  })
}
