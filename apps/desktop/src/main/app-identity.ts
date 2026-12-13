import { app } from 'electron'
import { join } from 'path'

export const DESKTOP_APP_ID = 'com.baishou.baishou'
export const DESKTOP_DEV_APP_ID = 'com.baishou.baishou.dev'

// 应用显示名与数据目录名，非 UI 文案，不做 i18n
export const DESKTOP_APP_NAME = '白守'
export const DESKTOP_DEV_APP_NAME = '白守 Dev'

/** 开发模式（electron-vite dev / 未打包运行） */
export function isDesktopDevBuild(): boolean {
  return !app.isPackaged
}

/** 是否通过命令行显式指定了隔离的 --user-data-dir（如 E2E 沙盒或调试实例） */
export function hasExplicitUserDataDirSwitch(argv: readonly string[] = process.argv): boolean {
  if (
    typeof app?.commandLine?.hasSwitch === 'function' &&
    app.commandLine.hasSwitch('user-data-dir')
  ) {
    return true
  }
  return argv.some((arg) => arg === '--user-data-dir' || arg.startsWith('--user-data-dir='))
}

export const SHOWCASE_WINDOW_WIDTH = 1180
export const SHOWCASE_WINDOW_HEIGHT = 760

/**
 * 是否处于沙盒 E2E 前台可视化演示模式（--showcase）：
 * 仅在未打包开发构建、显式指定了隔离 --user-data-dir 且环境变量 BAISHOU_E2E_SHOWCASE=1 时激活，
 * 严禁在正式打包版或默认后台回归中触发强制置顶。
 */
export function isSandboxShowcaseMode(
  env: NodeJS.ProcessEnv = process.env,
  argv: readonly string[] = process.argv
): boolean {
  if (app?.isPackaged) return false
  if (env.BAISHOU_E2E_SHOWCASE !== '1') return false
  return hasExplicitUserDataDirSwitch(argv)
}

export interface ShowcaseControllableWindow {
  isDestroyed(): boolean
  isMinimized(): boolean
  restore(): void
  setSize(width: number, height: number): void
  center(): void
  setAlwaysOnTop(flag: boolean, level?: 'normal' | 'floating' | 'screen-saver'): void
  show(): void
  moveTop?(): void
  focus(): void
}

/** 将沙盒演示窗口居中恢复并设为系统级 AlwaysOnTop，穿透宿主机最大化 IDE 窗口遮挡 */
export function applySandboxShowcaseWindow(win: ShowcaseControllableWindow | null): boolean {
  if (!win || win.isDestroyed()) return false
  if (win.isMinimized()) {
    win.restore()
  }
  win.setSize(SHOWCASE_WINDOW_WIDTH, SHOWCASE_WINDOW_HEIGHT)
  win.center()
  win.setAlwaysOnTop(true, 'floating')
  win.show()
  win.moveTop?.()
  win.focus()
  return true
}

/**
 * 在 app.ready 之前配置应用身份，使开发端与稳定端使用独立的 userData。
 * 与移动端 com.baishou.baishou.dev 并存策略一致；若命令行显式指定 --user-data-dir 则尊重外部隔离目录。
 */
export function configureDesktopAppIdentity(): void {
  // 早启动 / 测试环境下 electron app 可能为部分 mock，缺方法时安全跳过
  if (typeof app?.setName !== 'function') return

  if (process.platform === 'win32' && typeof app.setAppUserModelId === 'function') {
    app.setAppUserModelId(app.isPackaged ? DESKTOP_APP_ID : DESKTOP_DEV_APP_ID)
  }

  if (app.isPackaged) {
    app.setName(DESKTOP_APP_NAME)
    return
  }

  app.setName(DESKTOP_DEV_APP_NAME)
  if (hasExplicitUserDataDirSwitch()) {
    return
  }
  if (typeof app.getPath === 'function' && typeof app.setPath === 'function') {
    const devUserData = join(app.getPath('appData'), DESKTOP_DEV_APP_NAME)
    app.setPath('userData', devUserData)
  }
}

configureDesktopAppIdentity()
