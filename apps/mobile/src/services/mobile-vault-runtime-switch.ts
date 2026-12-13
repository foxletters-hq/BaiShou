import {
  VaultService,
  path,
  normalizeVaultNameForCompare,
  sanitizeVaultDirectoryName,
  type VaultInfo,
  type IFileSystem,
  type IStoragePathService,
  SessionManagerService,
  AssistantManagerService,
  SettingsManagerService,
  SummarySyncService
} from '@baishou/core-mobile'
import type { MobileBootstrapperDeps } from './mobile-bootstrapper.service'
import { createVaultBoundDiaryStack } from './mobile-vault-diary-stack.helpers'
import { runVaultBootstrap } from './mobile-vault-bootstrap.helpers'
import { restartVaultWatchers, type VaultRuntimeWatcherDeps } from './mobile-vault-watcher.helpers'
import { bumpVaultRuntimeGeneration } from './mobile-vault-runtime-state.helpers'
import { invalidateCachedActiveVaultName } from './mobile-root-dir-cache.util'
import type {
  VaultBoundDiaryStack,
  VaultSwitchCallbacks,
  ActivateVaultRuntimeOptions
} from './mobile-vault-runtime.types'
import { prepareVaultSwitch } from './mobile-vault-runtime-lifecycle'

const boundStackVaultPaths = new WeakMap<VaultBoundDiaryStack, string>()

export function normalizeComparableVaultPath(vaultPath: string): string {
  return vaultPath
    .replace(/^file:\/\//, '')
    .replace(/\\/g, '/')
    .replace(/\/+$/, '')
}

export function markBoundStackVaultPath(
  stack: VaultBoundDiaryStack | null | undefined,
  vaultPath: string | null | undefined
): void {
  if (!stack || !vaultPath) return
  boundStackVaultPaths.set(stack, normalizeComparableVaultPath(vaultPath))
}

export async function isDiaryStackBoundToVault(
  stack: VaultBoundDiaryStack | null | undefined,
  activeVault: VaultInfo | null | undefined,
  rootDir: string,
  fileSystem: IFileSystem
): Promise<boolean> {
  if (!stack || !activeVault?.path) return false
  const expectedPath = path.join(
    normalizeComparableVaultPath(rootDir),
    sanitizeVaultDirectoryName(activeVault.name)
  )
  const expectedNorm = normalizeComparableVaultPath(expectedPath)
  if (normalizeComparableVaultPath(activeVault.path) !== expectedNorm) {
    return false
  }
  const boundNorm = boundStackVaultPaths.get(stack)
  if (!boundNorm || boundNorm !== expectedNorm) {
    return false
  }
  const repoVaultId = (stack.shadowRepo as { vaultId?: string } | undefined)?.vaultId
  if (repoVaultId && activeVault.id && repoVaultId !== activeVault.id) {
    return false
  }
  return fileSystem.exists(expectedPath)
}

export async function activateVaultRuntime(
  deps: {
    pathService: IStoragePathService
    vaultService: VaultService
    fileSystem: IFileSystem
    diaryStack: VaultBoundDiaryStack
    bootstrapDeps: Omit<
      MobileBootstrapperDeps,
      | 'shadowIndexSyncService'
      | 'sessionManager'
      | 'assistantManager'
      | 'settingsManager'
      | 'summarySyncService'
    > & {
      sessionManager: SessionManagerService
      assistantManager: AssistantManagerService
      settingsManager: SettingsManagerService
      summarySyncService: SummarySyncService
    }
    watcherDeps: VaultRuntimeWatcherDeps
  },
  options?: ActivateVaultRuntimeOptions
): Promise<void> {
  await runVaultBootstrap(deps, {
    deferResync: options?.deferResync ?? true,
    forceDeferResync: options?.forceDeferResync,
    forceShadowResync: options?.forceShadowResync,
    resyncReason: options?.resyncReason ?? 'cold-start',
    onResyncComplete: options?.onResyncComplete
  })
}

let vaultSwitchInFlight: Promise<VaultBoundDiaryStack> | null = null

export async function switchVaultRuntime(
  vaultName: string,
  deps: {
    pathService: IStoragePathService
    vaultService: VaultService
    fileSystem: IFileSystem
    bootstrapDeps: Omit<MobileBootstrapperDeps, 'shadowIndexSyncService'>
    watcherDeps: VaultRuntimeWatcherDeps
    currentStack?: VaultBoundDiaryStack
    callbacks?: VaultSwitchCallbacks
  }
): Promise<VaultBoundDiaryStack> {
  if (vaultSwitchInFlight) {
    try {
      await vaultSwitchInFlight
    } catch {
      // 上一次切换失败，允许继续
    }
  }

  const switchTask = (async () => {
    const rootDir = await deps.pathService.getRootDirectory()
    const plainRootDir = normalizeComparableVaultPath(rootDir)
    if (!(await deps.fileSystem.exists(plainRootDir))) {
      throw new Error(`Storage root directory does not exist: ${rootDir}`)
    }

    const targetNorm = normalizeVaultNameForCompare(vaultName.trim())
    const existingTarget = deps.vaultService
      .getAllVaults()
      .find((vault) => normalizeVaultNameForCompare(vault.name) === targetNorm)
    if (existingTarget) {
      const expectedTargetPath = path.join(
        plainRootDir,
        sanitizeVaultDirectoryName(existingTarget.name)
      )
      if (!(await deps.fileSystem.exists(expectedTargetPath))) {
        throw new Error(
          `Target vault directory does not exist under current storage root: ${expectedTargetPath}`
        )
      }
      if (
        normalizeComparableVaultPath(existingTarget.path) !==
        normalizeComparableVaultPath(expectedTargetPath)
      ) {
        await deps.vaultService.initRegistry()
      }
    }

    bumpVaultRuntimeGeneration()
    await prepareVaultSwitch(deps.currentStack, {
      sessionManager: deps.bootstrapDeps.sessionManager
    })

    const active = deps.vaultService.getActiveVault()
    if (
      active?.name === vaultName &&
      deps.currentStack &&
      (await isDiaryStackBoundToVault(deps.currentStack, active, rootDir, deps.fileSystem))
    ) {
      await restartVaultWatchers(deps.currentStack, deps.vaultService, deps.watcherDeps)
      return deps.currentStack
    }

    await deps.vaultService.switchVault(vaultName)
    invalidateCachedActiveVaultName(deps.fileSystem)

    const switchedActive = deps.vaultService.getActiveVault()
    if (!switchedActive || normalizeVaultNameForCompare(switchedActive.name) !== targetNorm) {
      throw new Error(
        `Vault switch verification failed: expected "${vaultName}", actual "${switchedActive?.name ?? 'none'}"`
      )
    }

    const { resetMobileRawDataRuntime, ensureMobileRawDataRuntime } =
      await import('./mobile-raw-data-source.runtime')
    resetMobileRawDataRuntime()
    ensureMobileRawDataRuntime({
      pathService: deps.pathService,
      fileSystem: deps.fileSystem
    })
    const { invalidateMobileMcpToolContextCache } = await import('./mobile-mcp-context.service')
    invalidateMobileMcpToolContextCache()

    deps.callbacks?.onStackInvalidated?.()

    const diaryStack = await createVaultBoundDiaryStack({
      pathService: deps.pathService,
      vaultService: deps.vaultService,
      fileSystem: deps.fileSystem,
      settingsManager: deps.bootstrapDeps.settingsManager
    })
    markBoundStackVaultPath(diaryStack, deps.vaultService.getActiveVault()?.path)
    await deps.callbacks?.onStackReady?.(diaryStack)

    await runVaultBootstrap(
      {
        pathService: deps.pathService,
        vaultService: deps.vaultService,
        fileSystem: deps.fileSystem,
        diaryStack,
        bootstrapDeps: deps.bootstrapDeps,
        watcherDeps: deps.watcherDeps
      },
      {
        deferResync: true,
        skipAutoHeal: true,
        resyncReason: `vault-switch:${vaultName}`,
        onResyncComplete: deps.callbacks?.onResyncComplete
      }
    )

    const finalActive = deps.vaultService.getActiveVault()
    if (!finalActive || normalizeVaultNameForCompare(finalActive.name) !== targetNorm) {
      throw new Error(
        `Vault switch lost target after bootstrap: expected "${vaultName}", actual "${finalActive?.name ?? 'none'}"`
      )
    }

    return diaryStack
  })()

  vaultSwitchInFlight = switchTask
  try {
    return await switchTask
  } finally {
    if (vaultSwitchInFlight === switchTask) {
      vaultSwitchInFlight = null
    }
  }
}
