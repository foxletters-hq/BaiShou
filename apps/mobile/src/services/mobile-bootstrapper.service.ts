import type {
  ShadowIndexSyncService,
  SessionManagerService,
  AssistantManagerService,
  SettingsManagerService,
  SummarySyncService
} from '@baishou/core-mobile'
import {
  ensureDefaultLatteAssistant,
  loadSessionSyncMtimes,
  saveSessionSyncMtimes
} from '@baishou/core-mobile'
import {
  deriveLegacyVaultId,
  DEFAULT_USER_PROFILE,
  USER_PROFILE_SETTINGS_KEY,
  logger
} from '@baishou/shared'
import { resolveMobileBootstrapUiLocale } from '../lib/onboarding-language.util'
import { MOBILE_EXTERNAL_TEXT_READ_MAX_BYTES } from './mobile-file-read-limits'
import { notifyMobileSessionChanged } from './mobile-session-events'

const SESSION_IMPORT_NOTIFY_THROTTLE_MS = 1_500

function yieldResyncStage(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

/**
 * 批量导入会话时节流广播刷新：仅在当前活跃小窝会话导入时触发（跳过其他历史小窝，避免多仓恢复期间
 * 每 1.5s 触发无意义的会话列表全量查库风暴）；前几条最新会话立即可见，后续按 1.5s 节流。
 */
export function createThrottledSessionImportNotifier(
  activeVaultName?: string | null
): (info: { sessionId: string; vaultName?: string; importedCount: number }) => void {
  const activeScope = activeVaultName?.trim() || null
  let lastNotifiedAt = 0
  let activeImportedCount = 0
  return ({ sessionId, vaultName }) => {
    const incomingVault = vaultName?.trim() || null
    if (activeScope && incomingVault && incomingVault !== activeScope) {
      return
    }
    activeImportedCount += 1
    const now = Date.now()
    if (
      activeImportedCount === 1 ||
      activeImportedCount === 3 ||
      activeImportedCount === 5 ||
      now - lastNotifiedAt >= SESSION_IMPORT_NOTIFY_THROTTLE_MS
    ) {
      lastNotifiedAt = now
      notifyMobileSessionChanged(sessionId)
    }
  }
}

export type MobileBootstrapperStatus = 'idle' | 'running'

export interface MobileBootstrapperRunOptions {
  force?: boolean
  forceFullRestore?: boolean
  resyncMode?: string
  /** 切换小窝等场景跳过衍生工作区分裂自愈，避免全量读取 Personal/Sessions/*.json */
  skipAutoHeal?: boolean
  /** 仅同步当前活跃小窝，避免切仓时把其它无关小窝全量重扫一遍 */
  activeVaultOnly?: boolean
  /** 代际变更时协作式提前中止旧任务，避免阻塞新小窝切换 */
  shouldAbort?: () => boolean
}

export interface MobileBootstrapperDeps {
  shadowIndexSyncService: ShadowIndexSyncService
  sessionManager: SessionManagerService
  assistantManager: AssistantManagerService
  settingsManager: SettingsManagerService
  summarySyncService: SummarySyncService
  getActiveVaultName?: () => Promise<string>
  /** 活跃工作空间稳定 ID（V1.4） */
  getActiveVaultId?: () => Promise<string | null>
  /** 磁盘上全部工作区名；会话/助手/总结 fullScan 需跨 vault 水合 */
  getDiskVaultNames?: () => Promise<string[]>
  /** 目录名 → vault_id */
  getVaultIdByName?: () => Promise<Record<string, string>>
}

/**
 * Mobile equivalent of desktop GlobalDataBootstrapper:
 * hydrate SQLite from on-disk Markdown/JSON after vault is ready.
 */
export class MobileDataBootstrapper {
  private running = false
  private registeredDeps: MobileBootstrapperDeps | null = null
  private idleWaiters: Array<() => void> = []
  private listeners = new Set<(status: MobileBootstrapperStatus) => void>()

  getStatus(): MobileBootstrapperStatus {
    return this.running ? 'running' : 'idle'
  }

  subscribe(listener: (status: MobileBootstrapperStatus) => void): () => void {
    this.listeners.add(listener)
    listener(this.getStatus())
    return () => {
      this.listeners.delete(listener)
    }
  }

  private emitStatus(): void {
    const status = this.getStatus()
    for (const listener of this.listeners) {
      listener(status)
    }
  }

  registerDeps(deps: MobileBootstrapperDeps): void {
    this.registeredDeps = deps
  }

  getRegisteredDeps(): MobileBootstrapperDeps | null {
    return this.registeredDeps
  }

  async waitUntilIdle(): Promise<void> {
    if (!this.running) return
    await new Promise<void>((resolve) => {
      this.idleWaiters.push(resolve)
    })
  }

  private resolveIdleWaiters(): void {
    const waiters = this.idleWaiters
    this.idleWaiters = []
    for (const resolve of waiters) {
      resolve()
    }
  }

  async resyncFromDisk(): Promise<void> {
    if (!this.registeredDeps) return
    const { waitForVaultEcosystemResync, scheduleVaultEcosystemResync } =
      await import('../services/mobile-vault-resync.service')
    // 等待进行中的 resync 结束，再强制跑一轮，避免复用 sync 前已启动的冷启动扫描
    await waitForVaultEcosystemResync()
    await scheduleVaultEcosystemResync(this.registeredDeps, 'resync-from-disk')
  }

  /**
   * 统计面板快捷刷新：仅重扫当前活跃小窝的日记影子索引与周期总结归档（按 mtime 跳过未变更文件），
   * 跳过跨仓遍历、会话/助手/设置重构与派生 RAG/图谱水合，避免点击刷新按钮长时间等待。
   * 传 `summariesOnly: true` 时仅补扫周期总结目录（供总结页空态自检使用，避免触发全库重扫）。
   */
  async resyncActiveVaultSummaryStats(options?: { summariesOnly?: boolean }): Promise<void> {
    const deps = this.registeredDeps
    if (!deps) return
    const activeVaultName = deps.getActiveVaultName
      ? await deps.getActiveVaultName().catch(() => undefined)
      : undefined
    const activeVaultId = deps.getActiveVaultId
      ? await deps.getActiveVaultId().catch(() => null)
      : activeVaultName
        ? deriveLegacyVaultId(activeVaultName)
        : null

    const tasks: Promise<unknown>[] = [
      deps.summarySyncService
        .fullScanArchives({
          ...(activeVaultName ? { activeVaultName } : {}),
          ...(activeVaultId ? { activeVaultId } : {}),
          skipUnchangedByMtime: true
        })
        .catch((e) => {
          logger.warn('[MobileBootstrapper] active summary stats archive scan failed:', e as Error)
        })
    ]
    if (!options?.summariesOnly) {
      tasks.unshift(
        deps.shadowIndexSyncService.fullScanVault(true).catch((e) => {
          logger.warn('[MobileBootstrapper] active summary stats shadow scan failed:', e as Error)
        })
      )
    }

    await Promise.all(tasks)
  }

  /**
   * 同步后按需索引：只扫本次下载/删除涉及的层，避免全量 shadow+session 拖慢收尾，
   * 也避免无谓写盘导致下次又出现 upload。
   */
  async runSelectiveResync(
    deps: MobileBootstrapperDeps,
    options: {
      journals?: boolean
      summaries?: boolean
      assistants?: boolean
      settings?: boolean
      /** 不跑 Latte/默认身份等可能写盘的收尾 */
      skipEnsures?: boolean
      onStep?: (statusKey: string) => void
    }
  ): Promise<void> {
    this.registeredDeps = deps
    const activeVaultName = deps.getActiveVaultName
      ? await deps.getActiveVaultName().catch(() => undefined)
      : undefined
    const activeVaultId = deps.getActiveVaultId
      ? await deps.getActiveVaultId().catch(() => null)
      : activeVaultName
        ? deriveLegacyVaultId(activeVaultName)
        : null
    let diskVaultNames: string[] = []
    if (deps.getDiskVaultNames) {
      try {
        diskVaultNames = await deps.getDiskVaultNames()
      } catch {
        diskVaultNames = []
      }
    }
    const vaultIdByName = deps.getVaultIdByName
      ? await deps.getVaultIdByName().catch(() => ({}) as Record<string, string>)
      : {}
    const resyncOptions = {
      ...(activeVaultName ? { activeVaultName } : {}),
      ...(activeVaultId ? { activeVaultId } : {}),
      maxSessionJsonReadBytes: MOBILE_EXTERNAL_TEXT_READ_MAX_BYTES,
      ...(diskVaultNames.length > 0 ? { diskVaultNames } : {}),
      ...(Object.keys(vaultIdByName).length > 0 ? { vaultIdByName } : {})
    }

    // 按序分阶段执行并让出事件循环，避免移动端在恢复大量日记/总结/配置时并发叠高堆峰值
    if (options.settings) {
      options.onStep?.('data_sync.progress_index_settings')
      await deps.settingsManager.fullResyncFromDisk({ diskAuthoritative: true }).catch((e) => {
        logger.warn('[MobileBootstrapper] selective settings scan failed:', e as Error)
      })
      await yieldResyncStage()
    }
    if (options.assistants) {
      options.onStep?.('data_sync.progress_index_assistants')
      await deps.assistantManager.fullResyncFromDisks(resyncOptions).catch((e) => {
        logger.warn('[MobileBootstrapper] selective assistant scan failed:', e as Error)
      })
      await yieldResyncStage()
    }
    if (options.journals) {
      options.onStep?.('data_sync.progress_index_journals')
      await deps.shadowIndexSyncService.fullScanVault(true).catch((e) => {
        logger.warn('[MobileBootstrapper] selective shadow scan failed:', e as Error)
      })
      await yieldResyncStage()
    }
    if (options.summaries) {
      options.onStep?.('data_sync.progress_index_summaries')
      await deps.summarySyncService.fullScanArchives(resyncOptions).catch((e) => {
        logger.warn('[MobileBootstrapper] selective summary scan failed:', e as Error)
      })
    }

    if (!options.skipEnsures) {
      const settings = (await deps.settingsManager.get<{ language?: string }>('settings')) || {}
      const locale = await resolveMobileBootstrapUiLocale(settings.language)
      if (locale) {
        const activeVaultId = deps.getActiveVaultId
          ? await deps.getActiveVaultId().catch(() => null)
          : deps.getActiveVaultName
            ? deriveLegacyVaultId(await deps.getActiveVaultName().catch(() => 'Personal'))
            : null
        await ensureDefaultLatteAssistant(deps.assistantManager, locale, activeVaultId ?? undefined)
      }
    }

    try {
      const { notifyMobilePendingEmbedCountsChanged } =
        await import('./mobile-pending-embed-counts')
      notifyMobilePendingEmbedCountsChanged()
    } catch {
      // ignore
    }
  }

  async runWhenVaultReady(
    deps: MobileBootstrapperDeps,
    options?: MobileBootstrapperRunOptions
  ): Promise<void> {
    this.registeredDeps = deps
    const isAborted = () => Boolean(options?.shouldAbort?.())
    if (isAborted()) {
      logger.info('[MobileBootstrapper] Skip stale resync before start')
      return
    }
    if (this.running) {
      if (options?.force) {
        await this.waitUntilIdle()
        if (isAborted()) {
          logger.info('[MobileBootstrapper] Skip stale resync after waiting idle')
          return
        }
      } else {
        logger.info('[MobileBootstrapper] Already running, skip duplicate call')
        return
      }
    }
    this.running = true
    this.emitStatus()

    logger.info('[MobileBootstrapper] Starting ecosystem resync…')

    const activeVaultName = deps.getActiveVaultName
      ? await deps.getActiveVaultName().catch(() => undefined)
      : undefined

    try {
      if (isAborted()) {
        logger.info('[MobileBootstrapper] Aborted before auto-heal')
        return
      }

      if (!options?.skipAutoHeal) {
        try {
          const { autoHealMobileDerivativeVaults } =
            await import('./mobile-vault-auto-heal.service')
          const { agentDbRuntimeRef } = await import('./mobile-agent-db-runtime-ref')
          const runtime = agentDbRuntimeRef.current
          if (runtime?.pathService) {
            const { createMobileFileSystem } = await import('./create-mobile-file-system')
            const fileSystem = createMobileFileSystem()
            const storageRoot = await runtime.pathService.getRootDirectory()
            await autoHealMobileDerivativeVaults({
              fileSystem,
              storageRoot,
              activeVaultName: activeVaultName ?? null,
              sqlExecutor: runtime.sqlExecutor
            })
          }
        } catch (healError) {
          logger.warn(
            '[MobileBootstrapper] autoHealMobileDerivativeVaults failed:',
            healError as Error
          )
        }
      }

      if (isAborted()) {
        logger.info('[MobileBootstrapper] Aborted before disk scan')
        return
      }

      const { agentDbRuntimeRef } = await import('./mobile-agent-db-runtime-ref')
      const sqlExecutor = agentDbRuntimeRef.current?.sqlExecutor

      const [activeVaultId, diskVaultNames, vaultIdByName, knownSessionSyncMtimes] =
        await Promise.all([
          deps.getActiveVaultId
            ? deps.getActiveVaultId().catch(() => null)
            : Promise.resolve(activeVaultName ? deriveLegacyVaultId(activeVaultName) : null),
          !options?.activeVaultOnly && deps.getDiskVaultNames
            ? deps.getDiskVaultNames().catch((e) => {
                logger.warn(
                  '[MobileBootstrapper] getDiskVaultNames failed:',
                  e instanceof Error ? e : new Error(String(e))
                )
                return [] as string[]
              })
            : Promise.resolve([] as string[]),
          deps.getVaultIdByName
            ? deps.getVaultIdByName().catch(() => ({}) as Record<string, string>)
            : Promise.resolve({} as Record<string, string>),
          !options?.forceFullRestore && sqlExecutor
            ? loadSessionSyncMtimes(sqlExecutor)
            : Promise.resolve(undefined)
        ])

      const resyncOptions = {
        ...(activeVaultName ? { activeVaultName } : {}),
        ...(activeVaultId ? { activeVaultId } : {}),
        maxSessionJsonReadBytes: MOBILE_EXTERNAL_TEXT_READ_MAX_BYTES,
        skipUnchangedByMtime: !options?.forceFullRestore,
        ...(knownSessionSyncMtimes ? { knownSessionSyncMtimes } : {}),
        ...(sqlExecutor
          ? {
              onSessionSyncMtimesUpdated: (
                nextMtimes: Parameters<typeof saveSessionSyncMtimes>[1]
              ) => saveSessionSyncMtimes(sqlExecutor, nextMtimes)
            }
          : {}),
        shouldAbort: isAborted,
        onSessionImported: createThrottledSessionImportNotifier(activeVaultName),
        ...(diskVaultNames.length > 0 ? { diskVaultNames } : {}),
        ...(Object.keys(vaultIdByName).length > 0 ? { vaultIdByName } : {})
      }

      logger.info('[MobileBootstrapper] session resync options', {
        activeVaultName: activeVaultName ?? null,
        diskVaultCount: diskVaultNames.length,
        mode: diskVaultNames.length > 0 ? 'all-vaults' : 'active-vault-only'
      })

      // 有序分阶段恢复并在阶段间让出事件循环供 GC 回收，避免 Android 升级/大备份恢复时 5 路扫盘并发叠高堆峰值触发 OOM
      const scanStages: Array<{ name: string; run: () => Promise<unknown> }> = [
        { name: 'settings', run: () => deps.settingsManager.fullResyncFromDisk() },
        { name: 'assistant', run: () => deps.assistantManager.fullResyncFromDisks(resyncOptions) },
        { name: 'shadow', run: () => deps.shadowIndexSyncService.fullScanVault(true) },
        { name: 'summary', run: () => deps.summarySyncService.fullScanArchives(resyncOptions) },
        {
          name: 'session',
          run: () =>
            !options?.forceFullRestore &&
            typeof deps.sessionManager.reconcileFromDisks === 'function'
              ? deps.sessionManager.reconcileFromDisks(resyncOptions)
              : deps.sessionManager.fullResyncFromDisks(resyncOptions)
        }
      ]

      for (let i = 0; i < scanStages.length; i += 1) {
        const stage = scanStages[i]!
        if (isAborted()) {
          logger.info(`[MobileBootstrapper] Aborted before ${stage.name} scan`)
          return
        }
        await stage.run().catch((e) => {
          logger.warn(`[MobileBootstrapper] ${stage.name} resync failed:`, e as Error)
        })
        if (i + 1 < scanStages.length) {
          await yieldResyncStage()
        }
      }

      if (isAborted()) {
        logger.info('[MobileBootstrapper] Aborted after parallel scans; skipping post-steps')
        return
      }

      const settings = (await deps.settingsManager.get<{ language?: string }>('settings')) || {}
      const locale = await resolveMobileBootstrapUiLocale(settings.language)
      if (locale) {
        await ensureDefaultLatteAssistant(deps.assistantManager, locale, activeVaultId ?? undefined)
        logger.info('[MobileBootstrapper] Ensured default assistant Latte')
      } else {
        logger.info('[MobileBootstrapper] Skipped Latte until onboarding language is chosen')
      }

      const userProfile =
        await deps.settingsManager.get<typeof DEFAULT_USER_PROFILE>(USER_PROFILE_SETTINGS_KEY)
      if (!userProfile?.personas || Object.keys(userProfile.personas).length === 0) {
        const nextProfile = userProfile
          ? {
              ...DEFAULT_USER_PROFILE,
              ...userProfile,
              personas: DEFAULT_USER_PROFILE.personas,
              activePersonaId: DEFAULT_USER_PROFILE.activePersonaId
            }
          : DEFAULT_USER_PROFILE
        await deps.settingsManager.set(USER_PROFILE_SETTINGS_KEY, nextProfile)
        logger.info('[MobileBootstrapper] Created default identity card')
      }

      if (isAborted()) {
        logger.info('[MobileBootstrapper] Aborted before derived index hydration')
        return
      }

      try {
        const { runMobileDerivedIndexHydration, resolveMobileEmbeddingForHydration } =
          await import('./mobile-raw-data-source.runtime')
        const { agentDbRuntimeRef } = await import('./mobile-agent-db-runtime-ref')
        const runtime = agentDbRuntimeRef.current
        const vaultName = activeVaultName ?? (await deps.getActiveVaultName?.().catch(() => null))
        const vaultId = activeVaultId ?? (vaultName ? deriveLegacyVaultId(vaultName) : null)
        if (runtime?.drizzleDb && vaultId) {
          const emb = await resolveMobileEmbeddingForHydration(deps.settingsManager)
          // V2.0：传全仓列表，遗留手动记忆才能复制到其它仓（单仓时退化为空操作）
          const vaults =
            diskVaultNames.length > 0
              ? diskVaultNames.map((name) => ({
                  id: vaultIdByName[name] ?? deriveLegacyVaultId(name),
                  name
                }))
              : [
                  {
                    id: vaultId,
                    name: vaultName ?? vaultId
                  }
                ]
          await runMobileDerivedIndexHydration({
            drizzleDb: runtime.drizzleDb,
            vaultId,
            vaultName: vaultName ?? undefined,
            vaults,
            embeddingProvider: emb.embeddingProvider,
            embeddingModelId: emb.embeddingModelId,
            reason: 'vault-ecosystem-resync'
          })
        }
      } catch (e) {
        logger.warn('[MobileBootstrapper] derived index hydration failed:', e as Error)
      }

      try {
        const { notifyMobilePendingEmbedCountsChanged } =
          await import('./mobile-pending-embed-counts')
        notifyMobilePendingEmbedCountsChanged()
      } catch {
        // ignore
      }

      logger.info('[MobileBootstrapper] Ecosystem resync complete')
    } catch (e) {
      logger.error('[MobileBootstrapper] Resync failed:', e as Error)
    } finally {
      this.running = false
      this.emitStatus()
      this.resolveIdleWaiters()
    }
  }
}

export const mobileDataBootstrapper = new MobileDataBootstrapper()
