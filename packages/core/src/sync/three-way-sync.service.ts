import type {
  IncrementalSyncPlanPreview,
  IncrementalSyncResult,
  SyncManifest,
  SyncProgressCallback,
  IncrementalSyncRunOptions
} from '@baishou/shared'
import {
  assertBidirectionalSyncDivergenceAllowed,
  buildIncrementalSyncPlanPreview,
  collectManifestVaultScopes,
  extractOversizedFileItem,
  extractVaultDirNamesFromManifestVaultMeta,
  extractVaultDirNamesFromRegistryRaw,
  finalizeIncrementalSyncManifest,
  isFileTooLargeForPlanError,
  isLegacyRemoteManifest,
  isStructuredJsonMergeSyncPath,
  isSyncRevisionConflictError,
  buildIncrementalSyncPlanMergeResult,
  buildIncrementalSyncPlanReuseBaseline,
  isSyncDivergenceConfirmationRequiredError,
  mergeVaultRegistryJsonText,
  mergeVaultSettingsOverridesJsonText,
  partitionSyncDecisionsByDependencyPhase,
  resolvePostConflictSnapshotHeadRevision,
  resolveSyncMergeDecisions,
  shouldAdvanceNoOpRemoteHeadRevision,
  SyncDeletePropagationChoiceRequiredError,
  SyncDeletePropagationBlockedError,
  SyncDivergenceConfirmationRequiredError,
  SyncDivergenceExceededError,
  SyncOversizedFilesError,
  prepareVaultRenamePassForPlan,
  prepareVaultRenamePassForSync,
  VAULT_REGISTRY_FILENAME,
  type SyncOversizedFileItem
} from '@baishou/shared'
import * as fs from 'fs'
import type { IIncrementalSyncService } from './incremental-sync.interface'
import { threeWayMerge } from './three-way-merge'
import { S3NotConfiguredError, S3SyncError } from './sync.errors'
import { ThreeWaySyncManifestMixin } from './three-way-sync.manifest'
import { limitExecute } from './three-way-sync.utils'
import {
  applyJsonlConflictResolved,
  classifyMonthlyJsonlPath,
  shardKeyValidatorForJsonlKind
} from '../raw-data/monthly-jsonl-path.util'
import { MonthlyJsonlStore } from '../raw-data/stores/monthly-jsonl.store'
import { createNodeFileSystem } from '../fs/create-node-file-system'
import { mergeDesktopJsonlConflict } from './three-way-sync.jsonl'
import * as path from 'path'

export { limitExecute } from './three-way-sync.utils'
export type { SyncLocalFileBackupHook, SyncLocalFileBackupReason } from './three-way-sync.core'

/**
 * 三向合并增量同步服务
 *
 * 采用三向合并算法（本地 vs 远程 vs 祖先），支持删除传播。
 */
export class ThreeWaySyncService
  extends ThreeWaySyncManifestMixin
  implements IIncrementalSyncService
{
  async sync(
    onProgress?: SyncProgressCallback,
    runOptions?: IncrementalSyncRunOptions
  ): Promise<IncrementalSyncResult> {
    await this.loadConfig()
    if (!this.config.enabled) throw new S3NotConfiguredError()

    const startTime = Date.now()
    const result: IncrementalSyncResult = {
      uploaded: [],
      downloaded: [],
      conflicted: [],
      skipped: [],
      deletedRemote: [],
      deletedLocal: [],
      duration: 0,
      sessionId: ''
    }

    try {
      const prepared = await this.prepareSyncManifests({ onProgress })
      let {
        localManifest,
        remoteManifest,
        ancestorSnapshot,
        previousLocalManifest,
        storageHistory
      } = prepared
      assertBidirectionalSyncDivergenceAllowed(localManifest, remoteManifest, this.config, {
        storageHistory,
        highDivergenceConfirmed: runOptions?.highDivergenceConfirmed
      })

      const localVaults = await this.loadLocalVaultIdToNameMap()
      const lastRemoteVaults = (await this.getLastRemoteVaultsSnapshot()).vaults
      const renamePass = runOptions?.downloadOnly
        ? {
            remoteManifest,
            ancestorSnapshot,
            protectedDeleteRemotePaths: new Set<string>()
          }
        : await prepareVaultRenamePassForSync({
            localVaults,
            lastRemoteVaults,
            remoteManifest,
            ancestorSnapshot,
            cloudClient: this.cloudClient,
            preferDirectoryMove: this.config.target === 'webdav'
          })
      remoteManifest = renamePass.remoteManifest
      ancestorSnapshot = renamePass.ancestorSnapshot

      const allowedVaultDirNames = await this.resolveEffectiveSyncAllowedVaultDirs(
        localManifest,
        remoteManifest,
        lastRemoteVaults
      )

      const rawDecisions = resolveSyncMergeDecisions(
        threeWayMerge(localManifest, remoteManifest, ancestorSnapshot, {
          allowedVaultDirNames
        }),
        localManifest,
        remoteManifest,
        ancestorSnapshot,
        previousLocalManifest,
        {
          deletePropagationChoice: runOptions?.deletePropagationChoice,
          ignoreDeleteRemotePaths: renamePass.protectedDeleteRemotePaths
        }
      )
      const deferredWritePaths = new Set<string>()
      const decisions = runOptions?.downloadOnly
        ? rawDecisions.filter((d) => {
            if (
              d.type === 'upload' ||
              d.type === 'delete-remote' ||
              (d.type === 'conflict-resolved' && d.direction === 'upload')
            ) {
              deferredWritePaths.add(d.filePath)
              result.skipped.push(d.filePath)
              return false
            }
            return true
          })
        : rawDecisions
      const total = decisions.length
      let completedCount = 0
      const revisionConflictPaths = new Set<string>(deferredWritePaths)
      const unexecutedDecisionPaths = new Set<string>()
      const oversizedFiles: SyncOversizedFileItem[] = []

      const recordOversizedFile = (d: (typeof decisions)[number], err: unknown) => {
        const item = extractOversizedFileItem(err, d.filePath, d.localEntry?.size ?? 0)
        console.warn(
          `[ThreeWaySync] Skipping oversized file due to 403 FILE_TOO_LARGE_FOR_PLAN: ${item.filePath} (${item.sizeBytes} bytes)`
        )
        unexecutedDecisionPaths.add(d.filePath)
        if (!result.skipped.includes(d.filePath)) {
          result.skipped.push(d.filePath)
        }
        if (!oversizedFiles.some((existing) => existing.filePath === item.filePath)) {
          oversizedFiles.push(item)
        }
      }

      const recordRevisionConflict = async (d: (typeof decisions)[number], err: unknown) => {
        console.warn(
          `[ThreeWaySync] Skipping ${d.filePath} due to 409 SYNC_REVISION_CONFLICT (will merge on next sync):`,
          err instanceof Error ? err.message : err
        )
        if (d.localEntry) {
          await this.backupFile(d.filePath, d.localEntry.hash)
        }
        revisionConflictPaths.add(d.filePath)
        if (!result.conflicted.includes(d.filePath)) {
          result.conflicted.push(d.filePath)
        }
      }

      const syncItem = async (d: (typeof decisions)[number]) => {
        try {
          switch (d.type) {
            case 'upload':
              if (
                await this.uploadFile(d.filePath, {
                  localEntry: d.localEntry,
                  remoteEntry: d.remoteEntry
                })
              ) {
                result.uploaded.push(d.filePath)
              } else {
                unexecutedDecisionPaths.add(d.filePath)
                result.skipped.push(d.filePath)
              }
              break
            case 'download':
              if (await this.downloadFile(d.filePath, d.remoteEntry?.hash)) {
                result.downloaded.push(d.filePath)
              } else if (d.localEntry) {
                unexecutedDecisionPaths.add(d.filePath)
                result.skipped.push(d.filePath)
              }
              break
            case 'delete-remote':
              await this.deleteRemoteFile(d.filePath, d.remoteEntry?.revision)
              result.deletedRemote.push(d.filePath)
              break
            case 'delete-local':
              await this.deleteLocalFile(d.filePath)
              result.deletedLocal.push(d.filePath)
              break
            case 'conflict-resolved': {
              if (!result.conflicted.includes(d.filePath)) {
                result.conflicted.push(d.filePath)
              }
              const structuredKind = isStructuredJsonMergeSyncPath(d.filePath)
              if (structuredKind && d.ancestorEntry != null && !runOptions?.downloadOnly) {
                const mergedOk = await this.mergeStructuredJsonConflict(
                  d.filePath,
                  structuredKind,
                  lastRemoteVaults,
                  d.remoteEntry?.revision
                )
                if (mergedOk) {
                  result.uploaded.push(d.filePath)
                  result.downloaded.push(d.filePath)
                  break
                }
              }
              const outcome = await applyJsonlConflictResolved({
                filePath: d.filePath,
                direction: d.direction,
                lineMerge: () => this.mergeJsonlConflict(d.filePath, d.remoteEntry?.revision),
                overwriteUpload: async () => {
                  if (d.localEntry) await this.backupFile(d.filePath, d.localEntry.hash)
                  if (
                    await this.uploadFile(d.filePath, {
                      localEntry: d.localEntry,
                      remoteEntry: d.remoteEntry
                    })
                  ) {
                    result.uploaded.push(d.filePath)
                  } else {
                    unexecutedDecisionPaths.add(d.filePath)
                    result.skipped.push(d.filePath)
                  }
                },
                overwriteDownload: async () => {
                  if (d.localEntry) await this.backupFile(d.filePath, d.localEntry.hash, 'conflict')
                  if (
                    await this.downloadFile(d.filePath, d.remoteEntry?.hash, {
                      skipPreOverwriteBackup: true
                    })
                  ) {
                    result.downloaded.push(d.filePath)
                  } else if (d.localEntry) {
                    unexecutedDecisionPaths.add(d.filePath)
                    result.skipped.push(d.filePath)
                  }
                }
              })
              if (outcome === 'merged') {
                result.uploaded.push(d.filePath)
              }
              break
            }
            case 'skip':
              result.skipped.push(d.filePath)
              break
          }
        } catch (err) {
          if (isFileTooLargeForPlanError(err)) {
            recordOversizedFile(d, err)
            return
          }
          if (isSyncRevisionConflictError(err)) {
            await recordRevisionConflict(d, err)
            return
          }
          throw err
        } finally {
          completedCount++
          onProgress?.({
            phase: 'syncing',
            current: completedCount,
            total,
            fileName: d.filePath,
            action:
              d.type === 'skip'
                ? 'skip'
                : d.type === 'conflict-resolved'
                  ? d.direction === 'upload'
                    ? 'upload'
                    : 'download'
                  : (d.type as 'upload' | 'download' | 'delete')
          })
        }
      }

      const { assetDecisions, primaryDecisions } =
        partitionSyncDecisionsByDependencyPhase(decisions)
      const fileConcurrency = this.config.fileConcurrency || 5
      if (assetDecisions.length > 0) {
        await limitExecute(assetDecisions, fileConcurrency, syncItem)
      }
      if (primaryDecisions.length > 0) {
        await limitExecute(primaryDecisions, fileConcurrency, syncItem)
      }

      onProgress?.({ phase: 'finalizing', current: 0, total: 1 })
      const scanned = await this.buildLocalManifest()
      const excludedDecisionPaths = new Set<string>([
        ...revisionConflictPaths,
        ...unexecutedDecisionPaths
      ])
      const effectiveDecisions =
        excludedDecisionPaths.size > 0
          ? decisions.filter((d) => !excludedDecisionPaths.has(d.filePath))
          : decisions
      const finalManifest = finalizeIncrementalSyncManifest({
        scanned,
        baselineRemote: remoteManifest,
        decisions: effectiveDecisions,
        deviceId: this.deviceId
      })
      if (typeof this.cloudClient.getLatestSyncedState === 'function') {
        const syncedState = this.cloudClient.getLatestSyncedState()
        if (syncedState.headRevision !== undefined && revisionConflictPaths.size === 0) {
          finalManifest.headRevision = syncedState.headRevision
        }
        if (syncedState.fileRevisions) {
          for (const [filePath, rev] of syncedState.fileRevisions.entries()) {
            const existing = finalManifest.files[filePath]
            if (existing && !revisionConflictPaths.has(filePath)) {
              existing.revision = rev
            }
          }
        }
      }

      let remoteSnapshotManifest = finalManifest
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
        if (deferredWritePaths.size < revisionConflictPaths.size) {
          result.revisionConflicts = Array.from(revisionConflictPaths).filter(
            (p) => !deferredWritePaths.has(p)
          )
        }
      }

      // 一致点提交顺序须为 local → remote → ancestor（INCREMENTAL_SYNC_CHECKPOINT_COMMIT_STEPS）
      await this.saveLocalManifest(finalManifest)
      if (!runOptions?.downloadOnly) {
        await this.uploadManifest()
      }
      await this.saveRemoteSnapshot(remoteSnapshotManifest)
      const postSyncVaults = await this.loadLocalVaultIdToNameMap()
      await this.saveLastRemoteVaultsSnapshot(
        Object.keys(postSyncVaults).length > 0 ? postSyncVaults : localVaults
      )
      onProgress?.({ phase: 'finalizing', current: 1, total: 1 })

      this.lastConflicts = result.conflicted
      result.duration = Date.now() - startTime
      if (oversizedFiles.length > 0) {
        throw new SyncOversizedFilesError(oversizedFiles, result)
      }
      return result
    } catch (error) {
      if (error instanceof SyncDivergenceExceededError) throw error
      if (error instanceof SyncDivergenceConfirmationRequiredError) throw error
      if (error instanceof SyncDeletePropagationChoiceRequiredError) throw error
      if (error instanceof SyncDeletePropagationBlockedError) throw error
      if (error instanceof SyncOversizedFilesError) throw error
      throw new S3SyncError('Three-way sync failed', error instanceof Error ? error : undefined)
    } finally {
      this.invalidatePreparedManifests()
    }
  }

  async planSync(
    context: {
      registeredVaults: string[]
      diskVaultNames: string[]
      activeVaultName: string | null
    },
    runOptions?: IncrementalSyncRunOptions
  ): Promise<IncrementalSyncPlanPreview> {
    await this.loadConfig()
    if (!this.config.enabled) throw new S3NotConfiguredError()

    // 每次规划都必须基于当前最新本地/远端清单（或本轮刚写入的 planManifestCache），
    // 禁止复用上一次规划残留的 preparedManifests（尤其上轮无变更未进入 sync() 时）。
    this.clearPreparedManifestOnly()

    const {
      localManifest,
      remoteManifest: remoteRaw,
      ancestorSnapshot: ancestorRaw,
      previousLocalManifest,
      storageHistory,
      needsRemoteSnapshotHeal
    } = await this.prepareSyncManifests()

    let requiresHighDivergenceConfirm = false
    let divergencePercent: number | undefined
    let maxDivergencePercent: number | undefined

    try {
      assertBidirectionalSyncDivergenceAllowed(localManifest, remoteRaw, this.config, {
        storageHistory,
        highDivergenceConfirmed: runOptions?.highDivergenceConfirmed
      })
    } catch (error) {
      if (isSyncDivergenceConfirmationRequiredError(error)) {
        requiresHighDivergenceConfirm = true
        divergencePercent = error.divergencePercent
        maxDivergencePercent = error.maxDivergencePercent
      } else {
        throw error
      }
    }

    const localVaults = await this.loadLocalVaultIdToNameMap()
    const lastRemoteVaults = (await this.getLastRemoteVaultsSnapshot()).vaults
    const renamePass = prepareVaultRenamePassForPlan({
      localVaults,
      lastRemoteVaults,
      remoteManifest: remoteRaw,
      ancestorSnapshot: ancestorRaw
    })
    const remoteManifest = renamePass.remoteManifest
    const ancestorSnapshot = renamePass.ancestorSnapshot
    const allowedVaultDirNames = await this.resolveEffectiveSyncAllowedVaultDirs(
      localManifest,
      remoteManifest,
      lastRemoteVaults
    )

    const { decisions, deleteBlock } = buildIncrementalSyncPlanMergeResult(
      localManifest,
      remoteManifest,
      ancestorSnapshot,
      previousLocalManifest,
      {
        ...runOptions,
        ignoreDeleteRemotePaths: renamePass.protectedDeleteRemotePaths,
        allowedVaultDirNames
      }
    )

    const preview: IncrementalSyncPlanPreview = {
      ...buildIncrementalSyncPlanPreview({
        decisions,
        registeredVaults: context.registeredVaults,
        diskVaultNames: context.diskVaultNames,
        activeVaultName: context.activeVaultName,
        manifestVaultScopes: collectManifestVaultScopes(localManifest, remoteManifest),
        requiresHighDivergenceConfirm,
        divergencePercent,
        maxDivergencePercent,
        deletePropagationBlocked: deleteBlock != null,
        deletePropagationReason: deleteBlock?.reason,
        blockedDeleteCount: deleteBlock?.deleteCount,
        blockedDeleteDirection: deleteBlock?.direction,
        extraWarnings: isLegacyRemoteManifest(remoteRaw)
          ? ['data_sync.plan_warning_legacy_remote_writer']
          : [],
        renamedFileCount: renamePass.renamedFileCount,
        isFirstSync: storageHistory !== 'match'
      }),
      planReuseBaseline: buildIncrementalSyncPlanReuseBaseline(localManifest, remoteRaw)
    }

    if (
      this.config.target === 'baishou-cloud' &&
      storageHistory === 'match' &&
      !requiresHighDivergenceConfirm &&
      deleteBlock == null &&
      renamePass.renamedFileCount === 0 &&
      shouldAdvanceNoOpRemoteHeadRevision({
        changeCount: preview.changeCount,
        warningCount: preview.warnings.length,
        localKnownHeadRevision: ancestorRaw.headRevision,
        remoteHeadRevision: remoteRaw.headRevision,
        forceHealBaseline: needsRemoteSnapshotHeal
      })
    ) {
      await this.saveRemoteSnapshot(remoteRaw).catch(() => {})
    }

    return preview
  }

  /**
   * 汇总严格白名单模式下的有效同步小窝目录集合：
   * 本地注册表 ∪ 上次同步快照工作区 ∪ 远端 `vault.json` 元数据目录 ∪ 远端 `vault_registry.json`。
   * 若本机尚无 `vault_registry.json`（如测试夹具或未初始化目录）则返回 `null`，保持兼容。
   */
  protected async resolveEffectiveSyncAllowedVaultDirs(
    localManifest: SyncManifest,
    remoteManifest: SyncManifest,
    lastRemoteVaults: Record<string, string>
  ): Promise<Set<string> | null> {
    const localAllowed = await this.loadRegisteredSyncVaultDirNames()
    if (localAllowed === null) return null

    const allowed = new Set<string>(localAllowed)
    for (const vaultName of Object.values(lastRemoteVaults)) {
      if (vaultName?.trim()) allowed.add(vaultName.trim())
    }
    for (const vaultDir of extractVaultDirNamesFromManifestVaultMeta(remoteManifest.files)) {
      allowed.add(vaultDir)
    }

    const remoteRegEntry = remoteManifest.files?.[VAULT_REGISTRY_FILENAME]
    const localRegEntry = localManifest.files?.[VAULT_REGISTRY_FILENAME]
    if (remoteRegEntry && remoteRegEntry.hash !== localRegEntry?.hash) {
      const metaDir = await this.getSyncMetaDirectory()
      const tempPath = path.join(
        metaDir,
        `temp-remote-registry-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`
      )
      try {
        await fs.promises.mkdir(metaDir, { recursive: true })
        await this.cloudClient.downloadFile(VAULT_REGISTRY_FILENAME, tempPath)
        const raw = await fs.promises.readFile(tempPath, 'utf8')
        const parsed = JSON.parse(raw)
        for (const dirName of extractVaultDirNamesFromRegistryRaw(parsed)) {
          allowed.add(dirName)
        }
      } catch {
        // 远端注册表暂不可读时回退已收集的本地 + 远端 vault.json 集合
      } finally {
        try {
          if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath)
        } catch {
          // ignore
        }
      }
    }

    return allowed
  }

  /**
   * 对 `vault_registry.json` 与 `.baishou/settings/vault_overrides.json` 执行三向结构化 JSON 合并，
   * 避免双端各自离线新建小窝或修改不同小窝的覆写模型时互相整文件覆盖。
   */
  protected async mergeStructuredJsonConflict(
    relPath: string,
    kind: 'vault_registry' | 'vault_overrides',
    lastRemoteVaults: Record<string, string>,
    remoteRevision?: number
  ): Promise<boolean> {
    const localFullPath = await this.resolveSyncFullPath(relPath)
    if (!fs.existsSync(localFullPath)) return false

    const metaDir = await this.getSyncMetaDirectory()
    const tempPath = path.join(
      metaDir,
      `temp-merge-${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`
    )
    try {
      await fs.promises.mkdir(metaDir, { recursive: true })
      await this.cloudClient.downloadFile(relPath, tempPath)
      const [localRaw, remoteRaw] = await Promise.all([
        fs.promises.readFile(localFullPath, 'utf8'),
        fs.promises.readFile(tempPath, 'utf8')
      ])
      const ancestorRaw =
        kind === 'vault_registry'
          ? JSON.stringify(Object.entries(lastRemoteVaults).map(([id, name]) => ({ id, name })))
          : null
      const mergedText =
        kind === 'vault_registry'
          ? mergeVaultRegistryJsonText(localRaw, remoteRaw, ancestorRaw)
          : mergeVaultSettingsOverridesJsonText(localRaw, remoteRaw)
      if (!mergedText) return false

      const localHash = await this.computeFileHash(localFullPath)
      await this.backupFile(relPath, localHash)
      await fs.promises.writeFile(localFullPath, mergedText, 'utf8')
      const uploaded = await this.uploadFile(relPath, {
        remoteEntry:
          remoteRevision !== undefined
            ? { hash: '', size: 0, lastModified: 0, revision: remoteRevision }
            : null
      })
      return uploaded
    } catch (err) {
      if (isSyncRevisionConflictError(err) || isFileTooLargeForPlanError(err)) throw err
      console.warn(`[ThreeWaySync] Structured JSON merge failed for ${relPath}, falling back:`, err)
      return false
    } finally {
      try {
        if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath)
      } catch {
        // ignore
      }
    }
  }

  /**
   * Line-level LWW for Memory monthly shards + Notebooks structure JSONL.
   * Vault Graph and notebook-graph shards overwrite as a whole file.
   */
  protected async mergeJsonlConflict(relPath: string, remoteRevision?: number): Promise<boolean> {
    return mergeDesktopJsonlConflict({
      relPath,
      remoteRevision,
      resolveSyncFullPath: (p) => this.resolveSyncFullPath(p),
      cloudClient: this.cloudClient,
      uploadFile: (p, opts) => this.uploadFile(p, opts),
      backupFile: (p, h) => this.backupFile(p, h),
      getRawDataSourceManager: () => this.getRawDataSourceManager?.() ?? null
    })
  }

  private readonly shardDirManifestQueues = new Map<string, Promise<void>>()

  /** Invalidate pending-index for a rewritten Memory/Graph monthly shard. */
  protected async markMonthlyJsonlPendingAfterExternalWrite(
    relPath: string,
    absoluteShardPath: string,
    knownContentHash?: string
  ): Promise<void> {
    const classified = classifyMonthlyJsonlPath(relPath)
    if (!classified) return
    const rootDir = path.dirname(absoluteShardPath)
    const dirKey = rootDir.replace(/\\/g, '/')
    const prev = this.shardDirManifestQueues.get(dirKey) ?? Promise.resolve()
    const next = prev
      .catch(() => {})
      .then(async () => {
        const store = new MonthlyJsonlStore({
          fs: createNodeFileSystem(),
          rootDir,
          isValidShardKey: shardKeyValidatorForJsonlKind(classified.kind)
        })
        await store.refreshShardHashAfterExternalWrite(classified.shardMonth, knownContentHash)
      })
    this.shardDirManifestQueues.set(dirKey, next)
    try {
      await next
    } catch (e) {
      console.warn(
        `[ThreeWaySync] refreshShardHashAfterExternalWrite failed for ${relPath}:`,
        e instanceof Error ? e.message : e
      )
    } finally {
      if (this.shardDirManifestQueues.get(dirKey) === next) {
        this.shardDirManifestQueues.delete(dirKey)
      }
    }
    if (classified.kind === 'graph' && classified.collection === 'nodes') {
      try {
        await this.getRawDataSourceManager?.()?.getGraphManager()?.rebuildIdmap()
      } catch (e) {
        console.warn(`[ThreeWaySync] rebuildIdmap after external write failed for ${relPath}:`, e)
      }
    }
  }
}
