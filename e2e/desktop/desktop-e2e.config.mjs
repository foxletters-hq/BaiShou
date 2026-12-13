import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const desktopE2eDir = dirname(fileURLToPath(import.meta.url))
export const REPO_ROOT = resolve(desktopE2eDir, '../..')
export const DESKTOP_DIR = join(REPO_ROOT, 'apps', 'desktop')
export const DESKTOP_MAIN_ENTRY = join(DESKTOP_DIR, 'out', 'main', 'index.js')
export const DESKTOP_CDP_ATTACH_PORT = Number(process.env.BAISHOU_CDP_PORT || '9333')
export const DESKTOP_CDP_LAUNCH_PORT = Number(process.env.BAISHOU_E2E_CDP_PORT || '19333')
export const DESKTOP_BOOT_TIMEOUT_MS = Number(process.env.BAISHOU_E2E_TIMEOUT_MS || '45000')

export function resolveInstalledElectronBinary() {
  const desktopPkg = join(DESKTOP_DIR, 'package.json')
  if (!existsSync(desktopPkg)) return null
  try {
    const requireFromDesktop = createRequire(desktopPkg)
    const bin = requireFromDesktop('electron')
    return typeof bin === 'string' && existsSync(bin) ? bin : null
  } catch {
    return null
  }
}

export function detectPlaywrightStatus() {
  const req = createRequire(join(REPO_ROOT, 'package.json'))
  for (const pkg of ['@playwright/test', 'playwright', 'playwright-core']) {
    try {
      const resolved = req.resolve(pkg)
      return { installed: true, packageName: pkg, path: resolved }
    } catch {
      // continue
    }
  }
  return { installed: false, packageName: null, path: null }
}

/**
 * 探测可用的本地空闲 TCP 端口（优先尝试 preferredPort，被占用则交由内核分配随机空闲端口），
 * 严防与用户正在运行的正式版或其它本地服务端口冲突。
 */
export async function findAvailableLocalPort(preferredPort = DESKTOP_CDP_LAUNCH_PORT) {
  const tryListen = (port) =>
    new Promise((resolvePort, rejectPort) => {
      const srv = createServer()
      srv.unref()
      srv.once('error', rejectPort)
      srv.listen(port, '127.0.0.1', () => {
        const addr = srv.address()
        const actual = typeof addr === 'object' && addr ? addr.port : port
        srv.close(() => resolvePort(actual))
      })
    })

  try {
    return await tryListen(preferredPort)
  } catch {
    return await tryListen(0)
  }
}

export function parseDesktopE2eCliArgs(rawArgs = process.argv.slice(2)) {
  let dryRun = false
  let attach = false
  let deep = process.env.BAISHOU_E2E_DEEP === '1'
  let showcase = process.env.BAISHOU_E2E_SHOWCASE === '1'
  let stepDelayMs = Number(process.env.BAISHOU_E2E_STEP_DELAY_MS || '0')
  let screenshotDir = process.env.BAISHOU_E2E_SCREENSHOT_DIR || null

  for (const arg of rawArgs) {
    if (arg === '--dry-run' || arg === '--check') dryRun = true
    else if (arg === '--attach') attach = true
    else if (arg === '--deep') deep = true
    else if (arg === '--showcase' || arg === '--demo') showcase = true
    else if (arg.startsWith('--step-delay='))
      stepDelayMs = Number(arg.slice('--step-delay='.length))
    else if (arg.startsWith('--screenshot-dir=')) {
      screenshotDir = arg.slice('--screenshot-dir='.length).trim() || null
    }
  }

  if ((showcase || deep) && (!Number.isFinite(stepDelayMs) || stepDelayMs <= 0)) {
    stepDelayMs = deep ? 450 : 700
  }

  return {
    dryRun,
    attach,
    deep,
    showcase,
    stepDelayMs: Number.isFinite(stepDelayMs) && stepDelayMs > 0 ? Math.round(stepDelayMs) : 0,
    screenshotDir
  }
}
