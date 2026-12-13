import type { SessionRepository } from '@baishou/database'
import {
  extractSessionIdFromSessionJsonFileName,
  resolveSessionFlushTargetVault
} from '@baishou/shared'
import type { SessionDiskPersistenceService } from './session-disk-persistence.service'
import type { SessionFileService } from './session-file.service'
import type { SessionSyncService } from './session-sync.service'
import {
  areSessionFileAliasMapsEqual,
  extractVaultFromSessionFileAliasKey,
  sessionFileAliasKey
} from './session-file-alias.util'
import {
  partitionSessionFilesByActiveVault,
  statAndSortSessionFilesNewestFirst
} from './session-sync-order.util'
import {
  canRepoReceiveStreamingAggregate,
  STREAMING_SESSION_MIN_BYTES
} from './session-stream-import.helper'

export interface EnsureSessionsFlushedOptions {
  activeVaultName?: string | null
  diskVaultNames?: string[] | null
  mode?: 'full' | 'pending-only'
}

export interface EnsureSessionsFlushedResult {
  flushed: number
  pendingFlushed: boolean
  dbCount: number
  diskCount: number
  skippedMissingScan: boolean
  dbTotalCount: number
  skippedOtherVaultCount: number
  missingIds: string[]
  failedIds: string[]
  activeVaultName: string | null
}

export interface HydrateSessionsFromDiskOptions {
  activeVaultName?: string | null
  diskVaultNames?: string[] | null
  maxSessionJsonReadBytes?: number
  /** 已知的「文件名 → 内部 session.id」别名映射（目标会话仍在库中时跳过重复读盘） */
  knownSessionFileAliases?: Readonly<Record<string, string>>
  /** 别名映射有新增或陈旧项清理时回调，供调用方持久化到本机设置 */
  onAliasMapUpdated?: (nextAliases: Record<string, string>) => Promise<void> | void
  /** 每成功导入一条缺失会话后的回调，供前端增量刷新列表 */
  onSessionImported?: (info: {
    sessionId: string
    vaultName?: string
    importedCount: number
  }) => void
  /** @deprecated 不再触发全量 upsert；保留参数以免调用方报错 */
  force?: boolean
}

export interface HydrateSessionsFromDiskResult {
  hydrated: boolean
  reason: string
  dbCount: number
  diskCount: number
  missingCount: number
}

export async function runEnsureSessionsFlushedToDisk(
  deps: {
    sessionRepo: SessionRepository
    fileService: SessionFileService
    persistence: SessionDiskPersistenceService
  },
  options?: EnsureSessionsFlushedOptions
): Promise<EnsureSessionsFlushedResult> {
  const dirtyBefore = deps.persistence.getDirtySessionIds().size
  await deps.persistence.flushPending()
  const pendingFlushed = dirtyBefore > 0

  const activeVaultName = options?.activeVaultName?.trim() || null
  const diskVaultNames = [
    ...new Set((options?.diskVaultNames ?? []).map((n) => n.trim()).filter(Boolean))
  ]
  if (activeVaultName && !diskVaultNames.includes(activeVaultName)) {
    diskVaultNames.push(activeVaultName)
  }

  if (options?.mode === 'pending-only') {
    return {
      flushed: 0,
      pendingFlushed,
      dbCount: 0,
      diskCount: 0,
      skippedMissingScan: true,
      dbTotalCount: 0,
      skippedOtherVaultCount: 0,
      missingIds: [],
      failedIds: [],
      activeVaultName
    }
  }

  if (!activeVaultName && diskVaultNames.length === 0) {
    console.warn('[IncrementalSync][SessionFlush]', {
      phase: 'skip-missing-scan',
      reason: 'no-target-vault',
      pendingFlushed,
      dirtyBefore
    })
    return {
      flushed: 0,
      pendingFlushed,
      dbCount: 0,
      diskCount: 0,
      skippedMissingScan: true,
      dbTotalCount: 0,
      skippedOtherVaultCount: 0,
      missingIds: [],
      failedIds: [],
      activeVaultName
    }
  }

  const dbSessions = await deps.sessionRepo.findAllSessionsAcrossVaults(-1)
  const diskSessions =
    diskVaultNames.length > 0
      ? await deps.fileService.listSessionsAcrossVaults(diskVaultNames)
      : await deps.fileService.listAllSessions(activeVaultName)
  const diskIds = new Set(diskSessions.map((s) => s.id))

  const missing = dbSessions.filter((s) => !diskIds.has(s.id))
  const missingIds = missing.map((s) => s.id)
  const failedIds: string[] = []
  const remappedVaultSamples: string[] = []
  let flushed = 0
  let skippedUnresolvedVault = 0

  for (const session of missing) {
    const targetVault = resolveSessionFlushTargetVault(undefined, activeVaultName, diskVaultNames)
    if (!targetVault) {
      skippedUnresolvedVault++
      console.warn('[IncrementalSync][SessionFlush] skip-unresolved-vault', {
        sessionId: session.id,
        assistantId: session.assistantId ?? null,
        vaultId: session.vaultId ?? null
      })
      continue
    }
    try {
      await deps.persistence.flushNow(session.id, { vaultName: targetVault })
      flushed++
      console.warn('[IncrementalSync][SessionFlush] wrote-missing-json', {
        sessionId: session.id,
        assistantId: session.assistantId ?? null,
        sessionVaultId: session.vaultId ?? null,
        targetVault,
        title: session.title ?? null
      })
    } catch (e) {
      failedIds.push(session.id)
      console.warn('[IncrementalSync][SessionFlush] write-missing-json-failed', {
        sessionId: session.id,
        assistantId: session.assistantId ?? null,
        sessionVaultId: session.vaultId ?? null,
        targetVault,
        error: e instanceof Error ? e.message : String(e)
      })
    }
  }

  const assistantIdSamples = [...new Set(missing.map((s) => s.assistantId ?? '(null)'))].slice(
    0,
    12
  )

  console.warn('[IncrementalSync][SessionFlush]', {
    phase: 'summary',
    activeVaultName,
    diskVaultNames,
    dirtyBefore,
    pendingFlushed,
    dbTotalCount: dbSessions.length,
    dbCount: dbSessions.length,
    diskCount: diskSessions.length,
    missingCount: missingIds.length,
    flushed,
    failedCount: failedIds.length,
    skippedUnresolvedVault,
    skippedOtherVaultCount: skippedUnresolvedVault,
    assistantIdSamples,
    remappedVaultSamples: remappedVaultSamples.slice(0, 8),
    missingIdSamples: missingIds.slice(0, 12),
    failedIdSamples: failedIds.slice(0, 12),
    diskIdSamples: diskSessions.map((s) => s.id).slice(0, 8)
  })

  return {
    flushed,
    pendingFlushed,
    dbCount: dbSessions.length,
    diskCount: diskSessions.length,
    skippedMissingScan: false,
    dbTotalCount: dbSessions.length,
    skippedOtherVaultCount: skippedUnresolvedVault,
    missingIds,
    failedIds,
    activeVaultName
  }
}

export async function runHydrateSessionsFromDiskIfNeeded(
  deps: {
    sessionRepo: SessionRepository
    fileService: SessionFileService
  },
  options?: HydrateSessionsFromDiskOptions
): Promise<HydrateSessionsFromDiskResult> {
  const activeVaultName = options?.activeVaultName?.trim() || undefined
  const diskVaultNames = [
    ...new Set((options?.diskVaultNames ?? []).map((n) => n.trim()).filter(Boolean))
  ]
  if (activeVaultName && !diskVaultNames.includes(activeVaultName)) {
    diskVaultNames.push(activeVaultName)
  }

  if (diskVaultNames.length === 0 && !activeVaultName) {
    return {
      hydrated: false,
      reason: 'no-vault-scope',
      dbCount: 0,
      diskCount: 0,
      missingCount: 0
    }
  }

  const dbSessions = await deps.sessionRepo.findAllSessionsAcrossVaults(-1)
  const diskSessions =
    diskVaultNames.length > 0
      ? await deps.fileService.listSessionsAcrossVaults(diskVaultNames)
      : await deps.fileService.listAllSessions(activeVaultName)
  const dbIds = new Set(dbSessions.map((s) => s.id))
  const dbCount = dbSessions.length
  const diskCount = diskSessions.length

  const knownAliases = options?.knownSessionFileAliases ?? {}
  const nextAliases: Record<string, string> = {}
  const scannedVaults = new Set<string>(diskVaultNames)
  if (activeVaultName) scannedVaults.add(activeVaultName)
  let skippedKnownAlias = 0

  // 每个 id 只取一份（优先活跃 vault）；已知别名且目标会话仍在 DB 时免读盘直接跳过
  const missingById = new Map<string, { id: string; vaultName?: string }>()
  for (const file of diskSessions) {
    const vaultName = 'vaultName' in file ? file.vaultName : undefined
    if (dbIds.has(file.id)) continue
    const aliasKey = sessionFileAliasKey(vaultName, file.id)
    const mappedId = knownAliases[aliasKey]
    if (mappedId && dbIds.has(mappedId)) {
      nextAliases[aliasKey] = mappedId
      skippedKnownAlias++
      continue
    }
    const existing = missingById.get(file.id)
    if (!existing) {
      missingById.set(file.id, { id: file.id, vaultName })
      continue
    }
    if (
      activeVaultName &&
      vaultName === activeVaultName &&
      existing.vaultName !== activeVaultName
    ) {
      missingById.set(file.id, { id: file.id, vaultName })
    }
  }
  const missing = [...missingById.values()]
  const missingCount = missing.length

  const persistUpdatedAliases = async () => {
    if (!options?.onAliasMapUpdated) return
    for (const [key, value] of Object.entries(knownAliases)) {
      if (Object.prototype.hasOwnProperty.call(nextAliases, key)) continue
      const keyVault = extractVaultFromSessionFileAliasKey(key)
      if (keyVault && scannedVaults.size > 0 && !scannedVaults.has(keyVault)) {
        nextAliases[key] = value
      }
    }
    if (areSessionFileAliasMapsEqual(knownAliases, nextAliases)) return
    try {
      await options.onAliasMapUpdated(nextAliases)
    } catch (e) {
      console.warn('[IncrementalSync][SessionHydrate] persist-aliases-failed', {
        error: e instanceof Error ? e.message : String(e)
      })
    }
  }

  console.warn('[IncrementalSync][SessionHydrate] check', {
    force: Boolean(options?.force),
    dbCount,
    diskCount,
    uniqueDiskIds: new Set(diskSessions.map((s) => s.id)).size,
    missingCount,
    skippedKnownAlias,
    diskVaultCount: diskVaultNames.length,
    activeVaultName: activeVaultName ?? null
  })

  if (missingCount === 0) {
    await persistUpdatedAliases()
    return { hydrated: false, reason: 'db-caught-up', dbCount, diskCount, missingCount: 0 }
  }

  const bgRepo =
    typeof deps.sessionRepo.withLockPriority === 'function'
      ? deps.sessionRepo.withLockPriority('low')
      : deps.sessionRepo
  const maxBytes = options?.maxSessionJsonReadBytes
  const canStream =
    typeof deps.fileService.supportsStreamingSessionRead === 'function' &&
    deps.fileService.supportsStreamingSessionRead() &&
    typeof deps.fileService.streamSessionIntoRepo === 'function' &&
    canRepoReceiveStreamingAggregate(bgRepo)
  let upserted = 0
  let skipped = 0
  let skippedAlias = 0
  const aliasSamples: string[] = []
  // 优先补齐当前活跃工作区且按磁盘 mtime 降序导入，避免崩溃中断后丢失最近对话
  const partitions = partitionSessionFilesByActiveVault(missing, activeVaultName)
  for (const partition of partitions) {
    const ordered = await statAndSortSessionFilesNewestFirst(partition, deps.fileService, {
      needSize: maxBytes != null || canStream
    })
    for (const { file: item, size: byteSize } of ordered) {
      try {
        const exceedsWholeReadCap = maxBytes != null && byteSize != null && byteSize > maxBytes
        const shouldStream =
          canStream &&
          byteSize != null &&
          (byteSize >= STREAMING_SESSION_MIN_BYTES || exceedsWholeReadCap)

        if (shouldStream) {
          let wasAlias = false
          const streamRes = await deps.fileService.streamSessionIntoRepo({
            sessionId: item.id,
            vaultName: item.vaultName,
            repo: bgRepo,
            checkShouldSkip: (actualSessionId) => {
              if (!dbIds.has(actualSessionId)) return false
              wasAlias = true
              const aliasKey = sessionFileAliasKey(item.vaultName, item.id)
              if (actualSessionId !== item.id) {
                nextAliases[aliasKey] = actualSessionId
                if (aliasSamples.length < 5) {
                  aliasSamples.push(`${item.id}->${actualSessionId}`)
                }
              }
              return true
            }
          })
          if (streamRes?.status === 'imported' && streamRes.actualSessionId) {
            const actualSessionId = streamRes.actualSessionId
            dbIds.add(actualSessionId)
            if (actualSessionId !== item.id) {
              const aliasKey = sessionFileAliasKey(item.vaultName, item.id)
              nextAliases[aliasKey] = actualSessionId
              if (aliasSamples.length < 5) {
                aliasSamples.push(`${item.id}->${actualSessionId}`)
              }
            }
            upserted++
            options?.onSessionImported?.({
              sessionId: actualSessionId,
              vaultName: item.vaultName,
              importedCount: upserted
            })
            await new Promise<void>((resolve) => setTimeout(resolve, 0))
          } else if (wasAlias) {
            skippedAlias++
          } else {
            skipped++
          }
          continue
        }

        if (exceedsWholeReadCap) {
          console.warn('[IncrementalSync][SessionHydrate] skip-oversized-session', {
            sessionId: item.id,
            vaultName: item.vaultName ?? null,
            byteSize,
            maxBytes
          })
          skipped++
          continue
        }
        let sessionData: any = await deps.fileService.readSession(item.id, item.vaultName)
        if (sessionData) {
          try {
            const rawSessionId = sessionData?.session?.id
            const actualSessionId = typeof rawSessionId === 'string' ? rawSessionId.trim() : ''
            if (!actualSessionId) {
              skipped++
              continue
            }
            const aliasKey = sessionFileAliasKey(item.vaultName, item.id)
            if (dbIds.has(actualSessionId)) {
              // 文件名与内部 session.id 不一致（如同步冲突副本或重复文件），库中已有该会话：
              // 禁止覆盖库中会话，记录别名映射，避免后续冷启动反复读盘并触发 UI 重载。
              skippedAlias++
              if (actualSessionId !== item.id) {
                nextAliases[aliasKey] = actualSessionId
                if (aliasSamples.length < 5) {
                  aliasSamples.push(`${item.id}->${actualSessionId}`)
                }
              }
              continue
            }
            await bgRepo.upsertAggregate(sessionData)
            sessionData = null
            dbIds.add(actualSessionId)
            if (actualSessionId !== item.id) {
              nextAliases[aliasKey] = actualSessionId
              if (aliasSamples.length < 5) {
                aliasSamples.push(`${item.id}->${actualSessionId}`)
              }
            }
            upserted++
            options?.onSessionImported?.({
              sessionId: actualSessionId,
              vaultName: item.vaultName,
              importedCount: upserted
            })
          } finally {
            sessionData = null
          }
          await new Promise<void>((resolve) => setTimeout(resolve, 0))
        } else {
          skipped++
        }
      } catch (e) {
        skipped++
        console.warn('[IncrementalSync][SessionHydrate] upsert-failed', {
          sessionId: item.id,
          vaultName: item.vaultName ?? null,
          error: e instanceof Error ? e.message : String(e)
        })
      }
    }
  }

  await persistUpdatedAliases()
  const afterDb = (await deps.sessionRepo.findAllSessionsAcrossVaults(-1)).length
  console.warn('[IncrementalSync][SessionHydrate] done', {
    dbCountBefore: dbCount,
    diskCount,
    missingCount,
    upserted,
    skipped,
    skippedAlias,
    skippedKnownAlias,
    aliasSamples: aliasSamples.length > 0 ? aliasSamples : undefined,
    dbCountAfter: afterDb
  })
  return {
    hydrated: upserted > 0,
    reason: upserted > 0 ? 'missing-ids' : skippedAlias > 0 ? 'aliases-only' : 'missing-ids',
    dbCount: afterDb,
    diskCount,
    missingCount
  }
}

export async function runImportSessionsFromDisk(
  deps: {
    fileService: SessionFileService
    syncService: SessionSyncService
  },
  refs: ReadonlyArray<{ sessionId: string; vaultName?: string | null }>,
  options?: { maxSessionJsonReadBytes?: number }
): Promise<number> {
  const maxBytes = options?.maxSessionJsonReadBytes
  const seen = new Set<string>()
  let imported = 0

  for (const ref of refs) {
    const normalizedId =
      extractSessionIdFromSessionJsonFileName(`${ref.sessionId}.json`) ?? ref.sessionId.trim()
    if (!normalizedId) continue
    const dedupKey = `${ref.vaultName?.trim() ?? ''}::${normalizedId}`
    if (seen.has(dedupKey)) continue
    seen.add(dedupKey)

    try {
      const canStream =
        typeof deps.fileService.supportsStreamingSessionRead === 'function' &&
        deps.fileService.supportsStreamingSessionRead()
      if (maxBytes != null && !canStream) {
        const byteSize = await deps.fileService.getSessionFileByteSize(normalizedId, ref.vaultName)
        if (byteSize != null && byteSize > maxBytes) {
          console.warn('[SessionManager] importSessionsFromDisk skip oversized session', {
            sessionId: normalizedId,
            vaultName: ref.vaultName ?? null,
            byteSize,
            maxBytes
          })
          continue
        }
      }
      await deps.syncService.syncSessionFile(normalizedId, ref.vaultName)
      imported++
    } catch (e) {
      console.warn('[SessionManager] importSessionsFromDisk failed', {
        sessionId: normalizedId,
        vaultName: ref.vaultName ?? null,
        error: e instanceof Error ? e.message : String(e)
      })
    }
  }
  return imported
}
