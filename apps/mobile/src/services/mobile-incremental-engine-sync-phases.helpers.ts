import type { IncrementalSyncRunOptions, S3SyncConfig, SyncManifest } from '@baishou/shared'
import {
  applySyncDecisionRemovedSideEffects,
  assertBidirectionalSyncDivergenceAllowed,
  countUnverifiedAncestorEntries,
  finalizeIncrementalSyncManifest,
  getIncrementalSyncStorageId,
  getLegacyUserlessBaiShouCloudStorageId,
  prepareVaultRenamePassForSync,
  projectSyncManifestToBaiShouCloudKeyedHashes,
  reconcileAncestorWithRemoteTruth,
  resolvePostConflictSnapshotHeadRevision,
  resolveSyncMergeDecisions,
  SYNC_STORAGE_ID_FILENAME,
  threeWayMerge
} from '@baishou/shared'
import { MobileIncrementalCloudClient } from './mobile-incremental-cloud.client'
import { tryResolveBaiShouCloudMobileDekHex } from './mobile-incremental-cloud-baishou.ops'
import { mobileBaiShouCloudSessionStore } from './mobile-baishou-cloud-session.store'
import { joinIncrementalPath } from './mobile-incremental-engine-path.util'
import { partitionSyncDecisionsByDependencyPhase } from './mobile-incremental-sync-order.util'
import { clearIncrementalSyncSession } from './mobile-incremental-sync-session.util'
import { resolveMobileEffectiveSyncAllowedVaultDirs } from './mobile-incremental-engine-structured-json.helpers'
import type {
  MobileIncrementalExecutionContext,
  MobileIncrementalProgress,
  MobileIncrementalSyncOutcome
} from './mobile-incremental-engine.types'
import type { MobileIncrementalEngineWorker } from './mobile-incremental-engine.worker'

export type MobileThreeWayProgressCallback = (progress: MobileIncrementalProgress) => void
export type MobileThreeWayDecision = ReturnType<typeof resolveSyncMergeDecisions>[number]

export function resolveDecisionProgressAction(
  d: MobileThreeWayDecision
): MobileIncrementalProgress['action'] {
  if (d.type === 'upload' || (d.type === 'conflict-resolved' && d.direction === 'upload')) {
    return 'upload'
  }
  if (d.type === 'download' || (d.type === 'conflict-resolved' && d.direction === 'download')) {
    return 'download'
  }
  if (d.type === 'delete-remote' || d.type === 'delete-local') return 'delete'
  if (d.type === 'skip') return 'skip'
  return undefined
}

export async function commitMobileDecisionToWorkingManifests(params: {
  worker: MobileIncrementalEngineWorker
  syncRoot: string
  decision: MobileThreeWayDecision
  resolvedRev: number | undefined
  mergedOnDisk: boolean
  activeCloudDek: string | null
  workingLocalManifest: SyncManifest
  workingAncestorSnapshot: SyncManifest
}): Promise<{
  workingLocalManifest: SyncManifest
  workingAncestorSnapshot: SyncManifest
}> {
  const { worker, syncRoot, decision, resolvedRev, mergedOnDisk, activeCloudDek } = params
  let { workingLocalManifest, workingAncestorSnapshot } = params
  const applyOpts = mergedOnDisk ? { rehashDiskFile: true } : undefined
  const prevLocalEntry = workingLocalManifest.files[decision.filePath]
  workingLocalManifest = await worker.applyDecisionToManifest(
    workingLocalManifest,
    decision,
    syncRoot,
    resolvedRev,
    applyOpts
  )
  if (activeCloudDek) {
    workingLocalManifest = projectSyncManifestToBaiShouCloudKeyedHashes(
      workingLocalManifest,
      activeCloudDek
    )
  }
  const nextLocalEntry = workingLocalManifest.files[decision.filePath]
  if (nextLocalEntry && nextLocalEntry !== prevLocalEntry) {
    workingAncestorSnapshot = applySyncDecisionRemovedSideEffects(
      {
        ...workingAncestorSnapshot,
        updatedAt: workingLocalManifest.updatedAt,
        files: {
          ...workingAncestorSnapshot.files,
          [decision.filePath]: { ...nextLocalEntry }
        }
      },
      decision,
      worker.host.deviceId
    )
  } else {
    workingAncestorSnapshot = await worker.applyDecisionToManifest(
      workingAncestorSnapshot,
      decision,
      syncRoot,
      resolvedRev,
      applyOpts
    )
  }
  if (activeCloudDek) {
    workingAncestorSnapshot = projectSyncManifestToBaiShouCloudKeyedHashes(
      workingAncestorSnapshot,
      activeCloudDek
    )
  }
  return { workingLocalManifest, workingAncestorSnapshot }
}

export function planMobileThreeWaySyncDecisions(params: {
  localManifest: SyncManifest
  remoteManifest: SyncManifest
  ancestorSnapshot: SyncManifest
  previousLocalManifest: SyncManifest
  allowedVaultDirNames: Set<string> | null | undefined
  protectedDeleteRemotePaths: Set<string>
  runOptions?: IncrementalSyncRunOptions
}) {
  const {
    localManifest,
    remoteManifest,
    ancestorSnapshot,
    previousLocalManifest,
    allowedVaultDirNames,
    protectedDeleteRemotePaths,
    runOptions
  } = params
  const rawDecisions = resolveSyncMergeDecisions(
    threeWayMerge(localManifest, remoteManifest, ancestorSnapshot, {
      allowedVaultDirNames: allowedVaultDirNames ?? undefined
    }),
    localManifest,
    remoteManifest,
    ancestorSnapshot,
    previousLocalManifest,
    {
      deletePropagationChoice: runOptions?.deletePropagationChoice,
      ignoreDeleteRemotePaths: protectedDeleteRemotePaths
    }
  )
  const decisions = runOptions?.downloadOnly
    ? rawDecisions.map((d) =>
        d.type === 'upload' ||
        d.type === 'delete-remote' ||
        (d.type === 'conflict-resolved' && d.direction === 'upload')
          ? ({ ...d, type: 'skip' } as const)
          : d
      )
    : rawDecisions

  const { assetDecisions, primaryDecisions } = partitionSyncDecisionsByDependencyPhase(decisions)
  const sortedDecisions = [...assetDecisions, ...primaryDecisions]
  const totalDecisions = sortedDecisions.length
  const actionableTotal = sortedDecisions.reduce(
    (acc, item) => acc + (item.type === 'skip' ? 0 : 1),
    0
  )
  return {
    assetDecisions,
    primaryDecisions,
    sortedDecisions,
    totalDecisions,
    actionableTotal
  }
}

export async function prepareMobileThreeWaySyncBaseline(params: {
  worker: MobileIncrementalEngineWorker
  config: S3SyncConfig
  onProgress?: MobileThreeWayProgressCallback
  runOptions?: IncrementalSyncRunOptions
  execution?: MobileIncrementalExecutionContext
}) {
  const { worker, config, onProgress, runOptions, execution } = params
  const syncRoot = await worker.syncRoot()
  worker.host.invalidateExternalSyncMounts()
  const reusedLocalManifest = worker.host.takePendingSyncLocalManifest()
  const reusedRemoteManifest = worker.host.takePendingSyncRemoteManifest()
  const metaDir = await worker.syncMetaDir()
  const activeCloudDek =
    config.target === 'baishou-cloud'
      ? await mobileBaiShouCloudSessionStore
          .ensureLoaded()
          .then(() => tryResolveBaiShouCloudMobileDekHex(config))
      : null

  if (config.target === 'baishou-cloud' && (config.cloudUserId ?? '').trim()) {
    const legacyStorageId = getLegacyUserlessBaiShouCloudStorageId(config)
    const storageIdPath = joinIncrementalPath(metaDir, SYNC_STORAGE_ID_FILENAME)
    if (legacyStorageId && (await worker.host.fileSystem.exists(storageIdPath))) {
      try {
        const savedId = (await worker.host.fileSystem.readFile(storageIdPath)).trim()
        if (savedId === legacyStorageId) {
          await worker.host.fileSystem.writeFile(storageIdPath, getIncrementalSyncStorageId(config))
        }
      } catch {
        // ignore migration read/write error
      }
    }
  }

  const client = new MobileIncrementalCloudClient(config, worker.host.fileSystem)
  client.setVaultPath(syncRoot)
  client.setAbortSignal(execution?.signal)

  onProgress?.({ phase: 'scanning', current: 0, total: 0 })
  const rawLocalManifest =
    reusedLocalManifest ??
    (await worker.buildLocalManifest((current, total, fileName) => {
      onProgress?.({ phase: 'scanning', current, total, fileName })
    }))
  const localManifest = activeCloudDek
    ? projectSyncManifestToBaiShouCloudKeyedHashes(rawLocalManifest, activeCloudDek)
    : rawLocalManifest

  onProgress?.({ phase: 'comparing', current: 0, total: 1 })
  let remoteManifest =
    reusedRemoteManifest ??
    (await worker.getRemoteManifest(client, (current, total, fileName) => {
      onProgress?.({ phase: 'comparing', current, total, fileName })
    }))
  if (activeCloudDek) {
    remoteManifest = projectSyncManifestToBaiShouCloudKeyedHashes(remoteManifest, activeCloudDek)
  }
  if (reusedRemoteManifest && config.target === 'baishou-cloud') {
    client.seedRemoteStateFromManifest?.(remoteManifest)
  }
  onProgress?.({ phase: 'comparing', current: 1, total: 1 })
  const storageHistory = await worker.getSyncStorageHistoryState(config)
  assertBidirectionalSyncDivergenceAllowed(localManifest, remoteManifest, config, {
    storageHistory,
    highDivergenceConfirmed: runOptions?.highDivergenceConfirmed
  })
  const rawAncestorSnapshot = await worker.loadRemoteSnapshot(config)
  let ancestorSnapshot = activeCloudDek
    ? projectSyncManifestToBaiShouCloudKeyedHashes(rawAncestorSnapshot, activeCloudDek)
    : rawAncestorSnapshot
  const unverifiedAncestor = countUnverifiedAncestorEntries(ancestorSnapshot, remoteManifest)
  if (unverifiedAncestor > 0) {
    console.warn(
      `[IncrementalSync] stripping ${unverifiedAncestor} unverified ancestor entr(y/ies) not present on remote`
    )
    ancestorSnapshot = reconcileAncestorWithRemoteTruth(ancestorSnapshot, remoteManifest)
  }
  const rawPreviousLocal = await worker.readLocalManifestFile().catch(() => worker.emptyManifest())
  const previousLocalManifest = activeCloudDek
    ? projectSyncManifestToBaiShouCloudKeyedHashes(rawPreviousLocal, activeCloudDek)
    : rawPreviousLocal

  const localVaults = await worker.loadLocalVaultIdToNameMap()
  const lastRemoteVaults = (await worker.loadLastRemoteVaultsSnapshot(config)).vaults
  const renamePass = await prepareVaultRenamePassForSync({
    localVaults,
    lastRemoteVaults,
    remoteManifest,
    ancestorSnapshot,
    cloudClient: client,
    preferDirectoryMove: config.target === 'webdav'
  })
  remoteManifest = renamePass.remoteManifest
  ancestorSnapshot = renamePass.ancestorSnapshot

  const allowedVaultDirNames = await resolveMobileEffectiveSyncAllowedVaultDirs(
    worker,
    client,
    syncRoot,
    localManifest,
    remoteManifest,
    lastRemoteVaults
  )

  return {
    syncRoot,
    metaDir,
    activeCloudDek,
    client,
    localManifest,
    remoteManifest,
    ancestorSnapshot,
    previousLocalManifest,
    localVaults,
    lastRemoteVaults,
    protectedDeleteRemotePaths: renamePass.protectedDeleteRemotePaths,
    allowedVaultDirNames
  }
}

export async function finalizeMobileThreeWaySyncOutcome(params: {
  worker: MobileIncrementalEngineWorker
  client: MobileIncrementalCloudClient
  config: S3SyncConfig
  metaDir: string
  activeCloudDek: string | null
  workingLocalManifest: SyncManifest
  remoteManifest: SyncManifest
  ancestorSnapshot: SyncManifest
  sortedDecisions: readonly MobileThreeWayDecision[]
  revisionConflictPaths: ReadonlySet<string>
  unexecutedDecisionPaths: ReadonlySet<string>
  runOptions?: IncrementalSyncRunOptions
  checkpoint: ReturnType<MobileIncrementalEngineWorker['createCheckpointRuntime']>
  localVaults: Record<string, string>
  uploaded: number
  downloaded: number
  skipped: number
  deletedRemote: number
  deletedLocal: number
  conflicted: readonly string[]
  uploadedPaths: string[]
  downloadedPaths: string[]
  deletedLocalPaths: string[]
  deletedRemotePaths: string[]
  onProgress?: MobileThreeWayProgressCallback
}): Promise<MobileIncrementalSyncOutcome> {
  const {
    worker,
    client,
    config,
    metaDir,
    activeCloudDek,
    workingLocalManifest,
    remoteManifest,
    ancestorSnapshot,
    sortedDecisions,
    revisionConflictPaths,
    unexecutedDecisionPaths,
    runOptions,
    checkpoint,
    localVaults,
    uploaded,
    downloaded,
    skipped,
    deletedRemote,
    deletedLocal,
    conflicted,
    uploadedPaths,
    downloadedPaths,
    deletedLocalPaths,
    deletedRemotePaths,
    onProgress
  } = params

  client.setTransferProgressCallback(undefined)
  client.setTransferActivityCallback(undefined)
  worker.host.pendingSyncLocalManifest = workingLocalManifest
  let scanned: SyncManifest
  try {
    scanned = await worker.buildLocalManifest()
    if (activeCloudDek) {
      scanned = projectSyncManifestToBaiShouCloudKeyedHashes(scanned, activeCloudDek)
    }
  } finally {
    worker.host.pendingSyncLocalManifest = null
  }
  const excludedDecisionPaths = new Set<string>([
    ...revisionConflictPaths,
    ...unexecutedDecisionPaths
  ])
  const effectiveDecisions =
    excludedDecisionPaths.size > 0
      ? sortedDecisions.filter((d) => !excludedDecisionPaths.has(d.filePath))
      : [...sortedDecisions]
  const finalManifest = finalizeIncrementalSyncManifest({
    scanned,
    baselineRemote: remoteManifest,
    decisions: effectiveDecisions,
    deviceId: worker.host.deviceId
  })
  const syncedState = client.getLatestSyncedState()
  if (syncedState.headRevision !== undefined && revisionConflictPaths.size === 0) {
    finalManifest.headRevision = syncedState.headRevision
  }
  for (const [filePath, rev] of Object.entries(syncedState.fileRevisions)) {
    const existing = finalManifest.files[filePath]
    if (existing && !revisionConflictPaths.has(filePath)) {
      existing.revision = rev
    }
  }

  let remoteSnapshotManifest: SyncManifest = finalManifest
  if (revisionConflictPaths.size > 0) {
    const snapshotFiles = { ...finalManifest.files }
    let allConflictsKnownInRemote = true
    for (const conflictPath of revisionConflictPaths) {
      if (!remoteManifest.files[conflictPath]) {
        allConflictsKnownInRemote = false
      }
      const prevAncestorEntry = ancestorSnapshot.files[conflictPath]
      if (prevAncestorEntry) {
        snapshotFiles[conflictPath] = { ...prevAncestorEntry }
      } else {
        delete snapshotFiles[conflictPath]
      }
    }
    const rollbackHead = resolvePostConflictSnapshotHeadRevision({
      ancestorHeadRevision: ancestorSnapshot.headRevision,
      baselineRemoteHeadRevision: remoteManifest.headRevision,
      allConflictsKnownInRemote
    })
    const { headRevision: _omittedHead, ...restFinal } = finalManifest
    remoteSnapshotManifest = {
      ...restFinal,
      ...(rollbackHead !== undefined ? { headRevision: rollbackHead } : {}),
      files: snapshotFiles
    }
  }

  if (runOptions?.downloadOnly) {
    await worker.saveLocalManifest(finalManifest)
    await worker.saveRemoteSnapshot(remoteSnapshotManifest, config)
  } else {
    await checkpoint.finalize(finalManifest, undefined, remoteSnapshotManifest)
  }
  await clearIncrementalSyncSession(worker.host.fileSystem, metaDir)
  const postSyncVaults = await worker.loadLocalVaultIdToNameMap()
  await worker.saveLastRemoteVaultsSnapshot(
    config,
    Object.keys(postSyncVaults).length > 0 ? postSyncVaults : localVaults
  )
  worker.host.setLastConflicts([...conflicted])
  onProgress?.({ phase: 'finalizing', current: 1, total: 1 })

  return {
    uploaded,
    downloaded,
    conflicts: conflicted.length,
    skipped,
    deletedRemote,
    deletedLocal,
    failed: 0,
    failedPaths: [],
    uploadedPaths,
    downloadedPaths,
    deletedLocalPaths,
    deletedRemotePaths,
    conflictedPaths: [...conflicted],
    ...(revisionConflictPaths.size > 0
      ? { revisionConflicts: Array.from(revisionConflictPaths) }
      : {})
  }
}
