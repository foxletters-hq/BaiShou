import {
  SessionRepository,
  InsertSessionInput,
  InsertMessageInput,
  InsertPartInput
} from '@baishou/database'
import { SessionSyncService } from './session-sync.service'
import { SessionFileService } from './session-file.service'
import {
  SessionDiskPersistenceService,
  type SessionDiskFlushUrgency,
  type SessionDiskPersistenceHooks
} from './session-disk-persistence.service'
import {
  runEnsureSessionsFlushedToDisk,
  runHydrateSessionsFromDiskIfNeeded,
  runImportSessionsFromDisk,
  type EnsureSessionsFlushedOptions,
  type EnsureSessionsFlushedResult,
  type HydrateSessionsFromDiskOptions,
  type HydrateSessionsFromDiskResult
} from './session-manager-disk.helper'

/**
 * AI 会话总管
 * 拦截对 SQLite 的原子操作，并通过 SessionDiskPersistenceService 调度 JSON 落盘。
 */
export class SessionManagerService {
  private readonly persistence: SessionDiskPersistenceService

  constructor(
    private readonly sessionRepo: SessionRepository,
    private readonly fileService: SessionFileService,
    private readonly syncService: SessionSyncService,
    persistenceHooks?: SessionDiskPersistenceHooks
  ) {
    this.persistence = new SessionDiskPersistenceService(sessionRepo, fileService, persistenceHooks)
  }

  /** 切库或实例失效前取消全部防抖写盘定时器，防止旧闭包命中已关闭数据库连接 */
  dispose(): void {
    this.persistence.dispose()
  }

  async upsertSession(input: InsertSessionInput): Promise<void> {
    await this.sessionRepo.upsertSession(input)
    await this.persistence.flushNow(input.id)
  }

  async insertMessageWithParts(
    message: InsertMessageInput,
    parts: InsertPartInput[]
  ): Promise<void> {
    await this.sessionRepo.insertMessageWithParts(message, parts)
    // 用户消息高频写入：SQLite 即时落库，JSON 防抖落盘（避免每条消息全量序列化阻塞发送）
    this.persistence.notifySessionMutated(message.sessionId, 'debounced')
  }

  async updateTokenUsage(
    id: string,
    inputTokens: number,
    outputTokens: number,
    costMicros: number = 0,
    cacheReadInputTokens: number = 0,
    cacheWriteInputTokens: number = 0
  ): Promise<void> {
    await this.sessionRepo.updateTokenUsage(
      id,
      inputTokens,
      outputTokens,
      costMicros,
      cacheReadInputTokens,
      cacheWriteInputTokens
    )
    await this.persistence.flushNow(id)
  }

  async togglePin(id: string, isPinned: boolean): Promise<void> {
    await this.sessionRepo.togglePin(id, isPinned)
    await this.persistence.flushNow(id)
  }

  async updateTitle(sessionId: string, title: string): Promise<void> {
    await this.sessionRepo.updateSessionTitle(sessionId, title)
    await this.persistence.flushNow(sessionId)
  }

  async updateSessionDialogueModel(
    sessionId: string,
    providerId: string,
    modelId: string
  ): Promise<void> {
    await this.sessionRepo.updateSessionDialogueModel(sessionId, providerId, modelId)
    await this.persistence.flushNow(sessionId)
  }

  async list(
    limit: number = 20,
    offset: number = 0,
    assistantId?: string,
    searchQuery?: string,
    vaultId?: string | string[]
  ) {
    return this.findAllSessions(limit, offset, assistantId, searchQuery, vaultId)
  }

  async deleteSessions(ids: string[]): Promise<void> {
    for (const id of ids) {
      this.persistence.discard(id)
    }
    await this.sessionRepo.deleteSessions(ids)
    for (const id of ids) {
      await this.fileService.deleteSession(id)
    }
  }

  async getMessagesBySession(sessionId: string, limit: number = 50, offset: number = 0) {
    return this.sessionRepo.getMessagesBySession(sessionId, limit, offset)
  }

  async getMessagesFromOrderIndex(
    sessionId: string,
    minOrderIndex: number,
    maxOrderIndex?: number
  ) {
    return this.sessionRepo.getMessagesFromOrderIndex(sessionId, minOrderIndex, maxOrderIndex)
  }

  async findAllSessions(
    limit: number = 20,
    offset: number = 0,
    assistantId?: string,
    searchQuery?: string,
    vaultId?: string | string[]
  ) {
    return this.sessionRepo.findAllSessions(limit, offset, assistantId, searchQuery, vaultId)
  }

  /** 跨仓全表（同步 / 迁移专用）；日常列表请传 vaultId */
  async findAllSessionsAcrossVaults(
    limit: number = 20,
    offset: number = 0,
    assistantId?: string,
    searchQuery?: string
  ) {
    return this.sessionRepo.findAllSessionsAcrossVaults(limit, offset, assistantId, searchQuery)
  }

  async getSessionById(sessionId: string) {
    return this.sessionRepo.getSessionById(sessionId)
  }

  /**
   * 外部直接改 SQLite 后登记落盘（统一入口，避免散落 flush 调用）
   */
  notifySessionMutated(sessionId: string, urgency: SessionDiskFlushUrgency = 'immediate'): void {
    this.persistence.notifySessionMutated(sessionId, urgency)
  }

  /** 会话是否有尚未写入磁盘 JSON 的变更（dirty / 防抖等待 / 正在写入） */
  public hasPendingDiskPersistence(sessionId: string): boolean {
    return this.persistence.hasPendingPersistence(sessionId)
  }

  /** 立即将会话 aggregate 写入 JSON；显式传 vaultName 时写入该工作区 Sessions/ */
  public flushSessionToDisk(sessionId: string, vaultName?: string | null): Promise<void> {
    return this.persistence.flushNow(
      sessionId,
      vaultName?.trim() ? { vaultName: vaultName.trim() } : undefined
    )
  }

  /** 仅在会话存在未落盘变更时才写盘，避免同一轮收尾重复全量读库与序列化 */
  public flushSessionToDiskIfDirty(sessionId: string, vaultName?: string | null): Promise<void> {
    return this.persistence.flushIfDirty(
      sessionId,
      vaultName?.trim() ? { vaultName: vaultName.trim() } : undefined
    )
  }

  /**
   * 批量落盘指定会话（伙伴重绑 / 归属修复后使用）。
   * 必须带目标工作区名，否则多仓场景会把 JSON 写到当前活跃仓。
   * 单条失败只告警，不阻断其余会话；返回成功条数。
   */
  async flushSessionsToDisk(
    sessionIds: readonly string[],
    vaultName?: string | null
  ): Promise<number> {
    let flushed = 0
    const target = vaultName?.trim() || null
    for (const sessionId of sessionIds) {
      try {
        await this.persistence.flushNow(sessionId, target ? { vaultName: target } : undefined)
        flushed++
      } catch (e) {
        console.warn('[SessionManager] flushSessionsToDisk failed', {
          sessionId,
          vaultName: target,
          error: e instanceof Error ? e.message : String(e)
        })
      }
    }
    return flushed
  }

  /** 仅 flush 脏会话（增量同步 / 存储静默前） */
  async flushPendingDiskWrites(): Promise<void> {
    await this.persistence.flushPending()
  }

  /**
   * 增量同步扫描前：先 flush dirty，再把「库有、各工作区 Sessions 目录无 JSON」的会话补写到盘。
   */
  async ensureSessionsFlushedToDisk(
    options?: EnsureSessionsFlushedOptions
  ): Promise<EnsureSessionsFlushedResult> {
    return runEnsureSessionsFlushedToDisk(
      {
        sessionRepo: this.sessionRepo,
        fileService: this.fileService,
        persistence: this.persistence
      },
      options
    )
  }

  /**
   * 把「盘上有、库中无」的会话灌进 SQLite。
   */
  async hydrateSessionsFromDiskIfNeeded(
    options?: HydrateSessionsFromDiskOptions
  ): Promise<HydrateSessionsFromDiskResult> {
    return runHydrateSessionsFromDiskIfNeeded(
      {
        sessionRepo: this.sessionRepo,
        fileService: this.fileService
      },
      options
    )
  }

  /**
   * 将指定会话 JSON 灌入 SQLite（用于同步下载后的定点水合，避免全库 fullScan）。
   */
  async importSessionsFromDisk(
    refs: ReadonlyArray<{ sessionId: string; vaultName?: string | null }>,
    options?: { maxSessionJsonReadBytes?: number }
  ): Promise<number> {
    return runImportSessionsFromDisk(
      {
        fileService: this.fileService,
        syncService: this.syncService
      },
      refs,
      options
    )
  }

  async fullResyncFromDisks(
    options?: import('../vault/disk-resync.types').DiskResyncOptions
  ): Promise<void> {
    try {
      await this.persistence.flushPending()
    } catch (e) {
      console.warn('[SessionManager] flushPending before fullResync failed:', e)
    }
    const preserve = new Set<string>([
      ...this.persistence.getDirtySessionIds(),
      ...(options?.preserveSessionIds ?? [])
    ])
    await this.syncService.fullScanArchives({
      ...options,
      preserveSessionIds: preserve.size > 0 ? preserve : options?.preserveSessionIds
    })
  }

  /**
   * 冷启动 reconcile：mtime 比对后仅灌入缺失/更新的会话，并清理已扫 vault 幽灵。
   */
  async reconcileFromDisks(
    options?: import('../vault/disk-resync.types').DiskResyncOptions
  ): Promise<void> {
    try {
      await this.persistence.flushPending()
    } catch (e) {
      console.warn('[SessionManager] flushPending before reconcile failed:', e)
    }
    const preserve = new Set<string>([
      ...this.persistence.getDirtySessionIds(),
      ...(options?.preserveSessionIds ?? [])
    ])
    await this.syncService.reconcileFromDisks({
      ...options,
      preserveSessionIds: preserve.size > 0 ? preserve : options?.preserveSessionIds
    })
  }
}
