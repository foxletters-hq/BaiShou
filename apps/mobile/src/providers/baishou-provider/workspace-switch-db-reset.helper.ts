import type { IFileSystem, VaultService } from '@baishou/core-mobile'
import { logger, normalizeWorkspacePathKey } from '@baishou/shared'
import { notifyThemeRefresh } from '../../lib/theme-events'
import { notifyUserProfileRefresh } from '../../lib/user-profile-refresh-signal'
import type { AgentDbRuntime } from '../../services/mobile-agent-db-runtime'
import { resyncAgentDbCachesFromDisk } from '../../services/mobile-agent-db-resync.util'
import { MOBILE_EXTERNAL_TEXT_READ_MAX_BYTES } from '../../services/mobile-file-read-limits'

const DEFAULT_MOBILE_AGENT_DB_NAME = 'baishou_next_mobile.db'

/**
 * 切换目录重置共用 Agent DB 前，校验目标根目录可访问且未发生静默回退（如 iOS 路径不可写回退沙盒）。
 */
export async function verifyWorkspaceSwitchTargetRoot(pathService: {
  getRootDirectory: () => Promise<string>
  getCustomRootPath?: () => Promise<string | null>
}): Promise<boolean> {
  const resolvedRoot = await pathService.getRootDirectory()
  if (typeof pathService.getCustomRootPath === 'function') {
    const expectedCustom = await pathService.getCustomRootPath()
    if (
      expectedCustom &&
      normalizeWorkspacePathKey(resolvedRoot) !== normalizeWorkspacePathKey(expectedCustom)
    ) {
      logger.warn(
        `[BaishouProvider] Target root ${expectedCustom} fell back to ${resolvedRoot}; aborting workspace switch`
      )
      return false
    }
  }
  return true
}

/**
 * 正常多账号切目录时静默清理应用沙盒中共用的 Agent SQLite 数据库：
 * 不生成 `.corrupted.` 副本，也不触发 `mobileAgentDbRecovery` 损坏自愈提示。
 */
export async function resetCleanMobileAgentDatabase(fileSystem: IFileSystem): Promise<void> {
  const [
    { releaseExpoAgentDatabaseInstall },
    SQLite,
    { getAppDocumentDirectory },
    recoveryMod,
    { quiesceMobileAgentStreamsForSwitch },
    { agentDbRuntimeRef }
  ] = await Promise.all([
    import('@baishou/database/expo'),
    import('expo-sqlite'),
    import('../../services/mobile-app-paths'),
    import('../../services/mobile-agent-db-recovery.service'),
    import('../../services/mobile-agent-runtime-quiesce'),
    import('../../services/mobile-agent-db-runtime-ref')
  ])
  await quiesceMobileAgentStreamsForSwitch('mobile-workspace-switch-db-reset', {
    discardOutput: true
  })
  agentDbRuntimeRef.current?.sessionManager?.dispose?.()
  agentDbRuntimeRef.current?.settingsManager?.dispose?.()
  const dbName = recoveryMod.MOBILE_AGENT_DB_NAME || DEFAULT_MOBILE_AGENT_DB_NAME
  await releaseExpoAgentDatabaseInstall()
  const sqliteDir = `${getAppDocumentDirectory()}SQLite/`
  const basePath = `${sqliteDir}${dbName}`
  for (const suffix of ['', '-wal', '-shm']) {
    const candidate = `${basePath}${suffix}`
    if (await fileSystem.exists(candidate)) {
      await fileSystem.unlink(candidate)
    }
  }
  try {
    await SQLite.deleteDatabaseAsync(dbName)
  } catch {
    // ignore — 文件可能已被 unlink
  }
}

/**
 * 切目录重建干净 Agent DB 后，按 diskAuthoritative 从新根目录回灌派生缓存并刷新主题/资料/语言。
 */
export async function hydrateCleanAgentDbAfterWorkspaceSwitch(deps: {
  runtime: AgentDbRuntime
  vaultService: Pick<VaultService, 'getActiveVault'>
  pathService: { getRootDirectory: () => Promise<string> }
  fileSystem: IFileSystem
}): Promise<void> {
  const { runtime, vaultService, pathService, fileSystem } = deps
  const activeVaultName = vaultService.getActiveVault()?.name
  const syncRoot = await pathService.getRootDirectory()
  const { listDiskVaultFolderNames } = await import('@baishou/core-mobile')
  const diskVaultNames = await listDiskVaultFolderNames(fileSystem, syncRoot).catch(() => [])
  await resyncAgentDbCachesFromDisk({
    runtime,
    activeVaultName,
    diskVaultNames,
    maxSessionJsonReadBytes: MOBILE_EXTERNAL_TEXT_READ_MAX_BYTES,
    diskAuthoritative: true
  }).catch((resyncErr: unknown) => {
    logger.warn('[BaishouProvider] Post-switch Agent DB resync failed:', resyncErr as Error)
  })
  notifyThemeRefresh()
  notifyUserProfileRefresh()
  try {
    const { applySyncedMobileLanguageFromSettings } =
      await import('../../services/mobile-incremental-sync-after.util')
    await applySyncedMobileLanguageFromSettings(runtime.settingsManager)
  } catch (langErr: unknown) {
    logger.warn('[BaishouProvider] Post-switch language apply failed:', langErr as Error)
  }
}
