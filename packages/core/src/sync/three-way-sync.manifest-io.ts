import * as fs from 'fs'
import * as path from 'path'
import type {
  IncrementalSyncStorageHistory,
  LastRemoteVaultsSnapshot,
  ManifestEntry,
  S3SyncConfig,
  SyncManifest
} from '@baishou/shared'
import {
  createEmptyLastRemoteVaultsSnapshot,
  createEmptySyncManifest,
  getIncrementalSyncStorageId,
  isCompatibleIncrementalSyncStorageId,
  isIncrementalSyncConflictBackupPath,
  isIncrementalSyncLocalFileMissingError,
  isIncrementalSyncProtectedRemotePath,
  isIncrementalSyncTempFilePath,
  isJsonlShardsManifestSyncPath,
  isSqliteRuntimeSyncPath,
  normalizeSyncManifest,
  parseLastRemoteVaultsSnapshot,
  parseVaultIdToNameMap,
  pickRemoteSyncManifestRecord,
  reconcileSyncManifestRemovedWithRemoteFiles,
  resolveIncrementalSyncStorageHistory,
  serializeLastRemoteVaultsSnapshot,
  SYNC_MANIFEST_FILENAME,
  SYNC_REMOTE_SNAPSHOT_FILENAME,
  SYNC_REMOTE_VAULTS_FILENAME,
  SYNC_STORAGE_ID_FILENAME
} from '@baishou/shared'
import type { ICloudSyncClient, SyncRecord } from '../network/cloud-sync.interface'
import type { IVersionManager } from './version-manager.interface'

export async function readLocalManifestFromMetaDir(metaDir: string): Promise<SyncManifest> {
  const manifestPath = path.join(metaDir, SYNC_MANIFEST_FILENAME)
  if (fs.existsSync(manifestPath)) {
    const raw = await fs.promises.readFile(manifestPath, 'utf8')
    return JSON.parse(raw) as SyncManifest
  }
  return createEmptySyncManifest()
}

export async function writeLocalManifestToMetaDir(
  metaDir: string,
  manifest: SyncManifest
): Promise<void> {
  const manifestPath = path.join(metaDir, SYNC_MANIFEST_FILENAME)
  await fs.promises.mkdir(metaDir, { recursive: true })
  await fs.promises.writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf8')
}

export async function fetchRemoteManifestFromCloud(params: {
  cloudClient: ICloudSyncClient
  metaDir: string
  getRemoteSnapshot: () => Promise<SyncManifest>
  computeFileHash: (fullPath: string) => Promise<string>
}): Promise<SyncManifest> {
  const { cloudClient, metaDir, getRemoteSnapshot, computeFileHash } = params
  if (
    cloudClient.isAuthoritativeManifestClient &&
    typeof cloudClient.fetchAuthoritativeRemoteManifest === 'function'
  ) {
    const baseline = await getRemoteSnapshot()
    return await cloudClient.fetchAuthoritativeRemoteManifest(baseline)
  }

  const remoteFiles = await cloudClient.listFiles()
  const manifestFile = pickRemoteSyncManifestRecord(remoteFiles)

  if (!manifestFile) {
    return createEmptySyncManifest()
  }

  const tempPath = path.join(
    metaDir,
    `temp-remote-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`
  )
  await fs.promises.mkdir(metaDir, { recursive: true })
  await cloudClient.downloadFile(manifestFile.filename, tempPath)

  try {
    const raw = await fs.promises.readFile(tempPath, 'utf8')
    const manifest = normalizeSyncManifest(JSON.parse(raw) as SyncManifest)

    if (manifest.files) {
      const actualFilesSet = new Set<string>()
      for (const f of remoteFiles) {
        actualFilesSet.add(f.filename.replace(/\\/g, '/'))
      }

      const cleanFiles: Record<string, ManifestEntry> = {}
      for (const [relPath, entry] of Object.entries(manifest.files)) {
        const normalizedPath = relPath.replace(/\\/g, '/')
        if (actualFilesSet.has(normalizedPath)) {
          cleanFiles[normalizedPath] = entry
        } else {
          console.warn(
            `[ThreeWaySync] Remote manifest contains phantom file: ${relPath}, but it is missing on remote storage. Treating as deleted.`
          )
        }
      }
      manifest.files = cleanFiles
      await recoverProtectedRemoteManifestEntries({
        cloudClient,
        metaDir,
        manifest,
        remoteFiles,
        actualFilesSet,
        computeFileHash
      })
      return reconcileSyncManifestRemovedWithRemoteFiles(manifest, actualFilesSet)
    }

    return manifest
  } finally {
    try {
      fs.unlinkSync(tempPath)
    } catch {}
  }
}

async function recoverProtectedRemoteManifestEntries(params: {
  cloudClient: ICloudSyncClient
  metaDir: string
  manifest: SyncManifest
  remoteFiles: readonly SyncRecord[]
  actualFilesSet: ReadonlySet<string>
  computeFileHash: (fullPath: string) => Promise<string>
}): Promise<void> {
  const { cloudClient, metaDir, manifest, remoteFiles, actualFilesSet, computeFileHash } = params
  const missing = remoteFiles.filter((file) => {
    const rel = file.filename.replace(/\\/g, '/')
    if (!actualFilesSet.has(rel)) return false
    if (manifest.files[rel] || manifest.removed?.[rel]) return false
    return isIncrementalSyncProtectedRemotePath(rel)
  })
  if (missing.length === 0) return

  await fs.promises.mkdir(metaDir, { recursive: true })
  for (const file of missing) {
    const rel = file.filename.replace(/\\/g, '/')
    const tempPath = path.join(
      metaDir,
      `temp-recover-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`
    )
    try {
      await cloudClient.downloadFile(rel, tempPath)
      const stat = await fs.promises.stat(tempPath)
      manifest.files[rel] = {
        hash: await computeFileHash(tempPath),
        size: stat.size,
        lastModified: file.lastModified?.getTime() || stat.mtimeMs
      }
      console.warn(`[ThreeWaySync] Recovered protected remote manifest entry: ${rel}`)
    } catch (e) {
      console.warn(
        `[ThreeWaySync] Failed to recover protected remote entry ${rel}:`,
        e instanceof Error ? e.message : e
      )
    } finally {
      try {
        fs.unlinkSync(tempPath)
      } catch {}
    }
  }
}

export async function readStorageHistoryFromMetaDir(
  metaDir: string,
  config: S3SyncConfig
): Promise<IncrementalSyncStorageHistory> {
  const storageIdPath = path.join(metaDir, SYNC_STORAGE_ID_FILENAME)
  if (!fs.existsSync(storageIdPath)) {
    return 'none'
  }
  try {
    const savedId = (await fs.promises.readFile(storageIdPath, 'utf8')).trim()
    return resolveIncrementalSyncStorageHistory(savedId, config)
  } catch {
    return 'mismatch'
  }
}

export async function readRemoteSnapshotFromMetaDir(
  metaDir: string,
  config: S3SyncConfig
): Promise<SyncManifest> {
  const snapshotPath = path.join(metaDir, SYNC_REMOTE_SNAPSHOT_FILENAME)
  const storageIdPath = path.join(metaDir, SYNC_STORAGE_ID_FILENAME)
  const empty = createEmptySyncManifest()

  if (!fs.existsSync(snapshotPath) || !fs.existsSync(storageIdPath)) {
    return empty
  }

  try {
    const savedId = (await fs.promises.readFile(storageIdPath, 'utf8')).trim()
    if (!isCompatibleIncrementalSyncStorageId(savedId, config)) {
      return empty
    }
    const raw = await fs.promises.readFile(snapshotPath, 'utf8')
    return JSON.parse(raw) as SyncManifest
  } catch {
    return empty
  }
}

export async function writeRemoteSnapshotToMetaDir(
  metaDir: string,
  config: S3SyncConfig,
  manifest: SyncManifest
): Promise<void> {
  const snapshotPath = path.join(metaDir, SYNC_REMOTE_SNAPSHOT_FILENAME)
  const storageIdPath = path.join(metaDir, SYNC_STORAGE_ID_FILENAME)
  await fs.promises.mkdir(metaDir, { recursive: true })
  await fs.promises.writeFile(snapshotPath, JSON.stringify(manifest, null, 2), 'utf8')
  await fs.promises.writeFile(storageIdPath, getIncrementalSyncStorageId(config), 'utf8')
}

export async function readVaultIdToNameMapFromSyncRoot(
  syncRoot: string
): Promise<Record<string, string>> {
  const registryPath = path.join(syncRoot, 'vault_registry.json')
  try {
    const raw = await fs.promises.readFile(registryPath, 'utf8')
    return parseVaultIdToNameMap(JSON.parse(raw))
  } catch {
    return {}
  }
}

export async function readLastRemoteVaultsFromMetaDir(
  metaDir: string,
  config: S3SyncConfig
): Promise<LastRemoteVaultsSnapshot> {
  const vaultsPath = path.join(metaDir, SYNC_REMOTE_VAULTS_FILENAME)
  const storageIdPath = path.join(metaDir, SYNC_STORAGE_ID_FILENAME)
  const empty = createEmptyLastRemoteVaultsSnapshot(0)

  if (!fs.existsSync(vaultsPath) || !fs.existsSync(storageIdPath)) return empty

  try {
    const savedId = (await fs.promises.readFile(storageIdPath, 'utf8')).trim()
    if (!isCompatibleIncrementalSyncStorageId(savedId, config)) {
      return empty
    }
    const raw = await fs.promises.readFile(vaultsPath, 'utf8')
    return parseLastRemoteVaultsSnapshot(JSON.parse(raw))
  } catch {
    return empty
  }
}

export async function writeLastRemoteVaultsToMetaDir(
  metaDir: string,
  map: Record<string, string>
): Promise<void> {
  const vaultsPath = path.join(metaDir, SYNC_REMOTE_VAULTS_FILENAME)
  const snapshot = serializeLastRemoteVaultsSnapshot(map)
  await fs.promises.mkdir(metaDir, { recursive: true })
  await fs.promises.writeFile(vaultsPath, JSON.stringify(snapshot, null, 2), 'utf8')
}

export async function uploadSyncedFileToCloud(params: {
  relPath: string
  options?: { localEntry?: ManifestEntry | null; remoteEntry?: ManifestEntry | null }
  resolveSyncFullPath: (relPath: string) => Promise<string>
  fileHashCache: Map<string, { size: number; mtimeMs: number; ctimeMs: number; hash: string }>
  trustedSyncedHashes: Map<string, { size: number; mtimeMs: number; ctimeMs: number; hash: string }>
  computeFileHash: (fullPath: string) => Promise<string>
  cloudClient: ICloudSyncClient
}): Promise<boolean> {
  const {
    relPath,
    options,
    resolveSyncFullPath,
    fileHashCache,
    trustedSyncedHashes,
    computeFileHash,
    cloudClient
  } = params
  if (
    isSqliteRuntimeSyncPath(relPath) ||
    isJsonlShardsManifestSyncPath(relPath) ||
    isIncrementalSyncTempFilePath(relPath)
  ) {
    console.warn(`[ThreeWaySync] Skipping local-only sync file upload: ${relPath}`)
    return false
  }
  const fullPath = await resolveSyncFullPath(relPath)
  if (!fs.existsSync(fullPath)) {
    console.warn(`[ThreeWaySync] Local file vanished before upload, skipping: ${relPath}`)
    return false
  }

  const normalizedRel = relPath.replace(/\\/g, '/')
  let clientContentHash = options?.localEntry?.hash
  let clientMtimeMs = options?.localEntry?.lastModified

  if (!clientContentHash || clientMtimeMs === undefined) {
    try {
      const stat = await fs.promises.stat(fullPath)
      clientMtimeMs = Math.trunc(stat.mtimeMs)
      const cached = fileHashCache.get(normalizedRel) ?? fileHashCache.get(relPath)
      if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) {
        clientContentHash = cached.hash
      } else {
        clientContentHash = await computeFileHash(fullPath)
      }
    } catch (err: unknown) {
      if (isIncrementalSyncLocalFileMissingError(err)) {
        console.warn(
          `[ThreeWaySync] Local file vanished during upload stat/hash, skipping: ${relPath}`
        )
        return false
      }
      // ignore stat/hash fallback failure; client can still read file directly
    }
  } else {
    clientMtimeMs = Math.trunc(clientMtimeMs)
  }

  const expectedRevision =
    options && 'remoteEntry' in options && options.remoteEntry === null
      ? 0
      : options?.remoteEntry?.revision
  try {
    await cloudClient.uploadFile(fullPath, normalizedRel, {
      ...(clientContentHash ? { clientContentHash } : {}),
      ...(clientMtimeMs !== undefined ? { clientMtimeMs } : {}),
      ...(expectedRevision !== undefined ? { expectedRevision } : {})
    })
  } catch (err: unknown) {
    if (isIncrementalSyncLocalFileMissingError(err)) {
      console.warn(`[ThreeWaySync] Local file vanished during upload read, skipping: ${relPath}`)
      return false
    }
    throw err
  }
  if (clientContentHash) {
    try {
      const postStat = await fs.promises.stat(fullPath)
      if (Math.trunc(postStat.mtimeMs) === clientMtimeMs) {
        trustedSyncedHashes.set(normalizedRel, {
          size: postStat.size,
          mtimeMs: postStat.mtimeMs,
          ctimeMs: postStat.ctimeMs,
          hash: clientContentHash
        })
      }
    } catch {
      // ignore post-upload stat failure
    }
  }
  return true
}

/** 将待覆盖/删除的本地文件写入安全磁盘备份（优先归入活跃小窝 `.versions`，跨小窝落到 `.baishou/sync-conflict-backups`） */
export async function backupLocalSyncedFileToDisk(params: {
  relPath: string
  fullPath: string
  syncRoot: string
  activeVaultPath?: string | null
  versionManager?: IVersionManager
}): Promise<void> {
  const { relPath, fullPath, syncRoot, activeVaultPath, versionManager } = params
  if (!fs.existsSync(fullPath) || isIncrementalSyncConflictBackupPath(relPath)) return

  if (versionManager && activeVaultPath) {
    const relToVault = path.relative(activeVaultPath, fullPath)
    const isInsideActiveVault =
      relToVault.length > 0 && !relToVault.startsWith('..') && !path.isAbsolute(relToVault)
    if (isInsideActiveVault) {
      try {
        await versionManager.backup(relToVault.replace(/\\/g, '/'))
        return
      } catch {
        // 活跃小窝版本管理器失败时降级写入同步根安全备份目录
      }
    }
  }

  try {
    const bakDir = path.join(syncRoot, '.baishou', 'sync-conflict-backups')
    await fs.promises.mkdir(bakDir, { recursive: true })
    const safeName = relPath.replace(/[\\/]/g, '__')
    await fs.promises.copyFile(fullPath, path.join(bakDir, `${Date.now()}_${safeName}`))
  } catch {
    // 磁盘备份兜底失败不阻断同步主流程
  }
}

export async function removeLocalSyncedFile(
  relPath: string,
  fullPath: string,
  versionManager?: IVersionManager,
  options?: { syncRoot?: string; activeVaultPath?: string | null }
): Promise<void> {
  if (!fs.existsSync(fullPath)) return
  if (options?.syncRoot) {
    await backupLocalSyncedFileToDisk({
      relPath,
      fullPath,
      syncRoot: options.syncRoot,
      activeVaultPath: options.activeVaultPath,
      versionManager
    })
  } else if (!isIncrementalSyncConflictBackupPath(relPath)) {
    try {
      const ext = path.extname(fullPath)
      const base = fullPath.slice(0, -ext.length || undefined)
      await fs.promises.copyFile(fullPath, `${base}.conflict-${Date.now()}${ext}`)
    } catch {}
  }
  fs.unlinkSync(fullPath)
}
