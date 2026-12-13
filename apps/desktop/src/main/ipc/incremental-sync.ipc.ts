import i18n from 'i18next'
import { ipcMain } from 'electron'
import {
  INCREMENTAL_SYNC_PROGRESS_THROTTLE_MS,
  createThrottledSyncProgressPublisher,
  isSeamlessAutoSyncAllowedForTarget,
  normalizeIncrementalSyncConfigFields,
  type IncrementalSyncResult,
  type S3SyncConfig
} from '@baishou/shared'
import { IncrementalS3Client } from '../services/incremental-s3.client'
import { IncrementalWebDavClient } from '../services/incremental-webdav.client'
import { baishouCloudRealtimeService } from '../services/baishou-cloud-realtime.service'
import { baishouCloudSessionStore } from '../services/baishou-cloud-session.store'
import { pathService } from './vault.ipc'
import { registerBaiShouCloudIPC } from './baishou-cloud.ipc'
import {
  createSyncService,
  ensureSyncServicesInitialized,
  getDefaultSyncConfig,
  getOrchestrator,
  getSyncService,
  peekSyncService,
  resetSyncService
} from './incremental-sync-service.factory'
import {
  afterIncrementalSync,
  flushPendingAgentSessionsBeforeSync,
  reconcileAgentAvatarsBeforeScan,
  registerIncrementalSyncPlanIPC
} from './incremental-sync-plan.ipc'

export {
  INCREMENTAL_SYNC_PROGRESS_THROTTLE_MS,
  createThrottledSyncProgressPublisher,
  resetSyncService
}

function hydrateBaiShouCloudConfigState(cfg: S3SyncConfig): S3SyncConfig {
  const sessionState = baishouCloudSessionStore.getSessionState()
  const effectiveUrl = sessionState.loggedIn
    ? sessionState.apiBaseUrl
    : cfg.cloudApiBaseUrl || sessionState.apiBaseUrl
  return {
    ...cfg,
    cloudApiBaseUrl: effectiveUrl,
    cloudReady: baishouCloudSessionStore.isSyncReady(effectiveUrl)
  }
}

export function registerIncrementalSyncIPC() {
  registerIncrementalSyncPlanIPC()
  registerBaiShouCloudIPC()

  ipcMain.handle('incrementalSync:getConfig', async () => {
    await ensureSyncServicesInitialized()
    const service = peekSyncService()
    if (service) {
      const cfg = await service.getConfig()
      return hydrateBaiShouCloudConfigState(cfg)
    }
    return hydrateBaiShouCloudConfigState(getDefaultSyncConfig())
  })

  ipcMain.handle('incrementalSync:updateConfig', async (_, config: Partial<S3SyncConfig>) => {
    const merged = normalizeIncrementalSyncConfigFields({
      ...getDefaultSyncConfig(),
      ...config
    })
    if (merged.target === 'baishou-cloud') {
      const sessionState = baishouCloudSessionStore.getSessionState()
      if (sessionState.loggedIn) {
        merged.cloudApiBaseUrl = sessionState.apiBaseUrl
      } else if (merged.cloudApiBaseUrl) {
        merged.cloudApiBaseUrl = baishouCloudSessionStore.setApiBaseUrl(merged.cloudApiBaseUrl)
      }
    }
    const service = await createSyncService(merged)
    await service.updateConfig(merged)
    if (!isSeamlessAutoSyncAllowedForTarget(merged.target) || !merged.enabled) {
      baishouCloudRealtimeService.stop()
    } else {
      baishouCloudRealtimeService.notifyServerReachable()
    }
    return { success: true }
  })

  ipcMain.handle('incrementalSync:testConnection', async (_, config?: Partial<S3SyncConfig>) => {
    const syncRoot = await pathService.getRootDirectory()
    let clientToTest: IncrementalS3Client | IncrementalWebDavClient
    if (config) {
      const merged = normalizeIncrementalSyncConfigFields({
        ...getDefaultSyncConfig(),
        ...config
      })
      if (merged.target === 'baishou-cloud') {
        const cloudClient = baishouCloudSessionStore.createIncrementalSyncClient(
          merged.cloudApiBaseUrl || merged.endpoint || undefined,
          merged.cloudAccessToken || merged.accessKey || undefined,
          merged.cloudDekHex || merged.secretKey || undefined
        )
        cloudClient.setVaultPath(syncRoot)
        await cloudClient.getSyncHead()
        baishouCloudRealtimeService.notifyServerReachable?.()
        return true
      }
      if (merged.target === 'webdav' && merged.webdavUrl) {
        clientToTest = new IncrementalWebDavClient(
          merged.webdavUrl,
          merged.accessKey,
          merged.secretKey,
          merged.path,
          merged.chunkConcurrency
        )
      } else {
        clientToTest = new IncrementalS3Client(
          merged.endpoint,
          merged.region,
          merged.bucket,
          merged.accessKey,
          merged.secretKey,
          merged.path
        )
      }
      clientToTest.setVaultPath(syncRoot)
    } else {
      const ok = await (await getSyncService()).testConnection()
      if (!ok) {
        throw new Error(
          i18n.t(
            'auto.apps.desktop.src.main.ipc.incremental.sync.ipc.L270',
            '连接测试失败，请检查配置信息'
          )
        )
      }
      return true
    }

    await clientToTest.listFiles()
    return true
  })

  ipcMain.handle('incrementalSync:sync', async (event, runOptions) => {
    await flushPendingAgentSessionsBeforeSync('full')
    const service = await getSyncService()
    service.clearPreparedManifestCache()
    const remoteManifest = await service.getRemoteManifest()
    await reconcileAgentAvatarsBeforeScan(Object.keys(remoteManifest.removed ?? {}))
    const progressPublisher = createThrottledSyncProgressPublisher((progress) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send('incrementalSync:progress', progress)
      }
    })
    let result: Awaited<ReturnType<Awaited<ReturnType<typeof getOrchestrator>>['sync']>>
    try {
      result = await (
        await getOrchestrator()
      ).sync((progress) => {
        progressPublisher.publish(progress)
      }, runOptions)
      progressPublisher.flush()
    } catch (err) {
      progressPublisher.cancel()
      const partialResult = (err as { partialResult?: IncrementalSyncResult })?.partialResult
      if (partialResult) {
        await afterIncrementalSync(partialResult).catch(() => {})
      }
      throw err
    }
    await afterIncrementalSync(result)
    return result
  })

  ipcMain.handle('incrementalSync:getLocalManifest', async () => {
    return (await getSyncService()).getLocalManifest()
  })

  ipcMain.handle('incrementalSync:getRemoteManifest', async () => {
    return (await getSyncService()).getRemoteManifest()
  })

  ipcMain.handle('incrementalSync:refreshLocalManifest', async () => {
    return (await getSyncService()).refreshLocalManifest()
  })

  ipcMain.handle('incrementalSync:getLastSyncConflicts', async () => {
    return (await getSyncService()).getLastSyncConflicts()
  })

  ipcMain.handle('incrementalSync:getSyncHistory', async (_, limit?: number) => {
    return (await getOrchestrator()).getSyncHistory(limit)
  })

  ipcMain.handle('incrementalSync:getLastSyncSummary', async () => {
    return (await getOrchestrator()).getSyncHistory(1).then((logs) => {
      if (logs.length > 0 && logs[0]!.success) {
        return logs[0]!.summary
      }
      return null
    })
  })
}
