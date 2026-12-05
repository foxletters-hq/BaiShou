import {
  VaultService,
  ensureDefaultLatteAssistant,
  journalMarkdownExistsInTree,
  countJournalMarkdownInTree,
  countSummaryMarkdownInArchivesTree,
  probeJournalShadowResyncNeeded,
  loadSessionFileAliases,
  saveSessionFileAliases,
  path,
  type JournalShadowResyncProbe,
  type IFileSystem,
  type IStoragePathService,
  type SessionManagerService,
  type AssistantManagerService,
  type SettingsManagerService,
  type SummarySyncService
} from '@baishou/core-mobile'
import { logger, deriveLegacyVaultId, isSessionColdShardFileName } from '@baishou/shared'
import { resolveMobileBootstrapUiLocale } from '../lib/onboarding-language.util'
import {
  createThrottledSessionImportNotifier,
  mobileDataBootstrapper,
  type MobileBootstrapperDeps
} from './mobile-bootstrapper.service'
import { MOBILE_EXTERNAL_TEXT_READ_MAX_BYTES } from './mobile-file-read-limits'
import { notifyMobileSessionChanged } from './mobile-session-events'
import { bindShadowVaultScanState } from './mobile-shadow-scan-state.service'
import { scheduleVaultEcosystemResync } from './mobile-vault-resync.service'
import type { MobileExternalPathService } from './mobile-external-vault-paths.service'
import type { VaultBoundDiaryStack } from './mobile-vault-runtime.types'
import {
  isVaultRuntimeGenerationCurrent,
  getVaultRuntimeGeneration
} from './mobile-vault-runtime-state.helpers'
import { restartVaultWatchers, type VaultRuntimeWatcherDeps } from './mobile-vault-watcher.helpers'

export function buildBootstrapDeps(
  diaryStack: VaultBoundDiaryStack,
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
): MobileBootstrapperDeps {
  return {
    shadowIndexSyncService: diaryStack.shadowIndexSyncService,
    sessionManager: bootstrapDeps.sessionManager,
    assistantManager: bootstrapDeps.assistantManager,
    settingsManager: bootstrapDeps.settingsManager,
    summarySyncService: bootstrapDeps.summarySyncService,
    getActiveVaultName: bootstrapDeps.getActiveVaultName,
    getActiveVaultId: bootstrapDeps.getActiveVaultId,
    getDiskVaultNames: bootstrapDeps.getDiskVaultNames,
    getVaultIdByName: bootstrapDeps.getVaultIdByName
  }
}
async function shouldDeferVaultResync(
  deps: {
    diaryStack: VaultBoundDiaryStack
    vaultService: VaultService
    fileSystem: IFileSystem
    pathService: IStoragePathService
  },
  requested?: boolean,
  forceDefer?: boolean,
  resyncReason?: string,
  probe?: JournalShadowResyncProbe | null
): Promise<boolean> {
  if (forceDefer) return true

  const defer = requested ?? true
  if (!defer) return false

  try {
    const shadowCount = probe ? probe.shadowCount : await deps.diaryStack.shadowRepo.count()
    if (shadowCount > 0) return true

    const active = deps.vaultService.getActiveVault()
    if (!active?.path) return true

    const hasOnDisk =
      probe && probe.diskCount >= 0
        ? probe.diskCount > 0
        : await journalMarkdownExistsInTree(
            deps.fileSystem,
            await deps.pathService.getJournalsBaseDirectory()
          )
    if (hasOnDisk) {
      if (resyncReason === 'archive-full-restore') {
        logger.info(
          '[VaultRuntime] Shadow index empty but journal files exist on disk; running blocking resync'
        )
        return false
      }
      logger.info(
        '[VaultRuntime] Shadow index empty but journal files exist on disk; scheduling background resync'
      )
      return true
    }
  } catch (e) {
    logger.warn('[VaultRuntime] Failed to probe on-disk journals for resync mode:', e as Error)
  }

  return true
}

/**
 * 日记影子索引巧合对齐（如 0 === 0 或重装 APK 后首次挂载空 agent.db）时，
 * 轻量探测当前活跃小窝的伙伴/会话是否仍在磁盘未灌库，避免跳过冷启动/切仓水合导致数据加载不出来。
 */
async function probeActiveVaultNeedsEcosystemHydration(deps: {
  pathService: IStoragePathService
  vaultService: VaultService
  fileSystem: IFileSystem
  bootstrapDeps: {
    sessionManager: SessionManagerService
    assistantManager: AssistantManagerService
  }
}): Promise<string | null> {
  const activeVault = deps.vaultService.getActiveVault()
  if (!activeVault?.path) return null

  const activeVaultId =
    activeVault.id?.trim() || deriveLegacyVaultId(activeVault.name || 'Personal')
  const derivedVaultId = activeVault.name ? deriveLegacyVaultId(activeVault.name) : undefined
  const vaultCandidateIds = Array.from(
    new Set([activeVaultId, derivedVaultId].filter((id): id is string => Boolean(id)))
  )

  try {
    if (typeof deps.bootstrapDeps.sessionManager?.list === 'function') {
      const dbSessions = await deps.bootstrapDeps.sessionManager.list(
        1,
        0,
        undefined,
        undefined,
        vaultCandidateIds
      )
      if (!dbSessions || dbSessions.length === 0) {
        const sessionsDir = path.join(activeVault.path.replace(/^file:\/\//, ''), 'Sessions')
        if (await deps.fileSystem.exists(sessionsDir)) {
          const files = await deps.fileSystem.readdir(sessionsDir).catch(() => [])
          const hasMainSessionFile = files.some(
            (name) => name.endsWith('.json') && !isSessionColdShardFileName(name)
          )
          if (hasMainSessionFile) {
            return 'sessions-unhydrated'
          }
        }
      }
    }
  } catch {
    // 非致命探测失败，继续其余检查
  }

  try {
    if (typeof deps.bootstrapDeps.assistantManager?.findAll === 'function') {
      const dbAssistants = await deps.bootstrapDeps.assistantManager.findAll()
      const assistantsDir = path.join(activeVault.path.replace(/^file:\/\//, ''), 'Assistants')
      if (await deps.fileSystem.exists(assistantsDir)) {
        const files = await deps.fileSystem.readdir(assistantsDir).catch(() => [])
        const diskAssistantCount = files.filter(
          (name) => name.endsWith('.json') && !name.startsWith('.')
        ).length
        if (diskAssistantCount > (dbAssistants?.length ?? 0)) {
          return `assistants-unhydrated:disk=${diskAssistantCount},db=${dbAssistants?.length ?? 0}`
        }
      }
    }
  } catch {
    // 非致命探测失败，继续
  }

  return null
}

/** 归档恢复后：若当前活跃工作区磁盘数据偏少，切换到日记+总结总量最多的工作区 */
async function countArchiveMarkdownInTree(
  fileSystem: IFileSystem,
  vaultPath: string
): Promise<number> {
  let count = 0
  for (const root of ['Archives', 'Summaries']) {
    const baseDir = path.join(vaultPath, root)
    if (!(await fileSystem.exists(baseDir))) continue
    for (const typeDir of ['Weekly', 'Monthly', 'Quarterly', 'Yearly']) {
      const dir = path.join(baseDir, typeDir)
      if (!(await fileSystem.exists(dir))) continue
      const entries = await fileSystem.readdir(dir)
      count += entries.filter((name) => name.endsWith('.md')).length
    }
  }
  return count
}

export async function preferActiveVaultWithJournalsOnDisk(deps: {
  vaultService: VaultService
  fileSystem: IFileSystem
  pathService: MobileExternalPathService
}): Promise<void> {
  const vaults = deps.vaultService.getAllVaults()
  if (vaults.length === 0) return

  const scored: Array<{ name: string; score: number; journals: number; archives: number }> = []
  for (const vault of vaults) {
    const externalJournals = await deps.pathService.getExternalJournalsDirectory(vault.name)
    const externalSummaries = await deps.pathService.getExternalSummariesDirectory(vault.name)
    const plainVaultPath = vault.path.replace(/^file:\/\//, '')
    const internalJournalsDir = path.join(plainVaultPath, 'Journals')
    let journalCount = 0
    if (externalJournals && (await deps.fileSystem.exists(externalJournals))) {
      journalCount = await countJournalMarkdownInTree(deps.fileSystem, externalJournals)
    }
    if (journalCount === 0) {
      const internalJournalCount = await countJournalMarkdownInTree(
        deps.fileSystem,
        internalJournalsDir
      )
      journalCount = Math.max(journalCount, internalJournalCount)
    }

    let archiveCount = 0
    if (externalSummaries && (await deps.fileSystem.exists(externalSummaries))) {
      archiveCount = await countSummaryMarkdownInArchivesTree(deps.fileSystem, externalSummaries)
    }
    if (archiveCount === 0) {
      const internalArchiveCount = await countArchiveMarkdownInTree(deps.fileSystem, plainVaultPath)
      archiveCount = Math.max(archiveCount, internalArchiveCount)
    }

    scored.push({
      name: vault.name,
      score: journalCount + archiveCount,
      journals: journalCount,
      archives: archiveCount
    })
  }

  scored.sort((a, b) => b.score - a.score)
  const best = scored[0]
  if (!best || best.score === 0) return

  const active = deps.vaultService.getActiveVault()
  const activeScore = active ? (scored.find((item) => item.name === active.name)?.score ?? 0) : 0

  if (active && activeScore >= best.score) return

  logger.info(
    `[VaultRuntime] Switching active vault to "${best.name}" (${best.journals} journals, ${best.archives} summaries on disk; previous score ${activeScore})`
  )
  await deps.vaultService.switchVault(best.name)
}
export const FAST_PATH_STAGE_YIELD_MS = 150

function delayFastPathStage(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve()
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function runVaultBootstrap(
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
  options?: {
    deferResync?: boolean
    /** 跳过上架日记存在时的阻塞全量扫描（旧版迁移完成后使用，避免 OOM 闪退） */
    forceDeferResync?: boolean
    /** 应用升级等场景强制全量影子 resync，忽略「索引已有记录」快路径 */
    forceShadowResync?: boolean
    skipFullResync?: boolean
    /** 切换小窝时跳过分裂自愈，避免把用户刚选中的小窝合并或回滚 */
    skipAutoHeal?: boolean
    /** 冷启动快路径后台各阶段之间的错峰让出间隔（毫秒，默认 150ms） */
    fastPathStageDelayMs?: number
    resyncReason?: string
    onResyncComplete?: () => void
  }
): Promise<void> {
  const bootstrapDeps = buildBootstrapDeps(deps.diaryStack, deps.bootstrapDeps)
  mobileDataBootstrapper.registerDeps(bootstrapDeps)
  deps.diaryStack.shadowIndexSyncService.setSyncEnabled(true)
  bindShadowVaultScanState(deps.diaryStack.shadowIndexSyncService)

  const stageDelayMs = options?.fastPathStageDelayMs ?? FAST_PATH_STAGE_YIELD_MS

  const runFastPathAutoHeal = async () => {
    if (options?.skipAutoHeal) return
    try {
      const { autoHealMobileDerivativeVaults } = await import('./mobile-vault-auto-heal.service')
      const { agentDbRuntimeRef } = await import('./mobile-agent-db-runtime-ref')
      const storageRoot = await deps.pathService.getRootDirectory()
      await autoHealMobileDerivativeVaults({
        fileSystem: deps.fileSystem,
        storageRoot,
        vaultService: deps.vaultService,
        sqlExecutor: agentDbRuntimeRef.current?.sqlExecutor
      })
    } catch (healErr) {
      logger.warn('[VaultRuntime] autoHealMobileDerivativeVaults failed:', healErr as Error)
    }
  }

  if (options?.skipFullResync) {
    const skipResyncGeneration = getVaultRuntimeGeneration()
    await restartVaultWatchers(deps.diaryStack, deps.vaultService, deps.watcherDeps)
    void (async () => {
      await delayFastPathStage(stageDelayMs)
      if (!isVaultRuntimeGenerationCurrent(skipResyncGeneration)) return
      await runFastPathAutoHeal()
    })()
    return
  }

  let shadowProbe: JournalShadowResyncProbe | null = null
  if (!options?.forceDeferResync) {
    try {
      const shadowCount = await deps.diaryStack.shadowRepo.count()
      const journalsDir = await deps.pathService.getJournalsBaseDirectory()
      const probe = await probeJournalShadowResyncNeeded(
        deps.fileSystem,
        journalsDir,
        shadowCount,
        { forceResync: options?.forceShadowResync }
      )
      shadowProbe = probe

      const unhydratedReason = !probe.needsResync
        ? await probeActiveVaultNeedsEcosystemHydration({
            pathService: deps.pathService,
            vaultService: deps.vaultService,
            fileSystem: deps.fileSystem,
            bootstrapDeps: deps.bootstrapDeps
          })
        : null

      if (!probe.needsResync && !unhydratedReason) {
        logger.info(
          `[VaultRuntime] Shadow index aligned with disk (${probe.shadowCount} entries); skipping shadow resync`
        )
        const activeVault = deps.vaultService.getActiveVault()
        const activeVaultName = activeVault?.name
        const activeVaultId =
          activeVault?.id?.trim() ||
          (activeVaultName ? deriveLegacyVaultId(activeVaultName) : undefined)
        // 快路径也回灌磁盘设置（如外部同步/恢复写入的 ai_providers.json、global_models.json），
        // 避免冷启动跳过 fullResyncFromDisk 后，后续写盘把尚未灌入 SQLite 的域配置误删。
        if (typeof deps.bootstrapDeps.settingsManager.fullResyncFromDisk === 'function') {
          try {
            await deps.bootstrapDeps.settingsManager.fullResyncFromDisk()
          } catch (e) {
            logger.warn(
              '[VaultRuntime] settings fullResyncFromDisk on skip-shadow-resync failed:',
              e as Error
            )
          }
        }
        // 快路径也执行伙伴自愈：旧版本 default→latte 只改库未落盘，
        // 若冷启动完全跳过 resync，磁盘回灌后历史会话会再次失联。
        try {
          const settings =
            (await deps.bootstrapDeps.settingsManager.get<{ language?: string }>('settings')) || {}
          const locale = await resolveMobileBootstrapUiLocale(settings.language)
          if (locale) {
            await ensureDefaultLatteAssistant(
              deps.bootstrapDeps.assistantManager,
              locale,
              activeVaultId
            )
          }
        } catch (e) {
          logger.warn(
            '[VaultRuntime] ensure Latte assistant on skip-shadow-resync failed:',
            e as Error
          )
        }
        await restartVaultWatchers(deps.diaryStack, deps.vaultService, deps.watcherDeps)
        // 错峰串行编排冷启动后台维护流水线（缺会话补齐 → 总结归档增量扫描 → 派生索引水合 → 衍生仓自愈），
        // 避免冷启动瞬间 5 路后台扫盘同时争抢 FUSE I/O 与 SQLite 锁；各阶段间校验代际以便切仓时立刻中止。
        const fastPathGeneration = getVaultRuntimeGeneration()
        void (async () => {
          if (!isVaultRuntimeGenerationCurrent(fastPathGeneration)) return
          try {
            const diskVaultNames = await deps.bootstrapDeps.getDiskVaultNames?.().catch(() => [])
            const { agentDbRuntimeRef } = await import('./mobile-agent-db-runtime-ref')
            const sqlExecutor = agentDbRuntimeRef.current?.sqlExecutor
            const knownSessionFileAliases = sqlExecutor
              ? await loadSessionFileAliases(sqlExecutor)
              : undefined
            const result = await deps.bootstrapDeps.sessionManager.hydrateSessionsFromDiskIfNeeded({
              activeVaultName: activeVault?.name,
              diskVaultNames:
                diskVaultNames && diskVaultNames.length > 0 ? diskVaultNames : undefined,
              maxSessionJsonReadBytes: MOBILE_EXTERNAL_TEXT_READ_MAX_BYTES,
              knownSessionFileAliases,
              onAliasMapUpdated: sqlExecutor
                ? (nextAliases) => saveSessionFileAliases(sqlExecutor, nextAliases)
                : undefined,
              onSessionImported: createThrottledSessionImportNotifier(activeVault?.name)
            })
            if (result.hydrated) {
              notifyMobileSessionChanged('__bootstrap_hydrate__')
              if (isVaultRuntimeGenerationCurrent(fastPathGeneration)) {
                options?.onResyncComplete?.()
              }
            }
          } catch (e) {
            logger.warn('[VaultRuntime] fast-path missing session hydration failed:', e as Error)
          }

          if (activeVaultName) {
            await delayFastPathStage(stageDelayMs)
            if (!isVaultRuntimeGenerationCurrent(fastPathGeneration)) return
            try {
              await deps.bootstrapDeps.summarySyncService.fullScanArchives({
                activeVaultName,
                ...(activeVaultId ? { activeVaultId } : {}),
                skipUnchangedByMtime: true
              })
            } catch (e) {
              logger.warn(
                '[VaultRuntime] summary fullScanArchives after skip-shadow-resync failed:',
                e as Error
              )
            }
          }

          if (activeVault) {
            await delayFastPathStage(stageDelayMs)
            if (!isVaultRuntimeGenerationCurrent(fastPathGeneration)) return
            try {
              const { runMobileDerivedIndexHydration, resolveMobileEmbeddingForHydration } =
                await import('./mobile-raw-data-source.runtime')
              const { agentDbRuntimeRef } = await import('./mobile-agent-db-runtime-ref')
              const runtime = agentDbRuntimeRef.current
              if (runtime?.drizzleDb) {
                const emb = await resolveMobileEmbeddingForHydration(
                  deps.bootstrapDeps.settingsManager
                )
                await runMobileDerivedIndexHydration({
                  drizzleDb: runtime.drizzleDb,
                  vaultId:
                    activeVault.id?.trim() || deriveLegacyVaultId(activeVault.name || 'Personal'),
                  vaultName: activeVault.name,
                  vaults: deps.vaultService.getAllVaults().map((v) => ({ id: v.id, name: v.name })),
                  embeddingProvider: emb.embeddingProvider,
                  embeddingModelId: emb.embeddingModelId,
                  reason: 'cold-start-deferred'
                })
              }
            } catch (e) {
              logger.warn('[VaultRuntime] deferred derived index hydration failed:', e as Error)
            }
          }

          await delayFastPathStage(stageDelayMs)
          if (!isVaultRuntimeGenerationCurrent(fastPathGeneration)) return
          await runFastPathAutoHeal()
        })()
        options?.onResyncComplete?.()
        return
      }

      logger.info(
        `[VaultRuntime] Ecosystem resync required (${unhydratedReason ?? probe.reason ?? 'unknown'}); disk=${probe.diskCount}, shadow=${probe.shadowCount}`
      )
    } catch (e) {
      logger.warn('[VaultRuntime] Failed to probe shadow index before resync:', e as Error)
    }
  }

  const deferResync = await shouldDeferVaultResync(
    deps,
    options?.deferResync,
    options?.forceDeferResync,
    options?.resyncReason,
    shadowProbe
  )

  const resyncReason = options?.resyncReason ?? 'vault-switch'
  const isVaultSwitchResync = resyncReason.startsWith('vault-switch:')

  if (deferResync) {
    // 后台 resync 完成后再启动 watcher，避免 fullScanVault 与 VaultFileWatcher 并发写 Shadow DB
    const generation = getVaultRuntimeGeneration()
    void scheduleVaultEcosystemResync(
      bootstrapDeps,
      resyncReason,
      () => {
        if (!isVaultRuntimeGenerationCurrent(generation)) {
          logger.info('[VaultRuntime] Skip stale watcher restart after background resync')
          return
        }
        void restartVaultWatchers(deps.diaryStack, deps.vaultService, deps.watcherDeps).finally(
          () => options?.onResyncComplete?.()
        )
      },
      {
        skipAutoHeal: Boolean(options?.skipAutoHeal || isVaultSwitchResync),
        activeVaultOnly: isVaultSwitchResync,
        shouldAbort: () => !isVaultRuntimeGenerationCurrent(generation)
      }
    )
    return
  }

  await mobileDataBootstrapper.runWhenVaultReady(bootstrapDeps, {
    force: true,
    skipAutoHeal: Boolean(options?.skipAutoHeal || isVaultSwitchResync),
    activeVaultOnly: isVaultSwitchResync
  })
  await restartVaultWatchers(deps.diaryStack, deps.vaultService, deps.watcherDeps)
  options?.onResyncComplete?.()
}
