import type { SyncManifest, S3SyncConfig, IncrementalSyncRunOptions } from '@baishou/shared'
import {
  applySyncDecisionRemovedSideEffects,
  getSyncManifestRemovedMap,
  isIncrementalSyncLocalFileMissingError,
  isIncrementalSyncRemoteFileNotFoundError,
  isPlaintextMd5Hex,
  isStructuredJsonMergeSyncPath,
  isSyncRevisionConflictError,
  limitExecute,
  logger,
  normalizeSyncManifest,
  projectSyncManifestToBaiShouCloudKeyedHashes
} from '@baishou/shared'
import { applyJsonlConflictResolved, isMonthlyJsonlRawPath } from '@baishou/core-mobile'
import { throwIfIncrementalSyncAborted } from './mobile-incremental-sync-abort.util'
import { normalizeSyncFilePath } from './android-external-fs'
import { clearIncrementalSyncSession } from './mobile-incremental-sync-session.util'
import { resolveSyncFileConcurrencyFromDecisions } from './mobile-incremental-sync-progress.util'
import type {
  MobileIncrementalExecutionContext,
  MobileIncrementalProgress,
  MobileIncrementalSyncOutcome
} from './mobile-incremental-engine.types'
import { SYNC_ACTIVITY_STATUS } from './mobile-incremental-engine-transfer.helpers'
import {
  markMobileMonthlyJsonlPending,
  mergeMobileJsonlConflict
} from './mobile-incremental-engine-jsonl.helpers'
import {
  mapDecisionProgress,
  mergeMobileStructuredJsonConflict
} from './mobile-incremental-engine-structured-json.helpers'
import {
  finalizeMobileThreeWaySyncOutcome,
  planMobileThreeWaySyncDecisions,
  prepareMobileThreeWaySyncBaseline,
  resolveDecisionProgressAction
} from './mobile-incremental-engine-sync-phases.helpers'
import type { MobileIncrementalEngineWorker } from './mobile-incremental-engine.worker'

type IncrementalProgressCallback = (progress: MobileIncrementalProgress) => void

export async function runSyncThreeWay(
  worker: MobileIncrementalEngineWorker,
  config: S3SyncConfig,
  onProgress?: IncrementalProgressCallback,
  runOptions?: IncrementalSyncRunOptions,
  execution?: MobileIncrementalExecutionContext
): Promise<MobileIncrementalSyncOutcome> {
  const {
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
    protectedDeleteRemotePaths,
    allowedVaultDirNames
  } = await prepareMobileThreeWaySyncBaseline({
    worker,
    config,
    onProgress,
    runOptions,
    execution
  })

  const { assetDecisions, primaryDecisions, sortedDecisions, totalDecisions, actionableTotal } =
    planMobileThreeWaySyncDecisions({
      localManifest,
      remoteManifest,
      ancestorSnapshot,
      previousLocalManifest,
      allowedVaultDirNames,
      protectedDeleteRemotePaths,
      runOptions
    })
  const sessionStartedAt = Date.now()
  if (actionableTotal > 0) {
    await worker.touchSyncSession(
      metaDir,
      'sync',
      actionableTotal,
      0,
      undefined,
      sessionStartedAt,
      'changes'
    )
  } else {
    await clearIncrementalSyncSession(worker.host.fileSystem, metaDir)
  }

  let uploaded = 0
  let downloaded = 0
  let skipped = 0
  let deletedRemote = 0
  let deletedLocal = 0
  const conflicted: string[] = []
  const revisionConflictPaths = new Set<string>()
  const unexecutedDecisionPaths = new Set<string>()
  const uploadedPaths: string[] = []

  const downloadedPaths: string[] = []
  const deletedLocalPaths: string[] = []
  const deletedRemotePaths: string[] = []
  // 中途本地缓存与共同祖先严格分别从 localManifest / ancestorSnapshot 起步，
  // 仅当具体文件传输/删除真正落盘成功后才推进该路径，杜绝中途中断时未下载的远端条目污染共同祖先或提前拉高 headRevision
  const { headRevision: _localHeadOmitted, ...localManifestRest } = localManifest
  let workingLocalManifest: SyncManifest = normalizeSyncManifest({
    ...localManifestRest,
    files: { ...localManifest.files },
    removed: { ...getSyncManifestRemovedMap(localManifest) }
  })
  let workingAncestorSnapshot: SyncManifest = normalizeSyncManifest({
    ...ancestorSnapshot,
    files: { ...ancestorSnapshot.files },
    removed: { ...getSyncManifestRemovedMap(ancestorSnapshot) }
  })

  const recordRevisionConflict = async (d: (typeof sortedDecisions)[number], err: unknown) => {
    logger.warn('[IncrementalSync] Skipping file due to 409 SYNC_REVISION_CONFLICT', {
      filePath: d.filePath,
      error: err instanceof Error ? err.message : String(err)
    })
    if (d.localEntry) {
      await worker.backupLocalFile(syncRoot, d.filePath).catch(() => {})
    }
    revisionConflictPaths.add(d.filePath)
    // 清除本次运行态工作快照上的 headRevision，防止中途崩溃恢复时命中 fast-path 跳过冲突文件的远端真值拉取
    delete workingAncestorSnapshot.headRevision
    if (!conflicted.includes(d.filePath)) {
      conflicted.push(d.filePath)
    }
  }

  const fileConcurrency = resolveSyncFileConcurrencyFromDecisions(
    sortedDecisions,
    config.fileConcurrency
  )
  const progressState = { completed: 0, actionableCompleted: 0 }
  const signal = execution?.signal
  const inFlight = new Map<
    string,
    { relPath: string; action: MobileIncrementalProgress['action'] }
  >()
  const getFileBytes = worker.bindTransferProgress(
    client,
    onProgress,
    () => progressState.completed,
    totalDecisions,
    inFlight
  )
  const checkpoint = worker.createCheckpointRuntime(metaDir, client, config)
  const manifestCommitQueue = worker.host.manifestCommitQueue

  const executeDecision = async (d: (typeof sortedDecisions)[number]) => {
    throwIfIncrementalSyncAborted(signal)

    const fullPath = await worker.resolveSyncFullPath(syncRoot, d.filePath)
    const action = resolveDecisionProgressAction(d)
    if (action === 'upload' || action === 'download') {
      worker.trackInFlightTransfer(inFlight, fullPath, d.filePath, action)
      worker.emitFileTransferStart(
        onProgress,
        progressState.completed,
        totalDecisions,
        d.filePath,
        action,
        d.size
      )
    }

    let mutated = false
    let mergedOnDisk = false
    try {
      switch (d.type) {
        case 'upload':
          try {
            if (!(await worker.host.fileSystem.exists(fullPath))) {
              logger.warn('[IncrementalSync] Local file vanished before upload, skipping', {
                filePath: d.filePath
              })
              unexecutedDecisionPaths.add(d.filePath)
              skipped++
              break
            }
            await client.uploadFile(fullPath, d.filePath, {
              clientContentHash: d.localEntry?.hash,
              clientMtimeMs: d.localEntry?.lastModified,
              expectedRevision: d.remoteEntry === null ? 0 : d.remoteEntry?.revision
            })
            uploaded++
            uploadedPaths.push(d.filePath)
            mutated = true
          } catch (err) {
            if (isIncrementalSyncLocalFileMissingError(err)) {
              logger.warn('[IncrementalSync] Local file vanished during upload, skipping', {
                filePath: d.filePath
              })
              unexecutedDecisionPaths.add(d.filePath)
              skipped++
              break
            }
            if (!isSyncRevisionConflictError(err)) throw err
            await recordRevisionConflict(d, err)
          }
          break
        case 'download':
          if (await worker.host.fileSystem.exists(fullPath)) {
            await worker.backupLocalFile(syncRoot, d.filePath, 'cloud-sync').catch(() => {})
          }
          if (await worker.downloadSyncFile(client, d.filePath, fullPath, d.size)) {
            if (isMonthlyJsonlRawPath(d.filePath)) {
              const shardMd5 = isPlaintextMd5Hex(d.remoteEntry?.hash)
                ? d.remoteEntry?.hash
                : undefined
              await markMobileMonthlyJsonlPending(worker, d.filePath, fullPath, shardMd5)
            }
            downloaded++
            downloadedPaths.push(d.filePath)
            mutated = true
          } else if (d.localEntry) {
            unexecutedDecisionPaths.add(d.filePath)
            skipped++
          }
          break
        case 'delete-remote':
          try {
            await client.deleteFile(d.filePath, d.remoteEntry?.revision)
            deletedRemote++
            deletedRemotePaths.push(d.filePath)
            mutated = true
          } catch (err) {
            if (isIncrementalSyncRemoteFileNotFoundError(err)) {
              logger.warn(
                '[IncrementalSync] Remote file already absent during delete (NotFound), converging',
                { filePath: d.filePath }
              )
              deletedRemote++
              deletedRemotePaths.push(d.filePath)
              mutated = true
              break
            }
            if (!isSyncRevisionConflictError(err)) throw err
            await recordRevisionConflict(d, err)
          }
          break
        case 'delete-local':
          await worker.backupLocalFile(syncRoot, d.filePath, 'before-delete').catch(() => {})
          await worker.host.fileSystem.unlink(fullPath)
          if (isMonthlyJsonlRawPath(d.filePath)) {
            await markMobileMonthlyJsonlPending(worker, d.filePath, fullPath)
          }
          deletedLocal++
          deletedLocalPaths.push(d.filePath)
          mutated = true
          break
        case 'conflict-resolved': {
          try {
            const expectedRev = d.remoteEntry === null ? 0 : d.remoteEntry?.revision
            const structuredKind = isStructuredJsonMergeSyncPath(d.filePath)
            if (structuredKind && d.ancestorEntry != null && !runOptions?.downloadOnly) {
              const mergedOk = await mergeMobileStructuredJsonConflict(
                worker,
                client,
                syncRoot,
                d.filePath,
                fullPath,
                structuredKind,
                lastRemoteVaults,
                expectedRev
              )
              if (mergedOk) {
                if (!conflicted.includes(d.filePath)) {
                  conflicted.push(d.filePath)
                }
                uploaded++
                uploadedPaths.push(d.filePath)
                downloadedPaths.push(d.filePath)
                mutated = true
                mergedOnDisk = true
                break
              }
            }
            let overwriteExecuted = false
            const outcome = await applyJsonlConflictResolved({
              filePath: d.filePath,
              direction: d.direction,
              lineMerge: () =>
                mergeMobileJsonlConflict(
                  worker,
                  client,
                  syncRoot,
                  d.filePath,
                  fullPath,
                  expectedRev
                ),
              overwriteUpload: async () => {
                if (!(await worker.host.fileSystem.exists(fullPath))) {
                  logger.warn(
                    '[IncrementalSync] Local file vanished before conflict overwrite upload, skipping',
                    { filePath: d.filePath }
                  )
                  unexecutedDecisionPaths.add(d.filePath)
                  skipped++
                  return
                }
                await worker.backupLocalFile(syncRoot, d.filePath).catch(() => {})
                try {
                  await client.uploadFile(fullPath, d.filePath, {
                    clientContentHash: d.localEntry?.hash,
                    clientMtimeMs: d.localEntry?.lastModified,
                    expectedRevision: expectedRev
                  })
                  uploaded++
                  uploadedPaths.push(d.filePath)
                  overwriteExecuted = true
                } catch (uploadErr) {
                  if (isIncrementalSyncLocalFileMissingError(uploadErr)) {
                    logger.warn(
                      '[IncrementalSync] Local file vanished during conflict overwrite upload, skipping',
                      { filePath: d.filePath }
                    )
                    unexecutedDecisionPaths.add(d.filePath)
                    skipped++
                    return
                  }
                  throw uploadErr
                }
              },
              overwriteDownload: async () => {
                await worker.backupLocalFile(syncRoot, d.filePath).catch(() => {})
                if (await worker.downloadSyncFile(client, d.filePath, fullPath, d.size)) {
                  if (isMonthlyJsonlRawPath(d.filePath)) {
                    const shardMd5 = isPlaintextMd5Hex(d.remoteEntry?.hash)
                      ? d.remoteEntry?.hash
                      : undefined
                    await markMobileMonthlyJsonlPending(worker, d.filePath, fullPath, shardMd5)
                  }
                  downloaded++
                  downloadedPaths.push(d.filePath)
                  overwriteExecuted = true
                } else if (d.localEntry) {
                  unexecutedDecisionPaths.add(d.filePath)
                  skipped++
                }
              }
            })
            if (!conflicted.includes(d.filePath)) {
              conflicted.push(d.filePath)
            }
            if (outcome === 'merged') {
              uploaded++
              uploadedPaths.push(d.filePath)
              downloadedPaths.push(d.filePath)
              mutated = true
              mergedOnDisk = true
            } else if (overwriteExecuted) {
              mutated = true
            }
          } catch (err) {
            if (!isSyncRevisionConflictError(err)) throw err
            await recordRevisionConflict(d, err)
          }
          break
        }
        case 'skip':
          skipped++
          break
      }
    } finally {
      inFlight.delete(fullPath)
      inFlight.delete(normalizeSyncFilePath(fullPath))
    }

    if (mutated) {
      const bytes = getFileBytes(d.filePath)
      onProgress?.({
        phase: 'syncing',
        current: progressState.completed,
        total: totalDecisions,
        fileName: d.filePath,
        action,
        fileBytesDone: bytes?.done,
        fileBytesTotal: bytes?.total,
        statusText: SYNC_ACTIVITY_STATUS.checkpointing
      })
      await manifestCommitQueue.run(async () => {
        const resolvedRev = client.cloudFileRevisions.get(d.filePath)
        const applyOpts = mergedOnDisk ? { rehashDiskFile: true } : undefined
        const prevLocalEntry = workingLocalManifest.files[d.filePath]
        workingLocalManifest = await worker.applyDecisionToManifest(
          workingLocalManifest,
          d,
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
        const nextLocalEntry = workingLocalManifest.files[d.filePath]
        if (nextLocalEntry && nextLocalEntry !== prevLocalEntry) {
          workingAncestorSnapshot = applySyncDecisionRemovedSideEffects(
            {
              ...workingAncestorSnapshot,
              updatedAt: workingLocalManifest.updatedAt,
              files: {
                ...workingAncestorSnapshot.files,
                [d.filePath]: { ...nextLocalEntry }
              }
            },
            d,
            worker.host.deviceId
          )
        } else {
          workingAncestorSnapshot = await worker.applyDecisionToManifest(
            workingAncestorSnapshot,
            d,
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
        await checkpoint.afterMutation(workingLocalManifest, workingAncestorSnapshot)
      })
    }

    progressState.completed++
    if (d.type !== 'skip' && actionableTotal > 0) {
      progressState.actionableCompleted++
      await checkpoint.afterDecisionProgress({
        metaDir,
        mode: 'sync',
        total: actionableTotal,
        completed: progressState.actionableCompleted,
        lastFile: d.filePath,
        startedAt: sessionStartedAt,
        scope: 'changes'
      })
    }
    if (
      d.type !== 'skip' ||
      progressState.completed === totalDecisions ||
      progressState.completed % 24 === 0
    ) {
      onProgress?.(mapDecisionProgress(progressState.completed, totalDecisions, d))
    }
  }

  try {
    if (assetDecisions.length > 0) {
      await limitExecute(assetDecisions, fileConcurrency, executeDecision)
    }
    if (primaryDecisions.length > 0) {
      await limitExecute(primaryDecisions, fileConcurrency, executeDecision)
    }
  } catch (err) {
    await checkpoint.flushOnInterrupt?.().catch(() => {})
    throw err
  }

  return finalizeMobileThreeWaySyncOutcome({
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
  })
}
