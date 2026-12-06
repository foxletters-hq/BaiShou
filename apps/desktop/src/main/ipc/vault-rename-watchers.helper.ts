import { logger } from '@baishou/shared'

export interface ActiveVaultRenameWatcherDeps {
  waitForResync: () => Promise<void>
  flushAndInvalidateAgents: () => Promise<void>
  stopWatchers: () => void
  reactivateRuntimeOnFailure: () => Promise<void>
}

/**
 * Windows NTFS 下重命名当前活跃小窝前必须先等待后台重同步收尾并释放
 * diary / summary / session 三个目录级 fs.watch 句柄，否则 fs.rename 会抛 EPERM (VAULT_RENAME_FAILED)。
 * 若后续 renameVault 抛错，自动重新挂载活跃小窝运行时监听，确保异常不留半停摆状态。
 */
export async function runWithActiveVaultWatchersReleased<T>(
  wasActive: boolean,
  deps: ActiveVaultRenameWatcherDeps,
  renameOp: () => Promise<T>
): Promise<T> {
  if (!wasActive) {
    return renameOp()
  }

  try {
    await deps.waitForResync()
  } catch (err) {
    logger.warn('[Vault] waitForResync before active rename failed:', err as Error)
  }

  try {
    await deps.flushAndInvalidateAgents()
  } catch (err) {
    logger.warn('[Vault] flush/invalidate agent managers before rename failed:', err as Error)
  }

  try {
    deps.stopWatchers()
  } catch (err) {
    logger.warn('[Vault] stop watchers before active rename failed:', err as Error)
  }

  try {
    return await renameOp()
  } catch (renameErr) {
    try {
      await deps.reactivateRuntimeOnFailure()
    } catch (restoreErr) {
      logger.warn(
        '[Vault] reactivate vault runtime after failed rename failed:',
        restoreErr as Error
      )
    }
    throw renameErr
  }
}
