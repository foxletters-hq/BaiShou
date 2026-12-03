import { createNodeFileSystem, isVaultEmptyPlaceholderOnDisk } from '@baishou/core-desktop'
import {
  DEFAULT_PLACEHOLDER_VAULT_NAME,
  extractDownloadedRemoteVaultNames,
  hasDownloadedBusinessFilesForVault,
  logger,
  selectAutoSwitchVaultAfterIncrementalSync
} from '@baishou/shared'
import { notifyVaultRegistryUpdated, pathService, vaultService } from './vault.ipc'

/**
 * 记录本轮 planSync / ensureVaultsForIncrementalSync 预注册的新远端小窝，
 * 以便紧接其后的 afterIncrementalSync 仍能准确识别“本次同步新纳入的远端主力小窝”并完成空占位自动切换。
 */
const pendingPreRegisteredVaults = new Set<string>()

export function recordPendingPreRegisteredVaults(vaultNames: Iterable<string>): void {
  for (const name of vaultNames) {
    const trimmed = name.trim()
    if (trimmed) pendingPreRegisteredVaults.add(trimmed)
  }
}

export function consumePendingPreRegisteredVaults(extra?: readonly string[]): string[] {
  const merged = new Set<string>()
  for (const name of pendingPreRegisteredVaults) {
    merged.add(name)
  }
  pendingPreRegisteredVaults.clear()
  if (extra) {
    for (const name of extra) {
      const trimmed = name.trim()
      if (trimmed) merged.add(trimmed)
    }
  }
  return [...merged]
}

export interface ReconcileDesktopVaultsAfterSyncResult {
  newlyRegisteredVaults: string[]
  autoSwitchedVaultName: string | null
}

/**
 * 增量同步完成后（水合索引之前）：
 * 1. 只基于本次真实从远端 `downloaded` 的路径列表，调用 `vaultService.ensureVaultsRegistered` 收编远端新小窝
 *    （严格保留 2.0 `strictMode` 不收编本地无关目录的防污染边界）；
 * 2. 当当前处于全新空默认占位小窝 `Personal` 且首次拉下远端异名主力小窝时，
 *    通过 `switchVaultFast` + `waitForVaultEcosystemResync` 自动切换并全量水合；
 * 3. 若发生身份变更、新注册或自动切换，调用 `notifyVaultRegistryUpdated()` 通知渲染进程刷新小窝切换器。
 */
export async function reconcileDesktopVaultsAfterIncrementalSync(params: {
  downloaded: readonly string[]
  identityChanged: boolean
  preRegisteredVaults?: readonly string[]
}): Promise<ReconcileDesktopVaultsAfterSyncResult> {
  const preRegistered = consumePendingPreRegisteredVaults(params.preRegisteredVaults)
  const downloadedVaultNames = extractDownloadedRemoteVaultNames(params.downloaded)

  let newlyRegisteredVaults: string[] = []
  if (
    downloadedVaultNames.length > 0 &&
    typeof vaultService.ensureVaultsRegistered === 'function'
  ) {
    try {
      newlyRegisteredVaults = await vaultService.ensureVaultsRegistered(downloadedVaultNames)
    } catch (e) {
      logger.warn('[IncrementalSync] ensureVaultsRegistered after sync failed:', e as Error)
    }
  }

  const downloadedVaultKeys = new Set(downloadedVaultNames.map((n) => n.toLocaleLowerCase()))
  const effectiveNewlyRegisteredVaults = [
    ...new Set([
      ...newlyRegisteredVaults,
      ...preRegistered.filter((n) => downloadedVaultKeys.has(n.toLocaleLowerCase()))
    ])
  ]

  let autoSwitchedVaultName: string | null = null
  if (effectiveNewlyRegisteredVaults.length > 0) {
    const currentActiveVault = vaultService.getActiveVault?.() ?? null
    if (
      currentActiveVault?.name?.trim() === DEFAULT_PLACEHOLDER_VAULT_NAME &&
      !hasDownloadedBusinessFilesForVault(params.downloaded, DEFAULT_PLACEHOLDER_VAULT_NAME)
    ) {
      try {
        const activeVaultPath =
          currentActiveVault.path ||
          (typeof pathService.getVaultDirectory === 'function'
            ? await pathService.getVaultDirectory(currentActiveVault.name)
            : '')
        const externalJournalsDir =
          typeof pathService.getExternalJournalsDirectory === 'function'
            ? await pathService
                .getExternalJournalsDirectory(currentActiveVault.name)
                .catch(() => null)
            : null
        const externalSummariesDir =
          typeof pathService.getExternalSummariesDirectory === 'function'
            ? await pathService
                .getExternalSummariesDirectory(currentActiveVault.name)
                .catch(() => null)
            : null

        const isPlaceholderEmpty = activeVaultPath
          ? await isVaultEmptyPlaceholderOnDisk(createNodeFileSystem(), activeVaultPath, {
              externalJournalsDir,
              externalSummariesDir
            })
          : false

        const targetVaultName = selectAutoSwitchVaultAfterIncrementalSync({
          activeVaultName: currentActiveVault.name,
          newlyRegisteredVaults: effectiveNewlyRegisteredVaults,
          downloadedPaths: params.downloaded,
          isActiveVaultEmptyPlaceholder: isPlaceholderEmpty
        })

        if (targetVaultName) {
          logger.info(
            `[IncrementalSync] 空默认占位小窝 "${currentActiveVault.name}" 首次拉取远端主力小窝 "${targetVaultName}"，自动切换并水合`
          )
          const { switchVaultFast } = await import('./vault.ipc')
          await switchVaultFast(targetVaultName)
          const { waitForVaultEcosystemResync } = await import('../services/vault-resync.service')
          await waitForVaultEcosystemResync()
          autoSwitchedVaultName = targetVaultName
        }
      } catch (e) {
        logger.warn('[IncrementalSync] auto switch to downloaded remote vault failed:', e as Error)
      }
    }
  }

  if (params.identityChanged || newlyRegisteredVaults.length > 0 || autoSwitchedVaultName) {
    notifyVaultRegistryUpdated()
  }

  return { newlyRegisteredVaults, autoSwitchedVaultName }
}
