import type { SessionRepository } from '@baishou/database'
import {
  isVaultId,
  logger,
  sanitizeSessionAggregateForDisk,
  type SessionColdShardMeta
} from '@baishou/shared'
import type { SessionFileService } from './session-file.service'

export type SessionDiskFlushUrgency = 'immediate' | 'debounced'

export type SessionDiskPersistenceHooks = {
  /** 写入 JSON 前回调（可用于抑制 watcher 回环） */
  onBeforeWrite?: (sessionId: string, filePath: string) => Promise<void> | void
  /** 写入 JSON 完成且磁盘 mtime 落定后回调（刷新抑制窗口，防止写盘耗时吃掉抑制期） */
  onAfterWrite?: (sessionId: string, filePath: string) => Promise<void> | void
  /**
   * 防抖落盘触发前询问是否延后（例如会话正处于发送/流式热路径时，
   * 避免 400ms 后抢占 SQLite 锁并全量序列化 JSON，留待流式收尾统一落盘）。
   */
  shouldDeferDebouncedFlush?: (sessionId: string) => boolean
  /**
   * 会话 JSON 的 vaultName 快照。
   * 普通 flush 没有显式目标仓库时，先按 vaultId 查注册表，再回退当前活跃仓库；
   * 旧端依赖该字段导入。
   */
  resolveVaultName?: (vaultId: string) => Promise<string | null> | string | null
  resolveActiveVaultName?: () => Promise<string | null> | string | null
}

/**
 * 会话 JSON 落盘调度器（对齐 SettingsManager 的 flush 管线）
 *
 * - 业务改 SQLite 后通过 markDirty / scheduleFlush / flushNow 登记落盘
 * - 同一 session 并发 flush 合并为单次写入
 * - 已封存冷分片未发生回滚/编辑时，仅从 SQLite 拉取热区尾部消息增量落盘（O(hot tail)）
 * - quiesce / 增量同步前仅 flush 脏会话，而非全库扫描
 */
export class SessionDiskPersistenceService {
  private readonly dirty = new Set<string>()
  private readonly discarded = new Set<string>()
  private readonly debounceTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly inFlight = new Map<string, Promise<void>>()
  private readonly verifiedColdEpochBySession = new Map<string, number>()
  private disposed = false

  constructor(
    private readonly sessionRepo: SessionRepository,
    private readonly fileService: SessionFileService,
    private readonly hooks?: SessionDiskPersistenceHooks,
    private readonly defaultDebounceMs = 400
  ) {}

  isDirty(sessionId: string): boolean {
    return this.dirty.has(sessionId)
  }

  hasPendingPersistence(sessionId: string): boolean {
    if (!sessionId) return false
    return (
      this.dirty.has(sessionId) ||
      this.debounceTimers.has(sessionId) ||
      this.inFlight.has(sessionId)
    )
  }

  getDirtySessionIds(): ReadonlySet<string> {
    return this.dirty
  }

  /** SQLite 已变更、JSON 尚未对齐时调用 */
  markDirty(sessionId: string): void {
    if (!sessionId) return
    this.discarded.delete(sessionId)
    this.dirty.add(sessionId)
  }

  /** 防抖落盘：适合流式结束后或高频连续写入 */
  scheduleFlush(sessionId: string, delayMs = this.defaultDebounceMs): void {
    if (!sessionId || this.disposed) return
    this.markDirty(sessionId)
    const existing = this.debounceTimers.get(sessionId)
    if (existing) clearTimeout(existing)
    this.debounceTimers.set(
      sessionId,
      setTimeout(() => {
        this.debounceTimers.delete(sessionId)
        if (this.disposed) return
        if (this.hooks?.shouldDeferDebouncedFlush?.(sessionId)) {
          this.scheduleFlush(sessionId, Math.max(delayMs, 3000))
          return
        }
        void this.flushNow(sessionId).catch((error: unknown) => {
          if (this.disposed) return
          logger.warn(
            `[SessionDiskPersistence] debounced flush failed for session=${sessionId}:`,
            error instanceof Error ? error.message : String(error)
          )
        })
      }, delayMs)
    )
  }

  /**
   * 销毁防抖调度器（在切换存储根目录 / 重建 DB / 失效旧 SessionManager 时调用），
   * 立即取消全部未触发的定时器，杜绝孤儿定时器在旧 DB close() 后访问已关闭连接。
   */
  dispose(): void {
    this.disposed = true
    for (const timer of this.debounceTimers.values()) {
      clearTimeout(timer)
    }
    this.debounceTimers.clear()
    for (const sessionId of this.inFlight.keys()) {
      this.discarded.add(sessionId)
    }
    this.dirty.clear()
    this.verifiedColdEpochBySession.clear()
  }

  cancelScheduledFlush(sessionId: string): void {
    const timer = this.debounceTimers.get(sessionId)
    if (timer) {
      clearTimeout(timer)
      this.debounceTimers.delete(sessionId)
    }
  }

  /**
   * 删除会话前作废待落盘：取消防抖、清 dirty；仅当有 in-flight flush 时标记 discarded。
   */
  discard(sessionId: string): void {
    if (!sessionId) return
    this.cancelScheduledFlush(sessionId)
    this.dirty.delete(sessionId)
    this.verifiedColdEpochBySession.delete(sessionId)
    if (this.inFlight.has(sessionId)) {
      this.discarded.add(sessionId)
    } else {
      this.discarded.delete(sessionId)
    }
  }

  notifySessionMutated(sessionId: string, urgency: SessionDiskFlushUrgency = 'immediate'): void {
    if (urgency === 'debounced') {
      this.scheduleFlush(sessionId)
      return
    }
    void this.flushNow(sessionId)
  }

  private getBackgroundRepo(): SessionRepository {
    const withPriority = (
      this.sessionRepo as SessionRepository & {
        withLockPriority?: (priority: 'high' | 'low') => SessionRepository
      }
    ).withLockPriority
    return typeof withPriority === 'function'
      ? withPriority.call(this.sessionRepo, 'low')
      : this.sessionRepo
  }

  /** 仅当会话存在未落盘变更（dirty / 防抖等待 / 写盘中）时才落盘，避免重复全量读库与序列化 */
  async flushIfDirty(sessionId: string, options?: { vaultName?: string | null }): Promise<void> {
    if (!sessionId || !this.hasPendingPersistence(sessionId)) return
    const pending = this.inFlight.get(sessionId)
    if (pending && !this.dirty.has(sessionId) && !this.debounceTimers.has(sessionId)) {
      await pending
      return
    }
    await this.flushNow(sessionId, options)
  }

  async flushNow(sessionId: string, options?: { vaultName?: string | null }): Promise<void> {
    if (!sessionId || this.disposed) return
    this.cancelScheduledFlush(sessionId)
    this.markDirty(sessionId)

    while (!this.disposed && this.dirty.has(sessionId) && !this.discarded.has(sessionId)) {
      const pending = this.inFlight.get(sessionId)
      if (pending) {
        await pending
        continue
      }

      const task = this.flushSessionUnlocked(sessionId, options).finally(() => {
        if (this.inFlight.get(sessionId) === task) {
          this.inFlight.delete(sessionId)
        }
      })
      this.inFlight.set(sessionId, task)
      await task
    }
  }

  /** 仅落盘脏会话（存储静默、增量同步扫描 manifest 前） */
  async flushPending(): Promise<void> {
    for (const sessionId of this.debounceTimers.keys()) {
      this.cancelScheduledFlush(sessionId)
    }
    const ids = [...this.dirty]
    if (ids.length === 0) return
    const results = await Promise.allSettled(ids.map((sessionId) => this.flushNow(sessionId)))
    const failed = results.filter((r) => r.status === 'rejected')
    if (failed.length > 0) {
      const first = failed[0] as PromiseRejectedResult
      throw first.reason instanceof Error ? first.reason : new Error(String(first.reason))
    }
  }

  private supportsIncrementalColdShardFlush(repo: SessionRepository = this.sessionRepo): boolean {
    return (
      typeof this.fileService.getVerifiedColdShards === 'function' &&
      typeof repo.verifyColdShardsAgainstDb === 'function' &&
      typeof repo.getSessionAggregateFromOrderIndex === 'function' &&
      typeof repo.getColdPrefixEpoch === 'function'
    )
  }

  private async loadSessionSnapshotForFlush(
    bgRepo: SessionRepository,
    sessionId: string,
    targetVault?: string
  ): Promise<{
    aggregate: any | null
    preservedColdShards?: SessionColdShardMeta[]
    observedEpoch?: number
  }> {
    if (this.supportsIncrementalColdShardFlush(bgRepo)) {
      const epochBefore = bgRepo.getColdPrefixEpoch(sessionId)
      const verifiedEpoch = this.verifiedColdEpochBySession.get(sessionId)
      // 进程冷启动首次落盘时，只要冷区尚未发生破坏性/原地变更（epochBefore === 0），同样允许先走冷分片增量校验快路径
      const coldPrefixClean =
        verifiedEpoch === epochBefore || (verifiedEpoch === undefined && epochBefore === 0)
      if (coldPrefixClean) {
        const verifiedShards = await this.fileService.getVerifiedColdShards(sessionId, targetVault)
        if (verifiedShards && verifiedShards.length > 0) {
          const aligned = await bgRepo.verifyColdShardsAgainstDb(sessionId, verifiedShards)
          if (aligned) {
            const lastMaxOrder = verifiedShards[verifiedShards.length - 1]!.maxOrderIndex
            const tailResult = await bgRepo.getSessionAggregateFromOrderIndex(
              sessionId,
              lastMaxOrder + 1
            )
            if (!tailResult) {
              return { aggregate: null, observedEpoch: epochBefore }
            }
            if (
              tailResult.tailCoversLatestSnapshot &&
              bgRepo.getColdPrefixEpoch(sessionId) === epochBefore
            ) {
              return {
                aggregate: {
                  session: tailResult.session,
                  messages: tailResult.messages,
                  snapshots: tailResult.snapshots
                },
                preservedColdShards: verifiedShards,
                observedEpoch: epochBefore
              }
            }
          }
        }
      }
      const observedEpoch = bgRepo.getColdPrefixEpoch(sessionId)
      const fullAggregate = await bgRepo.getSessionAggregate(sessionId)
      return { aggregate: fullAggregate, observedEpoch }
    }

    const aggregate = await bgRepo.getSessionAggregate(sessionId)
    return { aggregate }
  }

  private async enrichSessionVaultSnapshot(cleaned: any, explicitVaultName?: string): Promise<any> {
    const sessionObj =
      cleaned?.session && typeof cleaned.session === 'object'
        ? ({ ...(cleaned.session as Record<string, unknown>) } as Record<string, unknown>)
        : undefined
    if (!sessionObj) return cleaned

    const rawId = String(sessionObj.vaultId ?? sessionObj.vault_id ?? '').trim()
    let fallbackVaultName: string | null = null
    if (!explicitVaultName && !sessionObj.vaultName && !sessionObj.vault_name) {
      try {
        if (rawId) {
          fallbackVaultName = (await this.hooks?.resolveVaultName?.(rawId)) ?? null
        }
        if (!fallbackVaultName) {
          fallbackVaultName = (await this.hooks?.resolveActiveVaultName?.()) ?? null
        }
      } catch {
        fallbackVaultName = null
      }
    }
    const nameSnapshot =
      explicitVaultName ||
      String(sessionObj.vaultName ?? sessionObj.vault_name ?? '').trim() ||
      fallbackVaultName?.trim() ||
      undefined
    if (rawId) {
      sessionObj.vaultId = isVaultId(rawId) ? rawId : rawId
      delete sessionObj.vault_id
    }
    if (nameSnapshot) {
      sessionObj.vaultName = nameSnapshot
      delete sessionObj.vault_name
    }
    return { ...cleaned, session: sessionObj }
  }

  private async flushSessionUnlocked(
    sessionId: string,
    options?: { vaultName?: string | null }
  ): Promise<void> {
    if (this.discarded.has(sessionId)) {
      this.discarded.delete(sessionId)
      this.dirty.delete(sessionId)
      return
    }

    const bgRepo = this.getBackgroundRepo()
    try {
      const targetVault = options?.vaultName?.trim()
      const { aggregate, preservedColdShards, observedEpoch } =
        await this.loadSessionSnapshotForFlush(bgRepo, sessionId, targetVault)
      // 在快照读取完成后清除 dirty；并发进入的 flushNow 合并为本次写盘，而写盘 I/O 期间的新变更会重新标记 dirty 并由外层循环补刷
      this.dirty.delete(sessionId)
      if (!aggregate) {
        return
      }

      if (this.discarded.has(sessionId)) {
        this.discarded.delete(sessionId)
        this.dirty.delete(sessionId)
        return
      }

      const { aggregate: cleaned, partUpdates } = sanitizeSessionAggregateForDisk(aggregate)
      let expectedEpochAfterSanitize = observedEpoch
      if (partUpdates.length > 0 && typeof bgRepo.updatePartsDataById === 'function') {
        await bgRepo.updatePartsDataById(partUpdates)
        if (
          expectedEpochAfterSanitize !== undefined &&
          this.supportsIncrementalColdShardFlush(bgRepo)
        ) {
          expectedEpochAfterSanitize = bgRepo.getColdPrefixEpoch(sessionId)
        }
      }

      if (this.discarded.has(sessionId)) {
        this.discarded.delete(sessionId)
        this.dirty.delete(sessionId)
        return
      }

      const enriched = await this.enrichSessionVaultSnapshot(cleaned, targetVault)

      await this.hooks?.onBeforeWrite?.(sessionId, sessionId)
      if (preservedColdShards) {
        await this.fileService.writeSession(sessionId, enriched, targetVault || undefined, {
          preservedColdShards
        })
      } else if (targetVault) {
        await this.fileService.writeSession(sessionId, enriched, targetVault)
      } else {
        await this.fileService.writeSession(sessionId, enriched)
      }
      await this.hooks?.onAfterWrite?.(sessionId, sessionId)

      if (
        expectedEpochAfterSanitize !== undefined &&
        this.supportsIncrementalColdShardFlush(bgRepo) &&
        bgRepo.getColdPrefixEpoch(sessionId) === expectedEpochAfterSanitize
      ) {
        this.verifiedColdEpochBySession.set(sessionId, expectedEpochAfterSanitize)
      }
    } catch (error) {
      if (!this.discarded.has(sessionId)) {
        this.dirty.add(sessionId)
      }
      throw error
    }
  }
}
