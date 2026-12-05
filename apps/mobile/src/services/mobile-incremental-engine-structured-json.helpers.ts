import type { IFileSystem } from '@baishou/core-mobile'
import {
  extractVaultDirNamesFromManifestVaultMeta,
  extractVaultDirNamesFromRegistryRaw,
  isFileTooLargeForPlanError,
  isSyncRevisionConflictError,
  mergeVaultRegistryJsonText,
  mergeVaultSettingsOverridesJsonText,
  VAULT_REGISTRY_FILENAME,
  type SyncManifest,
  type threeWayMerge
} from '@baishou/shared'
import { getAppCacheDirectory } from './mobile-app-paths'
import type { MobileIncrementalCloudClient } from './mobile-incremental-cloud.client'
import { joinIncrementalPath } from './mobile-incremental-engine-path.util'
import type { MobileIncrementalProgress } from './mobile-incremental-engine.types'
import type { MobileIncrementalEngineWorker } from './mobile-incremental-engine.worker'

export function mapDecisionProgress(
  completed: number,
  total: number,
  d: ReturnType<typeof threeWayMerge>[number]
): MobileIncrementalProgress {
  const base: MobileIncrementalProgress = {
    phase: 'syncing',
    current: completed,
    total,
    fileName: d.filePath
  }
  switch (d.type) {
    case 'upload':
      return { ...base, action: 'upload' }
    case 'download':
      return { ...base, action: 'download' }
    case 'delete-remote':
    case 'delete-local':
      return { ...base, action: 'delete' }
    case 'skip':
      return { ...base, action: 'skip' }
    case 'conflict-resolved':
      return { ...base, action: d.direction === 'upload' ? 'upload' : 'download' }
    default:
      return base
  }
}

/**
 * 读取移动端存储根 `vault_registry.json` 中的已登记小窝目录名集合。
 * 若注册表尚不存在或无效，返回 `null` 回退兼容模式。
 */
export async function loadRegisteredMobileVaultDirNames(
  fileSystem: IFileSystem,
  syncRoot: string
): Promise<Set<string> | null> {
  const registryPath = joinIncrementalPath(syncRoot, VAULT_REGISTRY_FILENAME)
  try {
    if (!(await fileSystem.exists(registryPath))) return null
    const raw = await fileSystem.readFile(registryPath)
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed) || parsed.length === 0) return null
    const dirs = extractVaultDirNamesFromRegistryRaw(parsed)
    return dirs.size > 0 ? dirs : null
  } catch {
    return null
  }
}

/**
 * 汇总移动端严格白名单模式下的有效同步小窝目录集合：
 * 本地注册表 ∪ 上次同步快照工作区 ∪ 远端 `vault.json` 元数据目录 ∪ 远端 `vault_registry.json`。
 */
export async function resolveMobileEffectiveSyncAllowedVaultDirs(
  worker: MobileIncrementalEngineWorker,
  client: MobileIncrementalCloudClient,
  syncRoot: string,
  localManifest: SyncManifest,
  remoteManifest: SyncManifest,
  lastRemoteVaults: Record<string, string>
): Promise<Set<string> | null> {
  const localAllowed = await loadRegisteredMobileVaultDirNames(worker.host.fileSystem, syncRoot)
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
    const tmp = `${getAppCacheDirectory()}baishou-remote-registry-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`
    try {
      await client.downloadFile(VAULT_REGISTRY_FILENAME, tmp)
      const raw = await worker.host.fileSystem.readFile(tmp)
      const parsed = JSON.parse(raw)
      for (const dirName of extractVaultDirNamesFromRegistryRaw(parsed)) {
        allowed.add(dirName)
      }
    } catch {
      // 远端注册表暂不可读时回退已收集的本地 + 远端 vault.json 集合
    } finally {
      await worker.host.fileSystem.unlink(tmp).catch(() => undefined)
    }
  }

  return allowed
}

/**
 * 移动端对 `vault_registry.json` 与 `.baishou/settings/vault_overrides.json` 执行三向结构化合并。
 */
export async function mergeMobileStructuredJsonConflict(
  worker: MobileIncrementalEngineWorker,
  client: MobileIncrementalCloudClient,
  syncRoot: string,
  relPath: string,
  fullPath: string,
  kind: 'vault_registry' | 'vault_overrides',
  lastRemoteVaults: Record<string, string>,
  expectedRevision?: number
): Promise<boolean> {
  if (!(await worker.host.fileSystem.exists(fullPath))) return false
  const tmp = `${getAppCacheDirectory()}baishou-json-merge-${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`
  const revisionHint = expectedRevision !== undefined ? { expectedRevision } : undefined

  try {
    await client.downloadFile(relPath.replace(/\\/g, '/'), tmp)
    const [localRaw, remoteRaw] = await Promise.all([
      worker.host.fileSystem.readFile(fullPath),
      worker.host.fileSystem.readFile(tmp)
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

    await worker.backupLocalFile(syncRoot, relPath)
    await worker.host.fileSystem.writeFile(fullPath, mergedText)
    await client.uploadFile(fullPath, relPath, revisionHint)
    return true
  } catch (e) {
    if (isSyncRevisionConflictError(e) || isFileTooLargeForPlanError(e)) {
      throw e
    }
    console.warn(`[MobileIncremental] Structured JSON merge failed for ${relPath}:`, e)
    return false
  } finally {
    await worker.host.fileSystem.unlink(tmp).catch(() => undefined)
  }
}
