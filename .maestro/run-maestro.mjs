#!/usr/bin/env node
/**
 * 移动端 Maestro 真机/模拟器 E2E 执行入口：
 * - `pnpm test:e2e:mobile:maestro`             ：校验 maestro CLI 后运行 `.maestro/flows/` 全部流程
 * - `pnpm test:e2e:mobile:maestro -- --dry-run`：仅校验全部 Maestro YAML 结构与 CLI 可用性（不连接真机）
 * - `pnpm test:e2e:mobile:maestro -- --release`：切换包名为正式版 `com.baishou.baishou`
 * - `pnpm test:e2e:mobile:maestro -- --flow 01-rapid-session-switch.yaml`：运行单条流程
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const maestroDir = dirname(fileURLToPath(import.meta.url))
const flowsDir = join(maestroDir, 'flows')
const repoRoot = resolve(maestroDir, '..')

const argv = process.argv.slice(2)
const dryRun = argv.includes('--dry-run') || argv.includes('--check')
const useRelease = argv.includes('--release')
const flowFlagIdx = argv.indexOf('--flow')
const singleFlow = flowFlagIdx >= 0 ? argv[flowFlagIdx + 1] : null
const appId = useRelease ? 'com.baishou.baishou' : 'com.baishou.baishou.dev'

function validateFlowFiles() {
  if (!existsSync(flowsDir)) {
    console.error(`[maestro-e2e] 未找到流程目录：${flowsDir}`)
    process.exit(1)
  }
  const files = readdirSync(flowsDir)
    .filter((f) => f.endsWith('.yaml') || f.endsWith('.yml'))
    .sort()
  if (files.length === 0) {
    console.error('[maestro-e2e] .maestro/flows/ 下未找到任何 YAML 流程文件。')
    process.exit(1)
  }

  for (const file of files) {
    const content = readFileSync(join(flowsDir, file), 'utf8')
    if (!content.includes('appId:') || !content.includes('\n---\n')) {
      console.error(`[maestro-e2e] 流程文件缺少必需的 appId 头部或 --- 分隔符：${file}`)
      process.exit(1)
    }
  }
  return files
}

function checkMaestroCli() {
  const probe = spawnSync('maestro', ['--version'], { encoding: 'utf8' })
  if (probe.error || probe.status !== 0) {
    return { installed: false, version: null }
  }
  return { installed: true, version: (probe.stdout || probe.stderr || '').trim() }
}

const flows = validateFlowFiles()
const cli = checkMaestroCli()

if (dryRun) {
  console.log(`[maestro-e2e] 静态校验通过：已发现 ${flows.length} 条 Maestro 流程：`)
  for (const f of flows) {
    console.log(`  - .maestro/flows/${f}`)
  }
  if (cli.installed) {
    console.log(`[maestro-e2e] 检测到 maestro CLI：${cli.version}`)
  } else {
    console.log(
      '[maestro-e2e] 提示：当前环境尚未安装 maestro CLI（真机执行前请参考 .maestro/README.md 安装）。'
    )
  }
  process.exit(0)
}

if (!cli.installed) {
  console.error('[maestro-e2e] 未检测到 `maestro` CLI，无法直接驱动真机/模拟器。')
  console.error('')
  console.error('安装方法（macOS / Linux）：')
  console.error('  curl -Ls "https://get.maestro.mobile.dev" | bash')
  console.error('  export PATH="$PATH:$HOME/.maestro/bin"')
  console.error('')
  console.error('验证流程清单（无需真机）：')
  console.error('  pnpm test:e2e:mobile:maestro -- --dry-run')
  console.error('')
  console.error('详见：.maestro/README.md')
  process.exit(1)
}

const target = singleFlow ? join(flowsDir, singleFlow) : flowsDir
if (!existsSync(target)) {
  console.error(`[maestro-e2e] 指定的流程不存在：${target}`)
  process.exit(1)
}

console.log(`[maestro-e2e] 使用 maestro (${cli.version}) 执行 ${target} (APP_ID=${appId})…`)
const run = spawnSync('maestro', ['test', target, '-e', `APP_ID=${appId}`], {
  cwd: repoRoot,
  stdio: 'inherit'
})
process.exit(run.status ?? 1)
