import i18n from 'i18next'
import './app-identity'
import {
  DESKTOP_APP_ID,
  DESKTOP_DEV_APP_ID,
  SHOWCASE_WINDOW_HEIGHT,
  SHOWCASE_WINDOW_WIDTH,
  applySandboxShowcaseWindow,
  isDesktopDevBuild,
  isSandboxShowcaseMode
} from './app-identity'
import { app, shell, BrowserWindow, ipcMain, Menu, net, globalShortcut } from 'electron'
import { existsSync } from 'fs'
import { join } from 'path'
import { registerLocalProtocolHandler, registerLocalProtocolScheme } from './local-protocol-handler'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { registerDugiteGitBinary } from '@baishou/core-desktop'

registerDugiteGitBinary()

import { registerSettingsIPC } from './ipc/settings.ipc'
import { registerOnboardingIPC } from './ipc/onboarding.ipc'
import {
  bootstrapDiagnosticLogFromDisk,
  installDesktopDiagnosticLogCapture
} from './services/desktop-diagnostic-log.service'
import { installDatabaseSchema, connectionManager } from '@baishou/database-desktop'
import { getAppDb } from './db'
import {
  logger,
  nextUiFontSizeLevel,
  resolvePageZoomShortcut,
  uiFontSizeLevelFromZoom,
  uiPageZoomFromLevel
} from '@baishou/shared'
import { markStartup, traceStartupStep } from './startup-trace.util'
import {
  bindDesktopWindowMcpKeepAlive,
  runDesktopPostWindowInit,
  scheduleDesktopPostWindowInit
} from './services/desktop-post-window-init'
import {
  installHelpDocsWebviewNavigation,
  isHelpDocsInAppUrl
} from './help-docs-webview-navigation.util'
import {
  registerDesktopBusinessIpc,
  runDesktopFullBootstrap,
  scheduleAgentDbRecoveryNotice
} from './desktop-main-bootstrap'

markStartup('main.module.loaded')

if (is.dev) {
  if (!app.commandLine.hasSwitch('remote-debugging-port')) {
    app.commandLine.appendSwitch('remote-debugging-port', '9333')
  }
  app.commandLine.appendSwitch('js-flags', '--expose-gc')
}

// 必须在 app ready 之前注册，否则渲染进程 fetch('local://...') 会直接 Failed to fetch
registerLocalProtocolScheme()

let mainWindow: BrowserWindow | null = null
let isBootstrapping = false

function focusMainWindow(): void {
  const target = mainWindow ?? BrowserWindow.getAllWindows()[0] ?? null
  if (!target || target.isDestroyed()) return
  if (target.isMinimized()) {
    target.restore()
  }
  if (!target.isVisible()) {
    target.show()
  }
  target.focus()
}

const hasSingleInstanceLock = app.requestSingleInstanceLock()
if (!hasSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    focusMainWindow()
  })
}

function emitWindowMaximizedSnapshot(
  contents: Electron.WebContents,
  hostWindow: BrowserWindow | null
): void {
  if (contents.isDestroyed()) return
  const maximizedFlag = Boolean(hostWindow && !hostWindow.isDestroyed() && hostWindow.isMaximized())
  contents.send('window:maximized-changed', maximizedFlag)
}

function bindWindowMaximizedBroadcast(hostWindow: BrowserWindow): void {
  const pushCurrentState = (): void => {
    if (hostWindow.isDestroyed()) return
    emitWindowMaximizedSnapshot(hostWindow.webContents, hostWindow)
  }
  hostWindow.on('maximize', pushCurrentState)
  hostWindow.on('unmaximize', pushCurrentState)
}

function resolveAppIconPath(rawIcon: string): string {
  if (/app\.asar[\\/]/i.test(rawIcon) && !/app\.asar\.unpacked[\\/]/i.test(rawIcon)) {
    const unpacked = rawIcon.replace(/app\.asar([\\/])/i, 'app.asar.unpacked$1')
    if (existsSync(unpacked)) return unpacked
  }
  return rawIcon
}

function createWindow(needsOnboarding: boolean): void {
  const isWin = process.platform === 'win32'
  const isMac = process.platform === 'darwin'
  const resolvedIcon = resolveAppIconPath(icon)
  const showcaseTopmost = isSandboxShowcaseMode()

  /**
   * Win11：勿开 transparent。transparent 会关掉系统圆角，Acrylic 仍按直角矩形铺满，
   * CSS border-radius / clip-path 裁不到系统材质层，看起来永远是直角。
   * 正确做法：Acrylic + roundedCorners，HTML 外圈半透露出磨砂。
   */
  mainWindow = new BrowserWindow({
    width: showcaseTopmost ? SHOWCASE_WINDOW_WIDTH : needsOnboarding ? 930 : 1000,
    height: showcaseTopmost ? SHOWCASE_WINDOW_HEIGHT : needsOnboarding ? 580 : 680,
    minWidth: 930,
    minHeight: 520,
    show: false,
    center: showcaseTopmost,
    alwaysOnTop: showcaseTopmost,
    frame: false,
    autoHideMenuBar: true,
    hasShadow: true,
    icon: resolvedIcon,
    ...(isWin
      ? {
          transparent: false,
          roundedCorners: true,
          backgroundMaterial: 'acrylic' as const
        }
      : isMac
        ? {
            transparent: true,
            vibrancy: 'under-window' as const,
            visualEffectState: 'active' as const,
            backgroundColor: '#00000000'
          }
        : {
            transparent: false,
            backgroundColor: '#fafafa'
          }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      webviewTag: true
    }
  })

  bindWindowMaximizedBroadcast(mainWindow)

  if (isWin) {
    try {
      mainWindow.setBackgroundMaterial('acrylic')
    } catch {
      /* Win10 等无 Acrylic：靠 CSS --bg-window-shell / --bg-app */
    }
  }

  mainWindow.on('ready-to-show', () => {
    markStartup('window.ready-to-show')
    if (showcaseTopmost) {
      applySandboxShowcaseWindow(mainWindow)
    } else {
      mainWindow!.show()
    }
    markStartup('window.show')
    scheduleDesktopPostWindowInit(() => runDesktopPostWindowInit())
    bindDesktopWindowMcpKeepAlive(mainWindow!)
  })

  mainWindow.webContents.on('did-start-loading', () => {
    markStartup('window.did-start-loading')
  })

  mainWindow.webContents.on('dom-ready', () => {
    markStartup('window.dom-ready')
  })

  mainWindow.webContents.on('did-finish-load', () => {
    markStartup('window.did-finish-load', {
      url: mainWindow?.webContents.getURL()
    })
  })

  mainWindow.webContents.on(
    'did-fail-load',
    (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      markStartup('window.did-fail-load', {
        errorCode,
        errorDescription,
        validatedURL,
        isMainFrame
      })
      if (isMainFrame && mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
        mainWindow.show()
      }
    }
  )

  mainWindow.webContents.on('context-menu', (event, properties) => {
    const { isEditable, selectionText, editFlags } = properties
    const hasText = selectionText.trim().length > 0

    if (isEditable) {
      event.preventDefault()
      return
    }

    if (hasText) {
      const template: Electron.MenuItemConstructorOptions[] = [
        {
          id: 'copy',
          label: i18n.t('auto.apps.desktop.src.main.index.L89', '复制'),
          role: 'copy',
          enabled: editFlags.canCopy,
          visible: true
        }
      ]

      const filtered = template.filter((item) => item.visible !== false)
      if (filtered.length > 0) {
        const menu = Menu.buildFromTemplate(filtered)
        menu.popup()
      }
    }
  })

  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (!input.control && !input.meta) return
    if (input.type !== 'keyDown') return
    const action = resolvePageZoomShortcut(input)
    if (!action) return
    event.preventDefault()
    const current = uiFontSizeLevelFromZoom(mainWindow!.webContents.getZoomFactor())
    const next = nextUiFontSizeLevel(current, action)
    mainWindow!.webContents.setZoomFactor(uiPageZoomFromLevel(next))
    mainWindow!.webContents.send('zoom:set-level', next)
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  mainWindow.on('app-command', (event, command) => {
    if (command !== 'browser-backward' && command !== 'browser-forward') return
    event.preventDefault()
    mainWindow?.webContents.send('window:mouse-nav', {
      direction: command === 'browser-backward' ? 'back' : 'forward'
    })
  })

  const baseUrl =
    is.dev && process.env['ELECTRON_RENDERER_URL']
      ? process.env['ELECTRON_RENDERER_URL']
      : join(__dirname, '../renderer/index.html')

  markStartup('window.load.begin', {
    needsOnboarding,
    baseUrl: typeof baseUrl === 'string' ? baseUrl : String(baseUrl)
  })
  if (needsOnboarding) {
    if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
      void mainWindow.loadURL(`${baseUrl}#/welcome`)
    } else {
      void mainWindow.loadFile(baseUrl, { hash: '/welcome' })
    }
  } else {
    if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
      void mainWindow.loadURL(baseUrl)
    } else {
      void mainWindow.loadFile(baseUrl)
    }
  }
  markStartup('window.load.called')
}

async function completeFullBootstrap(): Promise<void> {
  if (isBootstrapping) return
  isBootstrapping = true
  try {
    await runDesktopFullBootstrap(() => mainWindow)
  } catch (err: unknown) {
    logger.error('Failed to complete bootstrap:', err as Error)
  } finally {
    isBootstrapping = false
  }
}

app.on('web-contents-created', (_event, contents) => {
  contents.on('will-attach-webview', (event, webPreferences, params) => {
    delete webPreferences.preload
    webPreferences.nodeIntegration = false
    webPreferences.contextIsolation = true
    webPreferences.sandbox = true
    if (!isHelpDocsInAppUrl(params.src)) {
      event.preventDefault()
    }
  })
  installHelpDocsWebviewNavigation(contents, (url) => {
    void shell.openExternal(url)
  })
})

app.whenReady().then(async () => {
  if (!hasSingleInstanceLock) return
  markStartup('app.whenReady')

  ipcMain.on(
    'startup:mark',
    (
      _event,
      payload: { step?: string; navMs?: number; detail?: Record<string, unknown> } | undefined
    ) => {
      const step = payload?.step || 'renderer.unknown'
      markStartup(step, {
        navMs: payload?.navMs,
        ...(payload?.detail ?? {})
      })
    }
  )
  ;(global as Record<string, unknown>).customNetFetch = net.fetch

  installDesktopDiagnosticLogCapture()
  void bootstrapDiagnosticLogFromDisk()

  electronApp.setAppUserModelId(isDesktopDevBuild() ? DESKTOP_DEV_APP_ID : DESKTOP_APP_ID)
  const { setWindowsToastIconPath, ensureWindowsToastShortcut } =
    await import('./services/windows-toast-identity')
  setWindowsToastIconPath(icon)
  ensureWindowsToastShortcut()

  registerLocalProtocolHandler()

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
    if (is.dev) return
    window.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || input.code !== 'F12') return
      event.preventDefault()
      if (window.webContents.isDevToolsOpened()) {
        window.webContents.closeDevTools()
      } else {
        window.webContents.openDevTools({ mode: 'undocked' })
      }
    })
  })

  ipcMain.on('ping', () => logger.info('pong'))

  ipcMain.on('window:getMaximized', (ipcEvent) => {
    const ownerWindow = BrowserWindow.fromWebContents(ipcEvent.sender)
    emitWindowMaximizedSnapshot(ipcEvent.sender, ownerWindow)
  })
  ipcMain.on('window:minimize', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    win?.minimize()
  })
  ipcMain.on('window:toggleMaximize', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (win?.isMaximized()) {
      win.unmaximize()
    } else {
      win?.maximize()
    }
  })
  ipcMain.on('window:close', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    win?.close()
  })

  const settingsPath = join(app.getPath('userData'), 'baishou_settings.json')
  const { resolveDesktopStorageBootstrap } =
    await import('./services/desktop-legacy-bootstrap.service')
  const bootstrap = await traceStartupStep('resolveDesktopStorageBootstrap', () =>
    resolveDesktopStorageBootstrap(settingsPath)
  )
  const needsOnboarding = bootstrap.needsOnboarding
  const customStorageRoot = bootstrap.storageRoot

  if (bootstrap.pendingFlutterLegacyMigration) {
    logger.info(
      '[Bootstrapper] Pending Flutter legacy migration detected; waiting for user confirmation.'
    )
  }

  const appDb = await traceStartupStep(
    'agentDb.open',
    () => getAppDb(customStorageRoot || undefined),
    { root: customStorageRoot || null }
  )
  connectionManager.setDb(appDb)
  await traceStartupStep('agentDb.installSchema', () => installDatabaseSchema(appDb))

  registerOnboardingIPC(() => {
    void completeFullBootstrap()
  })
  registerSettingsIPC()
  await registerDesktopBusinessIpc()

  markStartup('createWindow.call', { needsOnboarding })
  createWindow(needsOnboarding)
  scheduleAgentDbRecoveryNotice(mainWindow)

  if (!needsOnboarding) {
    await completeFullBootstrap()
  } else {
    markStartup('skip completeFullBootstrap (needsOnboarding)')
  }

  markStartup('whenReady handler finished', { needsOnboarding })

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow(needsOnboarding)
  })
})

app.on('will-quit', () => {
  globalShortcut.unregisterAll()
  void import('./services/baishou-cloud-realtime.service').then(({ baishouCloudRealtimeService }) =>
    baishouCloudRealtimeService.stop()
  )
  void import('./services/mcp-runtime').then(({ shutdownMcpServer }) => shutdownMcpServer())
  void import('./services/session-inbox.store').then(({ flushDesktopSessionInboxStore }) =>
    flushDesktopSessionInboxStore()
  )
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
