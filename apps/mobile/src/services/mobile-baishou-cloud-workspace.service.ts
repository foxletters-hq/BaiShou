import * as ExpoFS from 'expo-file-system/legacy'
import type { IFileSystem } from '@baishou/core-mobile'
import {
  buildSiblingStorageRootPath,
  deriveBaiShouCloudAccountFolderSuffix,
  evaluateBaiShouCloudWorkspaceSwitch,
  extractCloudUserIdFromStorageId,
  getIncrementalSyncStorageId,
  getLegacyUserlessBaiShouCloudStorageId,
  getRootIncrementalSyncConfigPath,
  logger,
  normalizeWorkspacePathKey,
  resetIncrementalSyncMetaAfterFullRestore,
  sanitizeIncrementalSyncConfigForDisk,
  SYNC_STORAGE_ID_FILENAME,
  type BaiShouCloudWorkspaceSwitchPrompt,
  type S3SyncConfig
} from '@baishou/shared'
import { notifyThemeRefresh } from '../lib/theme-events'
import { notifyUserProfileRefresh } from '../lib/user-profile-refresh-signal'
import { agentDbRuntimeRef } from './mobile-agent-db-runtime-ref'
import { mobileBaiShouCloudSessionStore } from './mobile-baishou-cloud-session.store'
import { joinIncrementalPath } from './mobile-incremental-engine-path.util'
import { pickUserDirectory } from './pick-directory.service'

export interface MobileWorkspaceBindingHost {
  pathService: {
    getRootDirectory: () => Promise<string>
    updateRootDirectory: (targetPath: string) => Promise<void>
  }
  fileSystem: IFileSystem
  syncService?: {
    getConfig: () => Promise<S3SyncConfig>
    saveConfig: (cfg: Partial<S3SyncConfig>) => Promise<void>
  } | null
  settingsManager?: {
    flushIfDirty?: () => Promise<void>
    flushToDisk: () => Promise<void>
  } | null
  sessionManager?: {
    flushPendingDiskWrites: () => Promise<void>
  } | null
  retryStorageSetup: (options?: {
    forceDeferResync?: boolean
    resetAgentDatabase?: boolean
  }) => Promise<boolean>
}

function buildAppAccessibleFallbackSiblingPath(
  email: string,
  userId: string,
  occupiedPaths?: Iterable<string>
): string | null {
  const docDir = (ExpoFS.documentDirectory ?? '').trim().replace(/\/+$/, '')
  if (!docDir) return null
  const sibling = buildSiblingStorageRootPath(`${docDir}/BaiShou`, email, userId, {
    occupiedPaths
  })
  if (sibling) return sibling
  const suffix = deriveBaiShouCloudAccountFolderSuffix(email, userId)
  return `${docDir}/BaiShou-${suffix}`
}

async function readMobileDiskSyncConfig(
  fileSystem: IFileSystem,
  rootPath: string
): Promise<Partial<S3SyncConfig> | null> {
  const cfgPath = getRootIncrementalSyncConfigPath(rootPath)
  if (!(await fileSystem.exists(cfgPath))) return null
  try {
    return JSON.parse(await fileSystem.readFile(cfgPath)) as Partial<S3SyncConfig>
  } catch {
    return null
  }
}

async function writeMobileDiskSyncConfig(
  fileSystem: IFileSystem,
  rootPath: string,
  next: Partial<S3SyncConfig>
): Promise<void> {
  const cfgPath = getRootIncrementalSyncConfigPath(rootPath)
  const safe = sanitizeIncrementalSyncConfigForDisk(next)
  await fileSystem.writeFile(cfgPath, JSON.stringify(safe, null, 2))
}

async function upgradeMobileSameOwnerDiskCloudUserId(
  fileSystem: IFileSystem,
  rootPath: string,
  apiBaseUrl: string,
  userId: string
): Promise<void> {
  const diskCfg = await readMobileDiskSyncConfig(fileSystem, rootPath)
  if (diskCfg?.target === 'baishou-cloud' && diskCfg.cloudUserId !== userId) {
    await writeMobileDiskSyncConfig(fileSystem, rootPath, {
      ...diskCfg,
      cloudUserId: userId
    }).catch(() => {})
  }
  const metaDir = joinIncrementalPath(rootPath, '.baishou')
  const storageIdPath = joinIncrementalPath(metaDir, SYNC_STORAGE_ID_FILENAME)
  if (!(await fileSystem.exists(storageIdPath))) return
  try {
    const savedId = (await fileSystem.readFile(storageIdPath)).trim()
    const fullCfg = {
      target: 'baishou-cloud',
      cloudApiBaseUrl: diskCfg?.cloudApiBaseUrl || apiBaseUrl,
      cloudUserId: userId,
      path: ''
    } as S3SyncConfig
    const legacyId = getLegacyUserlessBaiShouCloudStorageId(fullCfg)
    if (legacyId && savedId === legacyId) {
      await fileSystem.writeFile(storageIdPath, getIncrementalSyncStorageId(fullCfg))
    }
  } catch {
    // ignore storage-id upgrade error
  }
}

export async function inspectMobileCloudWorkspaceBinding(
  host: Pick<MobileWorkspaceBindingHost, 'pathService' | 'fileSystem' | 'syncService'>
): Promise<BaiShouCloudWorkspaceSwitchPrompt | null> {
  const cur = await mobileBaiShouCloudSessionStore.ensureLoaded()
  if (!cur.accessToken || !cur.user?.id) return null

  let currentRootPath = ''
  try {
    currentRootPath = await host.pathService.getRootDirectory()
  } catch {
    return null
  }
  if (!currentRootPath) return null

  const diskCfg = await readMobileDiskSyncConfig(host.fileSystem, currentRootPath)
  const metaDir = joinIncrementalPath(currentRootPath, '.baishou')
  const storageIdPath = joinIncrementalPath(metaDir, SYNC_STORAGE_ID_FILENAME)
  let savedStorageId = ''
  if (await host.fileSystem.exists(storageIdPath)) {
    try {
      savedStorageId = (await host.fileSystem.readFile(storageIdPath)).trim()
    } catch {
      savedStorageId = ''
    }
  }
  const fallbackOwnerUserId =
    diskCfg?.cloudUserId?.trim() ||
    extractCloudUserIdFromStorageId(savedStorageId, diskCfg?.cloudApiBaseUrl || cur.apiBaseUrl) ||
    null

  const historyPath = cur.workspacesByUserId?.[cur.user.id]?.rootPath
  const historicalRootExists = Boolean(historyPath && (await host.fileSystem.exists(historyPath)))
  const occupiedPaths = [
    ...Object.values(cur.workspacesByUserId ?? {}).map((item) => item.rootPath),
    ...Object.keys(cur.rootOwnersByPath ?? {}),
    currentRootPath
  ]
  const fallbackSiblingRootPath = buildAppAccessibleFallbackSiblingPath(
    cur.user.email,
    cur.user.id,
    occupiedPaths
  )

  const prompt = evaluateBaiShouCloudWorkspaceSwitch({
    currentRootPath,
    currentUser: { id: cur.user.id, email: cur.user.email },
    rootOwnersByPath: cur.rootOwnersByPath ?? {},
    workspacesByUserId: cur.workspacesByUserId ?? {},
    fallbackOwnerUserId,
    historicalRootExists,
    fallbackSiblingRootPath
  })

  if (!prompt) {
    await mobileBaiShouCloudSessionStore.recordWorkspaceBinding(currentRootPath, cur.user)
    await upgradeMobileSameOwnerDiskCloudUserId(
      host.fileSystem,
      currentRootPath,
      cur.apiBaseUrl,
      cur.user.id
    )
    return null
  }

  if (diskCfg?.target === 'baishou-cloud' && diskCfg.enabled) {
    await writeMobileDiskSyncConfig(host.fileSystem, currentRootPath, {
      ...diskCfg,
      enabled: false
    }).catch(() => {})
    if (host.syncService) {
      await host.syncService
        .saveConfig({ ...diskCfg, enabled: false, cloudReady: false })
        .catch(() => {})
    }
  }
  return prompt
}

export async function resolveMobileCloudWorkspaceSwitch(
  host: MobileWorkspaceBindingHost,
  mode: 'switch-directory' | 'keep-and-reset-baseline'
): Promise<{ switched: boolean; rootPath: string }> {
  const cur = await mobileBaiShouCloudSessionStore.ensureLoaded()
  const user = cur.user
  const currentRootPath = await host.pathService.getRootDirectory()
  if (!cur.accessToken || !user?.id) {
    return { switched: false, rootPath: currentRootPath }
  }

  if (mode === 'keep-and-reset-baseline') {
    const metaDir = joinIncrementalPath(currentRootPath, '.baishou')
    await resetIncrementalSyncMetaAfterFullRestore(metaDir, {
      exists: (p) => host.fileSystem.exists(p),
      read: (p) => host.fileSystem.readFile(p),
      write: (p, c) => host.fileSystem.writeFile(p, c),
      unlink: (p) => host.fileSystem.unlink(p)
    })
    const diskCfg = await readMobileDiskSyncConfig(host.fileSystem, currentRootPath)
    if (diskCfg?.target === 'baishou-cloud') {
      await writeMobileDiskSyncConfig(host.fileSystem, currentRootPath, {
        ...diskCfg,
        cloudUserId: user.id
      })
    }
    await mobileBaiShouCloudSessionStore.recordWorkspaceBinding(currentRootPath, user)
    return { switched: false, rootPath: currentRootPath }
  }

  const prompt = await inspectMobileCloudWorkspaceBinding(host)
  let targetRootPath = prompt?.suggestedRootPath?.trim() || ''

  if (
    prompt?.targetMode === 'existing-history' &&
    targetRootPath &&
    (await host.fileSystem.exists(targetRootPath))
  ) {
    // 直接切回已存在的本机历史目录
  } else {
    let siblingReady = false
    if (targetRootPath) {
      try {
        await host.fileSystem.mkdir(targetRootPath, { recursive: true })
        siblingReady = true
      } catch {
        siblingReady = false
      }
    }
    if (!siblingReady) {
      // Android SAF 无法直接在父目录建兄弟文件夹时，优先调起系统目录选择，若不可用则切至应用可访问同级目录
      const picked = await pickUserDirectory().catch(() => ({ status: 'unavailable' as const }))
      if (picked.status === 'selected') {
        targetRootPath = picked.path
      } else if (picked.status === 'canceled') {
        throw new Error('WORKSPACE_SWITCH_CANCELLED')
      } else {
        const occupiedPaths = [
          ...Object.values(cur.workspacesByUserId ?? {}).map((item) => item.rootPath),
          ...Object.keys(cur.rootOwnersByPath ?? {}),
          currentRootPath
        ]
        const appSibling = buildAppAccessibleFallbackSiblingPath(user.email, user.id, occupiedPaths)
        if (!appSibling) {
          throw new Error('WORKSPACE_SWITCH_UNAVAILABLE')
        }
        await host.fileSystem.mkdir(appSibling, { recursive: true })
        targetRootPath = appSibling
      }
    }
  }

  const normalizedCurrent = normalizeWorkspacePathKey(currentRootPath)
  const normalizedTarget = normalizeWorkspacePathKey(targetRootPath)
  if (!normalizedTarget || normalizedTarget === normalizedCurrent) {
    throw new Error('SAME_PATH')
  }
  if (normalizedCurrent && normalizedTarget.startsWith(`${normalizedCurrent}/`)) {
    throw new Error('INSIDE_SOURCE')
  }

  // 切目录前仅将旧账号尚未落盘的脏设置与会话刷回旧目录，避免无变更时全量覆写或误删未水合的磁盘域配置
  const activeSettingsManager =
    host.settingsManager !== undefined
      ? host.settingsManager
      : agentDbRuntimeRef.current?.settingsManager
  const activeSessionManager =
    host.sessionManager !== undefined
      ? host.sessionManager
      : agentDbRuntimeRef.current?.sessionManager
  if (activeSettingsManager) {
    if (typeof activeSettingsManager.flushIfDirty === 'function') {
      await activeSettingsManager.flushIfDirty()
    } else {
      await activeSettingsManager.flushToDisk()
    }
  }
  if (activeSessionManager) {
    await activeSessionManager.flushPendingDiskWrites()
  }

  await host.pathService.updateRootDirectory(targetRootPath)
  let setupOk = false
  try {
    setupOk = Boolean(await host.retryStorageSetup({ resetAgentDatabase: true }))
  } catch (setupErr) {
    logger.warn(
      '[OfficialCloudWorkspace] retryStorageSetup threw during workspace switch:',
      setupErr as Error
    )
    setupOk = false
  }
  if (!setupOk) {
    try {
      await host.pathService.updateRootDirectory(currentRootPath)
      await host.retryStorageSetup()
    } catch (rollbackErr) {
      logger.error(
        '[OfficialCloudWorkspace] Failed to rollback storage root after switch failure:',
        rollbackErr as Error
      )
    }
    throw new Error('WORKSPACE_SWITCH_SETUP_FAILED')
  }

  await mobileBaiShouCloudSessionStore.recordWorkspaceBinding(targetRootPath, user)
  const targetDiskCfg = await readMobileDiskSyncConfig(host.fileSystem, targetRootPath)
  if (targetDiskCfg?.target === 'baishou-cloud') {
    await writeMobileDiskSyncConfig(host.fileSystem, targetRootPath, {
      ...targetDiskCfg,
      cloudUserId: user.id
    }).catch(() => {})
  }
  notifyThemeRefresh()
  notifyUserProfileRefresh()
  return { switched: true, rootPath: targetRootPath }
}
