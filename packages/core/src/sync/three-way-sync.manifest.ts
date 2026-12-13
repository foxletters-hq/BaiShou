import * as fs from 'fs'
import * as path from 'path'
import type {
  IncrementalSyncStorageHistory,
  LastRemoteVaultsSnapshot,
  ManifestEntry,
  S3SyncConfig,
  SyncManifest,
  SyncProgressCallback
} from '@baishou/shared'
import {
  countUnverifiedAncestorEntries,
  inspectBaiShouCloudBaselineUsability,
  isIncrementalSyncRemoteFileNotFoundError,
  isIncrementalSyncTempFilePath,
  isJsonlShardsManifestSyncPath,
  isKeyedContentHashHex,
  isPlaintextMd5Hex,
  isSqliteRuntimeSyncPath,
  normalizeIncrementalSyncConfigFields,
  projectSyncManifestToBaiShouCloudKeyedHashes,
  reconcileAncestorWithRemoteTruth,
  SYNC_MANIFEST_CAPABILITIES,
  SYNC_MANIFEST_FILENAME,
  SYNC_MANIFEST_VERSION
} from '@baishou/shared'
import { isMonthlyJsonlRawPath } from '../raw-data/monthly-jsonl-path.util'
import type { ICloudSyncClient } from '../network/cloud-sync.interface'
import { ThreeWaySyncCore, type SyncLocalFileBackupReason } from './three-way-sync.core'
import {
  backupLocalSyncedFileToDisk,
  fetchRemoteManifestFromCloud,
  readLastRemoteVaultsFromMetaDir,
  readLocalManifestFromMetaDir,
  readRemoteSnapshotFromMetaDir,
  readStorageHistoryFromMetaDir,
  readVaultIdToNameMapFromSyncRoot,
  removeLocalSyncedFile,
  uploadSyncedFileToCloud,
  writeLastRemoteVaultsToMetaDir,
  writeLocalManifestToMetaDir,
  writeRemoteSnapshotToMetaDir
} from './three-way-sync.manifest-io'
import { limitExecute } from './three-way-sync.utils'

export type ManifestFileProgressCallback = (
  current: number,
  total: number,
  fileName: string
) => void

export interface PreparedSyncManifests {
  localManifest: SyncManifest
  remoteManifest: SyncManifest
  ancestorSnapshot: SyncManifest
  previousLocalManifest: SyncManifest
  storageHistory: IncrementalSyncStorageHistory
  /** 本地远端快照存在未验证幽灵条目、缺 revision 或游标偏大，零变更规划后需落盘修复快照 */
  needsRemoteSnapshotHeal?: boolean
  preparedAt: number
}

export abstract class ThreeWaySyncManifestMixin extends ThreeWaySyncCore {
  private static readonly MANIFEST_CACHE_TTL_MS = 120_000
  /** Git-style racy-clean window: only trust size+mtime hash reuse for files older than 2s */
  private static readonly HASH_REUSE_MIN_AGE_MS = 2_000
  private static readonly LOCAL_HASH_CONCURRENCY = 16

  private preparedManifests: PreparedSyncManifests | null = null

  private planManifestCache: {
    local: SyncManifest
    remote: SyncManifest
  } | null = null

  private readonly fileHashCache = new Map<
    string,
    { size: number; mtimeMs: number; ctimeMs: number; hash: string }
  >()

  /**
   * 刚在本轮 upload / download 中校验或解密落盘的精确哈希记录：
   * 仅当 `(size, mtimeMs, ctimeMs)` 与同步完成时刻完全一致时跳过 2s racy-clean 二次全量读盘重算。
   */
  private readonly trustedSyncedHashes = new Map<
    string,
    { size: number; mtimeMs: number; ctimeMs: number; hash: string }
  >()

  protected invalidatePreparedManifests(): void {
    this.preparedManifests = null
    this.planManifestCache = null
  }

  protected clearPreparedManifestOnly(): void {
    this.preparedManifests = null
  }

  clearPreparedManifestCache(): void {
    this.invalidatePreparedManifests()
    this.clearPlanManifestCache()
    this.invalidateExternalSyncMounts()
  }

  setPlanManifestCache(local: SyncManifest, remote: SyncManifest): void {
    // 写入新的预扫描清单时必须使旧 preparedManifests 失效，否则 120s TTL 内后续 planSync/sync 会误用旧快照
    this.preparedManifests = null
    this.planManifestCache = { local, remote }
  }

  clearPlanManifestCache(): void {
    this.preparedManifests = null
    this.planManifestCache = null
  }

  protected async loadPlanManifestsForPreview(): Promise<{
    local: SyncManifest
    remote: SyncManifest
  }> {
    if (this.planManifestCache) {
      return this.planManifestCache
    }
    const local = await this.buildLocalManifest()
    const remote = await this.getRemoteManifest()
    this.planManifestCache = { local, remote }
    return this.planManifestCache
  }

  protected async prepareSyncManifests(options?: {
    onProgress?: SyncProgressCallback
    forceRefresh?: boolean
  }): Promise<PreparedSyncManifests> {
    const onProgress = options?.onProgress
    if (
      !options?.forceRefresh &&
      this.preparedManifests &&
      Date.now() - this.preparedManifests.preparedAt <
        ThreeWaySyncManifestMixin.MANIFEST_CACHE_TTL_MS
    ) {
      onProgress?.({ phase: 'comparing', current: 1, total: 1 })
      return this.preparedManifests
    }

    await this.loadConfig()

    let localManifest: SyncManifest
    let remoteManifest: SyncManifest

    if (!options?.forceRefresh && this.planManifestCache) {
      localManifest = this.planManifestCache.local
      remoteManifest = this.planManifestCache.remote
      // 预扫描缓存消费后立即清空，避免后续独立的 planSync 误复用陈旧快照
      this.planManifestCache = null
      onProgress?.({ phase: 'comparing', current: 1, total: 1 })
    } else {
      onProgress?.({ phase: 'scanning', current: 0, total: 0 })
      localManifest = await this.buildLocalManifest((current, total, fileName) => {
        onProgress?.({ phase: 'scanning', current, total, fileName })
      })
      onProgress?.({ phase: 'comparing', current: 0, total: 1 })
      remoteManifest = await this.getRemoteManifest()
      onProgress?.({ phase: 'comparing', current: 1, total: 1 })
    }

    const activeCloudDek = this.resolveActiveBaiShouCloudDekHex()
    if (activeCloudDek) {
      localManifest = projectSyncManifestToBaiShouCloudKeyedHashes(localManifest, activeCloudDek)
      remoteManifest = projectSyncManifestToBaiShouCloudKeyedHashes(remoteManifest, activeCloudDek)
    }

    const storageHistory = await this.getSyncStorageHistoryState()
    const rawAncestorSnapshot = await this.getRemoteSnapshot()
    let ancestorSnapshot = activeCloudDek
      ? projectSyncManifestToBaiShouCloudKeyedHashes(rawAncestorSnapshot, activeCloudDek)
      : rawAncestorSnapshot
    const unverifiedAncestor = countUnverifiedAncestorEntries(ancestorSnapshot, remoteManifest)
    if (unverifiedAncestor > 0) {
      console.warn(
        `[ThreeWaySync] stripping ${unverifiedAncestor} unverified ancestor entr(y/ies) not present on remote`
      )
      ancestorSnapshot = reconcileAncestorWithRemoteTruth(ancestorSnapshot, remoteManifest)
    }
    const baselineCheck = this.cloudClient.isAuthoritativeManifestClient
      ? inspectBaiShouCloudBaselineUsability(ancestorSnapshot, remoteManifest.headRevision)
      : null
    const needsRemoteSnapshotHeal =
      unverifiedAncestor > 0 ||
      (baselineCheck !== null && !baselineCheck.usable && baselineCheck.reason !== 'empty')
    const rawPreviousLocal = await this.getLocalManifest()
    const previousLocalManifest = activeCloudDek
      ? projectSyncManifestToBaiShouCloudKeyedHashes(rawPreviousLocal, activeCloudDek)
      : rawPreviousLocal

    this.preparedManifests = {
      localManifest,
      remoteManifest,
      ancestorSnapshot,
      previousLocalManifest,
      storageHistory,
      needsRemoteSnapshotHeal,
      preparedAt: Date.now()
    }
    return this.preparedManifests
  }

  async getConfig(): Promise<S3SyncConfig> {
    await this.loadConfig()
    return this.config
  }

  async updateConfig(config: Partial<S3SyncConfig>): Promise<void> {
    const prevTarget = this.config.target
    const prevDek = this.resolveActiveBaiShouCloudDekHex()
    this.captureVolatileCloudCredentials(config)
    this.config = normalizeIncrementalSyncConfigFields({ ...this.config, ...config })
    if (this.config.target === 'baishou-cloud') {
      this.config.path = ''
    }
    if (prevTarget !== this.config.target || prevDek !== this.resolveActiveBaiShouCloudDekHex()) {
      this.fileHashCache.clear()
      this.trustedSyncedHashes.clear()
    }
    this.invalidatePreparedManifests()
    this.clearPlanManifestCache()
    await this.saveConfig()
  }

  async testConnection(): Promise<boolean> {
    try {
      const candidate = this.cloudClient as ICloudSyncClient & {
        getSyncHead?: () => Promise<unknown>
      }
      if (
        this.cloudClient.isAuthoritativeManifestClient &&
        typeof candidate.getSyncHead === 'function'
      ) {
        await candidate.getSyncHead()
        return true
      }
      if (
        this.cloudClient.isAuthoritativeManifestClient &&
        typeof this.cloudClient.fetchAuthoritativeRemoteManifest === 'function'
      ) {
        await this.cloudClient.fetchAuthoritativeRemoteManifest(null)
        return true
      }
      await this.cloudClient.listFiles()
      return true
    } catch {
      return false
    }
  }

  async buildLocalManifest(onFileProgress?: ManifestFileProgressCallback): Promise<SyncManifest> {
    await this.loadConfig()
    const activeCloudDek = this.resolveActiveBaiShouCloudDekHex()
    const storageHistory = activeCloudDek
      ? await this.getSyncStorageHistoryState().catch(() => 'none' as const)
      : 'none'
    const canReuseDiskKeyedHash = Boolean(activeCloudDek && storageHistory === 'match')
    const isReusableHashFormat = (candidateHash: string | undefined): candidateHash is string => {
      if (!candidateHash) return false
      if (isPlaintextMd5Hex(candidateHash)) return true
      return canReuseDiskKeyedHash && isKeyedContentHashHex(candidateHash)
    }

    const files = await this.scanLocalFiles()
    const now = Date.now()
    const manifest: SyncManifest = {
      version: SYNC_MANIFEST_VERSION,
      updatedAt: now,
      deviceId: this.deviceId,
      files: {},
      capabilities: [...SYNC_MANIFEST_CAPABILITIES]
    }

    let prevFiles: Record<string, ManifestEntry> = {}
    try {
      const prev = await this.getLocalManifest()
      prevFiles = prev.files ?? {}
    } catch {
      prevFiles = {}
    }

    const total = files.length
    let hashFailures = 0
    let completed = 0
    onFileProgress?.(0, total, '')

    const entries = await limitExecute(
      files,
      ThreeWaySyncManifestMixin.LOCAL_HASH_CONCURRENCY,
      async (relPath) => {
        const fullPath = await this.resolveSyncFullPath(relPath)
        try {
          const stat = await fs.promises.stat(fullPath)
          const isStableAge = now - stat.mtimeMs > ThreeWaySyncManifestMixin.HASH_REUSE_MIN_AGE_MS
          const trustedSynced = this.trustedSyncedHashes.get(relPath)
          const memCached = this.fileHashCache.get(relPath)
          let hash: string | undefined
          if (
            trustedSynced &&
            trustedSynced.size === stat.size &&
            trustedSynced.mtimeMs === stat.mtimeMs &&
            trustedSynced.ctimeMs === stat.ctimeMs &&
            (isPlaintextMd5Hex(trustedSynced.hash) ||
              (Boolean(activeCloudDek) && isKeyedContentHashHex(trustedSynced.hash)))
          ) {
            hash = trustedSynced.hash
            this.fileHashCache.set(relPath, trustedSynced)
          } else if (
            isStableAge &&
            memCached &&
            memCached.size === stat.size &&
            memCached.mtimeMs === stat.mtimeMs &&
            memCached.ctimeMs === stat.ctimeMs &&
            (isPlaintextMd5Hex(memCached.hash) ||
              (Boolean(activeCloudDek) && isKeyedContentHashHex(memCached.hash)))
          ) {
            hash = memCached.hash
          } else {
            const diskPrev = prevFiles[relPath]
            if (
              isStableAge &&
              diskPrev &&
              isReusableHashFormat(diskPrev.hash) &&
              diskPrev.size === stat.size &&
              diskPrev.lastModified === stat.mtimeMs
            ) {
              hash = diskPrev.hash
            } else {
              hash = await this.computeFileHash(fullPath)
            }
            this.fileHashCache.set(relPath, {
              size: stat.size,
              mtimeMs: stat.mtimeMs,
              ctimeMs: stat.ctimeMs,
              hash
            })
          }
          completed++
          onFileProgress?.(completed, total, relPath)
          return {
            relPath,
            entry: {
              hash,
              size: stat.size,
              lastModified: stat.mtimeMs
            } satisfies ManifestEntry
          }
        } catch (e) {
          hashFailures++
          completed++
          console.warn(
            `[ThreeWaySync] skip unreadable sync file during manifest build: ${relPath}`,
            e instanceof Error ? e.message : e
          )
          onFileProgress?.(completed, total, relPath)
          return null
        }
      }
    )

    for (const item of entries) {
      if (item) {
        manifest.files[item.relPath] = item.entry
      }
    }

    if (hashFailures > 0) {
      console.warn(
        `[ThreeWaySync] buildLocalManifest skipped ${hashFailures} unreadable file(s); they will not sync until readable`
      )
    }

    return activeCloudDek
      ? projectSyncManifestToBaiShouCloudKeyedHashes(manifest, activeCloudDek)
      : manifest
  }

  async getLocalManifest(): Promise<SyncManifest> {
    const metaDir = await this.getSyncMetaDirectory()
    return readLocalManifestFromMetaDir(metaDir)
  }

  async refreshLocalManifest(): Promise<SyncManifest> {
    const manifest = await this.buildLocalManifest()
    await this.saveLocalManifest(manifest)
    return manifest
  }

  async getRemoteManifest(): Promise<SyncManifest> {
    const metaDir = await this.getSyncMetaDirectory()
    return fetchRemoteManifestFromCloud({
      cloudClient: this.cloudClient,
      metaDir,
      getRemoteSnapshot: () => this.getRemoteSnapshot(),
      computeFileHash: (fullPath) => this.computeFileHash(fullPath)
    })
  }

  async getSyncStorageHistoryState(): Promise<IncrementalSyncStorageHistory> {
    await this.loadConfig()
    const metaDir = await this.getSyncMetaDirectory()
    return readStorageHistoryFromMetaDir(metaDir, this.config)
  }

  async getRemoteSnapshot(): Promise<SyncManifest> {
    await this.loadConfig()
    const metaDir = await this.getSyncMetaDirectory()
    return readRemoteSnapshotFromMetaDir(metaDir, this.config)
  }

  getLastSyncConflicts(): Promise<string[]> {
    return Promise.resolve(this.lastConflicts)
  }

  protected async saveLocalManifest(manifest: SyncManifest): Promise<void> {
    const metaDir = await this.getSyncMetaDirectory()
    await writeLocalManifestToMetaDir(metaDir, manifest)
  }

  protected async uploadManifest(): Promise<void> {
    if (this.cloudClient.isAuthoritativeManifestClient) {
      return
    }
    const metaDir = await this.getSyncMetaDirectory()
    const manifestPath = path.join(metaDir, SYNC_MANIFEST_FILENAME)
    if (fs.existsSync(manifestPath)) {
      await this.cloudClient.uploadFile(manifestPath, `.baishou/${SYNC_MANIFEST_FILENAME}`)
    }
  }

  protected async saveRemoteSnapshot(manifest: SyncManifest): Promise<void> {
    await this.loadConfig()
    const metaDir = await this.getSyncMetaDirectory()
    await writeRemoteSnapshotToMetaDir(metaDir, this.config, manifest)
  }

  /** 读取本机 vault_registry.json → id→目录名（rename pass 输入） */
  protected async loadLocalVaultIdToNameMap(): Promise<Record<string, string>> {
    const root = await this.getSyncRoot()
    return readVaultIdToNameMapFromSyncRoot(root)
  }

  protected async getLastRemoteVaultsSnapshot(): Promise<LastRemoteVaultsSnapshot> {
    await this.loadConfig()
    const metaDir = await this.getSyncMetaDirectory()
    return readLastRemoteVaultsFromMetaDir(metaDir, this.config)
  }

  protected async saveLastRemoteVaultsSnapshot(vaults?: Record<string, string>): Promise<void> {
    await this.loadConfig()
    const metaDir = await this.getSyncMetaDirectory()
    const map = vaults ?? (await this.loadLocalVaultIdToNameMap())
    await writeLastRemoteVaultsToMetaDir(metaDir, map)
  }

  protected async uploadFile(
    relPath: string,
    options?: {
      localEntry?: ManifestEntry | null
      remoteEntry?: ManifestEntry | null
    }
  ): Promise<boolean> {
    return await uploadSyncedFileToCloud({
      relPath,
      options,
      resolveSyncFullPath: (p) => this.resolveSyncFullPath(p),
      fileHashCache: this.fileHashCache,
      trustedSyncedHashes: this.trustedSyncedHashes,
      computeFileHash: (fullPath) => this.computeFileHash(fullPath),
      cloudClient: this.cloudClient
    })
  }

  protected async downloadFile(
    relPath: string,
    knownRemoteHash?: string,
    options?: { skipPreOverwriteBackup?: boolean }
  ): Promise<boolean> {
    if (
      isSqliteRuntimeSyncPath(relPath) ||
      isJsonlShardsManifestSyncPath(relPath) ||
      isIncrementalSyncTempFilePath(relPath)
    ) {
      console.warn(`[ThreeWaySync] Skipping local-only sync file download: ${relPath}`)
      return false
    }
    const fullPath = await this.resolveSyncFullPath(relPath)
    if (!options?.skipPreOverwriteBackup && fs.existsSync(fullPath)) {
      await this.backupFile(relPath, '', 'download-overwrite')
    }
    await fs.promises.mkdir(path.dirname(fullPath), { recursive: true })
    try {
      await this.cloudClient.downloadFile(relPath, fullPath)
      const normalizedRel = relPath.replace(/\\/g, '/')
      const md5AwareClient = this.cloudClient as ICloudSyncClient & {
        consumeDownloadedPlaintextMd5?: (p: string) => string | undefined
      }
      const downloadedMd5 = md5AwareClient.consumeDownloadedPlaintextMd5?.(normalizedRel)
      const verifiedShardMd5 =
        downloadedMd5 ||
        (knownRemoteHash && isPlaintextMd5Hex(knownRemoteHash) ? knownRemoteHash : undefined)
      if (downloadedMd5) {
        try {
          const postStat = await fs.promises.stat(fullPath)
          this.trustedSyncedHashes.set(normalizedRel, {
            size: postStat.size,
            mtimeMs: postStat.mtimeMs,
            ctimeMs: postStat.ctimeMs,
            hash: downloadedMd5
          })
        } catch {
          // ignore post-download stat failure
        }
      }
      if (isMonthlyJsonlRawPath(relPath)) {
        await this.markMonthlyJsonlPendingAfterExternalWrite(relPath, fullPath, verifiedShardMd5)
      }
      return true
    } catch (err: unknown) {
      if (isIncrementalSyncRemoteFileNotFoundError(err)) {
        console.warn(
          `[ThreeWaySync] Remote file is missing (NotFound): ${relPath}. Skipping download.`
        )
        return false
      }
      throw err
    }
  }

  protected abstract markMonthlyJsonlPendingAfterExternalWrite(
    relPath: string,
    absoluteShardPath: string,
    knownContentHash?: string
  ): Promise<void>

  protected async deleteRemoteFile(relPath: string, expectedRevision?: number): Promise<void> {
    try {
      await this.cloudClient.deleteFile(relPath, expectedRevision)
    } catch (err: unknown) {
      if (isIncrementalSyncRemoteFileNotFoundError(err)) {
        console.warn(
          `[ThreeWaySync] Remote file is already absent during delete (NotFound): ${relPath}. Treating as deleted.`
        )
        return
      }
      throw err
    }
  }

  protected async deleteLocalFile(relPath: string): Promise<void> {
    const fullPath = await this.resolveSyncFullPath(relPath)
    if (fs.existsSync(fullPath) && this.onBeforeOverwriteLocalFile) {
      try {
        await this.onBeforeOverwriteLocalFile({ relPath, fullPath, reason: 'delete-local' })
      } catch (err) {
        console.warn(`[ThreeWaySync] Pre-delete history snapshot failed for ${relPath}:`, err)
      }
    }
    const [syncRoot, activeVaultPath] = await Promise.all([
      this.getSyncRoot(),
      this.pathService.getActiveVaultPath().catch(() => null)
    ])
    await removeLocalSyncedFile(relPath, fullPath, this.versionManager, {
      syncRoot,
      activeVaultPath
    })
    if (isMonthlyJsonlRawPath(relPath)) {
      await this.markMonthlyJsonlPendingAfterExternalWrite(relPath, fullPath)
    }
  }

  protected async backupFile(
    relPath: string,
    _hash: string,
    reason: SyncLocalFileBackupReason = 'conflict'
  ): Promise<void> {
    const fullPath = await this.resolveSyncFullPath(relPath)
    if (!fs.existsSync(fullPath)) return

    if (this.onBeforeOverwriteLocalFile) {
      try {
        await this.onBeforeOverwriteLocalFile({ relPath, fullPath, reason })
      } catch (err) {
        console.warn(`[ThreeWaySync] Local history snapshot hook failed for ${relPath}:`, err)
      }
    }

    const [syncRoot, activeVaultPath] = await Promise.all([
      this.getSyncRoot(),
      this.pathService.getActiveVaultPath().catch(() => null)
    ])
    await backupLocalSyncedFileToDisk({
      relPath,
      fullPath,
      syncRoot,
      activeVaultPath,
      versionManager: this.versionManager
    })
  }
}
