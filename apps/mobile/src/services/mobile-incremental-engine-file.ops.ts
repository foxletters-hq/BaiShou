import type { IFileSystem, IStoragePathService } from '@baishou/core-mobile'
import {
  loadVaultExternalSyncMounts,
  parseJournalMarkdown,
  sanitizeVaultDirectoryName
} from '@baishou/core-mobile'
import {
  isIncrementalSyncRemoteFileNotFoundError,
  isIncrementalSyncTempFilePath,
  isJsonlShardsManifestSyncPath,
  isSqliteRuntimeSyncPath,
  logger,
  parseCloudDiaryRelPath,
  parseVaultRegistryEntries,
  VAULT_REGISTRY_FILENAME,
  type VaultExternalSyncMount
} from '@baishou/shared'
import {
  captureMobileDiarySnapshot,
  type MobileLocalSnapshotReason
} from '../screens/DiaryScreen/diary-local-history.util'
import { MobileIncrementalCloudClient } from './mobile-incremental-cloud.client'
import { resolveMobileIncrementalSyncFullPath } from './mobile-incremental-sync-path.util'
import { joinIncrementalPath } from './mobile-incremental-engine-path.util'
import { loadRegisteredMobileVaultDirNames } from './mobile-incremental-engine-structured-json.helpers'

export async function downloadIncrementalSyncFile(
  fileSystem: IFileSystem,
  client: MobileIncrementalCloudClient,
  relPath: string,
  fullPath: string,
  size: number
): Promise<boolean> {
  if (
    isSqliteRuntimeSyncPath(relPath) ||
    isJsonlShardsManifestSyncPath(relPath) ||
    isIncrementalSyncTempFilePath(relPath)
  ) {
    return false
  }
  try {
    await client.downloadFile(relPath, fullPath, size > 0 ? size : undefined)
    return await fileSystem.exists(fullPath)
  } catch (error) {
    if (isIncrementalSyncRemoteFileNotFoundError(error)) {
      console.warn(`[MobileIncremental] Remote file missing, skip download: ${relPath}`)
      return false
    }
    throw error
  }
}

async function resolveMobileHistoryVaultKeyForDir(
  fileSystem: IFileSystem,
  syncRoot: string,
  vaultDirName: string
): Promise<string> {
  try {
    const registryPath = joinIncrementalPath(syncRoot, VAULT_REGISTRY_FILENAME)
    if (await fileSystem.exists(registryPath)) {
      const raw = await fileSystem.readFile(registryPath)
      const entries = parseVaultRegistryEntries(JSON.parse(raw))
      const matched = entries.find(
        (entry) =>
          entry.name === vaultDirName || sanitizeVaultDirectoryName(entry.name) === vaultDirName
      )
      if (matched?.id) return matched.id
    }
  } catch {
    // ignore registry lookup failure and fall back to sanitized dir name
  }
  return sanitizeVaultDirectoryName(vaultDirName) || vaultDirName || 'Personal'
}

export async function backupIncrementalLocalFile(
  fileSystem: IFileSystem,
  src: string,
  syncRoot: string,
  relPath: string,
  options?: {
    pathService?: IStoragePathService
    reason?: MobileLocalSnapshotReason
  }
): Promise<void> {
  if (!(await fileSystem.exists(src))) return

  const parsedDiary = parseCloudDiaryRelPath(relPath)
  if (parsedDiary?.dateKey && options?.pathService) {
    try {
      const rawMarkdown = await fileSystem.readFile(src)
      if (/\S/.test(rawMarkdown)) {
        const [baseDir, vaultKey] = await Promise.all([
          options.pathService.getGlobalRegistryDirectory(),
          resolveMobileHistoryVaultKeyForDir(fileSystem, syncRoot, parsedDiary.vaultDirName)
        ])
        const parsed = parseJournalMarkdown(rawMarkdown, parsedDiary.dateKey)
        await captureMobileDiarySnapshot({
          fileSystem,
          baseDir,
          vaultKey,
          dateStr: parsedDiary.dateKey,
          content: parsed ? parsed.content : rawMarkdown,
          tags: parsed ? parsed.tags : [],
          weather: parsed?.weather,
          mood: parsed?.mood,
          isFavorite: parsed?.isFavorite,
          reason: options.reason ?? 'sync-conflict',
          journalFilePath: src
        })
      }
    } catch (err) {
      logger.warn(
        '[MobileIncremental] Failed to capture local diary history snapshot before overwrite',
        {
          relPath,
          error: err instanceof Error ? err.message : String(err)
        }
      )
    }
  }

  const bakDir = joinIncrementalPath(syncRoot, '.baishou', 'sync-conflict-backups')
  if (!(await fileSystem.exists(bakDir))) {
    await fileSystem.mkdir(bakDir, { recursive: true })
  }
  const safeName = relPath.replace(/[\\/]/g, '__')
  const backupFile = joinIncrementalPath(bakDir, `${Date.now()}_${safeName}`)
  await fileSystem.copyFile(src, backupFile)
}

export async function resolveIncrementalSyncFullPath(
  fileSystem: IFileSystem,
  syncRoot: string,
  relPath: string,
  mounts: VaultExternalSyncMount[]
): Promise<string> {
  return resolveMobileIncrementalSyncFullPath(fileSystem, syncRoot, relPath, mounts)
}

export async function loadExternalSyncMounts(
  fileSystem: IFileSystem,
  syncRoot: string,
  cached: VaultExternalSyncMount[] | null,
  setCached: (v: VaultExternalSyncMount[]) => void
): Promise<VaultExternalSyncMount[]> {
  if (!cached) {
    const allowedVaultDirs = await loadRegisteredMobileVaultDirNames(fileSystem, syncRoot)
    const next = await loadVaultExternalSyncMounts(fileSystem, syncRoot, allowedVaultDirs)
    setCached(next)
    return next
  }
  return cached
}
