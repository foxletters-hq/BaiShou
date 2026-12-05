import * as fs from 'fs'
import * as path from 'path'
import * as crypto from 'crypto'
import type { S3SyncConfig } from '@baishou/shared'
import {
  extractVaultDirNamesFromRegistryRaw,
  shouldIncludeIncrementalSyncFileWithExternalConfig,
  shouldScanIncrementalSyncDirectoryWithExternalMounts,
  shouldExcludeIncrementalSyncRootScanEntry,
  migrateLegacyIncrementalSyncConfig,
  normalizeIncrementalSyncConfigFields,
  sanitizeIncrementalSyncConfigForDisk,
  type VaultExternalSyncMount,
  resolveIncrementalSyncRelPath,
  VAULT_REGISTRY_FILENAME
} from '@baishou/shared'
import type { ICloudSyncClient } from '../network/cloud-sync.interface'
import type { IStoragePathService } from '../vault/storage-path.types'
import type { IVersionManager } from './version-manager.interface'
import type { RawDataSourceManager } from '../raw-data/raw-data-source.manager'
import { DEFAULT_S3_SYNC_CONFIG, S3_CONFIG_FILE } from './three-way-sync.constants'
import { createNodeFileSystem } from '../fs/create-node-file-system'
import {
  loadVaultExternalSyncMounts,
  scanAllVaultExternalSyncMountFiles
} from './incremental-sync-external-mounts'

export type SyncLocalFileBackupReason = 'conflict' | 'download-overwrite' | 'delete-local'

export type SyncLocalFileBackupHook = (params: {
  relPath: string
  fullPath: string
  reason: SyncLocalFileBackupReason
}) => Promise<void>

export abstract class ThreeWaySyncCore {
  protected config: S3SyncConfig = { ...DEFAULT_S3_SYNC_CONFIG }
  protected lastConflicts: string[] = []
  protected readonly configFileName = S3_CONFIG_FILE
  private externalSyncMounts: VaultExternalSyncMount[] | null = null
  private readonly syncFileSystem = createNodeFileSystem()
  /** 仅驻留内存的官方云敏感凭证，严禁写入工作区 `.baishou-s3.json` */
  private volatileCloudCredentials: {
    cloudAccessToken?: string
    cloudRefreshToken?: string
    cloudDekHex?: string
  } = {}

  constructor(
    protected readonly pathService: IStoragePathService,
    protected readonly cloudClient: ICloudSyncClient,
    protected readonly deviceId: string,
    protected readonly versionManager?: IVersionManager,
    /** Prefer Manager for LWW shard writes when available (desktop/mobile runtime). */
    protected readonly getRawDataSourceManager?: () => RawDataSourceManager | null,
    /** 覆盖或删除本地文件前的钩子（用于把日记原文写入本机 diary_history 时间线，便于用户一键恢复） */
    protected readonly onBeforeOverwriteLocalFile?: SyncLocalFileBackupHook
  ) {}

  /** 增量同步根：全部工作区所在的存储根目录 */
  protected async getSyncRoot(): Promise<string> {
    return this.pathService.getRootDirectory()
  }

  protected async getSyncMetaDirectory(): Promise<string> {
    const root = await this.getSyncRoot()
    return path.join(root, '.baishou')
  }

  protected async ensureRootConfigPath(): Promise<string> {
    const root = await this.getSyncRoot()
    const vaultPath = await this.pathService.getActiveVaultPath()
    return migrateLegacyIncrementalSyncConfig(root, vaultPath, {
      exists: (p) => fs.existsSync(p),
      read: (p) => fs.promises.readFile(p, 'utf8'),
      write: (p, content) => fs.promises.writeFile(p, content, 'utf8'),
      unlink: (p) => fs.promises.unlink(p)
    })
  }

  protected async resolveConfigPath(): Promise<string> {
    return this.ensureRootConfigPath()
  }

  protected captureVolatileCloudCredentials(partial: Partial<S3SyncConfig>): void {
    if ('cloudAccessToken' in partial) {
      this.volatileCloudCredentials.cloudAccessToken = partial.cloudAccessToken
    }
    if ('cloudRefreshToken' in partial) {
      this.volatileCloudCredentials.cloudRefreshToken = partial.cloudRefreshToken
    }
    if ('cloudDekHex' in partial) {
      this.volatileCloudCredentials.cloudDekHex = partial.cloudDekHex
    }
  }

  private applyVolatileCloudCredentials(base: S3SyncConfig): S3SyncConfig {
    const next: S3SyncConfig = { ...base }
    if (this.volatileCloudCredentials.cloudAccessToken !== undefined) {
      next.cloudAccessToken = this.volatileCloudCredentials.cloudAccessToken
    }
    if (this.volatileCloudCredentials.cloudRefreshToken !== undefined) {
      next.cloudRefreshToken = this.volatileCloudCredentials.cloudRefreshToken
    }
    if (this.volatileCloudCredentials.cloudDekHex !== undefined) {
      next.cloudDekHex = this.volatileCloudCredentials.cloudDekHex
    }
    if (next.target === 'baishou-cloud') {
      next.path = ''
    }
    return next
  }

  /**
   * 当同步目标为官方云 `baishou-cloud` 时，解析当前活跃的 64 位十六进制 DEK，
   * 用于将本地扫描与历史祖先快照中的 32 位明文 MD5 统一投影为 64 位密钥绑定哈希。
   */
  protected resolveActiveBaiShouCloudDekHex(): string | null {
    if (this.config.target !== 'baishou-cloud') {
      return null
    }
    const clientDek = (this.cloudClient as ICloudSyncClient & { getDekHex?: () => string })
      .getDekHex?.()
      ?.trim()
    const raw = (
      this.volatileCloudCredentials.cloudDekHex ||
      this.config.cloudDekHex ||
      this.config.secretKey ||
      clientDek ||
      ''
    )
      .trim()
      .toLowerCase()
    return /^[0-9a-f]{64}$/.test(raw) ? raw : null
  }

  protected async loadConfig(): Promise<void> {
    const configPath = await this.ensureRootConfigPath()

    if (fs.existsSync(configPath)) {
      try {
        const raw = await fs.promises.readFile(configPath, 'utf8')
        const saved = JSON.parse(raw) as Partial<S3SyncConfig>
        this.config = this.applyVolatileCloudCredentials(
          normalizeIncrementalSyncConfigFields({
            ...DEFAULT_S3_SYNC_CONFIG,
            ...saved
          })
        )
      } catch {
        this.config = this.applyVolatileCloudCredentials({ ...DEFAULT_S3_SYNC_CONFIG })
      }
    } else {
      this.config = this.applyVolatileCloudCredentials(this.config)
    }
  }

  protected async saveConfig(): Promise<void> {
    const configPath = await this.ensureRootConfigPath()
    const safeForDisk = sanitizeIncrementalSyncConfigForDisk(this.config)
    await fs.promises.writeFile(configPath, JSON.stringify(safeForDisk, null, 2), 'utf8')
  }

  protected invalidateExternalSyncMounts(): void {
    this.externalSyncMounts = null
  }

  /**
   * 读取存储根 `vault_registry.json` 中的已登记小窝目录名集合（用于严格白名单扫盘）。
   * 若注册表文件尚不存在或无有效数组条目（如未初始化测试夹具），返回 `null` 回退兼容扫描。
   */
  protected async loadRegisteredSyncVaultDirNames(): Promise<Set<string> | null> {
    const syncRoot = await this.getSyncRoot()
    const registryPath = path.join(syncRoot, VAULT_REGISTRY_FILENAME)
    if (!fs.existsSync(registryPath)) return null
    try {
      const raw = await fs.promises.readFile(registryPath, 'utf8')
      const parsed = JSON.parse(raw)
      if (!Array.isArray(parsed) || parsed.length === 0) return null
      const dirs = extractVaultDirNamesFromRegistryRaw(parsed)
      return dirs.size > 0 ? dirs : null
    } catch {
      return null
    }
  }

  protected async getVaultExternalSyncMounts(
    allowedVaultDirNames?: ReadonlySet<string> | readonly string[] | null
  ): Promise<VaultExternalSyncMount[]> {
    if (!this.externalSyncMounts) {
      const syncRoot = await this.getSyncRoot()
      const allowed =
        allowedVaultDirNames !== undefined
          ? allowedVaultDirNames
          : await this.loadRegisteredSyncVaultDirNames()
      this.externalSyncMounts = await loadVaultExternalSyncMounts(
        this.syncFileSystem,
        syncRoot,
        allowed
      )
    }
    return this.externalSyncMounts
  }

  protected async resolveSyncFullPath(relPath: string): Promise<string> {
    const syncRoot = await this.getSyncRoot()
    const mounts = await this.getVaultExternalSyncMounts()
    return resolveIncrementalSyncRelPath(syncRoot, relPath, mounts, path.join)
  }

  protected async computeFileHash(filePath: string): Promise<string> {
    if (typeof this.syncFileSystem.md5Hex === 'function') {
      return this.syncFileSystem.md5Hex(filePath)
    }
    const content = await fs.promises.readFile(filePath)
    return crypto.createHash('md5').update(content).digest('hex')
  }

  protected async scanLocalFiles(): Promise<string[]> {
    const syncRoot = await this.getSyncRoot()
    const allowedVaultDirs = await this.loadRegisteredSyncVaultDirNames()
    this.invalidateExternalSyncMounts()
    const mounts = await this.getVaultExternalSyncMounts(allowedVaultDirs)
    const files = new Set<string>()

    const scan = async (dir: string, relativePath: string) => {
      const entries = await fs.promises.readdir(dir, { withFileTypes: true })
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name)
        const relPath = relativePath ? path.join(relativePath, entry.name) : entry.name
        if (entry.isDirectory()) {
          if (
            shouldScanIncrementalSyncDirectoryWithExternalMounts(
              entry.name,
              relPath,
              mounts,
              allowedVaultDirs
            ) &&
            !shouldExcludeIncrementalSyncRootScanEntry(fullPath, relPath, mounts)
          ) {
            await scan(fullPath, relPath)
          }
        } else if (
          shouldIncludeIncrementalSyncFileWithExternalConfig(
            entry.name,
            relPath,
            allowedVaultDirs
          ) &&
          !shouldExcludeIncrementalSyncRootScanEntry(fullPath, relPath, mounts)
        ) {
          files.add(relPath.replace(/\\/g, '/'))
        }
      }
    }

    await scan(syncRoot, '')

    const externalFiles = await scanAllVaultExternalSyncMountFiles(
      this.syncFileSystem,
      syncRoot,
      allowedVaultDirs
    )
    for (const { relPath } of externalFiles) {
      files.add(relPath)
    }

    return Array.from(files)
  }
}
