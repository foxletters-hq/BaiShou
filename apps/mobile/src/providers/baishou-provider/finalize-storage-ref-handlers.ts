import AsyncStorage from '@react-native-async-storage/async-storage'
import { Platform } from 'react-native'
import { deriveLegacyVaultId, logger } from '@baishou/shared'
import { agentDbRuntimeRef } from '../../services/mobile-agent-db-runtime-ref'
import { rebindSummaryPipelineForVault } from '../../services/mobile-agent-db-runtime'
import { FLUTTER_LEGACY_MIGRATED_SOURCE_KEY } from '../../constants/storage'
import {
  deleteMigratedLegacySourceRoot,
  resolveFlutterLegacyMigrationTargetRoot
} from '../../services/mobile-legacy-migration.service'
import {
  quiesceStorageForFileCopy,
  rebootstrapAfterStorageRootChange,
  registerVaultBootstrapDeps,
  resumeStorageAfterFileCopy,
  type VaultBoundDiaryStack
} from '../../services/mobile-vault-runtime.service'
import { prepareVaultSwitch } from '../../services/mobile-vault-runtime-lifecycle'
import { markBoundStackVaultPath } from '../../services/mobile-vault-runtime-switch'
import { attachMobileRagVaultScope } from '../../services/mobile-rag-vault-scope'
import { createMobileRagService } from '../../services/mobile-rag.service'
import { setMobileDiaryEmbeddingDeps } from '../../services/mobile-diary-embedding.service'
import {
  isExternalStorageRequiredError,
  hasStoragePermission
} from '../../services/storage-permission.service'
import { refreshMobileAttachmentPathRemapper } from '../../services/mobile-attachment-path-remapper'
import { emitSyncMutation, emitVaultSwitchMutation } from '../../cache/mobile-cache-coordinator'
import {
  invalidateAgentUserProfileCache,
  warmAgentScreenCaches
} from '../../lib/agent-user-profile.util'
import { notifyUserProfileRefresh } from '../../lib/user-profile-refresh-signal'
import {
  hydrateCleanAgentDbAfterWorkspaceSwitch,
  resetCleanMobileAgentDatabase,
  verifyWorkspaceSwitchTargetRoot
} from './workspace-switch-db-reset.helper'
import type { MobileBaishouInitContext } from './init-context'
import type { MobileBaishouCoreState } from './bootstrap-mobile-baishou-core'
import type { RetryStorageSetupOptions } from './types'

export { resetCleanMobileAgentDatabase } from './workspace-switch-db-reset.helper'

export async function finalizeStorageRefHandlers(
  ctx: MobileBaishouInitContext,
  state: MobileBaishouCoreState
): Promise<void> {
  const { refs } = ctx
  const isMounted = ctx.isMounted
  const s = state as Record<string, any>
  const mobileMcpService = s.mobileMcpService
  const pathService = s.pathService
  const vaultService = s.vaultService
  const fileSystem = s.fileSystem
  const settingsManager = s.settingsManager
  const attachmentManager = s.attachmentManager
  const bootstrapDeps = s.bootstrapDeps
  const watcherDeps = s.watcherDeps
  const registry = s.registry
  const hsRepo = s.hsRepo
  const hybridSearchService = s.hybridSearchService
  const sqlExecutor = s.sqlExecutor
  const ragServiceRef = s.ragServiceRef
  const reloadAgentGateConfig = s.reloadAgentGateConfig as (() => Promise<void>) | undefined
  const runStorageBootstrap = s.runStorageBootstrap as (options?: {
    forceDeferResync?: boolean
    resyncReason?: string
  }) => Promise<VaultBoundDiaryStack>

  const rebindPostStorageSummaryAndCaches = async (
    stack: VaultBoundDiaryStack,
    targetDeps: {
      vaultService: any
      pathService: any
      fileSystem: any
      settingsManager: any
      bootstrapDeps: any
      watcherDeps: any
    }
  ) => {
    markBoundStackVaultPath(stack, targetDeps.vaultService.getActiveVault()?.path)
    const runtime = agentDbRuntimeRef.current
    let summaryPipeline: Awaited<ReturnType<typeof rebindSummaryPipelineForVault>> | null = null
    if (runtime) {
      const activeVaultName = targetDeps.vaultService.getActiveVault()?.name ?? null
      summaryPipeline = await rebindSummaryPipelineForVault({
        drizzleDb: runtime.drizzleDb,
        pathService: targetDeps.pathService,
        fileSystem: targetDeps.fileSystem,
        settingsManager: targetDeps.settingsManager,
        diaryRepoAdapter: stack.diaryRepoAdapter,
        activeVaultName,
        resolveVaultId: () => {
          const active = targetDeps.vaultService.getActiveVault()
          if (active?.id) return active.id
          const name = active?.name?.trim() || 'Personal'
          return deriveLegacyVaultId(name)
        }
      })
      if (targetDeps.bootstrapDeps) {
        targetDeps.bootstrapDeps.summarySyncService = summaryPipeline.summarySyncService
        registerVaultBootstrapDeps(stack, targetDeps.bootstrapDeps)
      }
      if (targetDeps.watcherDeps) {
        targetDeps.watcherDeps.summarySyncService = summaryPipeline.summarySyncService
      }
      agentDbRuntimeRef.current = {
        ...runtime,
        summaryManager: summaryPipeline.summaryManager,
        summaryGenerator: summaryPipeline.summaryGenerator,
        missingSummaryDetector: summaryPipeline.missingSummaryDetector,
        summarySyncService: summaryPipeline.summarySyncService
      }
    }
    invalidateAgentUserProfileCache()
    notifyUserProfileRefresh()
    if (attachmentManager && targetDeps.settingsManager && targetDeps.fileSystem) {
      void warmAgentScreenCaches(
        targetDeps.settingsManager,
        attachmentManager,
        targetDeps.fileSystem
      ).then(() => {
        notifyUserProfileRefresh()
      })
    }
    return summaryPipeline
  }

  let agentDbNeedsDiskRehydrate = false

  refs.retryStorageSetupRef.current = async (options?: RetryStorageSetupOptions) => {
    try {
      if (Platform.OS === 'android') {
        const applied = await pathService.applyExternalRootWhenPermitted()
        if (!applied && !(await hasStoragePermission())) {
          return false
        }
      }

      if (options?.resetAgentDatabase && !(await verifyWorkspaceSwitchTargetRoot(pathService))) {
        return false
      }

      const priorStack = refs.diaryStackRef.current
      if (priorStack) {
        emitVaultSwitchMutation(undefined, 'storage-root-changed')
      }

      if (options?.resetAgentDatabase) {
        // 停掉 watcher 与后台 resync（不把旧账号 pending 会话刷到新目录；旧账号刷盘已在切换前完成）
        await prepareVaultSwitch(priorStack ?? undefined)
        agentDbNeedsDiskRehydrate = true
        await resetCleanMobileAgentDatabase(fileSystem)
        await refs.reloadAgentDatabaseRef.current({ preserveExistingFile: true })
      }

      const bootstrapOptions = options?.forceDeferResync
        ? { forceDeferResync: true as const, resyncReason: 'legacy-migration-complete' }
        : undefined
      const stack = !priorStack
        ? await runStorageBootstrap(bootstrapOptions)
        : await rebootstrapAfterStorageRootChange(
            {
              pathService,
              vaultService,
              fileSystem,
              diaryStack: options?.resetAgentDatabase ? undefined : priorStack,
              bootstrapDeps,
              watcherDeps
            },
            options?.resetAgentDatabase ? { blockingResync: true } : undefined
          )
      refs.diaryStackRef.current = stack

      await refreshMobileAttachmentPathRemapper(() => pathService.getRootDirectory()).catch((e) => {
        logger.warn('[BaishouProvider] Failed to refresh attachment path remapper:', e as Error)
      })

      const activeRuntime = agentDbRuntimeRef.current
      const activeSettingsManager = activeRuntime?.settingsManager ?? settingsManager
      const activeHsRepo = activeRuntime?.hsRepo ?? hsRepo
      const activeHybridSearchService = activeRuntime?.hybridSearchService ?? hybridSearchService
      const activeSqlExecutor = activeRuntime?.sqlExecutor ?? sqlExecutor
      const shouldHydrateCleanDb = Boolean(options?.resetAgentDatabase || agentDbNeedsDiskRehydrate)
      // 首次挂载外部 BaiShou_Root（!priorStack）时，在标记 storageReady: true 之前先从磁盘轻量回灌 Settings/*.json，
      // 防止 OnboardingScreen 监听到 storageReady 变为 true 后读到空 SQLite 并写盘冲掉用户旧配置。
      const shouldResyncSettingsBeforeReady = Boolean(shouldHydrateCleanDb || !priorStack)

      if (
        shouldResyncSettingsBeforeReady &&
        typeof activeSettingsManager?.fullResyncFromDisk === 'function'
      ) {
        await activeSettingsManager
          .fullResyncFromDisk({ diskAuthoritative: true })
          .catch((resyncErr: unknown) => {
            logger.warn('[BaishouProvider] Post-mount settings resync failed:', resyncErr as Error)
          })
      }
      if (shouldHydrateCleanDb && typeof reloadAgentGateConfig === 'function') {
        await reloadAgentGateConfig().catch((gateErr: unknown) => {
          logger.warn('[BaishouProvider] Post-switch agentGate reload failed:', gateErr as Error)
        })
      }

      const ragDeps = attachMobileRagVaultScope(
        {
          settingsManager: activeSettingsManager,
          diaryService: stack.diaryService,
          hsRepo: activeHsRepo,
          hybridSearchService: activeHybridSearchService,
          registry,
          rawSqlClient: activeSqlExecutor
        },
        pathService,
        vaultService
      )
      ragServiceRef.current = createMobileRagService(ragDeps)
      setMobileDiaryEmbeddingDeps(ragDeps, {
        agentDb: activeRuntime?.drizzleDb ?? null
      })
      const summaryPipeline = await rebindPostStorageSummaryAndCaches(stack, {
        vaultService,
        pathService,
        fileSystem,
        settingsManager: activeSettingsManager,
        bootstrapDeps,
        watcherDeps
      })

      if (shouldHydrateCleanDb && agentDbRuntimeRef.current) {
        await hydrateCleanAgentDbAfterWorkspaceSwitch({
          runtime: agentDbRuntimeRef.current,
          vaultService,
          pathService,
          fileSystem
        })
        agentDbNeedsDiskRehydrate = false
      }

      if (priorStack) {
        emitSyncMutation('resync-complete', 'storage-root-changed')
      }
      if (isMounted()) {
        const latestRuntime = agentDbRuntimeRef.current
        // 严禁把 services.diaryService 覆盖为具体 stack.diaryService，必须保留动态代理 diaryServiceProxy
        ctx.setValue((prev) => ({
          ...prev,
          storageReady: true,
          vaultRevision: prev.vaultRevision + 1,
          services: prev.services
            ? {
                ...prev.services,
                ragService: ragServiceRef.current,
                ...(options?.resetAgentDatabase && latestRuntime
                  ? {
                      expoDb: latestRuntime.expoDb,
                      settingsRepo: latestRuntime.settingsRepo,
                      profileRepo: latestRuntime.profileRepo
                    }
                  : {}),
                ...(summaryPipeline
                  ? {
                      summaryManager: summaryPipeline.summaryManager,
                      summaryGenerator: summaryPipeline.summaryGenerator,
                      missingSummaryDetector: summaryPipeline.missingSummaryDetector
                    }
                  : {})
              }
            : prev.services
        }))
      }
      return true
    } catch (e) {
      if (!isExternalStorageRequiredError(e)) {
        logger.error('[BaishouProvider] retryStorageSetup failed:', e as Error)
      }
      return false
    }
  }

  refs.deleteMigratedLegacySourceRef.current = async () => {
    const runtime = refs.migrationRuntimeRef.current
    if (!runtime) return false

    const sourceRoot = await AsyncStorage.getItem(FLUTTER_LEGACY_MIGRATED_SOURCE_KEY)
    if (!sourceRoot) return false

    const targetRoot = resolveFlutterLegacyMigrationTargetRoot()
    try {
      await deleteMigratedLegacySourceRoot({
        fileSystem: runtime.fileSystem,
        sourceRoot,
        targetRoot,
        installInstanceId: runtime.installInstanceId
      })
      await AsyncStorage.removeItem(FLUTTER_LEGACY_MIGRATED_SOURCE_KEY)
      if (isMounted()) {
        ctx.setValue((prev) => ({
          ...prev,
          legacyMigrationSourcePendingDeletion: null
        }))
      }
      return true
    } catch (error) {
      logger.warn('[BaishouProvider] Failed to delete migrated legacy source:', error as Error)
      return false
    }
  }

  refs.runWithStorageQuiescedRef.current = async <T>(fn: () => Promise<T>): Promise<T> => {
    let mcpWasRunning = false
    const stack = refs.diaryStackRef.current
    let result: T | undefined
    let fnError: unknown
    let resumeError: unknown
    if (isMounted()) {
      ctx.setValue((prev) => ({ ...prev, vaultSwitching: true }))
    }
    try {
      const runtime = agentDbRuntimeRef.current
      await quiesceStorageForFileCopy({
        currentStack: stack ?? undefined,
        settingsManager: runtime?.settingsManager ?? settingsManager,
        sessionManager: runtime?.sessionManager
      })
      const activeMcp = refs.vaultBootstrapCtxRef.current?.mobileMcpService ?? mobileMcpService
      if (activeMcp?.isServerRunning()) {
        mcpWasRunning = true
        await activeMcp.stop()
      }
      result = await fn()
    } catch (e) {
      fnError = e
    } finally {
      try {
        const vaultCtx = refs.vaultBootstrapCtxRef.current
        const runtime = agentDbRuntimeRef.current
        let summaryPipeline: Awaited<ReturnType<typeof rebindSummaryPipelineForVault>> | null = null
        if (refs.archiveFullRestoreDoneRef.current) {
          const currentStack = refs.diaryStackRef.current
          if (currentStack && vaultCtx && runtime) {
            const resumedRagDeps = attachMobileRagVaultScope(
              {
                settingsManager: runtime.settingsManager,
                diaryService: currentStack.diaryService,
                hsRepo: runtime.hsRepo,
                hybridSearchService: runtime.hybridSearchService,
                registry: vaultCtx.registry,
                rawSqlClient: runtime.sqlExecutor
              },
              vaultCtx.pathService,
              vaultCtx.vaultService
            )
            setMobileDiaryEmbeddingDeps(resumedRagDeps, { agentDb: runtime.drizzleDb })
            vaultCtx.ragServiceRef.current = createMobileRagService(resumedRagDeps)
            summaryPipeline = await rebindPostStorageSummaryAndCaches(currentStack, {
              vaultService: vaultCtx.vaultService,
              pathService: vaultCtx.pathService,
              fileSystem: vaultCtx.fileSystem,
              settingsManager: runtime.settingsManager,
              bootstrapDeps: vaultCtx.bootstrapDeps,
              watcherDeps: vaultCtx.watcherDeps
            })
          }
        } else {
          const priorStack = refs.diaryStackRef.current
          if (priorStack && vaultCtx && runtime) {
            refs.diaryStackRef.current = null
            try {
              const resumedStack = await resumeStorageAfterFileCopy({
                pathService: vaultCtx.pathService,
                vaultService: vaultCtx.vaultService,
                fileSystem: vaultCtx.fileSystem,
                bootstrapDeps: vaultCtx.bootstrapDeps,
                watcherDeps: vaultCtx.watcherDeps
              })
              refs.diaryStackRef.current = resumedStack
              await refreshMobileAttachmentPathRemapper(() =>
                vaultCtx.pathService.getRootDirectory()
              ).catch((e) => {
                logger.warn(
                  '[BaishouProvider] Failed to refresh attachment path remapper:',
                  e as Error
                )
              })
              const resumedRagDeps = attachMobileRagVaultScope(
                {
                  settingsManager: runtime.settingsManager,
                  diaryService: resumedStack.diaryService,
                  hsRepo: runtime.hsRepo,
                  hybridSearchService: runtime.hybridSearchService,
                  registry: vaultCtx.registry,
                  rawSqlClient: runtime.sqlExecutor
                },
                vaultCtx.pathService,
                vaultCtx.vaultService
              )
              setMobileDiaryEmbeddingDeps(resumedRagDeps, { agentDb: runtime.drizzleDb })
              vaultCtx.ragServiceRef.current = createMobileRagService(resumedRagDeps)
              summaryPipeline = await rebindPostStorageSummaryAndCaches(resumedStack, {
                vaultService: vaultCtx.vaultService,
                pathService: vaultCtx.pathService,
                fileSystem: vaultCtx.fileSystem,
                settingsManager: runtime.settingsManager,
                bootstrapDeps: vaultCtx.bootstrapDeps,
                watcherDeps: vaultCtx.watcherDeps
              })
              emitSyncMutation('resync-complete', 'storage-root-changed')
            } catch (caughtResumeError) {
              logger.error(
                '[BaishouProvider] resumeStorageAfterFileCopy failed, retrying setup:',
                caughtResumeError as Error
              )
              const recovered = await refs.retryStorageSetupRef.current()
              if (!recovered) {
                refs.diaryStackRef.current = priorStack
                resumeError = caughtResumeError
              }
            }
          } else {
            await refs.retryStorageSetupRef.current()
          }
        }
        if (mcpWasRunning) {
          const activeMcp = refs.vaultBootstrapCtxRef.current?.mobileMcpService ?? mobileMcpService
          await activeMcp?.start()
        }
        if (isMounted()) {
          const ragRef = refs.vaultBootstrapCtxRef.current?.ragServiceRef ?? ragServiceRef
          const alreadyPublishedRestore = refs.archiveFullRestoreDoneRef.current
          // 严禁覆盖 prev.services.diaryService，必须保留动态代理 diaryServiceProxy
          ctx.setValue((prev) => ({
            ...prev,
            vaultSwitching: false,
            vaultRevision: alreadyPublishedRestore ? prev.vaultRevision : prev.vaultRevision + 1,
            services: prev.services
              ? {
                  ...prev.services,
                  ragService: ragRef.current,
                  ...(summaryPipeline
                    ? {
                        summaryManager: summaryPipeline.summaryManager,
                        summaryGenerator: summaryPipeline.summaryGenerator,
                        missingSummaryDetector: summaryPipeline.missingSummaryDetector
                      }
                    : {})
                }
              : prev.services
          }))
        }
      } catch (e) {
        logger.error('[BaishouProvider] runWithStorageQuiesced resume failed:', e as Error)
        if (isMounted()) {
          ctx.setValue((prev) => ({ ...prev, vaultSwitching: false }))
        }
      }
    }
    if (resumeError) throw resumeError
    if (fnError) throw fnError
    return result as T
  }
}
