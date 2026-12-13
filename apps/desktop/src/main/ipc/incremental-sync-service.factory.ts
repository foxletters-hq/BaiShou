import * as fs from 'fs'
import * as path from 'path'
import {
  ThreeWaySyncService,
  SyncOrchestrator,
  OperationLogService,
  sanitizeVaultDirectoryName,
  type IIncrementalSyncService,
  type SyncLocalFileBackupHook
} from '@baishou/core-desktop'
import {
  DEFAULT_INCREMENTAL_SYNC_CLOUD_PATH,
  deriveLegacyVaultId,
  logger,
  parseCloudDiaryRelPath,
  resolveSyncDeviceId,
  migrateLegacyIncrementalSyncConfig,
  shouldRevokeBaiShouCloudAuth,
  type S3SyncConfig
} from '@baishou/shared'
import { IncrementalS3Client } from '../services/incremental-s3.client'
import { IncrementalWebDavClient } from '../services/incremental-webdav.client'
import { IncrementalBaiShouCloudClient } from '../services/incremental-baishou-cloud.client'
import { baishouCloudSessionStore } from '../services/baishou-cloud-session.store'
import { pathService } from './vault.ipc'
import { getGitService } from './git-sync.ipc'

let syncService: IIncrementalSyncService | null = null
let orchestrator: SyncOrchestrator | null = null
let volatileCloudCredentials: {
  cloudAccessToken?: string
  cloudRefreshToken?: string
  cloudDekHex?: string
} = {}

baishouCloudSessionStore.onAuthCleared(() => {
  volatileCloudCredentials = {}
})

export function peekVolatileCloudCredentialsForTesting(): {
  cloudAccessToken?: string
  cloudRefreshToken?: string
  cloudDekHex?: string
} {
  return { ...volatileCloudCredentials }
}

export function getDefaultSyncConfig(): S3SyncConfig {
  return {
    enabled: false,
    endpoint: '',
    region: '',
    bucket: '',
    path: DEFAULT_INCREMENTAL_SYNC_CLOUD_PATH,
    accessKey: '',
    secretKey: '',
    fileConcurrency: 5,
    chunkConcurrency: 5,
    maxDivergencePercent: 100
  }
}

async function resolveSyncConfigFile(): Promise<string | null> {
  const root = await pathService.getRootDirectory()
  const vaultPath = await pathService.getActiveVaultPath()
  const configPath = await migrateLegacyIncrementalSyncConfig(root, vaultPath, {
    exists: (p) => fs.existsSync(p),
    read: (p) => fs.promises.readFile(p, 'utf8'),
    write: (p, content) => fs.promises.writeFile(p, content, 'utf8'),
    unlink: (p) => fs.promises.unlink(p)
  })
  return fs.existsSync(configPath) ? configPath : null
}

export async function ensureSyncServicesInitialized(): Promise<void> {
  if (syncService) return

  const configPath = await resolveSyncConfigFile()
  if (!configPath) return

  try {
    const raw = await fs.promises.readFile(configPath, 'utf8')
    const saved = JSON.parse(raw) as Partial<S3SyncConfig>
    const service = await createSyncService(saved as S3SyncConfig)
    await service.getConfig()
  } catch {
    // 配置损坏时保持未初始化，由 updateConfig 或 UI 重新保存
  }
}

export function peekSyncService(): IIncrementalSyncService | null {
  return syncService
}

export async function getSyncService(): Promise<IIncrementalSyncService> {
  await ensureSyncServicesInitialized()
  if (!syncService) {
    throw new Error('Incremental sync service not initialized. Please update config first.')
  }
  return syncService
}

export async function getOrchestrator(): Promise<SyncOrchestrator> {
  await ensureSyncServicesInitialized()
  if (!orchestrator) {
    throw new Error('Sync orchestrator not initialized. Please update config first.')
  }
  return orchestrator
}

async function resolveDesktopDeviceId(syncMetaDir: string): Promise<string> {
  return resolveSyncDeviceId('desktop', syncMetaDir, {
    exists: (p) => fs.existsSync(p),
    read: (p) => fs.promises.readFile(p, 'utf8'),
    write: (p, content) => fs.promises.writeFile(p, content, 'utf8'),
    mkdir: async (p) => {
      await fs.promises.mkdir(p, { recursive: true })
    }
  })
}

function createConfiguredSyncClient(
  config: S3SyncConfig
): IncrementalS3Client | IncrementalWebDavClient | IncrementalBaiShouCloudClient {
  if (config.target === 'baishou-cloud') {
    const sessionData = baishouCloudSessionStore.getData()
    const baseUrl = config.cloudApiBaseUrl || config.endpoint || sessionData.apiBaseUrl || ''
    const hasSessionAuth = Boolean(
      sessionData.user || sessionData.accessToken || sessionData.refreshToken
    )
    const accessToken = hasSessionAuth ? sessionData.accessToken : ''
    const dekHex = hasSessionAuth
      ? baishouCloudSessionStore.getDekHex() ||
        config.cloudDekHex ||
        volatileCloudCredentials.cloudDekHex ||
        config.secretKey ||
        ''
      : ''
    const deviceMeta = baishouCloudSessionStore.getDeviceMetadata()

    // 官方云在服务端按 userId 强隔离，强制 basePath = ''；若 sessionStore 已无登录态，严禁回退残留 fallbackAccessToken
    return new IncrementalBaiShouCloudClient(baseUrl, accessToken, dekHex, '', undefined, {
      getAccessToken: async () => {
        const latest = baishouCloudSessionStore.getData()
        if (!latest.user && !latest.accessToken && !latest.refreshToken) {
          return ''
        }
        return await baishouCloudSessionStore.ensureFreshAccessToken(baseUrl)
      },
      onTokenRefresh: (failedToken) =>
        baishouCloudSessionStore.refreshAccessTokenViaServer(baseUrl, failedToken),
      onAuthRevoked: (reason) => {
        if (!shouldRevokeBaiShouCloudAuth(401, reason.code)) return
        volatileCloudCredentials = {}
        baishouCloudSessionStore.broadcastAuthRevoked(reason)
      },
      clientPlatform: deviceMeta.platform,
      clientVersion: deviceMeta.appVersion
    })
  }
  if (config.target === 'webdav') {
    return new IncrementalWebDavClient(
      config.webdavUrl || '',
      config.accessKey || '',
      config.secretKey || '',
      config.path || '',
      config.chunkConcurrency
    )
  }
  return new IncrementalS3Client(
    config.endpoint || '',
    config.region || '',
    config.bucket || '',
    config.accessKey || '',
    config.secretKey || '',
    config.path || '',
    config.chunkConcurrency
  )
}

const captureDesktopDiaryBeforeSyncOverwrite: SyncLocalFileBackupHook = async ({
  relPath,
  fullPath,
  reason
}) => {
  const parsed = parseCloudDiaryRelPath(relPath)
  if (!parsed?.dateKey) return
  try {
    const [rawMarkdown, stat] = await Promise.all([
      fs.promises.readFile(fullPath, 'utf8'),
      fs.promises.stat(fullPath)
    ])
    if (!/\S/.test(rawMarkdown)) return
    const [{ diaryLocalHistoryService }, { vaultService }] = await Promise.all([
      import('../services/diary-local-history.service'),
      import('./vault.ipc')
    ])
    const matchedVault = vaultService
      .getAllVaults()
      .find(
        (v) =>
          v.name === parsed.vaultDirName ||
          sanitizeVaultDirectoryName(v.name) === parsed.vaultDirName
      )
    const vaultId = matchedVault?.id || deriveLegacyVaultId(parsed.vaultDirName)
    await diaryLocalHistoryService.captureRawMarkdownSnapshot({
      vaultId,
      dateStr: parsed.dateKey,
      rawMarkdown,
      fileMtimeMs: stat.mtimeMs,
      reason:
        reason === 'delete-local'
          ? 'before-delete'
          : reason === 'conflict'
            ? 'sync-conflict'
            : 'cloud-sync'
    })
  } catch (err) {
    logger.warn('[IncrementalSync] Failed to capture desktop local diary history snapshot', {
      relPath,
      reason,
      error: err instanceof Error ? err.message : String(err)
    })
  }
}

export async function createSyncService(config: S3SyncConfig): Promise<IIncrementalSyncService> {
  if (config.cloudAccessToken !== undefined) {
    volatileCloudCredentials.cloudAccessToken = config.cloudAccessToken
  }
  if (config.cloudRefreshToken !== undefined) {
    volatileCloudCredentials.cloudRefreshToken = config.cloudRefreshToken
  }
  if (config.cloudDekHex !== undefined) {
    volatileCloudCredentials.cloudDekHex = config.cloudDekHex
  }

  const syncRoot = await pathService.getRootDirectory()
  const syncMetaDir = path.join(syncRoot, '.baishou')
  const deviceId = await resolveDesktopDeviceId(syncMetaDir)

  const client = createConfiguredSyncClient(config)
  client.setVaultPath(syncRoot)

  const { getVersionManager, getRawDataSourceManager } =
    await import('../services/raw-data-source.runtime')
  syncService = new ThreeWaySyncService(
    pathService,
    client,
    deviceId,
    getVersionManager(),
    () => getRawDataSourceManager(),
    captureDesktopDiaryBeforeSyncOverwrite
  )

  const logDir = path.join(syncMetaDir, 'sync-log')
  const logService = new OperationLogService(logDir)

  const gitService = getGitService()

  orchestrator = new SyncOrchestrator(syncService, logService, gitService, deviceId)

  return syncService
}

export async function refreshActiveBaiShouCloudSyncServiceIfNeeded(): Promise<void> {
  if (!syncService) return
  try {
    const cfg = await syncService.getConfig()
    if (cfg.target === 'baishou-cloud') {
      const refreshed = await createSyncService({
        ...cfg,
        cloudApiBaseUrl: cfg.cloudApiBaseUrl || baishouCloudSessionStore.getApiBaseUrl()
      })
      await refreshed.getConfig()
    }
  } catch {
    // ignore when vault/syncRoot is not yet initialized
  }
}

export function resetSyncService() {
  syncService = null
  orchestrator = null
  volatileCloudCredentials = {}
}
