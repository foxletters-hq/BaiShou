import { SessionRepository } from '@baishou/database'
import {
  extractSessionIdFromSessionJsonFileName,
  isSessionColdShardFileName
} from '@baishou/shared'
import { SessionFileService } from './session-file.service'
import {
  areSessionSyncMtimeMapsEqual,
  buildSessionSyncMtimeEntry,
  collectColdShardFingerprintsBySession,
  extractVaultFromSessionSyncMtimeKey,
  isSessionDiskStatUnchanged,
  resolveGhostSessionIdsToDelete,
  sessionSyncMtimeKey,
  type SessionSyncMtimeEntry,
  type SessionSyncMtimeMap
} from './session-sync-mtime.util'
import {
  partitionSessionFilesByActiveVault,
  statAndSortSessionFilesNewestFirst
} from './session-sync-order.util'
import {
  canRepoReceiveStreamingAggregate,
  STREAMING_SESSION_MIN_BYTES
} from './session-stream-import.helper'
import type { DiskResyncOptions } from '../vault/disk-resync.types'

/** 大于等于 1MB 的会话文件导入后充分让出宏任务给移动端 Hermes GC 回收 */
const LARGE_SESSION_GC_YIELD_BYTES = 1 * 1024 * 1024

function toEpochMs(value: unknown): number | undefined {
  if (value instanceof Date) {
    const ms = value.getTime()
    return Number.isFinite(ms) ? ms : undefined
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value < 1e12 ? value * 1000 : value
  }
  if (typeof value === 'string' && value.trim()) {
    const ms = Date.parse(value)
    return Number.isFinite(ms) ? ms : undefined
  }
  return undefined
}

const yieldMacroTask = (): Promise<void> =>
  new Promise((resolve) => {
    if (typeof setImmediate === 'function') setImmediate(resolve)
    else setTimeout(resolve, 0)
  })

const yieldForLargeSessionGc = async (): Promise<void> => {
  await yieldMacroTask()
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
}

type DbSessionSyncRow = {
  id: string
  vaultId?: string | null
  vaultName?: string | null
  updatedAt?: Date | number | string | null
}

async function listDbSessionsForSync(repo: SessionRepository): Promise<DbSessionSyncRow[]> {
  const fastList = (
    repo as SessionRepository & {
      listSessionSyncMetadata?: () => Promise<DbSessionSyncRow[]>
    }
  ).listSessionSyncMetadata
  return typeof fastList === 'function' ? fastList.call(repo) : repo.findAllSessionsAcrossVaults(-1)
}

function extractActualSessionId(sessionData: unknown): string {
  const id = (sessionData as { session?: { id?: unknown } } | null | undefined)?.session?.id
  return typeof id === 'string' ? id.trim() : ''
}

function canSkipUnchangedDbSession(params: {
  recorded: SessionSyncMtimeEntry | undefined
  dbRecord: DbSessionSyncRow
  diskMtimeMs: number | undefined
  byteSize: number | undefined
  diskColdShards: string | undefined
  nextSyncMtimes: SessionSyncMtimeMap
  mtimeKey: string
}): boolean {
  const { recorded, dbRecord, diskMtimeMs, byteSize, diskColdShards, nextSyncMtimes, mtimeKey } =
    params
  if (isSessionDiskStatUnchanged(recorded, diskMtimeMs, byteSize, diskColdShards)) {
    return true
  }
  // 冷分片清单相较上次已记录水位发生变化（如后到旧 mtime 的 .part-NNNN.json）时禁止按主文件 mtime 跳过
  const coldShardsChanged =
    recorded !== undefined && (recorded.coldShards ?? '') !== (diskColdShards ?? '')
  if (coldShardsChanged) return false

  const dbUpdatedMs = toEpochMs(dbRecord.updatedAt)
  if (diskMtimeMs != null && dbUpdatedMs != null && diskMtimeMs <= dbUpdatedMs) {
    nextSyncMtimes[mtimeKey] = buildSessionSyncMtimeEntry(diskMtimeMs, byteSize, diskColdShards)
    return true
  }
  return false
}

export class SessionSyncService {
  constructor(
    private readonly sessionRepo: SessionRepository,
    private readonly fileService: SessionFileService
  ) {}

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

  private canStreamLargeSessions(repo: SessionRepository): boolean {
    return (
      typeof this.fileService.supportsStreamingSessionRead === 'function' &&
      this.fileService.supportsStreamingSessionRead() &&
      typeof this.fileService.streamSessionIntoRepo === 'function' &&
      canRepoReceiveStreamingAggregate(repo)
    )
  }

  /**
   * 同步指定的 JSON Session 到 DB 影子表中。
   * 走后台低优锁，避免外部文件同步抢占前台 UI 读写；超过 8MB 时优先走原生流式分批入库。
   */
  async syncSessionFile(sessionId: string, vaultName?: string | null): Promise<void> {
    const normalizedSessionId =
      extractSessionIdFromSessionJsonFileName(`${sessionId}.json`) ?? sessionId
    if (!normalizedSessionId) return
    const bgRepo = this.getBackgroundRepo()

    if (this.canStreamLargeSessions(bgRepo)) {
      const byteSize =
        typeof this.fileService.getSessionFileByteSize === 'function'
          ? await this.fileService.getSessionFileByteSize(normalizedSessionId, vaultName)
          : undefined
      if (byteSize != null && byteSize >= STREAMING_SESSION_MIN_BYTES) {
        const streamed = await this.fileService.streamSessionIntoRepo({
          sessionId: normalizedSessionId,
          vaultName,
          repo: bgRepo
        })
        if (streamed?.status === 'missing') {
          await bgRepo.deleteSessions([normalizedSessionId])
        }
        return
      }
    }

    let fileContent: unknown = await this.fileService.readSession(normalizedSessionId, vaultName)

    if (!fileContent) {
      await bgRepo.deleteSessions([normalizedSessionId])
      return
    }
    try {
      await bgRepo.upsertAggregate(fileContent)
    } finally {
      fileContent = null
    }
  }

  private async importSingleSessionFile(params: {
    fileId: string
    vaultName: string | undefined
    byteSize: number | undefined
    diskMtimeMs: number | undefined
    diskColdShards: string | undefined
    mtimeKey: string
    maxBytes: number | undefined
    bgRepo: SessionRepository
    canonicalFileIds: ReadonlySet<string>
    appliedSessionIds: Set<string>
    nextSyncMtimes: SessionSyncMtimeMap
    options?: DiskResyncOptions
    checkAliasUnchanged?: (actualSessionId: string) => boolean
    onImported: (actualSessionId: string) => void
  }): Promise<'imported' | 'skipped' | 'skipped-alias' | 'skipped-unchanged' | 'aborted'> {
    const {
      fileId,
      vaultName,
      byteSize,
      diskMtimeMs,
      diskColdShards,
      mtimeKey,
      maxBytes,
      bgRepo,
      canonicalFileIds,
      appliedSessionIds,
      nextSyncMtimes,
      options,
      checkAliasUnchanged,
      onImported
    } = params

    const isLargeForGc = byteSize != null && byteSize >= LARGE_SESSION_GC_YIELD_BYTES
    const exceedsWholeReadCap = maxBytes != null && byteSize != null && byteSize > maxBytes
    const shouldStream =
      byteSize != null &&
      (byteSize >= STREAMING_SESSION_MIN_BYTES || exceedsWholeReadCap) &&
      this.canStreamLargeSessions(bgRepo)

    if (shouldStream) {
      let skipOutcome: 'skipped-alias' | 'skipped-unchanged' | null = null
      const fallbackVaultId =
        (vaultName ? options?.vaultIdByName?.[vaultName] : undefined) ??
        (!vaultName || vaultName === options?.activeVaultName ? options?.activeVaultId : undefined)
      const streamResult = await this.fileService.streamSessionIntoRepo({
        sessionId: fileId,
        vaultName,
        fallbackVaultId,
        repo: bgRepo,
        shouldAbort: options?.shouldAbort,
        checkShouldSkip: (actualSessionId) => {
          if (
            appliedSessionIds.has(actualSessionId) ||
            (actualSessionId !== fileId && canonicalFileIds.has(actualSessionId))
          ) {
            skipOutcome = 'skipped-alias'
            return true
          }
          if (actualSessionId !== fileId && checkAliasUnchanged?.(actualSessionId)) {
            skipOutcome = 'skipped-unchanged'
            return true
          }
          return false
        }
      })
      if (!streamResult || streamResult.status === 'missing') {
        return 'skipped'
      }
      if (streamResult.status === 'aborted') {
        return 'aborted'
      }
      if (streamResult.status === 'skipped') {
        return skipOutcome ?? 'skipped'
      }
      const actualSessionId = streamResult.actualSessionId!
      appliedSessionIds.add(actualSessionId)
      if (diskMtimeMs != null) {
        nextSyncMtimes[mtimeKey] = buildSessionSyncMtimeEntry(diskMtimeMs, byteSize, diskColdShards)
      }
      onImported(actualSessionId)
      await yieldForLargeSessionGc()
      return 'imported'
    }

    if (exceedsWholeReadCap) {
      console.warn('[SessionSyncService] skip oversized session main JSON', {
        sessionId: fileId,
        vaultName: vaultName ?? null,
        byteSize,
        maxBytes
      })
      return 'skipped'
    }

    let sessionData: unknown = await this.fileService.readSession(fileId, vaultName)
    if (!sessionData) {
      return 'skipped'
    }
    try {
      const actualSessionId = extractActualSessionId(sessionData)
      if (!actualSessionId) {
        return 'skipped'
      }
      if (
        appliedSessionIds.has(actualSessionId) ||
        (actualSessionId !== fileId && canonicalFileIds.has(actualSessionId))
      ) {
        return 'skipped-alias'
      }
      if (actualSessionId !== fileId && checkAliasUnchanged?.(actualSessionId)) {
        return 'skipped-unchanged'
      }
      await bgRepo.upsertAggregate(sessionData)
      sessionData = null
      appliedSessionIds.add(actualSessionId)
      if (diskMtimeMs != null) {
        nextSyncMtimes[mtimeKey] = buildSessionSyncMtimeEntry(diskMtimeMs, byteSize, diskColdShards)
      }
      onImported(actualSessionId)
    } finally {
      sessionData = null
    }
    if (isLargeForGc) {
      await yieldForLargeSessionGc()
    } else {
      await yieldMacroTask()
    }
    return 'imported'
  }

  /**
   * 在启动、增量同步完成后调用，重建 AI 会话记忆。
   * 传入 diskVaultNames 时扫描全部工作区 Sessions/（跨 vault），否则仅扫活跃 vault。
   */
  async fullScanArchives(options?: DiskResyncOptions): Promise<void> {
    const bgRepo = this.getBackgroundRepo()
    const vaultNames = [
      ...new Set((options?.diskVaultNames ?? []).map((n) => n.trim()).filter(Boolean))
    ]
    const rawFiles =
      vaultNames.length > 0
        ? await this.fileService.listSessionsAcrossVaults(vaultNames)
        : await this.fileService.listAllSessions()
    const coldShardsByKey = collectColdShardFingerprintsBySession(rawFiles)
    const allFiles = rawFiles.filter((f) => !isSessionColdShardFileName(`${f.id}.json`))
    const allDbSessions = await listDbSessionsForSync(bgRepo)
    const maxBytes = options?.maxSessionJsonReadBytes

    console.warn('[SessionSync][FullScan]', {
      mode: vaultNames.length > 0 ? 'all-vaults' : 'active-vault-only',
      vaultNames: vaultNames.length > 0 ? vaultNames : undefined,
      fileCount: allFiles.length,
      dbCount: allDbSessions.length
    })

    let upserted = 0
    let skipped = 0
    let skippedAlias = 0
    let aborted = false
    const canonicalFileIds = new Set(allFiles.map((f) => f.id))
    const appliedSessionIds = new Set<string>()
    const knownSyncMtimes = options?.knownSessionSyncMtimes ?? {}
    const nextSyncMtimes: SessionSyncMtimeMap = { ...knownSyncMtimes }
    const seenMtimeKeys = new Set<string>()
    const partitions = partitionSessionFilesByActiveVault(allFiles, options?.activeVaultName)

    for (const partition of partitions) {
      if (options?.shouldAbort?.()) {
        aborted = true
        break
      }
      const ordered = await statAndSortSessionFilesNewestFirst(partition, this.fileService, {
        needSize: maxBytes != null || this.canStreamLargeSessions(bgRepo),
        shouldAbort: options?.shouldAbort
      })
      if (options?.shouldAbort?.()) {
        aborted = true
        break
      }
      for (const { file: f, size: byteSize, mtimeMs: diskMtimeMs } of ordered) {
        if (options?.shouldAbort?.()) {
          aborted = true
          break
        }
        const vaultName = 'vaultName' in f ? f.vaultName : undefined
        const mtimeKey = sessionSyncMtimeKey(vaultName, f.id)
        const diskColdShards = coldShardsByKey.get(mtimeKey)
        seenMtimeKeys.add(mtimeKey)
        try {
          const outcome = await this.importSingleSessionFile({
            fileId: f.id,
            vaultName,
            byteSize,
            diskMtimeMs,
            diskColdShards,
            mtimeKey,
            maxBytes,
            bgRepo,
            canonicalFileIds,
            appliedSessionIds,
            nextSyncMtimes,
            options,
            onImported: (actualSessionId) => {
              upserted++
              try {
                options?.onSessionImported?.({
                  sessionId: actualSessionId,
                  vaultName,
                  importedCount: upserted
                })
              } catch {
                // UI 通知回调异常不中断会话恢复
              }
            }
          })
          if (outcome === 'aborted') {
            aborted = true
            break
          }
          if (outcome === 'skipped') skipped++
          else if (outcome === 'skipped-alias') skippedAlias++
        } catch (e: unknown) {
          skipped++
          console.warn(`[SessionSyncService] 同步会话 ${f.id} 失败，跳过（非致命）:`, e)
          if (byteSize != null && byteSize >= LARGE_SESSION_GC_YIELD_BYTES) {
            await yieldForLargeSessionGc()
          }
        }
      }
      if (aborted) break
    }

    await this.persistSyncMtimesIfChanged(
      knownSyncMtimes,
      nextSyncMtimes,
      seenMtimeKeys,
      vaultNames,
      options?.activeVaultName,
      aborted,
      options?.onSessionSyncMtimesUpdated
    )

    const deletedGhosts = aborted
      ? 0
      : await this.cleanupGhostSessions(allFiles, allDbSessions, options, bgRepo)

    console.warn('[SessionSync][FullScan] done', {
      upserted,
      skipped,
      skippedAlias,
      deletedGhosts,
      ...(aborted ? { aborted: true } : {})
    })
  }

  /**
   * 冷启动 reconcile：优先按本机已同步磁盘水位（mtimeMs + size + coldShards）及 DB updatedAt 比对，
   * 仅读入缺失或发生磁盘/冷分片变更的会话 JSON；支持协作式 shouldAbort 中止。
   */
  async reconcileFromDisks(options?: DiskResyncOptions): Promise<void> {
    const bgRepo = this.getBackgroundRepo()
    const vaultNames = [
      ...new Set((options?.diskVaultNames ?? []).map((n) => n.trim()).filter(Boolean))
    ]
    const rawFiles =
      vaultNames.length > 0
        ? await this.fileService.listSessionsAcrossVaults(vaultNames)
        : await this.fileService.listAllSessions()
    if (options?.shouldAbort?.()) return

    const coldShardsByKey = collectColdShardFingerprintsBySession(rawFiles)
    const allFiles = rawFiles.filter((f) => !isSessionColdShardFileName(`${f.id}.json`))
    const allDbSessions = await listDbSessionsForSync(bgRepo)
    if (options?.shouldAbort?.()) return

    const dbById = new Map(allDbSessions.map((s) => [s.id, s]))
    const maxBytes = options?.maxSessionJsonReadBytes

    console.warn('[SessionSync][Reconcile]', {
      mode: vaultNames.length > 0 ? 'all-vaults' : 'active-vault-only',
      vaultNames: vaultNames.length > 0 ? vaultNames : undefined,
      fileCount: allFiles.length,
      dbCount: allDbSessions.length
    })

    let upserted = 0
    let skippedUnchanged = 0
    let skipped = 0
    let skippedAlias = 0
    let aborted = false
    const canonicalFileIds = new Set(allFiles.map((f) => f.id))
    const appliedSessionIds = new Set<string>()
    const knownSyncMtimes = options?.knownSessionSyncMtimes ?? {}
    const nextSyncMtimes: SessionSyncMtimeMap = { ...knownSyncMtimes }
    const seenMtimeKeys = new Set<string>()
    const partitions = partitionSessionFilesByActiveVault(allFiles, options?.activeVaultName)

    for (const partition of partitions) {
      if (options?.shouldAbort?.()) {
        aborted = true
        break
      }
      const ordered = await statAndSortSessionFilesNewestFirst(partition, this.fileService, {
        needSize: maxBytes != null || this.canStreamLargeSessions(bgRepo),
        shouldAbort: options?.shouldAbort
      })
      if (options?.shouldAbort?.()) {
        aborted = true
        break
      }
      for (const { file: f, size: byteSize, mtimeMs: diskMtimeMs } of ordered) {
        if (options?.shouldAbort?.()) {
          aborted = true
          break
        }
        const vaultName = 'vaultName' in f ? f.vaultName : undefined
        const mtimeKey = sessionSyncMtimeKey(vaultName, f.id)
        const diskColdShards = coldShardsByKey.get(mtimeKey)
        seenMtimeKeys.add(mtimeKey)
        try {
          const dbRecord = dbById.get(f.id)
          if (
            dbRecord &&
            canSkipUnchangedDbSession({
              recorded: knownSyncMtimes[mtimeKey],
              dbRecord,
              diskMtimeMs,
              byteSize,
              diskColdShards,
              nextSyncMtimes,
              mtimeKey
            })
          ) {
            skippedUnchanged++
            continue
          }

          const outcome = await this.importSingleSessionFile({
            fileId: f.id,
            vaultName,
            byteSize,
            diskMtimeMs,
            diskColdShards,
            mtimeKey,
            maxBytes,
            bgRepo,
            canonicalFileIds,
            appliedSessionIds,
            nextSyncMtimes,
            options,
            checkAliasUnchanged: (actualSessionId) => {
              const existingAliasDb = dbById.get(actualSessionId)
              return Boolean(
                existingAliasDb &&
                canSkipUnchangedDbSession({
                  recorded: knownSyncMtimes[mtimeKey],
                  dbRecord: existingAliasDb,
                  diskMtimeMs,
                  byteSize,
                  diskColdShards,
                  nextSyncMtimes,
                  mtimeKey
                })
              )
            },
            onImported: (actualSessionId) => {
              upserted++
              try {
                options?.onSessionImported?.({
                  sessionId: actualSessionId,
                  vaultName,
                  importedCount: upserted
                })
              } catch {
                // UI 通知回调异常不中断会话恢复
              }
            }
          })
          if (outcome === 'aborted') {
            aborted = true
            break
          }
          if (outcome === 'skipped') skipped++
          else if (outcome === 'skipped-alias') skippedAlias++
          else if (outcome === 'skipped-unchanged') skippedUnchanged++
        } catch (e: unknown) {
          skipped++
          console.warn(`[SessionSyncService] reconcile 会话 ${f.id} 失败，跳过（非致命）:`, e)
          if (byteSize != null && byteSize >= LARGE_SESSION_GC_YIELD_BYTES) {
            await yieldForLargeSessionGc()
          }
        }
      }
      if (aborted) break
    }

    await this.persistSyncMtimesIfChanged(
      knownSyncMtimes,
      nextSyncMtimes,
      seenMtimeKeys,
      vaultNames,
      options?.activeVaultName,
      aborted,
      options?.onSessionSyncMtimesUpdated
    )

    const deletedGhosts = aborted
      ? 0
      : await this.cleanupGhostSessions(allFiles, allDbSessions, options, bgRepo)

    console.warn('[SessionSync][Reconcile] done', {
      upserted,
      skippedUnchanged,
      skipped,
      skippedAlias,
      deletedGhosts,
      ...(aborted ? { aborted: true } : {})
    })
  }

  private async persistSyncMtimesIfChanged(
    knownSyncMtimes: Readonly<SessionSyncMtimeMap>,
    nextSyncMtimes: SessionSyncMtimeMap,
    seenMtimeKeys: ReadonlySet<string>,
    vaultNames: readonly string[],
    activeVaultName: string | undefined,
    aborted: boolean,
    onUpdated?: (next: SessionSyncMtimeMap) => Promise<void> | void
  ): Promise<void> {
    if (!onUpdated) return
    if (!aborted) {
      const scannedScopes = new Set<string>(
        vaultNames.length > 0 ? vaultNames : [activeVaultName?.trim() || '__default__']
      )
      for (const key of Object.keys(nextSyncMtimes)) {
        const scope = extractVaultFromSessionSyncMtimeKey(key)
        if (scannedScopes.has(scope) && !seenMtimeKeys.has(key)) {
          delete nextSyncMtimes[key]
        }
      }
    }
    if (!areSessionSyncMtimeMapsEqual(knownSyncMtimes, nextSyncMtimes)) {
      try {
        await onUpdated(nextSyncMtimes)
      } catch {
        // 水位持久化失败不阻断同步主流程
      }
    }
  }

  private async cleanupGhostSessions(
    allFiles: ReadonlyArray<{ id: string; vaultName?: string }>,
    allDbSessions: ReadonlyArray<{
      id: string
      vaultName?: string | null
      vaultId?: string | null
    }>,
    options?: DiskResyncOptions,
    repo: SessionRepository = this.sessionRepo
  ): Promise<number> {
    const toDeleteIds = resolveGhostSessionIdsToDelete(allFiles, allDbSessions, options)
    if (toDeleteIds.length > 0) {
      await repo.deleteSessions(toDeleteIds)
    }
    return toDeleteIds.length
  }
}
