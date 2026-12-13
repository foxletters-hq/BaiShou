import i18n from 'i18next'
import type {
  IFileSystem,
  SettingsManagerService,
  SessionManagerService,
  VaultService
} from '@baishou/core-mobile'
import type { IStoragePathService } from '@baishou/core-mobile'
import { logger } from '@baishou/shared'
import { resolveAppUiLanguage } from '../lib/device-locale'
import { notifyThemeRefresh } from '../lib/theme-events'
import { reconcileUserAvatarProfileAfterStorageChange } from '../lib/user-avatar-reconcile.util'
import { notifyUserProfileRefresh } from '../lib/user-profile-refresh-signal'
import { clearAllAttachmentImageCaches } from '../utils/mobile-attachment-image-cache'
import { clearDiaryAttachmentAbsPathCache } from '../utils/mobile-diary-attachment-resolver'
import { MOBILE_EXTERNAL_TEXT_READ_MAX_BYTES } from './mobile-file-read-limits'
import { classifyIncrementalSyncPaths } from './mobile-incremental-sync-path-classify.util'
import { reconcileMobileVaultsAfterIncrementalSync } from './mobile-incremental-sync-vault-adopt.util'
import type { MobileIncrementalSyncOutcome } from './mobile-incremental-engine.types'
import type { MobileDataBootstrapper } from './mobile-bootstrapper.service'
import { notifyMobileSessionChanged } from './mobile-session-events'
import { vaultFileWatcher } from './vault-file-watcher.service'

const SYNC_ATTACHMENT_PATH_RE = /(?:^|\/)(?:attachment|Attachments)\//i
const SYNC_JOURNAL_DIR_RE = /^(?:([^/]+)\/)?(?:Journals|Diary)\/(.+)$/i
const JOURNAL_DATE_MD_RE = /(?:^|\/)(\d{4}-\d{2}-\d{2})\.md$/i

/**
 * 从移动端增量同步路径中提取当前活跃工作区变更的日记日期，供 post-sync 定点调用 `syncJournalsBatch(dates, true)`。
 * 若命中非标准命名的日记 Markdown，则返回 `needsFullJournalScan: true` 安全回退至 `fullScanVault(true)`。
 */
export function extractMobileChangedJournalDates(
  paths: readonly string[],
  activeVaultName: string | null | undefined
): { dates: string[]; needsFullJournalScan: boolean } {
  const activeScope = activeVaultName?.trim() || null
  const dates = new Set<string>()
  let needsFullJournalScan = false

  for (const raw of paths) {
    const normalized = raw.replace(/\\/g, '/').replace(/^\/+/, '')
    if (!normalized || SYNC_ATTACHMENT_PATH_RE.test(normalized)) continue
    const match = SYNC_JOURNAL_DIR_RE.exec(normalized)
    if (!match) continue

    const pathVault = match[1]?.trim() || null
    const subPath = match[2] || ''
    if (activeScope && pathVault && pathVault !== activeScope) {
      continue
    }
    if (!/\.md$/i.test(subPath)) continue

    const dateMatch = JOURNAL_DATE_MD_RE.exec(subPath)
    if (dateMatch?.[1]) {
      dates.add(dateMatch[1])
    } else {
      needsFullJournalScan = true
    }
  }

  return { dates: Array.from(dates).sort(), needsFullJournalScan }
}

/**
 * 同步下载 settings 或切目录回灌后，将磁盘/DB 中的语言设置立即应用到 i18next。
 * 优先读取 `settings.language`，为空时回退 `feature_settings.language`；
 * 若两处均未配置有效语言，保持当前 `i18n.language` 不覆写，且绝不反写磁盘。
 */
export async function applySyncedMobileLanguageFromSettings(
  settingsManager: Pick<SettingsManagerService, 'get'> | null | undefined,
  options?: {
    currentLanguage?: string
    changeLanguage?: (lang: string) => Promise<unknown>
    resolveLanguage?: (savedLanguage: string | undefined, i18nLanguage: string) => string
  }
): Promise<string | null> {
  if (!settingsManager || typeof settingsManager.get !== 'function') return null
  const appSettings =
    (await settingsManager.get<Record<string, unknown>>('settings').catch(() => null)) || {}
  const featureSettings =
    (await settingsManager.get<Record<string, unknown>>('feature_settings').catch(() => null)) || {}
  const rawSettingsLang =
    typeof appSettings.language === 'string' ? appSettings.language.trim() : ''
  const rawFeatureLang =
    typeof featureSettings.language === 'string' ? featureSettings.language.trim() : ''
  const savedLanguage = rawSettingsLang || rawFeatureLang
  if (!savedLanguage) {
    return null
  }
  const currentLang = options?.currentLanguage ?? i18n.language ?? 'zh'
  const resolveFn = options?.resolveLanguage ?? resolveAppUiLanguage
  const targetLang = resolveFn(savedLanguage, currentLang).trim()
  if (!targetLang || targetLang === currentLang) {
    return null
  }
  const changeFn = options?.changeLanguage ?? ((lang: string) => i18n.changeLanguage(lang))
  await changeFn(targetLang)
  return targetLang
}

export interface MobileIncrementalAfterSyncDeps {
  settingsManager: SettingsManagerService
  pathService: IStoragePathService
  fileSystem: IFileSystem
  vaultService?: VaultService
  bootstrapper?: MobileDataBootstrapper
  sessionManager?: SessionManagerService
  reportPostSync: (statusText: string, current: number, total: number) => void
  refreshCheckpointForPaths: (relPaths: string[]) => Promise<void>
  resolveActiveUserProfileSyncRelPath: () => Promise<string | null>
  /** 若同步拉下远端 vault_registry.json 导致活跃小窝 ID 变更，原地重绑日记栈与 shadowRepo */
  ensureDiaryStackAligned?: () => Promise<boolean | void>
  /** 注册表新增远端小窝或身份变更时触发移动端小窝列表 UI 刷新（递增 vaultRevision） */
  onVaultRegistryUpdated?: () => void
  /** 空默认占位小窝首次拉下远端主力小窝时调用的正规切小窝入口 */
  switchVault?: (vaultName: string) => Promise<void>
  /** 本轮 plan 阶段预注册的远端小窝列表（用于空占位自动切换判定） */
  preRegisteredVaults?: readonly string[]
  /** 可选自定义等待切仓后生态水合完成的回调（测试注入用） */
  waitForVaultResync?: () => Promise<void>
  onAfterSyncComplete?: () => void
  /** 来自同步阶段的 RAG 抑制锁释放回调（收尾结束后释放） */
  releaseRagSuspend?: () => void
}

/**
 * 传输结束后的本地收尾：只处理本次触及的文件类型。
 * 禁止无条件全量 resync（会写盘改 hash，导致下次又提示上传）。
 */
export async function runMobileIncrementalAfterSync(
  outcome: MobileIncrementalSyncOutcome,
  deps: MobileIncrementalAfterSyncDeps
): Promise<void> {
  const releaseLocalRagSuspend = vaultFileWatcher.suspendRagSync()
  try {
    const changedLocalPaths = [...outcome.downloadedPaths, ...outcome.deletedLocalPaths]
    const identityChanged = changedLocalPaths.some(
      (filePath) => filePath === 'vault_registry.json' || filePath.endsWith('/.baishou/vault.json')
    )
    if (identityChanged && deps.vaultService) {
      try {
        await deps.vaultService.initRegistry()
      } catch (e: unknown) {
        console.warn('[IncrementalSync] vault registry reload after sync failed:', e)
      }
    }

    const { autoSwitchedVaultName } = await reconcileMobileVaultsAfterIncrementalSync({
      downloadedPaths: outcome.downloadedPaths,
      identityChanged,
      fileSystem: deps.fileSystem,
      pathService: deps.pathService,
      vaultService: deps.vaultService,
      preRegisteredVaults: deps.preRegisteredVaults,
      onVaultRegistryUpdated: deps.onVaultRegistryUpdated,
      switchVault: deps.switchVault,
      waitForVaultResync: deps.waitForVaultResync
    })

    if (!autoSwitchedVaultName && deps.ensureDiaryStackAligned) {
      try {
        await deps.ensureDiaryStackAligned()
      } catch (e: unknown) {
        console.warn('[IncrementalSync] diary stack vault id alignment failed:', e)
      }
    }

    const cls = classifyIncrementalSyncPaths(changedLocalPaths)
    const touchedMediaOrJournal =
      cls.journals ||
      changedLocalPaths.some((p) => /(?:^|\/)(?:attachment|Attachments|Journals|Diary)\//i.test(p))
    if (touchedMediaOrJournal) {
      clearDiaryAttachmentAbsPathCache()
      clearAllAttachmentImageCaches()
    }
    console.warn('[IncrementalSync][PostSync] start', {
      uploaded: outcome.uploaded,
      downloaded: outcome.downloaded,
      deletedLocal: outcome.deletedLocal,
      classify: {
        journals: cls.journals,
        sessions: cls.sessions,
        summaries: cls.summaries,
        settings: cls.settings,
        assistants: cls.assistants,
        memory: cls.memory,
        graph: cls.graph,
        sessionRefCount: cls.sessionRefs.length
      }
    })
    const needsLocalIndex =
      outcome.downloaded > 0 ||
      outcome.deletedLocal > 0 ||
      cls.journals ||
      cls.sessions ||
      cls.summaries ||
      cls.settings ||
      cls.assistants ||
      cls.memory ||
      cls.graph

    let step = 0
    const needsSessionHydrate = cls.sessions || cls.sessionRefs.length > 0
    const totalSteps = (needsSessionHydrate ? 1 : 0) + (needsLocalIndex ? 3 : 0) + 1
    const checkpointRefreshPaths: string[] = []

    const pathWithContext = deps.pathService as IStoragePathService & {
      getActiveVaultNameForContext?: () => Promise<string>
    }
    const resolveActiveVaultName = async (): Promise<string | null> => {
      if (typeof pathWithContext.getActiveVaultNameForContext === 'function') {
        try {
          return await pathWithContext.getActiveVaultNameForContext()
        } catch {
          // fall through
        }
      }
      const fromDeps = deps.bootstrapper?.getRegisteredDeps()?.getActiveVaultName
      if (typeof fromDeps === 'function') {
        try {
          return await fromDeps()
        } catch {
          // fall through
        }
      }
      return deps.vaultService?.getActiveVault()?.name ?? null
    }

    if (!autoSwitchedVaultName && needsSessionHydrate && deps.sessionManager) {
      deps.reportPostSync('data_sync.progress_hydrate_sessions', ++step, totalSteps)
      try {
        const { listDiskVaultFolderNames, loadSessionFileAliases, saveSessionFileAliases } =
          await import('@baishou/core-mobile')
        const { agentDbRuntimeRef } = await import('./mobile-agent-db-runtime-ref')
        const sqlExecutor = agentDbRuntimeRef.current?.sqlExecutor
        const knownSessionFileAliases = sqlExecutor
          ? await loadSessionFileAliases(sqlExecutor)
          : undefined
        const syncRoot = await deps.pathService.getRootDirectory()
        const diskVaultNames = await listDiskVaultFolderNames(deps.fileSystem, syncRoot)
        const activeVaultName = await resolveActiveVaultName()
        const hydrateRes = await deps.sessionManager.hydrateSessionsFromDiskIfNeeded({
          activeVaultName,
          diskVaultNames,
          maxSessionJsonReadBytes: MOBILE_EXTERNAL_TEXT_READ_MAX_BYTES,
          knownSessionFileAliases,
          onAliasMapUpdated: sqlExecutor
            ? (nextAliases) => saveSessionFileAliases(sqlExecutor, nextAliases)
            : undefined
        })
        let importedCount = 0
        if (cls.sessionRefs.length > 0) {
          importedCount = await deps.sessionManager.importSessionsFromDisk(cls.sessionRefs, {
            maxSessionJsonReadBytes: MOBILE_EXTERNAL_TEXT_READ_MAX_BYTES
          })
        }
        if (hydrateRes.hydrated || importedCount > 0 || cls.sessionRefs.length > 0) {
          for (const ref of cls.sessionRefs) {
            notifyMobileSessionChanged(ref.sessionId)
          }
          const { emitSyncMutation } = await import('../cache/mobile-cache-coordinator')
          emitSyncMutation('resync-complete', 'incremental-sync-sessions')
        }
      } catch (e: unknown) {
        console.warn('[IncrementalSync][SessionHydrate] after-sync failed:', e)
      }
    }

    if (!needsLocalIndex) {
      deps.reportPostSync('data_sync.progress_finalizing', totalSteps, totalSteps)
      console.warn('[IncrementalSync][PostSync] skip-index', { reason: 'upload-or-noop' })
      return
    }

    const registeredDeps = deps.bootstrapper?.getRegisteredDeps()
    if (!autoSwitchedVaultName && deps.bootstrapper && registeredDeps) {
      deps.reportPostSync('data_sync.progress_index_local', ++step, totalSteps)
      const hasJournalPaths =
        cls.journals || outcome.deletedLocalPaths.some((p) => /Journals|Diary/i.test(p))
      const activeVaultName = hasJournalPaths ? await resolveActiveVaultName() : null
      const journalTargets = hasJournalPaths
        ? extractMobileChangedJournalDates(changedLocalPaths, activeVaultName)
        : { dates: [], needsFullJournalScan: false }

      if (
        hasJournalPaths &&
        !journalTargets.needsFullJournalScan &&
        journalTargets.dates.length > 0
      ) {
        deps.reportPostSync('data_sync.progress_index_journals', step, totalSteps)
        try {
          await registeredDeps.shadowIndexSyncService.syncJournalsBatch(journalTargets.dates, true)
        } catch (e: unknown) {
          console.warn('[IncrementalSync] targeted mobile journal sync failed, fallback:', e)
          journalTargets.needsFullJournalScan = true
        }
      }

      const needsFullJournals = hasJournalPaths && journalTargets.needsFullJournalScan
      if (needsFullJournals || cls.summaries || cls.assistants || cls.settings) {
        await deps.bootstrapper.runSelectiveResync(registeredDeps, {
          journals: needsFullJournals,
          summaries: cls.summaries,
          assistants: cls.assistants,
          settings: cls.settings,
          skipEnsures: true,
          onStep: (key) => deps.reportPostSync(key, step, totalSteps)
        })
      }
    }

    deps.reportPostSync('data_sync.progress_reconcile_avatar', ++step, totalSteps)
    let avatarProfileChanged = false
    if (cls.settings || outcome.downloadedPaths.some((p) => /avatar/i.test(p))) {
      const avatarResult = await reconcileUserAvatarProfileAfterStorageChange(
        deps.settingsManager,
        deps.pathService,
        deps.fileSystem
      )
      avatarProfileChanged = avatarResult.changed
      if (avatarResult.changed) {
        const profileRel = await deps.resolveActiveUserProfileSyncRelPath()
        if (profileRel) checkpointRefreshPaths.push(profileRel)
        logger.warn('[IncrementalSync][PostSync] avatar-profile-rewritten', {
          profileRel
        })
      }
    }

    if (cls.settings) {
      notifyThemeRefresh()
      notifyUserProfileRefresh()
      try {
        await applySyncedMobileLanguageFromSettings(deps.settingsManager)
      } catch (e: unknown) {
        logger.warn('[IncrementalSync][PostSync] apply synced language failed:', e as Error)
      }
    } else if (avatarProfileChanged) {
      notifyUserProfileRefresh()
    }

    if (cls.memory || cls.graph) {
      try {
        const {
          ensureMobileRawDataRuntime,
          runMobileDerivedIndexHydration,
          resolveMobileEmbeddingForHydration
        } = await import('./mobile-raw-data-source.runtime')
        ensureMobileRawDataRuntime({
          pathService: deps.pathService,
          fileSystem: deps.fileSystem
        })
        const { agentDbRuntimeRef } = await import('./mobile-agent-db-runtime-ref')
        const runtime = agentDbRuntimeRef.current
        const activeVaultName = await resolveActiveVaultName()
        if (runtime?.drizzleDb && activeVaultName) {
          let activeVaultId: string | undefined
          try {
            if (deps.vaultService) {
              await deps.vaultService.initRegistry()
              activeVaultId = deps.vaultService.getActiveVault()?.id
            }
          } catch {
            activeVaultId = undefined
          }
          if (!activeVaultId) {
            console.warn('[IncrementalSync] skip graph hydration: no vault.id')
          } else {
            const emb = await resolveMobileEmbeddingForHydration(runtime.settingsManager)
            const vaults = deps.vaultService
              ? deps.vaultService.getAllVaults().map((v) => ({ id: v.id, name: v.name }))
              : undefined
            await runMobileDerivedIndexHydration({
              drizzleDb: runtime.drizzleDb,
              vaultId: activeVaultId,
              vaultName: activeVaultName,
              vaults,
              embeddingProvider: emb.embeddingProvider,
              embeddingModelId: emb.embeddingModelId,
              reason: 'incremental-sync',
              deletedShardPaths: outcome.deletedLocalPaths,
              syncMemory: cls.memory,
              syncGraph: cls.graph
            })
          }
        }
      } catch (e: unknown) {
        console.warn('[IncrementalSync][PostSync] derived hydration failed:', e)
      }
    }

    if (checkpointRefreshPaths.length > 0) {
      try {
        await deps.refreshCheckpointForPaths(checkpointRefreshPaths)
      } catch (e: unknown) {
        console.warn('[IncrementalSync][PostSync] refreshCheckpoint failed:', e)
      }
    }

    const {
      clearMobileOrganizePendingSnapshot,
      invalidateMobilePendingEmbedCountsCache,
      notifyMobilePendingEmbedCountsChanged
    } = await import('./mobile-pending-embed-counts')
    clearMobileOrganizePendingSnapshot()
    invalidateMobilePendingEmbedCountsCache()
    notifyMobilePendingEmbedCountsChanged()
    const { notifyGraphDataChanged } = await import('./mobile-graph-data-changed')
    notifyGraphDataChanged()
    deps.reportPostSync('data_sync.progress_finalizing', totalSteps, totalSteps)
    console.warn('[IncrementalSync][PostSync] done', {
      checkpointRefreshCount: checkpointRefreshPaths.length
    })
  } catch (e: unknown) {
    console.warn('[MobileIncrementalSync] afterSyncComplete failed:', e)
  } finally {
    releaseLocalRagSuspend()
    deps.releaseRagSuspend?.()
    deps.onAfterSyncComplete?.()
  }
}
