import i18n from 'i18next'
import {
  releaseExpoAgentDatabaseInstall,
  ensureExpoAgentDatabaseInstalled,
  verifyExpoAgentDatabaseIntegrity
} from '@baishou/database/expo'
import { createAgentDbRuntime } from '../../services/mobile-agent-db-runtime'
import {
  quarantineMobileAgentDatabase,
  mobileAgentDbRecovery
} from '../../services/mobile-agent-db-recovery.service'
import { attachMobileRagVaultScope } from '../../services/mobile-rag-vault-scope'
import { setMobileDiaryEmbeddingDeps } from '../../services/mobile-diary-embedding.service'
import { createMobileRagService } from '../../services/mobile-rag.service'
import { MobileIncrementalSyncService } from '../../services/mobile-incremental-sync.service'
import { MobileMcpService } from '../../services/mobile-mcp.service'
import {
  buildMobileMcpToolContext,
  buildMobileMcpToolListContext
} from '../../services/mobile-mcp-context.service'
import { MobileUpdaterService } from '../../services/mobile-updater.service'
import { emitSyncMutation } from '../../cache/mobile-cache-coordinator'
import { restartVaultWatchers } from '../../services/mobile-vault-watcher.helpers'
import {
  registerVaultBootstrapDeps,
  EMPTY_DIARY_REPO_ADAPTER,
  stopVaultWatchers
} from '../../services/mobile-vault-runtime.service'
import { resyncAgentDbCachesFromDisk } from '../../services/mobile-agent-db-resync.util'
import { MOBILE_EXTERNAL_TEXT_READ_MAX_BYTES } from '../../services/mobile-file-read-limits'
import { agentDbRuntimeRef } from '../../services/mobile-agent-db-runtime-ref'
import { quiesceMobileAgentStreamsForSwitch } from '../../services/mobile-agent-runtime-quiesce'
import { mobileDataBootstrapper } from '../../services/mobile-bootstrapper.service'
import { webFetchContent, fetchSearchPageHtml } from './web-fetch'
import { rebindMobileDiaryStackIfVaultIdChanged } from './rebind-diary-stack-on-vault-id-change'
import { logger, deriveLegacyVaultId } from '@baishou/shared'
import type { ToolDiarySearcher } from '@baishou/ai'
import type { MobileStoragePathService } from '../../services/path.service'
import type { VaultService } from '@baishou/core-mobile'
import type { MobileBaishouInitContext } from './init-context'
import type { ToolRegistry } from '@baishou/ai'
import type { MobileArchiveService } from '../../services/archive.service'

import type { Dispatch, SetStateAction } from 'react'
import type { BaishouContextValue } from './types'

export function assignReloadAgentDatabaseHandler(
  ctx: MobileBaishouInitContext,
  deps: {
    openAgentDatabase: (options?: {
      useNewConnection?: boolean
    }) => Promise<import('@baishou/database/expo').ExpoSqliteDatabase>
    vaultService: VaultService
    pathService: MobileStoragePathService
    toolRegistry: ToolRegistry
    archiveService: MobileArchiveService
    syncDeviceId: string
    getDiarySearcher: () => ToolDiarySearcher | undefined
    diaryServiceProxy: import('@baishou/core-mobile').DiaryService
    setValue: Dispatch<SetStateAction<BaishouContextValue>>
    mobileMcpServiceHolder: MobileBaishouInitContext['mobileMcpServiceHolder']
  }
): void {
  const { refs, isMounted, setValue, mobileMcpServiceHolder } = ctx
  let mobileMcpService = mobileMcpServiceHolder.current
  const {
    openAgentDatabase,
    vaultService,
    pathService,
    toolRegistry,
    archiveService,
    syncDeviceId,
    getDiarySearcher,
    diaryServiceProxy
  } = deps
  refs.reloadAgentDatabaseRef.current = async (options?: { preserveExistingFile?: boolean }) => {
    const vaultCtx = refs.vaultBootstrapCtxRef.current
    if (!vaultCtx) {
      throw new Error(
        i18n.t(
          'auto.apps.mobile.src.providers.baishou.provider.reload.agent.database.L74',
          '数据库运行时未就绪，无法完成恢复'
        )
      )
    }

    const priorMcp = vaultCtx.mobileMcpService
    const mcpWasRunning = priorMcp?.isServerRunning() ?? false
    if (mcpWasRunning && priorMcp) {
      await priorMcp.stop()
    }

    // 先中止在途 AI 对话与挂起 AgentGate，再停 watcher 与释放旧 DB，杜绝旧流写入已关闭句柄
    await quiesceMobileAgentStreamsForSwitch('mobile-agent-db-reload', { discardOutput: true })

    // 先停 watcher，再取消旧运行时的防抖写盘定时器并释放旧 DB，避免旧句柄在 close 后被访问
    await stopVaultWatchers()

    agentDbRuntimeRef.current?.sessionManager?.dispose?.()
    agentDbRuntimeRef.current?.settingsManager?.dispose?.()

    await releaseExpoAgentDatabaseInstall()

    let newDrizzleDb: import('@baishou/database').AppDatabase
    let newExpoDb: import('@baishou/database/expo').ExpoSqliteDatabase

    if (options?.preserveExistingFile) {
      try {
        const installed = await ensureExpoAgentDatabaseInstalled((openOptions) =>
          openAgentDatabase({ ...openOptions, useNewConnection: true })
        )
        const integrity = await verifyExpoAgentDatabaseIntegrity(installed.expoDb)
        if (!integrity.ok) {
          throw new Error(integrity.detail ?? 'Restored agent database failed integrity check')
        }
        newDrizzleDb = installed.drizzleDb
        newExpoDb = installed.expoDb
      } catch (restoreOpenError) {
        logger.warn(
          '[AgentDbRecovery] Restored agent DB failed to open or verify, falling back to quarantine & rebuild:',
          restoreOpenError as Error
        )
        await releaseExpoAgentDatabaseInstall()
        await quarantineMobileAgentDatabase(vaultCtx.fileSystem)
        const rebuilt = await ensureExpoAgentDatabaseInstalled((openOptions) =>
          openAgentDatabase({ ...openOptions, useNewConnection: true })
        )
        newDrizzleDb = rebuilt.drizzleDb
        newExpoDb = rebuilt.expoDb
      }
    } else {
      await quarantineMobileAgentDatabase(vaultCtx.fileSystem)
      const installed = await ensureExpoAgentDatabaseInstalled((openOptions) =>
        openAgentDatabase({ ...openOptions, useNewConnection: true })
      )
      newDrizzleDb = installed.drizzleDb
      newExpoDb = installed.expoDb
    }

    const diaryRepoAdapter =
      refs.diaryStackRef.current?.diaryRepoAdapter ?? EMPTY_DIARY_REPO_ADAPTER

    const newRuntime = await createAgentDbRuntime({
      expoDb: newExpoDb,
      drizzleDb: newDrizzleDb,
      pathService: vaultCtx.pathService,
      fileSystem: vaultCtx.fileSystem,
      attachmentManager: vaultCtx.attachmentManager,
      diaryRepoAdapter,
      resolveVaultId: () => {
        const active = vaultCtx.vaultService.getActiveVault()
        if (active?.id) return active.id
        const name = active?.name?.trim() || 'Personal'
        return deriveLegacyVaultId(name)
      },
      resolveVaultName: (vaultId) =>
        vaultCtx.vaultService.getAllVaults().find((vault) => vault.id === vaultId)?.name ?? null,
      resolveAllVaultIds: () => vaultCtx.vaultService.getAllVaults().map((vault) => vault.id)
    })
    agentDbRuntimeRef.current = newRuntime

    if (refs.migrationRuntimeRef.current) {
      refs.migrationRuntimeRef.current = {
        ...refs.migrationRuntimeRef.current,
        expoDb: newExpoDb,
        settingsRepo: newRuntime.settingsRepo,
        profileRepo: newRuntime.profileRepo
      }
    }

    vaultCtx.bootstrapDeps.sessionManager = newRuntime.sessionManager
    vaultCtx.bootstrapDeps.assistantManager = newRuntime.assistantManager
    vaultCtx.bootstrapDeps.settingsManager = newRuntime.settingsManager
    vaultCtx.bootstrapDeps.summarySyncService = newRuntime.summarySyncService
    vaultCtx.watcherDeps.sessionManager = newRuntime.sessionManager
    vaultCtx.watcherDeps.sessionSyncService = newRuntime.sessionSyncService
    vaultCtx.watcherDeps.summarySyncService = newRuntime.summarySyncService

    const stack = refs.diaryStackRef.current
    if (stack && !options?.preserveExistingFile) {
      registerVaultBootstrapDeps(stack, vaultCtx.bootstrapDeps)
      await restartVaultWatchers(stack, vaultService, vaultCtx.watcherDeps)
    }
    const nextRagDeps = attachMobileRagVaultScope(
      {
        settingsManager: newRuntime.settingsManager,
        diaryService: stack?.diaryService ?? diaryServiceProxy,
        hsRepo: newRuntime.hsRepo,
        hybridSearchService: newRuntime.hybridSearchService,
        registry: vaultCtx.registry,
        rawSqlClient: newRuntime.sqlExecutor
      },
      pathService,
      vaultService
    )
    setMobileDiaryEmbeddingDeps(nextRagDeps, { agentDb: newRuntime.drizzleDb })
    vaultCtx.ragServiceRef.current = createMobileRagService(nextRagDeps)
    emitSyncMutation('resync-complete', 'agent-db-reload')

    mobileMcpServiceHolder.current = mobileMcpService = new MobileMcpService(
      newRuntime.settingsManager,
      toolRegistry,
      (targetVault) => {
        const runtime = agentDbRuntimeRef.current
        return buildMobileMcpToolContext(
          {
            settingsManager: runtime?.settingsManager ?? newRuntime.settingsManager,
            pathService: vaultCtx.pathService,
            fileSystem: vaultCtx.fileSystem,
            vaultService: vaultCtx.vaultService,
            getDiarySearcher,
            drizzleDb: runtime?.drizzleDb ?? newDrizzleDb,
            webSearchResultFetcher: webFetchContent,
            fetchSearchPage: fetchSearchPageHtml
          },
          targetVault
        )
      },
      (targetVault) =>
        buildMobileMcpToolListContext(
          {
            settingsManager: newRuntime.settingsManager,
            pathService: vaultCtx.pathService,
            vaultService: vaultCtx.vaultService
          },
          targetVault
        )
    )
    vaultCtx.mobileMcpService = mobileMcpService
    if (mcpWasRunning) {
      await mobileMcpService.start().catch((mcpErr) => {
        logger.warn('[BaishouProvider] MCP restart after DB reload failed:', mcpErr as Error)
      })
    }

    const { getMobileRawDataSourceManager } =
      await import('../../services/mobile-raw-data-source.runtime')
    const nextIncrementalSyncService = new MobileIncrementalSyncService(
      newRuntime.settingsManager,
      archiveService,
      vaultCtx.pathService,
      vaultCtx.fileSystem,
      mobileDataBootstrapper,
      syncDeviceId,
      () => {
        if (!isMounted()) return
        setValue((prev) => ({
          ...prev,
          vaultRevision: prev.vaultRevision + 1
        }))
      },
      newRuntime.assistantManager,
      newRuntime.sessionManager,
      () => getMobileRawDataSourceManager(),
      vaultCtx.vaultService,
      () =>
        rebindMobileDiaryStackIfVaultIdChanged(ctx, {
          settingsManager: newRuntime.settingsManager,
          hsRepo: newRuntime.hsRepo,
          hybridSearchService: newRuntime.hybridSearchService,
          sqlExecutor: newRuntime.sqlExecutor
        }),
      {
        onVaultRegistryUpdated: () => {
          if (!isMounted()) return
          setValue((prev) => ({
            ...prev,
            vaultRevision: prev.vaultRevision + 1
          }))
        },
        switchVault: async (vaultName: string) => {
          const fn = refs.switchVaultRef?.current
          if (!fn) {
            throw new Error('Mobile switchVault handler is not ready')
          }
          await fn(vaultName)
        }
      }
    )

    if (isMounted()) {
      setValue((prev) => ({
        ...prev,
        services: prev.services
          ? {
              ...prev.services,
              expoDb: newRuntime.expoDb,
              settingsRepo: newRuntime.settingsRepo,
              profileRepo: newRuntime.profileRepo,
              sessionManager: newRuntime.sessionManager,
              sessionRepo: newRuntime.sessionRepo,
              snapshotRepo: newRuntime.snapshotRepo,
              assistantManager: newRuntime.assistantManager,
              settingsManager: newRuntime.settingsManager,
              summaryManager: newRuntime.summaryManager,
              summaryGenerator: newRuntime.summaryGenerator,
              missingSummaryDetector: newRuntime.missingSummaryDetector,
              ragService: vaultCtx.ragServiceRef.current,
              mobileMcpService: mobileMcpService!,
              incrementalSyncService: nextIncrementalSyncService,
              updaterService: new MobileUpdaterService(newRuntime.settingsManager)
            }
          : prev.services
      }))
    }
  }
  mobileAgentDbRecovery.registerReload(async () => {
    await refs.reloadAgentDatabaseRef.current()
  })
  mobileAgentDbRecovery.registerAfterReload(async () => {
    const vaultCtx = refs.vaultBootstrapCtxRef.current
    const runtime = agentDbRuntimeRef.current
    if (!vaultCtx || !runtime) {
      throw new Error(
        i18n.t(
          'auto.apps.mobile.src.providers.baishou.provider.reload.agent.database.L216',
          'Agent DB 运行时未就绪，无法从磁盘重同步'
        )
      )
    }
    const activeVaultName = vaultCtx.vaultService.getActiveVault()?.name
    await mobileAgentDbRecovery.runBare(async () => {
      const { listDiskVaultFolderNames } = await import('@baishou/core-mobile')
      const syncRoot = await vaultCtx.pathService.getRootDirectory()
      const diskVaultNames = await listDiskVaultFolderNames(vaultCtx.fileSystem, syncRoot)
      await resyncAgentDbCachesFromDisk({
        runtime,
        activeVaultName,
        diskVaultNames,
        maxSessionJsonReadBytes: MOBILE_EXTERNAL_TEXT_READ_MAX_BYTES
      })
    })
  })
}
