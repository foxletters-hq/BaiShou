import { ipcMain, BrowserWindow, dialog } from 'electron'
import { app } from 'electron'
import fs from 'fs'
import path from 'path'
import { vaultService, pathService } from './vault.ipc'
import {
  changeStorageRootDirectory,
  migrateStorageRootDirectory,
  pickStorageDirectory,
  validateStorageTarget,
  type StorageTargetValidation
} from '../services/desktop-storage-directory.service'
import {
  applyExternalJournalsDirectory,
  applyExternalSummariesDirectory,
  getExternalJournalsDirectoryInfo,
  getExternalSummariesDirectoryInfo,
  validateExternalJournalsDirectory,
  validateExternalSummariesDirectory
} from '../services/desktop-external-vault-paths.service'

function broadcastStorageEvent(channel: string): void {
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send(channel)
  }
}

async function pickExternalVaultDirectory(window?: BrowserWindow | null): Promise<string | null> {
  const options = {
    title: 'Select External Directory',
    properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[]
  }
  const result = window
    ? await dialog.showOpenDialog(window, options)
    : await dialog.showOpenDialog(options)
  if (result.canceled || result.filePaths.length === 0) return null
  return result.filePaths[0]?.trim() || null
}

export function registerStorageIPC() {
  ipcMain.handle('storage:getStats', async () => {
    try {
      const storageRootPath = await pathService.getRootDirectory()
      const activeVault = vaultService.getActiveVault()
      const sqlitePath = activeVault
        ? path.join(activeVault.path, 'data.db')
        : path.join(app.getPath('userData'), 'data.db')

      let sqliteSize = 0
      if (fs.existsSync(sqlitePath)) {
        const stats = fs.statSync(sqlitePath)
        sqliteSize = stats.size
      }

      const vectorDbSize = 0
      const mediaCacheSize = 0

      const formatBytes = (bytes: number) => {
        if (bytes === 0) return '0 B'
        const k = 1024
        const sizes = ['B', 'KB', 'MB', 'GB', 'TB']
        const i = Math.floor(Math.log(bytes) / Math.log(k))
        return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i]
      }

      return {
        storageRootPath,
        sqliteSizeStats: formatBytes(sqliteSize),
        vectorDbStats: formatBytes(vectorDbSize),
        mediaCacheStats: formatBytes(mediaCacheSize)
      }
    } catch (e) {
      console.error('[Storage IPC] Failed to get stats', e)
      return {
        storageRootPath: await pathService.getRootDirectory(),
        sqliteSizeStats: 'Unknown',
        vectorDbStats: 'Unknown',
        mediaCacheStats: 'Unknown'
      }
    }
  })

  ipcMain.handle('storage:pickDirectory', async (event) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    return pickStorageDirectory(window)
  })

  ipcMain.handle(
    'storage:validateTargetDirectory',
    async (_, targetPath: string): Promise<StorageTargetValidation> => {
      return validateStorageTarget(targetPath)
    }
  )

  ipcMain.handle('storage:changeDirectory', async (_, targetPath: string) => {
    await changeStorageRootDirectory(targetPath)
    return { ok: true as const }
  })

  ipcMain.handle('storage:migrateDirectory', async (event, targetPath: string) => {
    await migrateStorageRootDirectory(targetPath, (itemName) => {
      event.sender.send('storage:migration-progress', { name: itemName })
    })
    return { ok: true as const }
  })

  ipcMain.handle('storage:clearCache', async () => {
    return true
  })

  ipcMain.handle('storage:vacuumDb', async () => {
    // 不变式红线：agent_parts 主键为 TEXT PRIMARY KEY（无 INTEGER PRIMARY KEY），
    // SQLite VACUUM 会重排 agent_parts.rowid 并破坏 agent_messages_fts 的 rowid 触发器对齐。
    // 未来若在此处实装 Agent DB 的 VACUUM，必须在 VACUUM 后紧跟调用
    // @baishou/database 的 rebuildAgentMessagesFtsRowidIndex / verifyAgentMessagesFtsRowidAligned。
    return true
  })

  ipcMain.handle(
    'storage:getExternalJournalsInfo',
    async (_, options?: { includeFileCounts?: boolean }) => {
      return getExternalJournalsDirectoryInfo(options)
    }
  )

  ipcMain.handle('storage:pickExternalJournalsDirectory', async (event) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    return pickExternalVaultDirectory(window)
  })

  ipcMain.handle('storage:setExternalJournalsDirectory', async (_, targetPath: string) => {
    const validation = await validateExternalJournalsDirectory(targetPath)
    if (!validation.valid) {
      throw new Error(validation.code)
    }
    await applyExternalJournalsDirectory(validation.path)
    broadcastStorageEvent('storage:journals-path-changed')
    return { ok: true as const, journalFileCount: validation.journalFileCount }
  })

  ipcMain.handle('storage:clearExternalJournalsDirectory', async () => {
    await applyExternalJournalsDirectory(null)
    broadcastStorageEvent('storage:journals-path-changed')
    return { ok: true as const }
  })

  ipcMain.handle(
    'storage:getExternalSummariesInfo',
    async (_, options?: { includeFileCounts?: boolean }) => {
      return getExternalSummariesDirectoryInfo(options)
    }
  )

  ipcMain.handle('storage:pickExternalSummariesDirectory', async (event) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    return pickExternalVaultDirectory(window)
  })

  ipcMain.handle('storage:setExternalSummariesDirectory', async (_, targetPath: string) => {
    const validation = await validateExternalSummariesDirectory(targetPath)
    if (!validation.valid) {
      throw new Error(validation.code)
    }
    await applyExternalSummariesDirectory(validation.path)
    broadcastStorageEvent('storage:summaries-path-changed')
    return {
      ok: true as const,
      summaryFileCount: validation.summaryFileCount,
      summaryFileCounts: validation.summaryFileCounts
    }
  })

  ipcMain.handle('storage:clearExternalSummariesDirectory', async () => {
    await applyExternalSummariesDirectory(null)
    broadcastStorageEvent('storage:summaries-path-changed')
    return { ok: true as const }
  })
}
