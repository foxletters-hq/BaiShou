import { AppState, type AppStateStatus } from 'react-native'
import { isAgentStreamSessionBusy } from '@baishou/ai'
import type {
  SessionFileService,
  SessionSyncService,
  SessionDiskPersistenceHooks
} from '@baishou/core-mobile'
import type { IFileSystem } from '@baishou/core-mobile'
import { joinPath } from '@baishou/core-mobile'
import {
  isExpoSqliteNativeUnavailableError,
  isSqliteDatabaseLockedError,
  runWithSqliteBusyRetry,
  waitForExpoAgentDatabaseIdle
} from '@baishou/database'
import {
  extractSessionIdFromSessionJsonFileName,
  isSessionColdShardFileName,
  logger
} from '@baishou/shared'
import { appendDiagnosticBreadcrumb } from './mobile-diagnostic-log.service'
import {
  MOBILE_EXTERNAL_TEXT_READ_MAX_BYTES,
  exceedsMobileExternalTextReadLimit,
  isOversizedReadFailure
} from './mobile-file-read-limits'
import { invalidateMobileSessionCache } from '../utils/mobile-session-cache'

type WatcherDeps = {
  sessionFileService: SessionFileService
  sessionSyncService: SessionSyncService
  fileSystem: IFileSystem
  sessionManager?: {
    hasPendingDiskPersistence?: (sessionId: string) => boolean
    getSessionById?: (
      sessionId: string
    ) => Promise<{ updatedAt?: Date | number | string | null } | null | undefined>
  }
}

type PendingSessionSyncGroup = {
  sessionId: string
  primaryName: string
  maxMtime: number
  files: Array<{ name: string; fp: string; mtime: number }>
}

function parseSessionUpdatedAtMs(value: unknown): number | null {
  if (value instanceof Date) {
    const ms = value.getTime()
    return Number.isFinite(ms) ? ms : null
  }
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value < 1e11 ? value * 1000 : value
  }
  if (typeof value === 'string' && value.trim()) {
    const numeric = Number(value)
    if (Number.isFinite(numeric) && numeric > 0) {
      return numeric < 1e11 ? numeric * 1000 : numeric
    }
    const parsed = Date.parse(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

const DEFAULT_SUPPRESS_MS = 20000
const MAX_SYNCS_PER_TICK = 2
const INTER_SYNC_IDLE_MS = 40

/** 本地兜底：不依赖 package 解析，避免 Metro 旧包漏掉识别 */
function looksLikeAgentDatabaseDead(error: unknown): boolean {
  if (isSqliteDatabaseLockedError(error)) return false
  if (isExpoSqliteNativeUnavailableError(error)) return true
  const text = `${String((error as Error)?.message ?? '')}\n${String(error)}`.toLowerCase()
  return (
    text.includes('nullpointerexception') ||
    text.includes('nativedatabase.execasync') ||
    text.includes('nativedatabase.preparesync') ||
    text.includes("nativedatabase.execasync' has been rejected") ||
    text.includes("nativedatabase.preparesync' has been rejected")
  )
}

export function createMobileSessionDiskPersistenceHooks(options?: {
  resolveVaultName?: (vaultId: string) => Promise<string | null> | string | null
  resolveActiveVaultName?: () => Promise<string | null> | string | null
}): SessionDiskPersistenceHooks {
  return {
    resolveVaultName: options?.resolveVaultName,
    resolveActiveVaultName: options?.resolveActiveVaultName,
    onBeforeWrite: (sessionId) => {
      sessionFileWatcher.suppressSession(sessionId)
    },
    onAfterWrite: async (sessionId) => {
      sessionFileWatcher.suppressSession(sessionId)
      await sessionFileWatcher.recordOwnWrite(sessionId)
    },
    shouldDeferDebouncedFlush: (sessionId) => isAgentStreamSessionBusy(sessionId)
  }
}

/**
 * 轮询 Sessions 目录 JSON（含热主文件与 .part-XXXX.json 冷分片），
 * 将外部写入归并映射至主 sessionId 同步进 SQLite（绝不将冷分片误判为独立会话）。
 */
export class SessionFileWatcherService {
  private timer: ReturnType<typeof setInterval> | null = null
  private initialSeedTimer: ReturnType<typeof setTimeout> | null = null
  private appStateSub: { remove: () => void } | null = null
  private sessionsDir: string | null = null
  private mtimes = new Map<string, number>()
  private skippedOversized = new Set<string>()
  private suppressedSessions = new Map<string, number>()
  private deps: WatcherDeps | null = null
  private tickInFlight = false
  /** 首次扫描仅采集磁盘现有文件 mtime 基线（对齐桌面 chokidar ignoreInitial: true），禁止把存量历史文件全量当新改动重写进 SQLite */
  private baselineSeeded = false
  /** 每次 start/stop 递增，用于丢弃陈旧异步 tick / 延迟 start */
  private generation = 0
  private pausedForDeadDb = false
  private unavailableLoggedForGeneration = -1

  start(sessionsBaseDir: string, deps: WatcherDeps) {
    this.stopTimerOnly()
    this.generation += 1
    this.pausedForDeadDb = false
    this.unavailableLoggedForGeneration = -1
    this.baselineSeeded = false
    this.mtimes.clear()
    this.skippedOversized.clear()
    this.sessionsDir = sessionsBaseDir
    this.deps = deps
    this.appStateSub?.remove()
    this.appStateSub = AppState.addEventListener('change', this.onAppState)
    this.timer = setInterval(() => void this.tick(), 8000)
    // 启动后立即安排首轮基线采集，避免拖到第 8s 首次 interval tick 才置 baselineSeeded 造成前 8 秒落盘变更被吞
    this.scheduleInitialBaselineSeed(this.generation)
    logger.info('[SessionFileWatcher] started')
  }

  stop() {
    this.generation += 1
    this.pausedForDeadDb = false
    this.baselineSeeded = false
    this.stopTimerOnly()
    this.appStateSub?.remove()
    this.appStateSub = null
    this.sessionsDir = null
    this.mtimes.clear()
    this.skippedOversized.clear()
    this.suppressedSessions.clear()
    this.deps = null
  }

  private scheduleInitialBaselineSeed(generation: number) {
    if (this.initialSeedTimer) clearTimeout(this.initialSeedTimer)
    this.initialSeedTimer = setTimeout(() => {
      this.initialSeedTimer = null
      if (generation !== this.generation || this.pausedForDeadDb || this.baselineSeeded) return
      void this.tick()
    }, 0)
  }

  private stopTimerOnly() {
    if (this.initialSeedTimer) clearTimeout(this.initialSeedTimer)
    this.initialSeedTimer = null
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  /** DB 句柄失效时停掉轮询，避免每 8s 对全部 json 重试刷屏 */
  private pauseAfterDeadDatabase(error: unknown, generation: number) {
    if (this.unavailableLoggedForGeneration !== generation) {
      this.unavailableLoggedForGeneration = generation
      logger.warn(
        '[SessionFileWatcher] agent database unavailable; paused until watcher restarts',
        error as Error
      )
      appendDiagnosticBreadcrumb(
        '[SessionFileWatcher] paused: agent database unavailable (NativeDatabase NPE)'
      )
    }
    this.pausedForDeadDb = true
    this.stopTimerOnly()
  }

  /** 供延迟启动：若期间已 stop/再次 start，则取消本次 start */
  getGeneration(): number {
    return this.generation
  }

  /** 本端落盘 JSON 时抑制回环同步（同时覆盖主文件与该会话的所有 .part-XXXX.json 冷分片） */
  suppressSession(sessionId: string, durationMs = DEFAULT_SUPPRESS_MS): void {
    if (!sessionId) return
    this.suppressedSessions.set(sessionId, Date.now() + durationMs)
  }

  /**
   * 本端落盘完成后立即采集最新主文件与已知冷分片 mtime 写入基线，
   * 杜绝 20s 抑制窗口内 App 切后台未触发 tick、回前台后把本端写入误判为外部修改回灌 SQLite。
   */
  async recordOwnWrite(sessionId: string): Promise<void> {
    if (!sessionId) return
    const generation = this.generation
    const deps = this.deps
    const sessionsDir = this.sessionsDir
    if (!deps || !sessionsDir || this.pausedForDeadDb) return

    const mainPath = joinPath(sessionsDir, `${sessionId}.json`)
    try {
      const st = await deps.fileSystem.stat(mainPath)
      if (generation !== this.generation || this.deps !== deps || this.pausedForDeadDb) return
      if (st?.mtimeMs != null && Number.isFinite(st.mtimeMs)) {
        this.mtimes.set(mainPath, st.mtimeMs)
      }
    } catch {
      // 文件不存在或暂不可读时跳过，由抑制窗口与后续 tick 兜底
    }

    const shardNames = new Set<string>()
    const shardPrefix = `${sessionId}.part-`
    for (const knownPath of this.mtimes.keys()) {
      const sepIdx = Math.max(knownPath.lastIndexOf('/'), knownPath.lastIndexOf('\\'))
      const fileName = sepIdx >= 0 ? knownPath.slice(sepIdx + 1) : knownPath
      if (fileName.startsWith(shardPrefix) && fileName.endsWith('.json')) {
        shardNames.add(fileName)
      }
    }
    const cachedShards = (
      deps.sessionFileService as {
        getCachedColdShardFileNames?: (sid: string) => readonly string[]
      } | null
    )?.getCachedColdShardFileNames?.(sessionId)
    if (cachedShards) {
      for (const name of cachedShards) {
        shardNames.add(name)
      }
    }
    for (const shardName of shardNames) {
      const shardPath = joinPath(sessionsDir, shardName)
      try {
        const st = await deps.fileSystem.stat(shardPath)
        if (generation !== this.generation || this.deps !== deps || this.pausedForDeadDb) return
        if (st?.mtimeMs != null && Number.isFinite(st.mtimeMs)) {
          this.mtimes.set(shardPath, st.mtimeMs)
        }
      } catch {
        // 忽略不存在的分片
      }
    }
  }

  private isSuppressed(sessionId: string): boolean {
    const expiry = this.suppressedSessions.get(sessionId)
    if (!expiry) return false
    if (Date.now() > expiry) {
      this.suppressedSessions.delete(sessionId)
      return false
    }
    return true
  }

  async waitUntilIdle(): Promise<void> {
    while (this.tickInFlight) {
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
  }

  private onAppState = (state: AppStateStatus) => {
    if (state !== 'active') return
    if (this.pausedForDeadDb || !this.deps || !this.sessionsDir) return
    void this.tick()
  }

  private async syncSessionFileQuiet(
    sessionId: string,
    deps: WatcherDeps,
    generation: number,
    diskMtimeMs?: number
  ): Promise<'synced' | 'suppressed' | 'deferred'> {
    await waitForExpoAgentDatabaseIdle()
    if (generation !== this.generation || this.deps !== deps) return 'deferred'
    if (deps.sessionManager?.hasPendingDiskPersistence?.(sessionId)) {
      return 'deferred'
    }
    if (this.isSuppressed(sessionId)) {
      return 'suppressed'
    }
    if (isAgentStreamSessionBusy(sessionId)) {
      return 'deferred'
    }
    if (diskMtimeMs !== undefined && deps.sessionManager?.getSessionById) {
      const dbSession = await deps.sessionManager.getSessionById(sessionId)
      if (generation !== this.generation || this.deps !== deps) return 'deferred'
      const dbUpdatedMs = parseSessionUpdatedAtMs(dbSession?.updatedAt)
      if (dbSession && dbUpdatedMs !== null && dbUpdatedMs > diskMtimeMs) {
        return 'suppressed'
      }
    }
    await runWithSqliteBusyRetry(() => deps.sessionSyncService.syncSessionFile(sessionId))
    return 'synced'
  }

  private async tick() {
    const generation = this.generation
    const deps = this.deps
    const sessionsDir = this.sessionsDir
    if (!deps || !sessionsDir || this.tickInFlight || this.pausedForDeadDb) return
    if (AppState.currentState !== 'active') return
    if (this.initialSeedTimer) {
      clearTimeout(this.initialSeedTimer)
      this.initialSeedTimer = null
    }
    this.tickInFlight = true
    try {
      await waitForExpoAgentDatabaseIdle()
      if (generation !== this.generation || this.deps !== deps || this.pausedForDeadDb) return

      const files = await deps.fileSystem.readdir(sessionsDir)
      if (generation !== this.generation || this.deps !== deps || this.pausedForDeadDb) return

      const fileNameSet = new Set(files)
      const pendingGroups = new Map<string, PendingSessionSyncGroup>()
      const isInitialBaselineTick = !this.baselineSeeded

      for (const name of files) {
        if (!name.endsWith('.json')) continue
        const sessionId = extractSessionIdFromSessionJsonFileName(name)
        if (!sessionId) continue
        const isColdShard = isSessionColdShardFileName(name)

        // 若跨端同步时某个 .part-XXXX.json 先于主文件 <sessionId>.json 到达，
        // 暂不登记 mtime 亦不触发同步，待主文件落定后一并完整恢复（防止误判主文件被删而清库）。
        if (isColdShard && !fileNameSet.has(`${sessionId}.json`)) {
          continue
        }

        const fp = joinPath(sessionsDir, name)
        let mtime = 0
        let size: number | undefined
        try {
          const st = await deps.fileSystem.stat(fp)
          mtime = st.mtimeMs ?? Date.now()
          size = st.size
        } catch {
          continue
        }

        const canStreamOversizedMain =
          !isColdShard &&
          typeof deps.fileSystem.openSessionJsonStream === 'function' &&
          (typeof deps.fileSystem.canStreamSessionJson !== 'function' ||
            deps.fileSystem.canStreamSessionJson())
        if (exceedsMobileExternalTextReadLimit(size) && !canStreamOversizedMain) {
          if (!this.skippedOversized.has(fp)) {
            this.skippedOversized.add(fp)
            const msg = `[SessionFileWatcher] skip oversized ${isColdShard ? 'cold-shard' : 'session'} ${name} (sessionId=${sessionId}, size=${size} bytes, limit=${MOBILE_EXTERNAL_TEXT_READ_MAX_BYTES}); keeping existing SQLite cache intact`
            logger.warn(msg)
            appendDiagnosticBreadcrumb(msg)
          }
          this.mtimes.set(fp, mtime)
          continue
        }

        const prev = this.mtimes.get(fp)
        if (prev !== undefined && prev === mtime) continue

        if (deps.sessionManager?.hasPendingDiskPersistence?.(sessionId)) {
          continue
        }
        if (this.isSuppressed(sessionId)) {
          this.mtimes.set(fp, mtime)
          continue
        }
        if (isAgentStreamSessionBusy(sessionId)) {
          continue
        }

        // 启动后的首次基线扫描：仅登记现有文件的 mtime 基线，不把冷启动存量历史会话当作外部修改全量重写入 SQLite 或逐个查库
        if (isInitialBaselineTick) {
          this.mtimes.set(fp, mtime)
          continue
        }

        if (prev === undefined && deps.sessionManager?.getSessionById) {
          const dbSession = await deps.sessionManager.getSessionById(sessionId)
          if (generation !== this.generation || this.deps !== deps || this.pausedForDeadDb) return
          const dbUpdatedMs = parseSessionUpdatedAtMs(dbSession?.updatedAt)
          if (dbSession && (dbUpdatedMs === null || dbUpdatedMs >= mtime)) {
            this.mtimes.set(fp, mtime)
            continue
          }
        }

        const existingGroup = pendingGroups.get(sessionId)
        if (existingGroup) {
          existingGroup.files.push({ name, fp, mtime })
          if (mtime > existingGroup.maxMtime) {
            existingGroup.maxMtime = mtime
          }
          if (!isColdShard) {
            existingGroup.primaryName = name
          }
        } else {
          pendingGroups.set(sessionId, {
            sessionId,
            primaryName: name,
            maxMtime: mtime,
            files: [{ name, fp, mtime }]
          })
        }
      }

      if (isInitialBaselineTick) {
        this.baselineSeeded = true
        return
      }

      const pending = [...pendingGroups.values()]
      let synced = 0
      for (const group of pending) {
        if (generation !== this.generation || this.deps !== deps || this.pausedForDeadDb) return
        if (synced >= MAX_SYNCS_PER_TICK) break
        if (deps.sessionManager?.hasPendingDiskPersistence?.(group.sessionId)) {
          continue
        }
        if (this.isSuppressed(group.sessionId)) {
          for (const f of group.files) {
            this.mtimes.set(f.fp, f.mtime)
          }
          continue
        }
        if (isAgentStreamSessionBusy(group.sessionId)) {
          continue
        }
        try {
          const outcome = await this.syncSessionFileQuiet(
            group.sessionId,
            deps,
            generation,
            group.maxMtime
          )
          if (generation !== this.generation || this.deps !== deps || this.pausedForDeadDb) return
          if (outcome === 'deferred') continue
          for (const f of group.files) {
            this.mtimes.set(f.fp, f.mtime)
          }
          if (outcome === 'synced') {
            invalidateMobileSessionCache(group.sessionId)
            synced += 1
            if (synced < MAX_SYNCS_PER_TICK && synced < pending.length) {
              await new Promise((resolve) => setTimeout(resolve, INTER_SYNC_IDLE_MS))
            }
          }
        } catch (e) {
          if (generation !== this.generation || this.deps !== deps) return
          if (isOversizedReadFailure(e)) {
            for (const f of group.files) {
              if (!this.skippedOversized.has(f.fp)) {
                this.skippedOversized.add(f.fp)
                const msg = `[SessionFileWatcher] skip oversized session ${f.name} (sessionId=${group.sessionId}) after read failure (${String((e as Error)?.message ?? e).slice(0, 160)})`
                logger.warn(msg)
                appendDiagnosticBreadcrumb(msg)
              }
              this.mtimes.set(f.fp, f.mtime)
            }
            continue
          }
          if (isSqliteDatabaseLockedError(e)) {
            logger.info(
              `[SessionFileWatcher] defer sync for ${group.primaryName} (database busy, will retry)`
            )
            continue
          }
          if (looksLikeAgentDatabaseDead(e)) {
            this.pauseAfterDeadDatabase(e, generation)
            return
          }
          for (const f of group.files) {
            this.mtimes.set(f.fp, f.mtime)
          }
          logger.warn(`[SessionFileWatcher] sync failed for ${group.primaryName}:`, e as Error)
        }
      }
      if (synced > 0) {
        logger.info(`[SessionFileWatcher] synced ${synced} session(s)`)
      }
    } catch (e) {
      if (generation === this.generation) {
        if (looksLikeAgentDatabaseDead(e)) {
          this.pauseAfterDeadDatabase(e, generation)
        } else {
          logger.warn('[SessionFileWatcher] tick error:', e as Error)
        }
      }
    } finally {
      this.tickInFlight = false
      if (
        generation !== this.generation &&
        !this.baselineSeeded &&
        !this.pausedForDeadDb &&
        this.deps &&
        this.sessionsDir &&
        !this.initialSeedTimer &&
        AppState.currentState === 'active'
      ) {
        this.scheduleInitialBaselineSeed(this.generation)
      }
    }
  }
}

export const sessionFileWatcher = new SessionFileWatcherService()
