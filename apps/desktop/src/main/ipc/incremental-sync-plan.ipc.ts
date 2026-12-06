import { ipcMain } from 'electron'
import * as fs from 'fs'
import * as path from 'path'
import {
  listDiskVaultFolderNames,
  createNodeFileSystem,
  S3NotConfiguredError
} from '@baishou/core-desktop'
import {
  collectManifestVaultScopes,
  evaluateIncrementalSyncPlanDrift,
  isSeamlessAutoSyncAllowedForTarget,
  readVaultRegistryFingerprint,
  collectSyncedAgentAvatarBasenames,
  classifyIncrementalSyncPaths,
  type IncrementalSyncPlanReuseBaseline,
  type IncrementalSyncRunOptions,
  logger
} from '@baishou/shared'
import { alignShadowJournalVaultId, shadowConnectionManager } from '@baishou/database-desktop'
import { pathService, vaultService, notifyVaultRegistryUpdated } from './vault.ipc'
import { resetSharedShadowSync } from '../services/shadow-sync.registry'
import { getOrchestrator, getSyncService } from './incremental-sync-service.factory'
import {
  baishouCloudRealtimeService,
  checkDesktopOfficialCloudRemoteHead,
  readDesktopLocalKnownHeadRevision
} from '../services/baishou-cloud-realtime.service'
import { diaryWatcher } from '../services/diary-watcher.service'
import { summaryWatcher } from '../services/summary-watcher.service'
import {
  collectChangedSyncAttachmentInfo,
  extractChangedJournalDatesForActiveVault,
  incrementalSyncNeedsBootstrap,
  incrementalSyncShouldHydrateDerivedIndex,
  resolveDesktopPendingRemoteHeadAfterSync
} from './incremental-sync-plan.helpers'
import {
  consumePendingPreRegisteredVaults,
  reconcileDesktopVaultsAfterIncrementalSync,
  recordPendingPreRegisteredVaults
} from './incremental-sync-vault-adopt.helper'

export {
  collectChangedSyncAttachmentInfo,
  extractChangedJournalDatesForActiveVault,
  incrementalSyncNeedsBootstrap,
  incrementalSyncShouldHydrateDerivedIndex,
  resolveDesktopPendingRemoteHeadAfterSync
}

/** 同步完成后将磁盘 JSON/设置 水合进 SQLite，并通知渲染进程刷新（对齐移动端 afterSyncComplete） */
export async function afterIncrementalSync(
  result: {
    downloaded: string[]
    deletedLocal: string[]
    uploaded?: string[]
    deletedRemote?: string[]
    conflicted?: string[]
  },
  options?: { force?: boolean; preRegisteredVaults?: readonly string[] }
): Promise<void> {
  const releaseRagSuspend = diaryWatcher.suspendRagSync()
  const releaseSummarySuspend = summaryWatcher.suspendSyncEcho()
  try {
    const purgedAvatars = collectSyncedAgentAvatarBasenames([
      ...result.deletedLocal,
      ...(result.deletedRemote ?? [])
    ])
    if (purgedAvatars.length > 0) {
      await pathService.purgeAgentAvatarBasenames(purgedAvatars)
    }

    const changedLocalPaths = [...result.downloaded, ...result.deletedLocal]
    const identityChanged = changedLocalPaths.some(
      (filePath) => filePath === 'vault_registry.json' || filePath.endsWith('/.baishou/vault.json')
    )
    if (identityChanged) {
      try {
        await vaultService.initRegistry()
        resetSharedShadowSync()
        const activeAfterReload = vaultService.getActiveVault()
        if (activeAfterReload && shadowConnectionManager.isConnected()) {
          await alignShadowJournalVaultId(shadowConnectionManager.getDb(), {
            id: activeAfterReload.id,
            name: activeAfterReload.name
          })
        }
      } catch (e) {
        logger.warn('[IncrementalSync] vault registry reload after sync failed:', e as Error)
      }
    }

    const { autoSwitchedVaultName } = await reconcileDesktopVaultsAfterIncrementalSync({
      downloaded: result.downloaded,
      identityChanged,
      preRegisteredVaults: options?.preRegisteredVaults
    })

    const attachmentChanges = collectChangedSyncAttachmentInfo(changedLocalPaths)
    if (autoSwitchedVaultName) {
      const { invalidatePendingEmbedCountsCache } =
        await import('../services/pending-embed-counts.service')
      invalidatePendingEmbedCountsCache()
      const { BrowserWindow } = await import('electron')
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          if (attachmentChanges.hasAttachmentChanges) {
            win.webContents.send('diary:sync-event', {
              type: 'attachment-changed',
              yearMonths: attachmentChanges.yearMonths
            })
          }
          win.webContents.send('diary:sync-event', { type: 'embed-pending-changed' })
        }
      }
      logger.warn('[IncrementalSync][PostSync] done-auto-switch', {
        targetVaultName: autoSwitchedVaultName,
        downloaded: result.downloaded.length
      })
      return
    }

    const cls = classifyIncrementalSyncPaths(changedLocalPaths)
    const activeVaultName = vaultService.getActiveVault()?.name ?? null
    logger.warn('[IncrementalSync][PostSync] start', {
      downloaded: result.downloaded.length,
      deletedLocal: result.deletedLocal.length,
      uploaded: result.uploaded?.length ?? 0,
      classify: {
        journals: cls.journals,
        sessions: cls.sessions,
        summaries: cls.summaries,
        settings: cls.settings,
        assistants: cls.assistants,
        memory: cls.memory,
        graph: cls.graph,
        sessionRefCount: cls.sessionRefs.length
      }
    })

    try {
      const { getAgentManagers } = await import('./agent-helpers')
      const { sessionManager } = getAgentManagers()
      const syncRoot = await pathService.getRootDirectory()
      const diskVaultNames = await listDiskVaultFolderNames(createNodeFileSystem(), syncRoot)

      if (cls.sessions || cls.sessionRefs.length > 0) {
        const hydrate = await sessionManager.hydrateSessionsFromDiskIfNeeded({
          activeVaultName,
          diskVaultNames
        })
        if (
          cls.sessionRefs.length > 0 &&
          typeof sessionManager.importSessionsFromDisk === 'function'
        ) {
          await sessionManager.importSessionsFromDisk(cls.sessionRefs)
        }
        if (hydrate.hydrated || cls.sessionRefs.length > 0) {
          const { BrowserWindow } = await import('electron')
          BrowserWindow.getAllWindows().forEach((w) => {
            w.webContents.send('session:file-changed')
          })
        }
      }
    } catch (e) {
      logger.warn('[IncrementalSync] session hydrate after sync failed:', e as Error)
    }

    if (!incrementalSyncNeedsBootstrap(result)) {
      logger.warn('[IncrementalSync][PostSync] skip-index', { reason: 'upload-or-noop' })
      return
    }

    const hasJournalPaths =
      cls.journals || result.deletedLocal.some((p) => /Journals|Diary/i.test(p))
    const journalTargets = hasJournalPaths
      ? extractChangedJournalDatesForActiveVault(changedLocalPaths, activeVaultName)
      : { dates: [], needsFullJournalScan: false }
    let targetedJournalsSynced = false

    if (
      hasJournalPaths &&
      !journalTargets.needsFullJournalScan &&
      journalTargets.dates.length > 0
    ) {
      try {
        const { getShadowSync } = await import('./diary.ipc')
        await getShadowSync().syncJournalsBatch(journalTargets.dates, true)
        targetedJournalsSynced = true
      } catch (e) {
        logger.warn(
          '[IncrementalSync] targeted journal sync failed, fallback to full scan:',
          e as Error
        )
        journalTargets.needsFullJournalScan = true
      }
    }

    const needsSessionDeleteScan =
      cls.sessions && result.deletedLocal.some((p) => /\/Sessions\//i.test(p))
    const needsFullJournals = hasJournalPaths && journalTargets.needsFullJournalScan
    const needsLayerIndex =
      needsFullJournals || cls.summaries || cls.settings || cls.assistants || needsSessionDeleteScan

    if (needsLayerIndex) {
      const { globalBootstrapper } = await import('../services/bootstrapper.service')
      await globalBootstrapper.selectiveResyncAfterIncrementalSync({
        journals: needsFullJournals,
        summaries: cls.summaries,
        assistants: cls.assistants,
        settings: cls.settings,
        sessions: needsSessionDeleteScan,
        skipEnsures: true
      })
    } else if (targetedJournalsSynced) {
      const { emitSyncMutation } = await import('../cache/desktop-main-cache-coordinator')
      emitSyncMutation('resync-complete', 'incremental-sync-journals')
      const { BrowserWindow } = await import('electron')
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send('diary:sync-event', { type: 'vault-resync-complete' })
          win.webContents.send('diary:sync-event', { type: 'indexing-complete' })
        }
      }
    }

    // 日记同批下载时 selectiveResync 也会灌一次，但仍要带上 deletedShardPaths，
    // 否则同批 Graph/Memory 删除不会清 SQLite 派生索引。
    if (incrementalSyncShouldHydrateDerivedIndex(cls)) {
      const { runDerivedIndexHydration } = await import('../services/raw-data-source.runtime')
      await runDerivedIndexHydration('incremental-sync-memory-graph', {
        deletedShardPaths: result.deletedLocal
      })
    } else if (!needsLayerIndex && !targetedJournalsSynced) {
      if (attachmentChanges.hasAttachmentChanges) {
        const { BrowserWindow } = await import('electron')
        for (const win of BrowserWindow.getAllWindows()) {
          if (!win.isDestroyed()) {
            win.webContents.send('diary:sync-event', {
              type: 'attachment-changed',
              yearMonths: attachmentChanges.yearMonths
            })
          }
        }
      }
      logger.warn('[IncrementalSync][PostSync] done-lite', { reason: 'sessions-hydrated-only' })
      return
    }

    const { invalidatePendingEmbedCountsCache } =
      await import('../services/pending-embed-counts.service')
    invalidatePendingEmbedCountsCache()
    const { BrowserWindow } = await import('electron')
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        if (attachmentChanges.hasAttachmentChanges) {
          win.webContents.send('diary:sync-event', {
            type: 'attachment-changed',
            yearMonths: attachmentChanges.yearMonths
          })
        }
        win.webContents.send('diary:sync-event', { type: 'embed-pending-changed' })
      }
    }
    logger.warn('[IncrementalSync][PostSync] done')
  } finally {
    releaseSummarySuspend()
    releaseRagSuspend()
  }
}

/** 远端 tombstone / removed 中的伙伴头像：清掉本地复活副本后再扫描，避免反复「删本地」 */
export async function reconcileAgentAvatarsBeforeScan(
  remoteRemovedPaths: Iterable<string>
): Promise<void> {
  const basenames = collectSyncedAgentAvatarBasenames(remoteRemovedPaths)
  if (basenames.length > 0) {
    await pathService.purgeAgentAvatarBasenames(basenames)
  }
  await pathService.mirrorGlobalAgentAvatarsIntoVaults({ excludeBasenames: basenames })
}

async function resolveSyncPlanContext() {
  const syncRoot = await pathService.getRootDirectory()
  const registeredVaults = vaultService.getAllVaults().map((vault) => vault.name)
  const diskVaultNames = await listDiskVaultFolderNames(createNodeFileSystem(), syncRoot)
  const activeVault = vaultService.getActiveVault()
  return { registeredVaults, diskVaultNames, activeVaultName: activeVault?.name ?? null }
}

/** 仅在用户确认执行同步后调用：补登记磁盘/远端工作区 */
export async function ensureVaultsForIncrementalSync(
  runOptions?: IncrementalSyncRunOptions
): Promise<string[]> {
  const autoRegistered = [...(await vaultService.syncRegistryWithDisk())]
  const unknown = (runOptions?.unknownVaultPaths ?? []).filter(
    (name) => name !== '__root__' && name !== '__unknown__'
  )
  if (unknown.length > 0) {
    autoRegistered.push(...(await vaultService.ensureVaultsRegistered(unknown)))
  }
  const unique = [...new Set(autoRegistered)]
  if (unique.length > 0) notifyVaultRegistryUpdated()
  return unique
}

export async function flushPendingAgentSessionsBeforeSync(
  mode: 'full' | 'pending-only' = 'full'
): Promise<number> {
  try {
    const { getAgentManagers } = await import('./agent-helpers')
    const { sessionManager } = getAgentManagers()
    const activeVaultName = vaultService.getActiveVault()?.name ?? null
    const syncRoot = await pathService.getRootDirectory()
    const diskVaultNames = await listDiskVaultFolderNames(createNodeFileSystem(), syncRoot)
    const result = await sessionManager.ensureSessionsFlushedToDisk({
      activeVaultName,
      diskVaultNames,
      mode
    })
    logger.warn('[IncrementalSync][SessionFlush] desktop-prepare-done', {
      activeVaultName: result.activeVaultName,
      flushed: result.flushed,
      pendingFlushed: result.pendingFlushed,
      dbCount: result.dbCount,
      diskCount: result.diskCount,
      missingCount: result.missingIds.length,
      failedCount: result.failedIds.length
    })
    const pendingCount =
      typeof result.pendingFlushed === 'number'
        ? result.pendingFlushed
        : result.pendingFlushed
          ? 1
          : 0
    return (result.flushed ?? 0) + pendingCount
  } catch (e) {
    logger.warn('[IncrementalSync] session flushPending before sync failed:', e as Error)
    return 0
  }
}

export function registerIncrementalSyncPlanIPC(): void {
  ipcMain.handle('incrementalSync:planSync', async (_, runOptions) => {
    await flushPendingAgentSessionsBeforeSync('pending-only')
    const service = await getSyncService()
    const config = await service.getConfig()
    if (!config.enabled) throw new S3NotConfiguredError()

    service.clearPlanManifestCache()
    await vaultService.syncRegistryWithDisk()
    const remoteManifest = await service.getRemoteManifest()
    await reconcileAgentAvatarsBeforeScan(Object.keys(remoteManifest.removed ?? {}))
    let context = await resolveSyncPlanContext()

    const localManifest = await service.buildLocalManifest()
    service.setPlanManifestCache(localManifest, remoteManifest)
    const manifestScopes = collectManifestVaultScopes(localManifest, remoteManifest)
    const pruned = await vaultService.pruneOrphanRegistryVaults(
      manifestScopes,
      context.diskVaultNames
    )
    if (pruned.length > 0) {
      notifyVaultRegistryUpdated()
      const refreshedLocal = await service.buildLocalManifest()
      service.setPlanManifestCache(refreshedLocal, remoteManifest)
      context = await resolveSyncPlanContext()
    }

    try {
      let preview = await service.planSync(context, runOptions as never)
      const unknown = preview.boundaryIssues.unknownVaultPaths.filter(
        (name) => name !== '__root__' && name !== '__unknown__'
      )
      if (unknown.length > 0) {
        const addedInPlan = await vaultService.ensureVaultsRegistered(unknown)
        if (addedInPlan.length > 0) {
          recordPendingPreRegisteredVaults(addedInPlan)
        }
        notifyVaultRegistryUpdated()
        context = await resolveSyncPlanContext()
        service.clearPlanManifestCache()
        preview = await service.planSync(context, runOptions as never)
      }
      if (pruned.length > 0) {
        preview = { ...preview, prunedRegistryVaults: pruned }
      }
      if (isSeamlessAutoSyncAllowedForTarget(config.target) && preview.changeCount === 0) {
        const pendingRemoteHeadRevision = baishouCloudRealtimeService.getPendingRemoteHeadRevision(
          remoteManifest.headRevision
        )
        if (pendingRemoteHeadRevision !== null) {
          preview = { ...preview, pendingRemoteHeadRevision }
        }
      }
      return preview
    } catch (err) {
      service.clearPreparedManifestCache()
      throw err
    }
  })

  ipcMain.handle('incrementalSync:readVaultRegistryFingerprint', async () => {
    const root = await pathService.getRootDirectory()
    const nodeFs = createNodeFileSystem()
    const registryPath = path.join(root, 'vault_registry.json')
    return readVaultRegistryFingerprint(
      {
        exists: (p) => nodeFs.exists(p),
        stat: async (p) => {
          const stat = await fs.promises.stat(p)
          return { mtimeMs: stat.mtimeMs }
        },
        readFile: (p) => fs.promises.readFile(p, 'utf8')
      },
      registryPath
    )
  })

  ipcMain.handle(
    'incrementalSync:evaluatePlanDrift',
    async (_, baseline: IncrementalSyncPlanReuseBaseline) => {
      const service = await getSyncService()
      const local = await service.buildLocalManifest()
      const remote = await service.getRemoteManifest()
      service.setPlanManifestCache(local, remote)
      return evaluateIncrementalSyncPlanDrift(baseline, local, remote)
    }
  )

  ipcMain.handle(
    'incrementalSync:orchestratedSync',
    async (event, runOptions?: IncrementalSyncRunOptions) => {
      const { createThrottledSyncProgressPublisher } = await import('./incremental-sync.ipc')
      const progressPublisher = createThrottledSyncProgressPublisher((progress) => {
        if (!event.sender.isDestroyed()) {
          event.sender.send('incrementalSync:progress', progress)
        }
      })
      progressPublisher.publish({
        phase: 'comparing',
        current: 0,
        total: 1,
        statusText: 'data_sync.progress_registering_vaults'
      })
      const flushedCount = await flushPendingAgentSessionsBeforeSync('pending-only')
      const autoRegisteredVaults = await ensureVaultsForIncrementalSync(runOptions)
      if (autoRegisteredVaults.length > 0) {
        recordPendingPreRegisteredVaults(autoRegisteredVaults)
      }
      if (flushedCount > 0 || autoRegisteredVaults.length > 0) {
        ;(await getSyncService()).clearPreparedManifestCache()
      }

      const releaseRagSuspend = diaryWatcher.suspendRagSync()
      const releaseSummarySuspend = summaryWatcher.suspendSyncEcho()
      let result: Awaited<ReturnType<Awaited<ReturnType<typeof getOrchestrator>>['sync']>>
      try {
        try {
          result = await (
            await getOrchestrator()
          ).sync((progress) => {
            progressPublisher.publish(progress)
          }, runOptions)
          progressPublisher.flush()
        } catch (err) {
          progressPublisher.cancel()
          const partialResult = (
            err as { partialResult?: Parameters<typeof afterIncrementalSync>[0] }
          )?.partialResult
          if (partialResult) {
            await afterIncrementalSync(partialResult, {
              preRegisteredVaults: consumePendingPreRegisteredVaults()
            }).catch(() => {})
          }
          throw err
        }
        await afterIncrementalSync(result, {
          preRegisteredVaults: consumePendingPreRegisteredVaults()
        })
      } finally {
        releaseSummarySuspend()
        releaseRagSuspend()
      }

      let pendingRemoteHeadRevision: number | null = null
      try {
        const syncConfig = await (await getSyncService()).getConfig()
        const localHeadAfterSync = await readDesktopLocalKnownHeadRevision()
        pendingRemoteHeadRevision = await resolveDesktopPendingRemoteHeadAfterSync({
          target: syncConfig?.target,
          downloaded: result.downloaded,
          localHeadAfterSync,
          getObservedPendingHead: (localHead) =>
            baishouCloudRealtimeService.getPendingRemoteHeadRevision(localHead),
          getRealtimeStatus: () => baishouCloudRealtimeService.getConnectionStatus(),
          checkRemoteHead: checkDesktopOfficialCloudRemoteHead
        })
      } catch {
        // 尾检异常不影响已完成的同步结果
      }
      return {
        ...result,
        autoRegisteredVaults,
        ...(pendingRemoteHeadRevision !== null ? { pendingRemoteHeadRevision } : {})
      }
    }
  )
}
