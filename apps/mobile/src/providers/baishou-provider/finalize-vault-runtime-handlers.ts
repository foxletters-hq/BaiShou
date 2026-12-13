import { Platform } from 'react-native'
import { normalizeVaultNameForCompare } from '@baishou/core-mobile'
import { deriveLegacyVaultId, logger } from '@baishou/shared'
import { agentDbRuntimeRef } from '../../services/mobile-agent-db-runtime-ref'
import { mobileAgentDbRecovery } from '../../services/mobile-agent-db-recovery.service'
import { resyncAgentDbCachesFromDisk } from '../../services/mobile-agent-db-resync.util'
import { MOBILE_EXTERNAL_TEXT_READ_MAX_BYTES } from '../../services/mobile-file-read-limits'
import { mobileDataBootstrapper } from '../../services/mobile-bootstrapper.service'
import { getShadowVaultScanning } from '../../services/mobile-shadow-scan-state.service'
import { isVaultEcosystemResyncInFlight } from '../../services/mobile-vault-resync.service'
import {
  hasStoragePermission,
  isExternalStorageRequiredError
} from '../../services/storage-permission.service'
import {
  invalidateAgentUserProfileCache,
  warmAgentScreenCaches
} from '../../lib/agent-user-profile.util'
import { invalidateChatBackgroundDisplayCache } from '../../lib/chat-background-display.util'
import { notifyUserProfileRefresh } from '../../lib/user-profile-refresh-signal'
import {
  activateVaultRuntime,
  deleteVaultWithShadowCleanup,
  initVaultLayer,
  switchVaultRuntime,
  type VaultBoundDiaryStack
} from '../../services/mobile-vault-runtime.service'
import {
  isDiaryStackBoundToVault,
  markBoundStackVaultPath
} from '../../services/mobile-vault-runtime-switch'
import { createMobileRagService } from '../../services/mobile-rag.service'
import { attachMobileRagVaultScope } from '../../services/mobile-rag-vault-scope'
import { setMobileDiaryEmbeddingDeps } from '../../services/mobile-diary-embedding.service'
import { consumeAppUpgradeShadowResync } from '../../services/mobile-app-upgrade-shadow.util'
import { mobileDeveloperService } from '../../services/developer.service'
import { rebindSummaryPipelineForVault } from '../../services/mobile-agent-db-runtime'
import { emitVaultSwitchMutation } from '../../cache/mobile-cache-coordinator'
import { refreshMobileAttachmentPathRemapper } from '../../services/mobile-attachment-path-remapper'
import { isMobileClientPrivacyAccepted } from '../../services/mobile-client-privacy-consent'
import type { MobileBaishouInitContext } from './init-context'
import type { MobileBaishouCoreState } from './bootstrap-mobile-baishou-core'

export async function finalizeVaultRuntimeHandlers(
  ctx: MobileBaishouInitContext,
  state: MobileBaishouCoreState
): Promise<void> {
  const { refs, isMounted } = ctx
  const {
    mobileMcpService,
    vaultService,
    pathService,
    fileSystem,
    vaultRuntimeDeps,
    settingsManager,
    attachmentManager,
    bootstrapDeps,
    watcherDeps,
    registry,
    hsRepo,
    hybridSearchService,
    sqlExecutor,
    ragServiceRef,
    agentDbRebuiltAtStartup,
    updaterService,
    diaryStack
  } = state as Record<string, any>
  let storageReady = (state as Record<string, any>).storageReady

  const getLiveSettingsManager = () => agentDbRuntimeRef.current?.settingsManager ?? settingsManager
  const getLiveSqlExecutor = () => agentDbRuntimeRef.current?.sqlExecutor ?? sqlExecutor

  const bumpVaultRevisionIfMounted = () => {
    if (!isMounted()) return
    ctx.setValue((prev) => ({ ...prev, vaultRevision: prev.vaultRevision + 1 }))
  }

  if (diaryStack) {
    markBoundStackVaultPath(diaryStack, vaultService.getActiveVault()?.path)
  }

  await refreshMobileAttachmentPathRemapper(() => pathService.getRootDirectory()).catch((e) => {
    logger.warn('[BaishouProvider] Failed to register attachment path remapper:', e as Error)
  })

  state.runStorageBootstrap = async (options?: {
    forceDeferResync?: boolean
    resyncReason?: string
  }): Promise<VaultBoundDiaryStack> => {
    const stack =
      refs.diaryStackRef.current ??
      (await initVaultLayer({ ...vaultRuntimeDeps, settingsManager: getLiveSettingsManager() }))
    refs.diaryStackRef.current = stack

    const activeVault = vaultService.getActiveVault()
    markBoundStackVaultPath(stack, activeVault?.path)
    if (activeVault?.path) {
      const forceShadowResync = await consumeAppUpgradeShadowResync()
      await activateVaultRuntime(
        {
          pathService,
          vaultService,
          fileSystem,
          diaryStack: stack,
          bootstrapDeps,
          watcherDeps
        },
        {
          deferResync: true,
          forceDeferResync: options?.forceDeferResync,
          forceShadowResync,
          resyncReason: options?.resyncReason ?? 'cold-start',
          onResyncComplete: bumpVaultRevisionIfMounted
        }
      )
    } else {
      logger.warn('[BaishouProvider] No active vault; skipped bootstrap and file watcher')
    }

    return stack
  }

  state.runDeferredVaultStartup = async () => {
    if (!isMounted()) {
      ctx.setStartupBootstrapPending?.(false)
      return
    }

    try {
      if (
        agentDbRebuiltAtStartup &&
        agentDbRuntimeRef.current &&
        vaultService.getActiveVault()?.name
      ) {
        try {
          await mobileAgentDbRecovery.runBare(async () => {
            const { listDiskVaultFolderNames } = await import('@baishou/core-mobile')
            const syncRoot = await pathService.getRootDirectory()
            const diskVaultNames = await listDiskVaultFolderNames(fileSystem, syncRoot)
            await resyncAgentDbCachesFromDisk({
              runtime: agentDbRuntimeRef.current!,
              activeVaultName: vaultService.getActiveVault()?.name,
              diskVaultNames,
              maxSessionJsonReadBytes: MOBILE_EXTERNAL_TEXT_READ_MAX_BYTES
            })
          })
        } catch (e) {
          logger.warn('[BaishouProvider] post-startup-rebuild agent resync failed:', e as Error)
        }
      }

      if (refs.diaryStackRef.current) {
        try {
          await (
            state.runStorageBootstrap as (options?: {
              forceDeferResync?: boolean
              resyncReason?: string
            }) => Promise<VaultBoundDiaryStack>
          )()
        } catch (e) {
          if (Platform.OS === 'android' && isExternalStorageRequiredError(e)) {
            logger.info(
              '[BaishouProvider] Vault bootstrap deferred until external storage is granted'
            )
            if (isMounted()) {
              ctx.setValue((prev) => ({ ...prev, storageReady: false }))
            }
          } else {
            logger.error('[BaishouProvider] Vault bootstrap failed:', e as Error)
            if (isMounted()) {
              ctx.setValue((prev) => ({ ...prev, storageReady: false }))
            }
          }
        }
      }

      if (Platform.OS === 'android') {
        const needsStorageMount = !refs.diaryStackRef.current
        if (needsStorageMount && (await hasStoragePermission())) {
          const mounted = await refs.retryStorageSetupRef.current()
          if (mounted && isMounted()) {
            ctx.setValue((prev) => ({ ...prev, storageReady: true }))
          }
        }
      }
    } finally {
      // 探测与后台调度完成后释放冷启动占位：若有后台 resync 在跑，由 bootstrapper / resync 接管 storageIndexing
      ctx.setStartupBootstrapPending?.(false)
    }

    if (isMounted()) {
      void warmAgentScreenCaches(getLiveSettingsManager(), attachmentManager, fileSystem)
    }

    const activeMcp = refs.vaultBootstrapCtxRef?.current?.mobileMcpService ?? mobileMcpService
    void activeMcp?.start().catch((mcpErr: unknown) => {
      logger.warn('[BaishouProvider] MCP server failed to start:', mcpErr as Error)
    })

    void isMobileClientPrivacyAccepted()
      .then((accepted) => {
        if (!accepted || !isMounted()) return
        return updaterService.checkOnBootIfEnabled()
      })
      .catch((e: unknown) => {
        logger.warn('[MobileUpdater] boot check failed:', e as Error)
      })
  }

  const rebindSummaryForStack = async (readyStack: VaultBoundDiaryStack) => {
    const runtime = agentDbRuntimeRef.current
    if (!runtime || !isMounted()) return null
    const activeVaultName = vaultService.getActiveVault()?.name ?? null
    const summaryPipeline = await rebindSummaryPipelineForVault({
      drizzleDb: runtime.drizzleDb,
      pathService,
      fileSystem,
      settingsManager: runtime.settingsManager ?? settingsManager,
      diaryRepoAdapter: readyStack.diaryRepoAdapter,
      activeVaultName,
      resolveVaultId: () => {
        const active = vaultService.getActiveVault()
        if (active?.id) return active.id
        const name = active?.name?.trim() || 'Personal'
        return deriveLegacyVaultId(name)
      }
    })
    bootstrapDeps.summarySyncService = summaryPipeline.summarySyncService
    watcherDeps.summarySyncService = summaryPipeline.summarySyncService
    agentDbRuntimeRef.current = {
      ...runtime,
      summaryManager: summaryPipeline.summaryManager,
      summaryGenerator: summaryPipeline.summaryGenerator,
      missingSummaryDetector: summaryPipeline.missingSummaryDetector,
      summarySyncService: summaryPipeline.summarySyncService
    }
    return summaryPipeline
  }

  const isStorageIndexingActive = (): boolean =>
    mobileDataBootstrapper.getStatus() === 'running' ||
    getShadowVaultScanning() ||
    isVaultEcosystemResyncInFlight()

  const runSwitchAndRebindServices = async (
    targetVaultName: string,
    currentStack?: VaultBoundDiaryStack
  ): Promise<VaultBoundDiaryStack> => {
    let summaryPipelinePromise: Promise<Awaited<
      ReturnType<typeof rebindSummaryPipelineForVault>
    > | null> | null = null

    const stack = await switchVaultRuntime(targetVaultName, {
      pathService,
      vaultService,
      fileSystem,
      bootstrapDeps,
      watcherDeps,
      currentStack,
      callbacks: {
        onStackInvalidated: () => {
          refs.diaryStackRef.current = null
          setMobileDiaryEmbeddingDeps(null)
        },
        onStackReady: async (readyStack: VaultBoundDiaryStack) => {
          refs.diaryStackRef.current = readyStack
          markBoundStackVaultPath(readyStack, vaultService.getActiveVault()?.path)
          const activeRuntime = agentDbRuntimeRef.current
          const nextRagDeps = attachMobileRagVaultScope(
            {
              settingsManager: activeRuntime?.settingsManager ?? settingsManager,
              diaryService: readyStack.diaryService,
              hsRepo: activeRuntime?.hsRepo ?? hsRepo,
              hybridSearchService: activeRuntime?.hybridSearchService ?? hybridSearchService,
              registry,
              rawSqlClient: activeRuntime?.sqlExecutor ?? sqlExecutor
            },
            pathService,
            vaultService
          )
          setMobileDiaryEmbeddingDeps(nextRagDeps, {
            agentDb: activeRuntime?.drizzleDb ?? null
          })
          ragServiceRef.current = createMobileRagService(nextRagDeps)
          // 在 runVaultBootstrap 启动后台 resync 前重绑 summarySyncService，避免仍扫描旧小窝
          summaryPipelinePromise = rebindSummaryForStack(readyStack)
          await summaryPipelinePromise
        },
        onResyncComplete: () => {
          if (!isMounted()) return
          ctx.setValue((prev) => ({
            ...prev,
            vaultRevision: prev.vaultRevision + 1
          }))
        }
      }
    })

    const activeAfterSwitch = vaultService.getActiveVault()
    const expectedNorm = normalizeVaultNameForCompare(targetVaultName.trim())
    if (
      !activeAfterSwitch ||
      normalizeVaultNameForCompare(activeAfterSwitch.name) !== expectedNorm
    ) {
      throw new Error(
        `Vault switch verification failed: expected "${targetVaultName}", actual "${activeAfterSwitch?.name ?? 'none'}"`
      )
    }

    markBoundStackVaultPath(stack, activeAfterSwitch.path)
    const summaryPipeline =
      stack && isMounted() ? await (summaryPipelinePromise ?? rebindSummaryForStack(stack)) : null

    if (stack && isMounted()) {
      ctx.setValue((prev) => ({
        ...prev,
        vaultRevision: prev.vaultRevision + 1,
        services: prev.services
          ? {
              ...prev.services,
              ragService: ragServiceRef.current,
              ...(summaryPipeline
                ? {
                    summaryManager: summaryPipeline.summaryManager,
                    summaryGenerator: summaryPipeline.summaryGenerator,
                    missingSummaryDetector: summaryPipeline.missingSummaryDetector
                  }
                : {}),
              switchVault: state.switchVault as (vaultName: string) => Promise<void>,
              deleteVault: state.deleteVault as (vaultName: string) => Promise<void>,
              renameVault: state.renameVault as (
                oldNameOrId: string,
                newName: string
              ) => Promise<{
                id: string
                oldName: string
                newName: string
                estimatedUploadBytes: number
              }>,
              estimateVaultRenameBytes: state.estimateVaultRenameBytes as (
                vaultNameOrId: string
              ) => Promise<number>
            }
          : prev.services
      }))
    }
    return stack
  }

  const refreshCachesAfterVaultMutation = async (vaultLabel: string) => {
    invalidateAgentUserProfileCache({ suppressOnboardingFallback: true })
    invalidateChatBackgroundDisplayCache()
    emitVaultSwitchMutation(vaultLabel)
    notifyUserProfileRefresh()
    await refreshMobileAttachmentPathRemapper(() => pathService.getRootDirectory()).catch((e) => {
      logger.warn('[BaishouProvider] Failed to refresh attachment path remapper:', e as Error)
    })
  }

  const clearVaultSwitchingState = () => {
    if (!isMounted()) return
    ctx.setValue((prev) => ({
      ...prev,
      vaultSwitching: false,
      switchingVaultName: null,
      storageIndexing: isStorageIndexingActive()
    }))
  }

  state.switchVault = async (vaultName: string) => {
    const trimmedTarget = vaultName.trim()
    const targetNorm = normalizeVaultNameForCompare(trimmedTarget)
    const active = vaultService.getActiveVault()
    if (active && normalizeVaultNameForCompare(active.name) === targetNorm) {
      const rootDir = await pathService.getRootDirectory()
      if (await isDiaryStackBoundToVault(refs.diaryStackRef.current, active, rootDir, fileSystem)) {
        return
      }
    }

    if (isMounted()) {
      ctx.setValue((prev) => ({ ...prev, vaultSwitching: true, switchingVaultName: trimmedTarget }))
    }

    try {
      await runSwitchAndRebindServices(trimmedTarget, refs.diaryStackRef.current ?? undefined)
      const verifiedActive = vaultService.getActiveVault()
      const rootDir = await pathService.getRootDirectory()
      const stackBound = await isDiaryStackBoundToVault(
        refs.diaryStackRef.current,
        verifiedActive,
        rootDir,
        fileSystem
      )
      if (
        !verifiedActive ||
        normalizeVaultNameForCompare(verifiedActive.name) !== targetNorm ||
        !stackBound
      ) {
        throw new Error(
          `Vault switch post-check failed for "${trimmedTarget}" (active="${verifiedActive?.name ?? 'none'}", bound=${String(stackBound)})`
        )
      }
      await refreshCachesAfterVaultMutation(trimmedTarget)
      void warmAgentScreenCaches(getLiveSettingsManager(), attachmentManager, fileSystem).then(
        () => {
          notifyUserProfileRefresh()
        }
      )
    } catch (e) {
      logger.error('[BaishouProvider] switchVault failed:', e as Error)
      throw e
    } finally {
      clearVaultSwitchingState()
    }
  }
  if (refs.switchVaultRef) {
    refs.switchVaultRef.current = state.switchVault as (vaultName: string) => Promise<void>
  }

  state.deleteVault = async (vaultName: string) => {
    const targetVault =
      vaultService.getAllVaults().find((v: { id: string; name: string }) => v.name === vaultName) ??
      null
    await deleteVaultWithShadowCleanup(vaultName, {
      vaultService,
      agentDb: getLiveSqlExecutor() ?? null,
      pathService,
      fileSystem
    })
    if (targetVault?.id) {
      await getLiveSettingsManager()
        .deleteVaultOverrides(targetVault.id)
        .catch((e: unknown) => {
          logger.warn('[BaishouProvider] deleteVaultOverrides failed:', e as Error)
        })
    }
    bumpVaultRevisionIfMounted()
  }

  state.estimateVaultRenameBytes = async (vaultNameOrId: string) => {
    return vaultService.estimateVaultLocalSyncBytes(vaultNameOrId)
  }

  state.renameVault = async (oldNameOrId: string, newName: string) => {
    const before =
      vaultService
        .getAllVaults()
        .find(
          (v: { id: string; name: string }) => v.id === oldNameOrId || v.name === oldNameOrId
        ) ?? null
    const wasActive = Boolean(before && vaultService.getActiveVault()?.id === before.id)

    const result = await vaultService.renameVault(oldNameOrId, newName)

    if (wasActive) {
      if (isMounted()) {
        ctx.setValue((prev) => ({
          ...prev,
          vaultSwitching: true,
          switchingVaultName: result.newName
        }))
      }
      try {
        // 活跃仓路径已变：清空 stack，强制 switchVaultRuntime 重建（避免同名 early-return）
        refs.diaryStackRef.current = null
        setMobileDiaryEmbeddingDeps(null)

        await runSwitchAndRebindServices(result.newName, undefined)
        await refreshCachesAfterVaultMutation(result.newName)
      } catch (e) {
        logger.error('[BaishouProvider] renameVault rebind failed:', e as Error)
        throw e
      } finally {
        clearVaultSwitchingState()
      }
    } else {
      bumpVaultRevisionIfMounted()
    }

    return result
  }

  state.createDemoVault = async () => {
    const result = await mobileDeveloperService.createDemoVault({
      vaultService,
      switchVault: state.switchVault as (vaultName: string) => Promise<void>,
      getDiaryService: () => {
        const stack = refs.diaryStackRef.current
        if (!stack) {
          throw new Error('Diary stack unavailable')
        }
        return stack.diaryService
      },
      getSummaryManager: () => agentDbRuntimeRef.current?.summaryManager
    })
    bumpVaultRevisionIfMounted()
    return result
  }

  if (diaryStack) {
    storageReady = true
  }
  state.storageReady = storageReady
}
