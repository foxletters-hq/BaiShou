import {
  isVaultEmptyPlaceholderOnDisk,
  type IFileSystem,
  type IStoragePathService,
  type VaultService
} from '@baishou/core-mobile'
import {
  DEFAULT_PLACEHOLDER_VAULT_NAME,
  extractDownloadedRemoteVaultNames,
  hasDownloadedBusinessFilesForVault,
  logger,
  selectAutoSwitchVaultAfterIncrementalSync
} from '@baishou/shared'

export interface ReconcileMobileVaultsAfterSyncParams {
  downloadedPaths: readonly string[]
  identityChanged: boolean
  fileSystem: IFileSystem
  pathService: IStoragePathService
  vaultService?: VaultService
  preRegisteredVaults?: readonly string[]
  onVaultRegistryUpdated?: () => void
  switchVault?: (vaultName: string) => Promise<void>
  waitForVaultResync?: () => Promise<void>
}

export interface ReconcileMobileVaultsAfterSyncResult {
  newlyRegisteredVaults: string[]
  autoSwitchedVaultName: string | null
}

type PathServiceWithOptionalExternalDirs = IStoragePathService & {
  getExternalJournalsDirectory?: (vaultName?: string) => Promise<string | null>
  getExternalSummariesDirectory?: (vaultName?: string) => Promise<string | null>
}

/**
 * 移动端增量同步完成后（水合索引之前）：
 * 1. 基于本次真实从远端 `downloadedPaths` 提取顶层小窝名，调用 `vaultService.ensureVaultsRegistered`
 *    在严格白名单模式下精确收编远端新小窝（绝不误收编用户本地无关目录）；
 * 2. 若当前处于全新空白占位 `Personal` 小窝且本次拉下远端异名主力小窝，通过正规 `switchVault`
 *    切换并等待全量生态水合完成；
 * 3. 若发生身份变更、新注册或自动切换，触发 `onVaultRegistryUpdated` 刷新移动端小窝列表 UI。
 */
export async function reconcileMobileVaultsAfterIncrementalSync(
  params: ReconcileMobileVaultsAfterSyncParams
): Promise<ReconcileMobileVaultsAfterSyncResult> {
  const downloadedVaultNames = extractDownloadedRemoteVaultNames(params.downloadedPaths)
  let newlyRegisteredVaults: string[] = []

  if (
    downloadedVaultNames.length > 0 &&
    params.vaultService &&
    typeof params.vaultService.ensureVaultsRegistered === 'function'
  ) {
    try {
      newlyRegisteredVaults = await params.vaultService.ensureVaultsRegistered(downloadedVaultNames)
    } catch (e: unknown) {
      logger.warn('[IncrementalSync] mobile ensureVaultsRegistered after sync failed:', e as Error)
    }
  }

  const downloadedVaultKeys = new Set(downloadedVaultNames.map((n) => n.toLocaleLowerCase()))
  const effectiveNewlyRegisteredVaults = [
    ...new Set([
      ...newlyRegisteredVaults,
      ...(params.preRegisteredVaults ?? []).filter((n) =>
        downloadedVaultKeys.has(n.trim().toLocaleLowerCase())
      )
    ])
  ]

  let autoSwitchedVaultName: string | null = null
  if (effectiveNewlyRegisteredVaults.length > 0 && params.vaultService && params.switchVault) {
    const currentActiveVault = params.vaultService.getActiveVault?.() ?? null
    if (
      currentActiveVault?.name?.trim() === DEFAULT_PLACEHOLDER_VAULT_NAME &&
      !hasDownloadedBusinessFilesForVault(params.downloadedPaths, DEFAULT_PLACEHOLDER_VAULT_NAME)
    ) {
      try {
        const pathWithExt = params.pathService as PathServiceWithOptionalExternalDirs
        const activeVaultPath =
          currentActiveVault.path ||
          (typeof params.pathService.getVaultDirectory === 'function'
            ? await params.pathService.getVaultDirectory(currentActiveVault.name)
            : '')
        const externalJournalsDir =
          typeof pathWithExt.getExternalJournalsDirectory === 'function'
            ? await pathWithExt
                .getExternalJournalsDirectory(currentActiveVault.name)
                .catch(() => null)
            : null
        const externalSummariesDir =
          typeof pathWithExt.getExternalSummariesDirectory === 'function'
            ? await pathWithExt
                .getExternalSummariesDirectory(currentActiveVault.name)
                .catch(() => null)
            : null

        const isPlaceholderEmpty = activeVaultPath
          ? await isVaultEmptyPlaceholderOnDisk(params.fileSystem, activeVaultPath, {
              externalJournalsDir,
              externalSummariesDir
            })
          : false

        const targetVaultName = selectAutoSwitchVaultAfterIncrementalSync({
          activeVaultName: currentActiveVault.name,
          newlyRegisteredVaults: effectiveNewlyRegisteredVaults,
          downloadedPaths: params.downloadedPaths,
          isActiveVaultEmptyPlaceholder: isPlaceholderEmpty
        })

        if (targetVaultName) {
          logger.info(
            `[IncrementalSync] 移动端空默认占位小窝 "${currentActiveVault.name}" 首次拉取远端主力小窝 "${targetVaultName}"，自动切换中`
          )
          await params.switchVault(targetVaultName)
          if (params.waitForVaultResync) {
            await params.waitForVaultResync()
          } else {
            const { waitForVaultEcosystemResync } = await import('./mobile-vault-resync.service')
            await waitForVaultEcosystemResync()
          }
          autoSwitchedVaultName = targetVaultName
        }
      } catch (e: unknown) {
        logger.warn(
          '[IncrementalSync] mobile auto switch to downloaded remote vault failed:',
          e as Error
        )
      }
    }
  }

  if (params.identityChanged || newlyRegisteredVaults.length > 0 || autoSwitchedVaultName) {
    params.onVaultRegistryUpdated?.()
  }

  return { newlyRegisteredVaults, autoSwitchedVaultName }
}
