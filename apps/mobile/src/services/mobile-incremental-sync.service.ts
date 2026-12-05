import i18n from 'i18next'
import {
  migrateLegacyIncrementalSyncConfig,
  sanitizeIncrementalSyncConfigForDisk,
  type S3SyncConfig,
  type IncrementalSyncRunOptions,
  type IncrementalSyncPlanPreview
} from '@baishou/shared'
import type {
  IFileSystem,
  IArchiveService,
  SettingsManagerService,
  AssistantManagerService,
  SessionManagerService,
  RawDataSourceManager,
  VaultService,
  IStoragePathService
} from '@baishou/core-mobile'
import {
  MobileIncrementalEngine,
  type MobileIncrementalProgress
} from './mobile-incremental-engine'
import { MobileIncrementalCloudClient } from './mobile-incremental-cloud.client'
import { hasRemoteManifestDrift } from './mobile-incremental-plan-reuse.util'
import type { MobileDataBootstrapper } from './mobile-bootstrapper.service'
import { emitSyncMutation } from '../cache/mobile-cache-coordinator'
import type { MobileIncrementalSyncOutcome } from './mobile-incremental-engine.types'
import {
  isConfigReady,
  normalizeVaultConfig,
  testS3,
  testWebDav,
  type VaultSyncConfig
} from './mobile-incremental-sync-config.util'
import { runMobileIncrementalAfterSync } from './mobile-incremental-sync-after.util'
import { vaultFileWatcher } from './vault-file-watcher.service'
import {
  executeMobileZipUploadBackup,
  prepareMobileSessionsForSyncScan
} from './mobile-incremental-sync-session-flush.util'

export type IncrementalSyncProgress = MobileIncrementalProgress

export type IncrementalSyncResult = {
  uploaded: number
  downloaded: number
  conflicts: number
  skipped: number
  failed: number
  deletedLocal?: number
  deletedRemote?: number
  duration?: number
  uploadedPaths?: string[]
  downloadedPaths?: string[]
  deletedLocalPaths?: string[]
  deletedRemotePaths?: string[]
  conflictedPaths?: string[]
  revisionConflicts?: string[]
}

export class MobileIncrementalSyncService {
  private readonly engine: MobileIncrementalEngine
  private onAfterSyncComplete?: () => void
  private postSyncMaintenancePromise: Promise<void> | null = null
  private postSyncProgressListener: ((progress: IncrementalSyncProgress) => void) | null = null
  private readonly pendingPreRegisteredVaults = new Set<string>()

  constructor(
    private readonly settingsManager: SettingsManagerService,
    private readonly archiveService: IArchiveService,
    private readonly pathService: IStoragePathService,
    private readonly fileSystem: IFileSystem,
    private readonly bootstrapper?: MobileDataBootstrapper,
    deviceId: string = `mobile-${Date.now()}`,
    onAfterSyncComplete?: () => void,
    private readonly assistantManager?: AssistantManagerService,
    private readonly sessionManager?: SessionManagerService,
    getRawDataSourceManager?: () => RawDataSourceManager | null,
    private readonly vaultService?: VaultService,
    private readonly ensureDiaryStackAligned?: () => Promise<boolean | void>,
    private readonly vaultAdoptionHooks?: {
      onVaultRegistryUpdated?: () => void
      switchVault?: (vaultName: string) => Promise<void>
    }
  ) {
    void this.assistantManager
    this.engine = new MobileIncrementalEngine(
      pathService,
      fileSystem,
      deviceId,
      getRawDataSourceManager
    )
    this.onAfterSyncComplete = onAfterSyncComplete
  }

  notePreRegisteredVaults(vaultNames: Iterable<string>): void {
    for (const name of vaultNames) {
      const trimmed = name.trim()
      if (trimmed) this.pendingPreRegisteredVaults.add(trimmed)
    }
  }

  notifyVaultRegistryUpdated(): void {
    this.vaultAdoptionHooks?.onVaultRegistryUpdated?.()
  }

  private consumePreRegisteredVaults(): string[] {
    if (this.pendingPreRegisteredVaults.size === 0) return []
    const items = [...this.pendingPreRegisteredVaults]
    this.pendingPreRegisteredVaults.clear()
    return items
  }

  setOnAfterSyncComplete(handler?: () => void): void {
    this.onAfterSyncComplete = handler
  }

  setPostSyncProgressListener(
    listener: ((progress: IncrementalSyncProgress) => void) | null
  ): void {
    this.postSyncProgressListener = listener
  }

  private reportPostSync(statusText: string, current: number, total: number): void {
    this.postSyncProgressListener?.({
      phase: 'finalizing',
      statusText,
      current,
      total
    })
  }

  private afterSyncComplete(
    outcome: MobileIncrementalSyncOutcome,
    releaseRagSuspend?: () => void
  ): void {
    emitSyncMutation('complete', 'incremental-sync')

    this.postSyncMaintenancePromise = runMobileIncrementalAfterSync(outcome, {
      settingsManager: this.settingsManager,
      pathService: this.pathService,
      fileSystem: this.fileSystem,
      vaultService: this.vaultService,
      bootstrapper: this.bootstrapper,
      sessionManager: this.sessionManager,
      reportPostSync: (statusText, current, total) =>
        this.reportPostSync(statusText, current, total),
      refreshCheckpointForPaths: (relPaths) => this.refreshCheckpointForPaths(relPaths),
      resolveActiveUserProfileSyncRelPath: () => this.resolveActiveUserProfileSyncRelPath(),
      ensureDiaryStackAligned: this.ensureDiaryStackAligned,
      onVaultRegistryUpdated: this.vaultAdoptionHooks?.onVaultRegistryUpdated,
      switchVault: this.vaultAdoptionHooks?.switchVault,
      preRegisteredVaults: this.consumePreRegisteredVaults(),
      onAfterSyncComplete: this.onAfterSyncComplete,
      releaseRagSuspend
    })
  }

  /** 收尾若写了同步树内文件，重算 hash 并更新 local/ancestor/远端 manifest */
  async refreshCheckpointForPaths(relPaths: string[]): Promise<void> {
    const config = await this.getConfig()
    if (!isConfigReady(config)) return
    await this.engine.refreshCheckpointForPaths(config, relPaths)
  }

  private async resolveActiveUserProfileSyncRelPath(): Promise<string | null> {
    try {
      const syncRoot = (await this.pathService.getRootDirectory()).replace(/\\/g, '/')
      const settingsDir = (await this.pathService.getGlobalSettingsDirectory()).replace(/\\/g, '/')
      const full = `${settingsDir.replace(/\/$/, '')}/user_profile.json`
      const root = syncRoot.replace(/\/$/, '')
      if (full === root || !full.startsWith(`${root}/`)) return null
      return full.slice(root.length + 1)
    } catch {
      return null
    }
  }

  /** 等待后台 resync / 头像等对账完成（传输已结束） */
  async awaitPostSyncMaintenance(): Promise<void> {
    const promise = this.postSyncMaintenancePromise
    if (!promise) return
    await promise
    if (this.postSyncMaintenancePromise === promise) {
      this.postSyncMaintenancePromise = null
    }
  }

  private async rootConfigPath(): Promise<string> {
    const root = await this.pathService.getRootDirectory()
    const vault = await this.pathService.getActiveVaultPath()
    return migrateLegacyIncrementalSyncConfig(root, vault, {
      exists: (p) => this.fileSystem.exists(p),
      read: (p) => this.fileSystem.readFile(p),
      write: (p, content) => this.fileSystem.writeFile(p, content),
      unlink: (p) => this.fileSystem.unlink(p)
    })
  }

  async getConfig(): Promise<S3SyncConfig> {
    const { mobileBaiShouCloudSessionStore } = await import('./mobile-baishou-cloud-session.store')
    const cloudSession = await mobileBaiShouCloudSessionStore.ensureLoaded()
    const hydrate = (cfg: S3SyncConfig): S3SyncConfig => {
      const url = cfg.cloudApiBaseUrl || cloudSession.apiBaseUrl
      return normalizeVaultConfig({
        ...cfg,
        cloudApiBaseUrl: url,
        cloudAccessToken: cloudSession.accessToken,
        cloudDekHex: cloudSession.dekHex,
        cloudReady: mobileBaiShouCloudSessionStore.isSyncReady(url)
      })
    }

    const configPath = await this.rootConfigPath()
    try {
      if (await this.fileSystem.exists(configPath)) {
        const raw = await this.fileSystem.readFile(configPath)
        const fromVault = JSON.parse(raw) as VaultSyncConfig
        return hydrate(normalizeVaultConfig(fromVault))
      }
    } catch {
      // fall through to defaults
    }
    return hydrate(normalizeVaultConfig(null))
  }

  async saveConfig(config: Partial<S3SyncConfig>): Promise<void> {
    const merged = normalizeVaultConfig({ ...(await this.getConfig()), ...config })
    if (merged.target === 'baishou-cloud' && merged.cloudApiBaseUrl) {
      const { mobileBaiShouCloudSessionStore } =
        await import('./mobile-baishou-cloud-session.store')
      await mobileBaiShouCloudSessionStore.setApiBaseUrl(merged.cloudApiBaseUrl)
    }
    const configPath = await this.rootConfigPath()
    await this.fileSystem.writeFile(
      configPath,
      JSON.stringify(sanitizeIncrementalSyncConfigForDisk(merged), null, 2)
    )
  }

  async isConfigured(): Promise<boolean> {
    const config = await this.getConfig()
    return isConfigReady(config)
  }

  async testConnection(configOverride?: Partial<S3SyncConfig>): Promise<void> {
    const config = normalizeVaultConfig({ ...(await this.getConfig()), ...configOverride })
    if (config.target === 'baishou-cloud') {
      const { testBaiShouCloudMobile } = await import('./mobile-incremental-cloud-baishou.ops')
      await testBaiShouCloudMobile(config)
      return
    }
    if (config.target === 'webdav') {
      const syncRoot = await this.pathService.getRootDirectory()
      await testWebDav(config, this.fileSystem, syncRoot)
    } else {
      await testS3(config)
    }
  }

  async prepareSessionsForSyncScan(
    activeVaultName?: string | null,
    diskVaultNames?: string[] | null,
    options?: { mode?: 'full' | 'pending-only' }
  ): Promise<{
    flushed: number
    pendingFlushed: boolean
    diskChanged: boolean
  }> {
    return prepareMobileSessionsForSyncScan({
      sessionManager: this.sessionManager,
      pathService: this.pathService,
      fileSystem: this.fileSystem,
      activeVaultName,
      diskVaultNames,
      mode: options?.mode
    })
  }

  async planSync(
    context: {
      registeredVaults: string[]
      diskVaultNames: string[]
      activeVaultName: string | null
    },
    onProgress?: (progress: IncrementalSyncProgress) => void,
    runOptions?: IncrementalSyncRunOptions
  ): Promise<IncrementalSyncPlanPreview> {
    const config = await this.getConfig()
    if (!isConfigReady(config)) {
      throw new Error(
        i18n.t(
          'auto.apps.mobile.src.services.mobile.incremental.sync.service.L331',
          '增量同步未配置或已禁用'
        )
      )
    }
    await this.prepareSessionsForSyncScan(context.activeVaultName, context.diskVaultNames, {
      mode: 'pending-only'
    })
    return this.engine.planSync(config, context, runOptions, (progress) => onProgress?.(progress))
  }

  async collectManifestVaultScopes(): Promise<Set<string>> {
    const config = await this.getConfig()
    if (!isConfigReady(config)) {
      return new Set()
    }
    return this.engine.collectManifestVaultScopes(config)
  }

  beginPlanSession(): void {
    this.engine.beginPlanSession()
  }

  endPlanSession(): void {
    this.engine.endPlanSession()
  }

  discardPendingLocalManifest(): void {
    this.engine.discardPendingLocalManifest()
  }

  finalizePlanSession(): void {
    this.engine.finalizePlanSession()
  }

  peekPendingSyncPlanLocalManifest() {
    return this.engine.peekPendingSyncLocalManifest()
  }

  peekPendingSyncPlanRemoteManifest() {
    return this.engine.peekPendingSyncRemoteManifest()
  }

  /** 确认同步前检测远端 manifest 是否在弹窗期间发生变化 */
  async detectRemoteManifestDrift(): Promise<boolean> {
    const baseline = this.engine.peekPendingSyncRemoteManifest()
    if (!baseline) return false

    const config = await this.getConfig()
    if (!isConfigReady(config)) return false

    const syncRoot = await this.pathService.getRootDirectory()
    const client = new MobileIncrementalCloudClient(config, this.fileSystem)
    client.setVaultPath(syncRoot)
    const fresh = await this.engine.getRemoteManifest(client)
    return hasRemoteManifestDrift(baseline, fresh)
  }

  /**
   * 三向合并增量同步（对齐桌面 ThreeWaySyncService.sync）
   */
  async sync(
    onProgress?: (progress: IncrementalSyncProgress) => void,
    runOptions?: IncrementalSyncRunOptions,
    abortSignal?: AbortSignal
  ): Promise<IncrementalSyncResult> {
    const config = await this.getConfig()
    if (!isConfigReady(config)) {
      throw new Error(
        i18n.t(
          'auto.apps.mobile.src.services.mobile.incremental.sync.service.L389',
          '增量同步未配置或已禁用'
        )
      )
    }

    const startedAt = Date.now()
    try {
      const prep = await this.prepareSessionsForSyncScan(undefined, undefined, {
        mode: 'pending-only'
      })
      if (prep.diskChanged) {
        this.engine.discardPendingLocalManifest()
      }
    } catch {
      // ignore pre-sync session flush warning
    }

    const releaseRagSuspend = vaultFileWatcher.suspendRagSync()
    let result: MobileIncrementalSyncOutcome
    try {
      result = await this.engine.syncThreeWay(
        config,
        (progress) => {
          onProgress?.(progress)
        },
        runOptions,
        { signal: abortSignal }
      )
    } catch (err) {
      const partialOutcome = (err as { partialResult?: MobileIncrementalSyncOutcome })
        ?.partialResult
      if (partialOutcome) {
        this.afterSyncComplete(partialOutcome, releaseRagSuspend)
      } else {
        releaseRagSuspend()
      }
      throw err
    }

    this.afterSyncComplete(result, releaseRagSuspend)

    return {
      uploaded: result.uploaded,
      downloaded: result.downloaded,
      conflicts: result.conflicts,
      skipped: result.skipped,
      failed: result.failed,
      deletedLocal: result.deletedLocal,
      deletedRemote: result.deletedRemote,
      duration: Math.max(0, Date.now() - startedAt),
      uploadedPaths: result.uploadedPaths,
      downloadedPaths: result.downloadedPaths,
      deletedLocalPaths: result.deletedLocalPaths,
      deletedRemotePaths: result.deletedRemotePaths,
      conflictedPaths: result.conflictedPaths ?? [],
      ...(result.revisionConflicts?.length ? { revisionConflicts: result.revisionConflicts } : {})
    }
  }

  getLastSyncConflicts(): string[] {
    return this.engine.getLastConflicts()
  }

  async syncUpload(
    onProgress?: (progress: IncrementalSyncProgress) => void
  ): Promise<IncrementalSyncResult> {
    const config = await this.getConfig()
    if (!isConfigReady(config)) {
      throw new Error(
        i18n.t(
          'auto.apps.mobile.src.services.mobile.incremental.sync.service.L430',
          '增量同步未配置或已禁用'
        )
      )
    }
    return executeMobileZipUploadBackup({
      config,
      archiveService: this.archiveService,
      pathService: this.pathService,
      fileSystem: this.fileSystem,
      onProgress
    })
  }
}
