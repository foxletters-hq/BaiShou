import { BrowserWindow, dialog } from 'electron'
import {
  copyStorageRootContents,
  targetDirectoryHasData,
  validateStorageDirectoryWritable
} from '@baishou/core-desktop'
import { isPathInsideStorageRoot, isSameStorageRoot, logger } from '@baishou/shared'
import {
  connectionManager,
  installDatabaseSchema,
  shadowConnectionManager
} from '@baishou/database-desktop'
import { pathService, vaultService, connectGlobalShadowDb } from '../ipc/vault.ipc'
import { fileSystem } from './node-file-system'
import { settingsManager } from '../ipc/settings.ipc'
import { diaryWatcher } from './diary-watcher.service'
import { summaryWatcher } from './summary-watcher.service'
import { sessionWatcher } from './session-watcher.service'
import { resetSyncService } from '../ipc/incremental-sync.ipc'
import { resetGitService } from '../ipc/git-sync.ipc'
import { shutdownMcpServer, bootstrapMcpServer } from './mcp-runtime'
import { invalidateMcpToolContextCache } from '../ipc/agent-helpers'
import { resolvePickedStorageDirectory } from './desktop-legacy-bootstrap.service'
import { getAppDb, resetAppDb } from '../db'

export type StorageTargetValidationCode =
  | 'SAME_PATH'
  | 'INSIDE_SOURCE'
  | 'NOT_WRITABLE'
  | 'SOURCE_NOT_FOUND'

export type StorageTargetValidation =
  | { valid: true; sourceRoot: string; hasData: boolean }
  | { valid: false; code: StorageTargetValidationCode }

let quiesceDepth = 0

export async function reconnectAgentDbForCurrentStorageRoot(): Promise<void> {
  const storageRoot = await pathService.getRootDirectory()
  resetAppDb()
  const db = getAppDb(storageRoot)
  connectionManager.setDb(db)
  const { invalidateAgentManagers } = await import('../ipc/agent-helpers')
  invalidateAgentManagers()
  await installDatabaseSchema(db)
  logger.info('[StorageDirectory] Agent DB reconnected for storage root:', storageRoot)
}

export async function pickStorageDirectory(window?: BrowserWindow | null): Promise<string | null> {
  const dialogOptions = {
    title: 'Select Data Root Directory',
    properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[]
  }
  const result = window
    ? await dialog.showOpenDialog(window, dialogOptions)
    : await dialog.showOpenDialog(dialogOptions)
  if (result.canceled || result.filePaths.length === 0) {
    return null
  }
  return resolvePickedStorageDirectory(result.filePaths[0]!)
}

export async function validateStorageTarget(targetPath: string): Promise<StorageTargetValidation> {
  let sourceRoot: string
  try {
    sourceRoot = await pathService.getRootDirectory()
  } catch {
    return { valid: false, code: 'SOURCE_NOT_FOUND' }
  }

  if (isSameStorageRoot(sourceRoot, targetPath)) {
    return { valid: false, code: 'SAME_PATH' }
  }
  if (isPathInsideStorageRoot(targetPath, sourceRoot)) {
    return { valid: false, code: 'INSIDE_SOURCE' }
  }

  const writable = await validateStorageDirectoryWritable(fileSystem, targetPath)
  if (!writable) {
    return { valid: false, code: 'NOT_WRITABLE' }
  }

  const hasData = await targetDirectoryHasData(fileSystem, targetPath)
  return { valid: true, sourceRoot, hasData }
}

export async function quiesceStorageForFileCopy(): Promise<void> {
  quiesceDepth += 1
  if (quiesceDepth > 1) return

  // 先中止所有在途 AI 对话、挂起 AgentGate 确认与后台队列，再关闭 watcher 与切库，
  // 避免旧流闭包在 DB close() 之后继续访问已关闭的 better-sqlite3 句柄。
  try {
    const { quiesceDesktopAgentRuntimes } = await import('./desktop-agent-runtime-quiesce')
    await quiesceDesktopAgentRuntimes('storage-root-quiesce', { discardStreamOutput: true })
  } catch (e) {
    logger.warn('[StorageDirectory] agent runtime quiesce failed:', e as Error)
  }

  diaryWatcher.stop()
  summaryWatcher.stop()
  sessionWatcher.stop()

  try {
    if (typeof settingsManager.flushIfDirty === 'function') {
      await settingsManager.flushIfDirty()
    } else {
      await settingsManager.flushToDisk()
    }
  } catch (e) {
    logger.warn('[StorageDirectory] flushIfDirty failed before quiesce:', e as Error)
  }

  try {
    if (connectionManager?.isConnected?.() !== false) {
      const { getAgentManagers } = await import('../ipc/agent-helpers')
      await getAgentManagers().sessionManager.flushPendingDiskWrites()
    }
  } catch (e) {
    logger.warn('[StorageDirectory] session flushPending failed before quiesce:', e as Error)
  }

  try {
    await shutdownMcpServer()
  } catch (e) {
    logger.warn('[StorageDirectory] MCP shutdown failed:', e as Error)
  }

  try {
    await shadowConnectionManager.disconnect()
  } catch (e) {
    logger.warn('[StorageDirectory] shadow disconnect failed:', e as Error)
  }

  await new Promise((resolve) => setTimeout(resolve, 200))
}

export async function resumeStorageAfterFileCopy(): Promise<void> {
  if (quiesceDepth === 0) return
  quiesceDepth -= 1
  if (quiesceDepth > 0) return

  try {
    await reconnectAgentDbForCurrentStorageRoot()
    await vaultService.initRegistry()
    await connectGlobalShadowDb()

    try {
      const { resetAgentGateRuntimes } = await import('./agent-gate.service')
      if (typeof resetAgentGateRuntimes === 'function') {
        resetAgentGateRuntimes('storage-root-changed')
      }
    } catch (e) {
      logger.warn('[StorageDirectory] resetAgentGateRuntimes failed after root change:', e as Error)
    }

    try {
      const { resetRawDataRuntime } = await import('./raw-data-source.runtime')
      if (typeof resetRawDataRuntime === 'function') {
        resetRawDataRuntime()
      }
    } catch (e) {
      logger.warn('[StorageDirectory] resetRawDataRuntime failed after root change:', e as Error)
    }

    try {
      const { rebindSummaryCacheForActiveVault } = await import('../ipc/summary.ipc')
      if (typeof rebindSummaryCacheForActiveVault === 'function') {
        await rebindSummaryCacheForActiveVault()
      }
    } catch (e) {
      logger.warn(
        '[StorageDirectory] rebindSummaryCacheForActiveVault failed after root change:',
        e as Error
      )
    }

    try {
      const { invalidateGraphExtractRuntimeCache } = await import('../ipc/graph-extract.runtime')
      if (typeof invalidateGraphExtractRuntimeCache === 'function') {
        invalidateGraphExtractRuntimeCache()
      }
    } catch (e) {
      logger.warn(
        '[StorageDirectory] invalidateGraphExtractRuntimeCache failed after root change:',
        e as Error
      )
    }

    const { resetSharedShadowSync } = await import('../services/shadow-sync.registry')
    resetSharedShadowSync()

    const { globalBootstrapper } = await import('./bootstrapper.service')
    await globalBootstrapper.activateVaultRuntime()

    const { resetAttachmentAllowedRootsCache } = await import('../ipc/attachment-path-cache')
    resetAttachmentAllowedRootsCache()
    try {
      const { refreshDesktopAttachmentPathRemapper } = await import('../ipc/attachment-path-cache')
      if (typeof refreshDesktopAttachmentPathRemapper === 'function') {
        await refreshDesktopAttachmentPathRemapper(pathService)
      }
    } catch (e) {
      logger.warn(
        '[StorageDirectory] refreshDesktopAttachmentPathRemapper failed after root change:',
        e as Error
      )
    }
    resetSyncService()
    resetGitService()

    const { scheduleVaultEcosystemResync } = await import('./vault-resync.service')
    scheduleVaultEcosystemResync('storage-root-changed')

    const { emitStorageRootChangedMutation } =
      await import('../cache/desktop-main-cache-coordinator')
    emitStorageRootChangedMutation(vaultService.getActiveVault()?.name)
  } finally {
    try {
      await settingsManager.fullResyncFromDisk()
      invalidateMcpToolContextCache()
    } catch (e) {
      logger.warn(
        '[StorageDirectory] settings fullResyncFromDisk failed after root change:',
        e as Error
      )
    }

    try {
      await bootstrapMcpServer()
    } catch (e) {
      logger.warn('[StorageDirectory] MCP restart failed:', e as Error)
    }
  }

  BrowserWindow.getAllWindows().forEach((w) => {
    w.webContents.send('storage:root-changed')
  })
}

export async function runWithStorageQuiesced<T>(fn: () => Promise<T>): Promise<T> {
  await quiesceStorageForFileCopy()
  try {
    return await fn()
  } finally {
    await resumeStorageAfterFileCopy()
  }
}

export async function changeStorageRootDirectory(targetPath: string): Promise<void> {
  const validation = await validateStorageTarget(targetPath)
  if (!validation.valid) {
    throw new Error(validation.code)
  }

  await runWithStorageQuiesced(async () => {
    await pathService.updateRootDirectory(targetPath)
  })
}

export async function migrateStorageRootDirectory(
  targetPath: string,
  onProgress?: (itemName: string) => void
): Promise<void> {
  const validation = await validateStorageTarget(targetPath)
  if (!validation.valid) {
    throw new Error(validation.code)
  }

  await runWithStorageQuiesced(async () => {
    await copyStorageRootContents(fileSystem, validation.sourceRoot, targetPath, onProgress)
  })
}
