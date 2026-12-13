#!/usr/bin/env node
/* eslint-disable @typescript-eslint/explicit-function-return-type -- 纯 .mjs 构建脚本，无 TS 类型注解 */
/**
 * 确认 better-sqlite3（及 sqlite-vec）已按当前 Electron ABI 编译。
 * 供 `predev` / `ensure:native` 与本地 `ci:check` 收尾共用：探测通过则跳过；
 * NODE_MODULE_VERSION 不匹配（常见于单测按系统 Node 重编后）则自动 electron-rebuild。
 *
 * 探测在真实 Electron 主进程中 require（显式关闭 ELECTRON_RUN_AS_NODE）。
 * Windows 下 Electron 常不继承控制台，故结果写入临时文件再回读。
 */
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const binaryOnly = process.argv.includes('--binary-only')
const desktopRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const desktopPkg = join(desktopRoot, 'package.json')
const requireFromDesktop = createRequire(desktopPkg)

function resolveElectronBinary() {
  try {
    // 清除 require 缓存，确保补装生成 path.txt 后同一进程再次解析能拿到新路径
    const resolvedEntry = requireFromDesktop.resolve('electron')
    delete requireFromDesktop.cache[resolvedEntry]
    const bin = requireFromDesktop('electron')
    return typeof bin === 'string' && existsSync(bin) ? bin : null
  } catch {
    return null
  }
}

function resolveElectronInstallScript() {
  try {
    return requireFromDesktop.resolve('electron/install.js')
  } catch {
    return null
  }
}

function runElectronInstall(installScript) {
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const result = spawnSync(process.execPath, [installScript], {
    cwd: dirname(installScript),
    stdio: 'inherit',
    env
  })
  return result.status === 0
}

/**
 * 确保 Electron 可执行二进制已下载解压（走官方默认源）。
 * 解决首次 `pnpm install` 中断或 `--ignore-scripts` 留下 `pendingBuilds` 后，
 * 再次执行 `pnpm install` 因 `Already up to date` 跳过子包 `postinstall` 的死循环。
 */
function ensureElectronBinary() {
  const existing = resolveElectronBinary()
  if (existing) return existing

  const installScript = resolveElectronInstallScript()
  if (!installScript) {
    if (binaryOnly) return null
    console.error('[ensure-electron-native] 未找到 electron 依赖包，请先在仓库根执行 pnpm install')
    process.exit(1)
  }

  if (process.env.ELECTRON_SKIP_BINARY_DOWNLOAD) {
    return null
  }

  console.log('[ensure-electron-native] 检测到 electron 二进制缺失，正在从官方源自动补装…')
  const installed = runElectronInstall(installScript)
  const resolved = installed ? resolveElectronBinary() : null
  if (!resolved) {
    console.error('[ensure-electron-native] electron 二进制下载失败，请检查网络或代理连接后重试')
    process.exit(1)
  }
  console.log(`[ensure-electron-native] electron 二进制已就位：${resolved}`)
  return resolved
}

/** @returns {{ ok: boolean, detail: string }} */
function probeNativeUnderElectron(electronBin) {
  const dir = mkdtempSync(join(tmpdir(), 'baishou-native-probe-'))
  const mainFile = join(dir, 'main.cjs')
  const resultFile = join(dir, 'result.json')
  const pkgLiteral = JSON.stringify(desktopPkg)
  const resultLiteral = JSON.stringify(resultFile)

  writeFileSync(
    mainFile,
    `
const { createRequire } = require('module');
const { writeFileSync } = require('fs');
const { app } = require('electron');
const requireFromDesktop = createRequire(${pkgLiteral});
const resultPath = ${resultLiteral};

function writeResult(payload) {
  try {
    writeFileSync(resultPath, JSON.stringify(payload));
  } catch (_) {}
}

app.whenReady().then(() => {
  try {
    // 打开内存库，确保真正 dlopen 原生 .node（仅 require 有时不够触发 ABI 检查）
    const Database = requireFromDesktop('better-sqlite3');
    const db = new Database(':memory:');
    db.close();
    try { requireFromDesktop('sqlite-vec'); } catch (_) {}
    writeResult({
      ok: true,
      detail: 'ok ' + process.versions.modules + ' ' + (process.versions.electron || '')
    });
    app.exit(0);
  } catch (e) {
    writeResult({
      ok: false,
      detail: String(e && e.message ? e.message : e)
    });
    app.exit(1);
  }
}).catch((e) => {
  writeResult({ ok: false, detail: String(e && e.message ? e.message : e) });
  app.exit(1);
});
`
  )

  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  env.ELECTRON_NO_ATTACH_CONSOLE = '1'

  try {
    spawnSync(electronBin, [mainFile], {
      cwd: desktopRoot,
      encoding: 'utf8',
      env,
      windowsHide: true,
      timeout: 60_000
    })

    try {
      const payload = JSON.parse(readFileSync(resultFile, 'utf8'))
      return {
        ok: Boolean(payload.ok),
        detail: String(payload.detail || '')
      }
    } catch {
      return {
        ok: false,
        detail: '探测未写出结果（Electron 可能未能启动）'
      }
    }
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
}

function rebuildNative() {
  console.log('[ensure-electron-native] 正在按 Electron ABI 重编 better-sqlite3,sqlite-vec…')
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const result = spawnSync(
    process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm',
    ['run', 'rebuild:native'],
    {
      cwd: desktopRoot,
      stdio: 'inherit',
      shell: process.platform === 'win32',
      env
    }
  )
  return result.status === 0
}

const electronBin = ensureElectronBinary()
if (binaryOnly || !electronBin) {
  process.exit(0)
}

const first = probeNativeUnderElectron(electronBin)
if (first.ok) {
  console.log(`[ensure-electron-native] 原生模块就绪（${first.detail}）`)
  process.exit(0)
}

const needsRebuild =
  /NODE_MODULE_VERSION|was compiled against a different Node\.js version|Could not locate the bindings file/i.test(
    first.detail
  )
if (!needsRebuild) {
  console.error(`[ensure-electron-native] 加载 better-sqlite3 失败：\n${first.detail}`)
  process.exit(1)
}

console.warn(`[ensure-electron-native] ABI 不匹配，将自动重编：\n${first.detail}`)
if (!rebuildNative()) {
  console.error(
    '[ensure-electron-native] electron-rebuild 失败。若提示文件被占用，请先关闭桌面端再试。'
  )
  process.exit(1)
}

const second = probeNativeUnderElectron(electronBin)
if (!second.ok) {
  console.error(`[ensure-electron-native] 重编后仍无法加载：\n${second.detail}`)
  process.exit(1)
}

console.log(`[ensure-electron-native] 重编完成（${second.detail}）`)
process.exit(0)
