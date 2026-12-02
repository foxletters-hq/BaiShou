import { app, BrowserWindow, dialog, shell } from 'electron'
import { SettingsRepository } from '@baishou/database-desktop'
import { logger, translateMain } from '@baishou/shared'
import { clearAgentDbRecoveryNotice, getAgentDbRecoveryNotice, getAppDb } from './db'
import { registerAgentIPC } from './ipc/agent.ipc'
import { registerArchiveIPC } from './ipc/archive.ipc'
import { registerAttachmentIPC } from './ipc/attachment.ipc'
import { registerCloudSyncIPC } from './ipc/cloud-sync.ipc'
import { registerDeveloperIPC } from './ipc/developer.ipc'
import { registerDiagnosticLogIPC } from './ipc/diagnostic-log.ipc'
import { registerDiaryAttachmentIPC } from './ipc/diary-attachment.ipc'
import { registerDiaryIPC } from './ipc/diary.ipc'
import { registerEmojiIPC } from './ipc/emoji.ipc'
import { registerGitSyncIPC } from './ipc/git-sync.ipc'
import { registerGraphIPC } from './ipc/graph.ipc'
import { registerIncrementalSyncIPC } from './ipc/incremental-sync.ipc'
import { registerLanIPC } from './ipc/lan.ipc'
import { registerLegacyMigrationIPC } from './ipc/legacy-migration.ipc'
import { registerDeepSeekImportIPC } from './ipc/deepseek-import.ipc'
import { registerProfileIPC } from './ipc/profile.ipc'
import { registerRagIPC } from './ipc/rag.ipc'
import { registerSearchIPC } from './ipc/search.ipc'
import { setHotkeyService } from './ipc/settings.ipc'
import { registerShellIPC } from './ipc/shell.ipc'
import { registerSkillIPC } from './ipc/skill.ipc'
import { registerStorageIPC } from './ipc/storage.ipc'
import { registerSummaryIPC } from './ipc/summary.ipc'
import { registerUpdaterIPC } from './ipc/updater.ipc'
import { initVaultSystem, registerVaultIPC } from './ipc/vault.ipc'
import { registerCompressionEventBridge } from './services/compression-event.service'
import { HotkeyService } from './services/hotkey.service'
import { markStartup, traceStartupStep } from './startup-trace.util'

/**
 * 统一挂载桌面端核心业务 IPC 处理器（在首屏窗口创建前完成，避免渲染进程早期调用竞态）
 */
export async function registerDesktopBusinessIpc(): Promise<void> {
  await traceStartupStep('registerBusinessIpc', async () => {
    const { initDesktopSessionInboxStore } = await import('./services/session-inbox.store')
    await initDesktopSessionInboxStore()

    registerAgentIPC()
    registerCompressionEventBridge()

    const { registerSessionRuntimeEventBridge } =
      await import('./services/session-runtime-event.service')
    registerSessionRuntimeEventBridge()

    const registrars: Array<() => void> = [
      registerVaultIPC,
      registerArchiveIPC,
      registerLanIPC,
      registerCloudSyncIPC,
      registerGitSyncIPC,
      registerIncrementalSyncIPC,
      registerLegacyMigrationIPC,
      registerDeepSeekImportIPC,
      registerDiaryIPC,
      registerProfileIPC,
      registerSummaryIPC,
      registerStorageIPC,
      registerAttachmentIPC,
      registerDiaryAttachmentIPC,
      registerRagIPC,
      registerDeveloperIPC,
      registerEmojiIPC,
      registerSearchIPC,
      registerGraphIPC,
      registerUpdaterIPC,
      registerShellIPC,
      registerSkillIPC,
      registerDiagnosticLogIPC
    ]
    for (const mount of registrars) {
      mount()
    }
  })
}

/**
 * 数据库损坏自动重建后向用户展示备份位置与恢复说明（确认后清理提示标记）
 */
export function scheduleAgentDbRecoveryNotice(targetWindow: BrowserWindow | null): void {
  const notice = getAgentDbRecoveryNotice()
  if (!notice || !targetWindow) return

  const showNotice = () => {
    const locale = app.getLocale()
    const backupPath = notice.backupPath
    const fallbackPath = backupPath || notice.dbPath
    const detail = translateMain(locale, 'app.db_recovery_detail').replace(
      '{{path}}',
      () => fallbackPath
    )

    const buttons = backupPath
      ? [
          translateMain(locale, 'app.db_recovery_show_file'),
          translateMain(locale, 'app.db_recovery_ok')
        ]
      : [translateMain(locale, 'app.db_recovery_ok')]

    void dialog
      .showMessageBox(targetWindow, {
        type: 'warning',
        title: translateMain(locale, 'app.db_recovery_title'),
        message: translateMain(locale, 'app.db_recovery_message'),
        detail,
        buttons,
        defaultId: buttons.length - 1,
        cancelId: buttons.length - 1,
        noLink: true
      })
      .then(({ response }) => {
        if (backupPath && response === 0) {
          shell.showItemInFolder(backupPath)
        }
        clearAgentDbRecoveryNotice(notice)
      })
      .catch((err) => {
        logger.warn('[DB] 展示数据库恢复提示失败（非阻塞）:', err as Error)
      })
  }

  if (targetWindow.webContents.isLoading()) {
    targetWindow.webContents.once('did-finish-load', showNotice)
  } else {
    setTimeout(showNotice, 0)
  }
}

/**
 * 存储目录就绪后的全量桌面运行时初始化（小窝目录、缓存协调器、设备配置清洗与全局热键）
 */
export async function runDesktopFullBootstrap(
  getMainWindow: () => BrowserWindow | null
): Promise<void> {
  await traceStartupStep('completeFullBootstrap', async () => {
    await traceStartupStep('initVaultSystem', () => initVaultSystem())

    const { initDesktopMainCacheCoordinator } =
      await import('./cache/desktop-main-cache-coordinator')
    initDesktopMainCacheCoordinator()

    const win = getMainWindow()
    if (!win) return

    const settingsRepo = new SettingsRepository(getAppDb())
    const { settingsManager } = await import('./ipc/settings.ipc')
    const { purgeDeviceLocalSettingsFromAgentDb } =
      await import('./services/desktop-device-settings.util')
    await traceStartupStep('purgeDeviceLocalSettings', () =>
      purgeDeviceLocalSettingsFromAgentDb(settingsRepo, () => settingsManager.flushToDisk())
    )

    const { migrateDesktopHotkeyConfigFromSharedSettings, desktopHotkeyConfigStore } =
      await import('./services/desktop-hotkey-config.store')
    await traceStartupStep('migrateHotkeyConfig', () =>
      migrateDesktopHotkeyConfigFromSharedSettings(settingsRepo, () =>
        settingsManager.flushToDisk()
      )
    )

    const hotkeyService = new HotkeyService(desktopHotkeyConfigStore, win)
    hotkeyService.start()
    setHotkeyService(hotkeyService)

    win.webContents.send('onboarding:ready')
    markStartup('onboarding:ready sent')
  })
}
