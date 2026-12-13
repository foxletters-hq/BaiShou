#!/usr/bin/env node
/**
 * 桌面端 Electron E2E 运行入口（独立于 pnpm test / pnpm typecheck / pnpm ci:check）：
 * - `pnpm test:e2e:desktop -- --dry-run`  ：仅核查 Electron 二进制、构建产物与显示环境（无 GUI 依赖）
 * - `pnpm test:e2e:desktop -- --attach`   ：只读附着已启动的 `pnpm dev:desktop`（CDP :9333）执行冒烟校验
 * - `pnpm test:e2e:desktop`               ：使用 100% 物理隔离临时沙盒启动已构建桌面端并执行全模块自动化回归
 * - `pnpm test:e2e:desktop -- --showcase` ：前台可见慢放观赏模式（每步停顿约 700ms，虚拟点击不抢物理鼠标）
 */
import { existsSync } from 'node:fs'
import {
  DESKTOP_MAIN_ENTRY,
  detectPlaywrightStatus,
  parseDesktopE2eCliArgs,
  resolveInstalledElectronBinary
} from './desktop-e2e.config.mjs'
import { runDesktopSmokeE2e } from './smoke-regression.e2e.mjs'

const cli = parseDesktopE2eCliArgs()
const electronBin = resolveInstalledElectronBinary()
const bundleExists = existsSync(DESKTOP_MAIN_ENTRY)
const playwrightStatus = detectPlaywrightStatus()

if (cli.dryRun) {
  console.log('[desktop-e2e] 环境自检结果：')
  console.log(
    `  - Electron 二进制：${electronBin ? '已就绪' : '未就绪（可运行 pnpm setup:desktop）'}`
  )
  console.log(
    `  - 桌面端构建产物 (apps/desktop/out/main/index.js)：${bundleExists ? '已存在' : '未构建（可运行 pnpm build:desktop 或使用 --attach）'}`
  )
  console.log(
    `  - Playwright 依赖：${playwrightStatus.installed ? `已安装 (${playwrightStatus.packageName})` : '未安装（本套件使用零重型依赖的原生 Electron CDP 驱动，不拖慢 CI）'}`
  )
  console.log(
    `  - Linux DISPLAY：${process.env.DISPLAY ? '已设置' : '未设置（无头环境请使用 xvfb-run）'}`
  )
  if (!electronBin) {
    process.exit(1)
  }
  process.exit(0)
}

runDesktopSmokeE2e(cli)
  .then((result) => {
    console.log('[desktop-e2e] 全模块沙盒回归测试通过：')
    console.log(JSON.stringify(result, null, 2))
  })
  .catch((err) => {
    console.error(`[desktop-e2e] 执行失败：${err instanceof Error ? err.message : String(err)}`)
    console.error(
      '提示：运行 `pnpm test:e2e:desktop -- --dry-run` 检查环境，详见 e2e/desktop/README.md'
    )
    process.exit(1)
  })
