import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { sleep } from './cdp-client.mjs'
import {
  DESKTOP_DIR,
  DESKTOP_MAIN_ENTRY,
  resolveInstalledElectronBinary
} from './desktop-e2e.config.mjs'

const BENIGN_STDERR_PATTERNS = [
  /DevTools listening on ws:\/\//i,
  /GPU process/i,
  /Passthrough is not supported/i,
  /DirectComposition/i,
  /Autofill\.enable/i,
  /SharedImageManager/i
]

function isActionableMainStderrLine(line) {
  const trimmed = line.trim()
  if (!trimmed) return false
  if (BENIGN_STDERR_PATTERNS.some((re) => re.test(trimmed))) return false
  return /(?:UnhandledPromiseRejection|Uncaught Exception|TypeError:|ReferenceError:|SyntaxError:|SQLITE_ERROR|SQLITE_CORRUPT|\[IPC Error\])/i.test(
    trimmed
  )
}

/**
 * 在 Windows 下对指定主进程 PID 的主窗口施加 Win32 HWND_TOPMOST 与居中保护（双保险），
 * 绕过 SetForegroundWindow 防抢焦点锁，确保 --showcase 演示时窗口 100% 浮在最大化 IDE 顶层可见。
 */
function pinWin32ProcessWindowTopmost(rootPid) {
  if (process.platform !== 'win32' || !rootPid) return false
  const psScript = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class BsWin32Topmost {
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
}
"@
$proc = Get-Process -Id ${Number(rootPid)} -ErrorAction SilentlyContinue
if ($proc -and $proc.MainWindowHandle -ne [IntPtr]::Zero) {
  [BsWin32Topmost]::ShowWindow($proc.MainWindowHandle, 9) | Out-Null
  [BsWin32Topmost]::SetWindowPos($proc.MainWindowHandle, [IntPtr](-1), 0, 0, 0, 0, 0x0001 -bor 0x0002 -bor 0x0040) | Out-Null
  Write-Output "PINNED"
}
`.trim()
  try {
    const out = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 4000 }
    )
    return out.includes('PINNED')
  } catch {
    return false
  }
}

/**
 * 创建 100% 物理隔离的临时 Electron 沙盒环境并拉起桌面端子进程：
 * - 独立 --user-data-dir 与独立测试小窝目录全部位于 os.tmpdir() 下；
 * - 若 showcase=true，注入 BAISHOU_E2E_SHOWCASE=1 使主进程强制居中置顶（AlwaysOnTop），
 *   默认无参数回归保持普通窗口层级不强制置顶；
 * - 退出时仅针对本次拉起的 child.pid 终止进程，绝不影响本机正在运行的正式版《白守》。
 */
export function launchIsolatedDesktopSandbox({ port, showcase = false }) {
  const electronBin = resolveInstalledElectronBinary()
  if (!electronBin) {
    throw new Error('未找到本地 Electron 二进制，请先执行 `pnpm setup:desktop`。')
  }
  if (!existsSync(DESKTOP_MAIN_ENTRY)) {
    throw new Error(
      `未找到桌面端构建产物 ${DESKTOP_MAIN_ENTRY}，请先执行 \`pnpm build:desktop\` 或使用 \`--attach\`。`
    )
  }
  if (process.platform === 'linux' && !process.env.DISPLAY) {
    throw new Error(
      '当前 Linux 环境无图形显示 (DISPLAY 未设置)。请在桌面会话运行，或使用 `xvfb-run pnpm test:e2e:desktop` / `--dry-run`。'
    )
  }

  const sandboxRoot = mkdtempSync(join(tmpdir(), 'baishou-desktop-e2e-sandbox-'))
  const userDataDir = join(sandboxRoot, 'user-data')
  const primaryVaultRoot = join(sandboxRoot, 'test-vault-root')

  for (const dir of [userDataDir, primaryVaultRoot]) {
    mkdirSync(dir, { recursive: true })
  }

  // Windows 下保留宿主 USERPROFILE / LOCALAPPDATA 以确保 Chromium / GPU 正常初始化；
  // 数据物理隔离由 --user-data-dir 与主进程 hasExplicitUserDataDirSwitch() 严格保证。
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.BAISHOU_DEV_ALLOW_EXTERNAL_ROOT
  if (showcase) {
    env.BAISHOU_E2E_SHOWCASE = '1'
  } else {
    delete env.BAISHOU_E2E_SHOWCASE
  }

  const args = [
    DESKTOP_MAIN_ENTRY,
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userDataDir}`,
    '--no-first-run'
  ]

  const child = spawn(electronBin, args, {
    cwd: DESKTOP_DIR,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: false
  })

  const stderrLines = []
  const actionableStderrErrors = []

  child.stderr?.on('data', (chunk) => {
    const text = String(chunk)
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue
      stderrLines.push(line)
      if (isActionableMainStderrLine(line)) {
        actionableStderrErrors.push(line.trim())
      }
    }
  })

  let exited = false
  const exitPromise = new Promise((resolveExit) => {
    child.once('exit', () => {
      exited = true
      resolveExit()
    })
    child.once('error', () => {
      exited = true
      resolveExit()
    })
  })

  async function cleanup() {
    if (child.pid && !exited) {
      try {
        child.kill('SIGTERM')
      } catch {
        // ignore
      }
      await Promise.race([exitPromise, sleep(1500)])
      if (!exited && child.pid) {
        if (process.platform === 'win32') {
          try {
            execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
              stdio: 'ignore'
            })
          } catch {
            // already exited
          }
        } else {
          try {
            child.kill('SIGKILL')
          } catch {
            // ignore
          }
        }
        await Promise.race([exitPromise, sleep(1500)])
      }
    }

    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        rmSync(sandboxRoot, { recursive: true, force: true })
        break
      } catch {
        await sleep(300)
      }
    }
  }

  function assertPathInsideSandbox(targetPath, label = '路径') {
    const normalizedRoot = resolve(sandboxRoot).toLowerCase()
    const normalizedTarget = resolve(String(targetPath || '')).toLowerCase()
    if (!normalizedTarget.startsWith(normalizedRoot)) {
      throw new Error(
        `安全隔离断言失败：${label} (${targetPath}) 逃逸出了沙盒根目录 (${sandboxRoot})`
      )
    }
  }

  return {
    pid: child.pid,
    sandboxRoot,
    userDataDir,
    primaryVaultRoot,
    getStderrHealth: () => ({
      totalStderrLines: stderrLines.length,
      actionableStderrErrorCount: actionableStderrErrors.length,
      actionableStderrErrors
    }),
    assertPathInsideSandbox,
    pinShowcaseWindowTopmost: () => (showcase ? pinWin32ProcessWindowTopmost(child.pid) : false),
    cleanup
  }
}
