import { app } from 'electron'
import * as path from 'path'
import * as fs from 'fs/promises'
import { sanitizeVaultDirectoryName, cleanupStorageWriteProbeFiles } from '@baishou/core-desktop'
import { IStoragePathService } from '@baishou/core-desktop'
import {
  readVaultExternalPaths,
  resolveJournalsBaseDirectory,
  resolveSummariesBaseDirectory,
  patchVaultExternalPaths,
  pickActiveVaultNameFromRegistryEntries,
  type VaultExternalPathsConfig
} from '@baishou/core/shared'
import { logger } from '@baishou/shared'
import { fileSystem } from './node-file-system'
import {
  ensureDesktopDirCached,
  invalidateDesktopExternalPathsCache,
  invalidateDesktopPathCaches,
  readCachedExternalPaths,
  readCachedSettingsJson,
  readCachedVaultRegistryEntries,
  registerDesktopPathCacheInvalidator,
  resolveVerifiedDesktopRoot,
  writeCachedSettingsJson
} from './desktop-path-cache.util'
import {
  collectAgentAvatarSearchDirs,
  migrateLegacyUserAvatarsIfPresent,
  removeAgentAvatarFilesAcrossDirs,
  resolveGlobalAgentAvatarsDir,
  syncGlobalAgentAvatarsToActiveVault,
  syncVaultAgentAvatarsToGlobal
} from './path-avatar-sync.helper'

const cleanedWriteProbeRoots = new Set<string>()
const EMOJIS_DIR_CACHE_TTL_MS = 10_000
let cachedEmojisDir: { path: string; expiresAt: number } | null = null
let inflightEmojisDirPromise: Promise<string> | null = null

export function invalidateCachedEmojisDirectory(): void {
  cachedEmojisDir = null
  inflightEmojisDirPromise = null
}

registerDesktopPathCacheInvalidator(invalidateCachedEmojisDirectory)

export function invalidateDesktopStoragePathCaches(): void {
  invalidateDesktopPathCaches()
}

export class DesktopStoragePathService implements IStoragePathService {
  private readonly vaultFileSystem = fileSystem

  private scheduleLegacyWriteProbeCleanup(rootDir: string): void {
    const normalizedRoot = path.normalize(rootDir)
    if (cleanedWriteProbeRoots.has(normalizedRoot)) return
    cleanedWriteProbeRoots.add(normalizedRoot)
    void cleanupStorageWriteProbeFiles(rootDir, 1)
      .then((removed) => {
        if (removed > 0) {
          logger.info(`[PathService] 已清理 ${removed} 个历史存储探测临时文件`)
        }
      })
      .catch(() => {})
  }
  private getSettingsFile(): string {
    return path.join(app.getPath('userData'), 'baishou_settings.json')
  }

  private async readSettingsJson(): Promise<Record<string, unknown>> {
    return readCachedSettingsJson(this.getSettingsFile())
  }

  private async writeSettingsJson(settings: Record<string, unknown>): Promise<void> {
    await writeCachedSettingsJson(this.getSettingsFile(), settings)
  }

  public async getCustomRootPath(): Promise<string | null> {
    try {
      const settings = await this.readSettingsJson()
      const root = settings.custom_storage_root
      return typeof root === 'string' ? root : null
    } catch {
      return null
    }
  }

  public async updateRootDirectory(newPath: string): Promise<void> {
    const settings = await this.readSettingsJson()
    settings.custom_storage_root = newPath
    await this.writeSettingsJson(settings)
    invalidateDesktopStoragePathCaches()
  }

  /** V2-D6：本机活跃仓 id（baishou_settings.json，不进同步） */
  public async getLocalActiveVaultId(): Promise<string | null> {
    try {
      const settings = await this.readSettingsJson()
      const id = settings.active_vault_id
      return typeof id === 'string' && id.trim() ? id.trim() : null
    } catch {
      return null
    }
  }

  public async setLocalActiveVaultId(vaultId: string): Promise<void> {
    const trimmed = vaultId.trim()
    if (!trimmed) return
    const settings = await this.readSettingsJson()
    settings.active_vault_id = trimmed
    await this.writeSettingsJson(settings)
    invalidateCachedEmojisDirectory()
  }

  private async resolveRootFromSettings(settings: Record<string, unknown>): Promise<string> {
    const customPath =
      typeof settings.custom_storage_root === 'string' ? settings.custom_storage_root : null
    const fallbackRootDir = path.join(app.getPath('userData'), 'Vaults')
    return resolveVerifiedDesktopRoot(customPath, fallbackRootDir, (verifiedRoot) => {
      this.scheduleLegacyWriteProbeCleanup(verifiedRoot)
    })
  }

  public async getRootDirectory(): Promise<string> {
    const settings = await this.readSettingsJson()
    return this.resolveRootFromSettings(settings)
  }

  public async getGlobalRegistryDirectory(): Promise<string> {
    // Registry lives in the pure userData directory permanently
    return app.getPath('userData')
  }

  public async getVaultDirectory(vaultName: string): Promise<string> {
    const root = await this.getRootDirectory()
    const safeName = sanitizeVaultDirectoryName(vaultName)
    const vaultDir = path.join(root, safeName)
    await ensureDesktopDirCached(vaultDir)
    return vaultDir
  }

  public async getVaultSystemDirectory(vaultName: string): Promise<string> {
    const vaultDir = await this.getVaultDirectory(vaultName)
    const vaultSysDir = path.join(vaultDir, '.baishou')
    await ensureDesktopDirCached(vaultSysDir)
    return vaultSysDir
  }

  public async getActiveVaultSettingsDirectory(): Promise<string> {
    const vaultDir = await this.getActiveVaultDirectory()
    const vaultSysDir = path.join(vaultDir, '.baishou')
    await ensureDesktopDirCached(vaultSysDir)
    return vaultSysDir
  }

  public async getGlobalSettingsDirectory(): Promise<string> {
    const root = await this.getRootDirectory()
    const baishouDir = path.join(root, '.baishou')
    await ensureDesktopDirCached(baishouDir)
    return path.join(baishouDir, 'settings')
  }

  public async getGlobalShadowIndexDirectory(): Promise<string> {
    const dir = path.join(app.getPath('userData'), 'shadow_index')
    await ensureDesktopDirCached(dir)
    return dir
  }

  private async getActiveVaultName(
    existingSettings?: Record<string, unknown>,
    existingRootDir?: string
  ): Promise<string> {
    try {
      const settings = existingSettings ?? (await this.readSettingsJson())
      const rootDir = existingRootDir ?? (await this.resolveRootFromSettings(settings))
      const registryFile = path.join(rootDir, 'vault_registry.json')
      const vaults = await readCachedVaultRegistryEntries(registryFile)
      if (!Array.isArray(vaults) || vaults.length === 0) return 'Personal'
      const rawId = settings.active_vault_id
      const preferredId = typeof rawId === 'string' && rawId.trim() ? rawId.trim() : null
      return pickActiveVaultNameFromRegistryEntries(vaults, preferredId) || 'Personal'
    } catch {
      return 'Personal'
    }
  }

  private async getActiveVaultDirectory(): Promise<string> {
    const settings = await this.readSettingsJson()
    const rootDir = await this.resolveRootFromSettings(settings)
    const vaultName = await this.getActiveVaultName(settings, rootDir)
    const safeName = sanitizeVaultDirectoryName(vaultName)
    const vaultDir = path.join(rootDir, safeName)
    await ensureDesktopDirCached(vaultDir)
    return vaultDir
  }

  public async getActiveVaultPath(): Promise<string | null> {
    try {
      return await this.getActiveVaultDirectory()
    } catch {
      return null
    }
  }

  public async getSnapshotsDirectory(): Promise<string> {
    const root = await this.getRootDirectory()
    const dir = path.join(root, '.snapshots')
    await fs.mkdir(dir, { recursive: true })
    return dir
  }

  private readExternalPathsCached(sysDir: string): Promise<VaultExternalPathsConfig> {
    return readCachedExternalPaths(sysDir, () =>
      readVaultExternalPaths(this.vaultFileSystem, sysDir)
    )
  }

  public async getExternalJournalsDirectory(vaultName?: string): Promise<string | null> {
    const sysDir = vaultName
      ? await this.getVaultSystemDirectory(vaultName)
      : await this.getActiveVaultSettingsDirectory()
    const external = await this.readExternalPathsCached(sysDir)
    return external.journalsDirectory?.trim() || null
  }

  public async setExternalJournalsDirectory(
    journalsDirectory: string | null,
    vaultName?: string
  ): Promise<void> {
    const sysDir = vaultName
      ? await this.getVaultSystemDirectory(vaultName)
      : await this.getActiveVaultSettingsDirectory()
    await patchVaultExternalPaths(this.vaultFileSystem, sysDir, {
      journalsDirectory: journalsDirectory?.trim() || null
    })
    invalidateDesktopExternalPathsCache(sysDir)
  }

  public async getExternalSummariesDirectory(vaultName?: string): Promise<string | null> {
    const sysDir = vaultName
      ? await this.getVaultSystemDirectory(vaultName)
      : await this.getActiveVaultSettingsDirectory()
    const external = await this.readExternalPathsCached(sysDir)
    return external.summariesDirectory?.trim() || null
  }

  public async setExternalSummariesDirectory(
    summariesDirectory: string | null,
    vaultName?: string
  ): Promise<void> {
    const sysDir = vaultName
      ? await this.getVaultSystemDirectory(vaultName)
      : await this.getActiveVaultSettingsDirectory()
    await patchVaultExternalPaths(this.vaultFileSystem, sysDir, {
      summariesDirectory: summariesDirectory?.trim() || null
    })
    invalidateDesktopExternalPathsCache(sysDir)
  }

  public async getJournalsBaseDirectory(): Promise<string> {
    const vaultDir = await this.getActiveVaultDirectory()
    const sysDir = path.join(vaultDir, '.baishou')
    await ensureDesktopDirCached(sysDir)
    const externalPaths = await this.readExternalPathsCached(sysDir)
    const dir = resolveJournalsBaseDirectory(vaultDir, externalPaths)
    const external = externalPaths.journalsDirectory?.trim() || null
    if (external) {
      const stat = await fs.stat(dir).catch(() => null)
      if (stat?.isDirectory()) {
        return dir
      }
      logger.warn(`[PathService] 外部日记目录不可用，回退至工作区内 Journals: ${dir}`)
      const internal = path.join(vaultDir, 'Journals')
      await ensureDesktopDirCached(internal)
      return internal
    }
    await ensureDesktopDirCached(dir)
    return dir
  }

  public async getSummariesBaseDirectory(): Promise<string> {
    const vaultDir = await this.getActiveVaultDirectory()
    const sysDir = path.join(vaultDir, '.baishou')
    await ensureDesktopDirCached(sysDir)
    const externalPaths = await this.readExternalPathsCached(sysDir)
    const dir = resolveSummariesBaseDirectory(vaultDir, externalPaths)
    const external = externalPaths.summariesDirectory?.trim() || null
    if (external) {
      const stat = await fs.stat(dir).catch(() => null)
      if (stat?.isDirectory()) {
        return dir
      }
      logger.warn(`[PathService] 外部总结目录不可用，回退至工作区内 Archives: ${dir}`)
      const internal = path.join(vaultDir, 'Archives')
      await ensureDesktopDirCached(internal)
      return internal
    }
    await ensureDesktopDirCached(dir)
    return dir
  }

  public async getLegacyArchivesDirectory(): Promise<string | null> {
    const activeDir = await this.getActiveVaultDirectory()
    const internalArchives = path.join(activeDir, 'Archives')
    try {
      await fs.access(internalArchives)
      return internalArchives
    } catch {
      return null
    }
  }

  public async getSessionsBaseDirectory(): Promise<string> {
    const activeDir = await this.getActiveVaultDirectory()
    const dir = path.join(activeDir, 'Sessions')
    await ensureDesktopDirCached(dir)
    return dir
  }

  public async getMemoryBaseDirectory(): Promise<string> {
    const activeDir = await this.getActiveVaultDirectory()
    const dir = path.join(activeDir, 'Memory')
    await ensureDesktopDirCached(dir)
    return dir
  }

  public async getGraphBaseDirectory(): Promise<string> {
    const activeDir = await this.getActiveVaultDirectory()
    const dir = path.join(activeDir, 'Graph')
    await ensureDesktopDirCached(dir)
    return dir
  }

  public async getAssistantsBaseDirectory(): Promise<string> {
    const activeDir = await this.getActiveVaultDirectory()
    const dir = path.join(activeDir, 'Assistants')
    await ensureDesktopDirCached(dir)
    return dir
  }

  public async getAttachmentsBaseDirectory(): Promise<string> {
    const activeDir = await this.getActiveVaultDirectory()
    const dir = path.join(activeDir, 'Attachments')
    await ensureDesktopDirCached(dir)
    return dir
  }

  public async getNotebooksBaseDirectory(): Promise<string> {
    const activeDir = await this.getActiveVaultDirectory()
    const dir = path.join(activeDir, 'Notebooks')
    await ensureDesktopDirCached(dir)
    return dir
  }

  public async getAvatarsDirectory(): Promise<string> {
    const attDir = await this.getAttachmentsBaseDirectory()
    const dir = path.join(attDir, 'avatars')
    await ensureDesktopDirCached(dir)
    return dir
  }

  private avatarSyncDeps() {
    return {
      getAvatarsDirectory: () => this.getAvatarsDirectory(),
      getRootDirectory: () => this.getRootDirectory()
    }
  }

  public getGlobalAgentAvatarsDirectory(): Promise<string> {
    return resolveGlobalAgentAvatarsDir()
  }

  public listAgentAvatarSearchDirectories(): Promise<string[]> {
    return collectAgentAvatarSearchDirs(this.avatarSyncDeps())
  }

  public backfillGlobalAgentAvatarsFromVaults(): Promise<void> {
    return syncVaultAgentAvatarsToGlobal(this.avatarSyncDeps())
  }

  public mirrorGlobalAgentAvatarsIntoVaults(options?: {
    excludeBasenames?: Iterable<string>
  }): Promise<void> {
    return syncGlobalAgentAvatarsToActiveVault(this.avatarSyncDeps(), options)
  }

  public purgeAgentAvatarBasenames(basenames: Iterable<string>): Promise<void> {
    return removeAgentAvatarFilesAcrossDirs(this.avatarSyncDeps(), basenames)
  }

  /** 用户头像目录，与移动端一致：`{activeVault}/Attachments/avatars/UserAvatars` */
  public async getUserAvatarsDirectory(): Promise<string> {
    const avatarsDir = await this.getAvatarsDirectory()
    const dir = path.join(avatarsDir, 'UserAvatars')
    await fs.mkdir(dir, { recursive: true })
    await migrateLegacyUserAvatarsIfPresent(dir)
    return dir
  }

  private async ensureAttachmentPoolFolder(subFolderName: string): Promise<string> {
    const attachmentsBase = await this.getAttachmentsBaseDirectory()
    const poolFolder = path.join(attachmentsBase, subFolderName)
    await fs.mkdir(poolFolder, { recursive: true })
    return poolFolder
  }

  /** 当前活跃 Vault 下的对话壁纸池目录（`Attachments/backgrounds`） */
  public getChatBackgroundsDirectory(): Promise<string> {
    return this.ensureAttachmentPoolFolder('backgrounds')
  }

  /** 当前活跃 Vault 下的表情贴纸池目录（`Attachments/emojis`，带短周期路径缓存） */
  public async getEmojisDirectory(): Promise<string> {
    const currentTs = Date.now()
    if (cachedEmojisDir && currentTs < cachedEmojisDir.expiresAt) {
      return cachedEmojisDir.path
    }
    if (!inflightEmojisDirPromise) {
      inflightEmojisDirPromise = this.ensureAttachmentPoolFolder('emojis')
        .then((resolvedDir) => {
          cachedEmojisDir = {
            path: resolvedDir,
            expiresAt: Date.now() + EMOJIS_DIR_CACHE_TTL_MS
          }
          return resolvedDir
        })
        .finally(() => {
          inflightEmojisDirPromise = null
        })
    }
    return inflightEmojisDirPromise
  }

  /**
   * 获取日记附件目录
   * 路径结构: Vault/Journals/{year}/{month}/attachment/
   * @param date 日期对象，用于确定年月
   */
  public async getDiaryAttachmentDirectory(date: Date): Promise<string> {
    const journalsDir = await this.getJournalsBaseDirectory()
    const year = String(date.getFullYear())
    const month = String(date.getMonth() + 1).padStart(2, '0')
    const dir = path.join(journalsDir, year, month, 'attachment')
    await fs.mkdir(dir, { recursive: true })
    return dir
  }

  /**
   * 获取日记附件目录（根据年月字符串）
   * @param yearMonth 格式: "2026-05"
   */
  public async getDiaryAttachmentDirectoryByYearMonth(yearMonth: string): Promise<string> {
    const journalsDir = await this.getJournalsBaseDirectory()
    const [year, month] = yearMonth.split('-')
    const dir = path.join(journalsDir, year!, month!, 'attachment')
    await fs.mkdir(dir, { recursive: true })
    return dir
  }
}
