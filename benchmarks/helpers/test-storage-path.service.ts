import * as path from 'node:path'
import type { IStoragePathService } from '@baishou/core'

export class TempStoragePathService implements IStoragePathService {
  private activeVaultName: string
  private activeVaultId: string | null

  constructor(
    private readonly rootDir: string,
    activeVaultName = 'Personal',
    activeVaultId: string | null = null
  ) {
    this.activeVaultName = activeVaultName
    this.activeVaultId = activeVaultId
  }

  setActiveVault(vaultName: string, vaultId?: string | null): void {
    this.activeVaultName = vaultName
    if (vaultId !== undefined) {
      this.activeVaultId = vaultId
    }
  }

  async getGlobalRegistryDirectory(): Promise<string> {
    return this.rootDir
  }

  async getLocalActiveVaultId(): Promise<string | null> {
    return this.activeVaultId
  }

  async setLocalActiveVaultId(vaultId: string): Promise<void> {
    this.activeVaultId = vaultId
  }

  async getActiveVaultNameForContext(): Promise<string> {
    return this.activeVaultName
  }

  async getActiveVaultPath(): Promise<string | null> {
    return path.join(this.rootDir, this.activeVaultName)
  }

  async getVaultDirectory(vaultName: string): Promise<string> {
    return path.join(this.rootDir, vaultName)
  }

  async getVaultSystemDirectory(vaultName: string): Promise<string> {
    return path.join(this.rootDir, vaultName, '.baishou')
  }

  async getActiveVaultSettingsDirectory(): Promise<string> {
    return path.join(this.rootDir, this.activeVaultName, '.baishou')
  }

  async getGlobalSettingsDirectory(): Promise<string> {
    return path.join(this.rootDir, '.baishou', 'settings')
  }

  async getGlobalShadowIndexDirectory(): Promise<string> {
    return path.join(this.rootDir, '.baishou_global', 'shadow_index')
  }

  async getRootDirectory(): Promise<string> {
    return this.rootDir
  }

  async getSnapshotsDirectory(): Promise<string> {
    return path.join(this.rootDir, '.baishou', 'snapshots')
  }

  async getJournalsBaseDirectory(): Promise<string> {
    return path.join(this.rootDir, this.activeVaultName, 'Journals')
  }

  async getSummariesBaseDirectory(): Promise<string> {
    return path.join(this.rootDir, this.activeVaultName, 'Summaries')
  }

  async getLegacyArchivesDirectory(): Promise<string | null> {
    return null
  }

  async getSessionsBaseDirectory(): Promise<string> {
    return path.join(this.rootDir, this.activeVaultName, 'Sessions')
  }

  async getMemoryBaseDirectory(): Promise<string> {
    return path.join(this.rootDir, this.activeVaultName, 'Memory')
  }

  async getGraphBaseDirectory(): Promise<string> {
    return path.join(this.rootDir, this.activeVaultName, 'Graph')
  }

  async getAssistantsBaseDirectory(): Promise<string> {
    return path.join(this.rootDir, this.activeVaultName, 'Assistants')
  }

  async getAttachmentsBaseDirectory(): Promise<string> {
    return path.join(this.rootDir, this.activeVaultName, 'Attachments')
  }

  async getNotebooksBaseDirectory(): Promise<string> {
    return path.join(this.rootDir, this.activeVaultName, 'Notebooks')
  }

  async getAvatarsDirectory(): Promise<string> {
    return path.join(this.rootDir, '.baishou', 'avatars')
  }

  async getUserAvatarsDirectory(): Promise<string> {
    return path.join(this.rootDir, '.baishou', 'avatars', 'user')
  }

  async getChatBackgroundsDirectory(): Promise<string> {
    return path.join(this.rootDir, this.activeVaultName, 'Attachments', 'backgrounds')
  }

  async getEmojisDirectory(): Promise<string> {
    return path.join(this.rootDir, this.activeVaultName, 'Attachments', 'emojis')
  }

  async getDiaryAttachmentDirectory(date: Date): Promise<string> {
    const year = String(date.getFullYear())
    const month = String(date.getMonth() + 1).padStart(2, '0')
    return path.join(this.rootDir, this.activeVaultName, 'Journals', year, month, 'attachment')
  }

  async getDiaryAttachmentDirectoryByYearMonth(yearMonth: string): Promise<string> {
    const [year = '2026', month = '01'] = yearMonth.split('-')
    return path.join(this.rootDir, this.activeVaultName, 'Journals', year, month, 'attachment')
  }
}
