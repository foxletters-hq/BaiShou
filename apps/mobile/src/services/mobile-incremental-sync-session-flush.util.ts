import i18n from 'i18next'
import type {
  IArchiveService,
  IFileSystem,
  IStoragePathService,
  SessionManagerService
} from '@baishou/core-mobile'
import type { S3SyncConfig } from '@baishou/shared'
import type { MobileIncrementalProgress } from './mobile-incremental-engine'
import { testS3, testWebDav, uploadS3, uploadWebDav } from './mobile-incremental-sync-config.util'

export async function prepareMobileSessionsForSyncScan(params: {
  sessionManager?: SessionManagerService
  pathService: IStoragePathService
  fileSystem: IFileSystem
  activeVaultName?: string | null
  diskVaultNames?: string[] | null
  mode?: 'full' | 'pending-only'
}): Promise<{
  flushed: number
  pendingFlushed: boolean
  diskChanged: boolean
}> {
  const { sessionManager, pathService, fileSystem, activeVaultName, diskVaultNames, mode } = params
  if (!sessionManager) {
    return { flushed: 0, pendingFlushed: false, diskChanged: false }
  }
  try {
    let vaultName = activeVaultName ?? null
    if (!vaultName) {
      const pathWithContext = pathService as IStoragePathService & {
        getActiveVaultNameForContext?: () => Promise<string>
      }
      if (typeof pathWithContext.getActiveVaultNameForContext === 'function') {
        vaultName = await pathWithContext.getActiveVaultNameForContext()
      }
    }

    let vaultNames = [...(diskVaultNames ?? [])]
    if (vaultNames.length === 0) {
      try {
        const { listDiskVaultFolderNames } = await import('@baishou/core-mobile')
        const syncRoot = await pathService.getRootDirectory()
        vaultNames = await listDiskVaultFolderNames(fileSystem, syncRoot)
      } catch (e) {
        console.warn('[IncrementalSync][SessionFlush] list-disk-vaults-failed', {
          error: e instanceof Error ? e.message : String(e)
        })
      }
    }

    const result = await sessionManager.ensureSessionsFlushedToDisk({
      activeVaultName: vaultName,
      diskVaultNames: vaultNames,
      mode: mode ?? 'full'
    })
    return {
      flushed: result.flushed,
      pendingFlushed: result.pendingFlushed,
      diskChanged: result.flushed > 0 || result.pendingFlushed
    }
  } catch (e: unknown) {
    console.warn('[IncrementalSync][SessionFlush] prepare-failed', {
      error: e instanceof Error ? e.message : String(e)
    })
    return { flushed: 0, pendingFlushed: false, diskChanged: false }
  }
}

export async function executeMobileZipUploadBackup(params: {
  config: S3SyncConfig
  archiveService: IArchiveService
  pathService: IStoragePathService
  fileSystem: IFileSystem
  onProgress?: (progress: MobileIncrementalProgress) => void
}): Promise<{
  uploaded: number
  downloaded: number
  conflicts: number
  skipped: number
  failed: number
  duration: number
}> {
  const { config, archiveService, pathService, fileSystem, onProgress } = params
  const startedAt = Date.now()
  onProgress?.({
    current: 0,
    total: 3,
    statusText: i18n.t(
      'auto.apps.mobile.src.services.mobile.incremental.sync.service.L433',
      '打包数据文件...'
    )
  })
  const zipPath = await archiveService.exportToTempFile()
  if (!zipPath) {
    throw new Error(
      i18n.t(
        'auto.apps.mobile.src.services.mobile.incremental.sync.service.L436',
        '生成 vault 归档失败'
      )
    )
  }

  const remoteName = `BaiShou_IncrementalSync_${Date.now()}.zip`
  onProgress?.({
    current: 1,
    total: 3,
    statusText: i18n.t(
      'auto.apps.mobile.src.services.mobile.incremental.sync.service.L440',
      '连接远端...'
    )
  })

  try {
    if (config.target === 'webdav') {
      const syncRoot = await pathService.getRootDirectory()
      await testWebDav(config, fileSystem, syncRoot)
      onProgress?.({ current: 2, total: 3, statusText: `上传 ${remoteName}...` })
      await uploadWebDav(config, zipPath, remoteName)
    } else {
      await testS3(config)
      onProgress?.({ current: 2, total: 3, statusText: `上传 ${remoteName}...` })
      await uploadS3(config, zipPath, remoteName)
    }
  } finally {
    try {
      await fileSystem.unlink(zipPath)
    } catch {
      // ignore cleanup errors
    }
  }

  onProgress?.({
    current: 3,
    total: 3,
    statusText: i18n.t('auto.apps.mobile.src.services.mobile.incremental.sync.service.L460', '完成')
  })

  return {
    uploaded: 1,
    downloaded: 0,
    conflicts: 0,
    skipped: 0,
    failed: 0,
    duration: Math.max(0, Date.now() - startedAt)
  }
}
