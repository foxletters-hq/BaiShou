#!/usr/bin/env node
/**
 * BaiShou 性能微基准套件运行入口：
 * - `pnpm bench`           ：执行 5 大核心热路径并输出 P50 / P95 / P99 / ops/sec 汇总表
 * - `pnpm bench:json`      ：以结构化 JSON 输出完整基准报告（支持 `--write-baseline` 刷新基线）
 * - `pnpm bench:check`     ：对照预算上限与 `benchmarks/baseline.json` 检查 P95 是否发生性能回归
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(scriptDir, '..')
const baselinePath = join(scriptDir, 'baseline.json')
const vitestEntry = join(repoRoot, 'node_modules', 'vitest', 'vitest.mjs')
const vitestConfig = join(scriptDir, 'vitest.config.mts')

const args = new Set(process.argv.slice(2))
const jsonMode = args.has('--json')
const checkMode = args.has('--check')
const writeBaseline = args.has('--write-baseline')

const tempDir = mkdtempSync(join(tmpdir(), 'baishou-bench-out-'))
const reportDir = join(tempDir, 'parts')
const reportFile = join(tempDir, 'report.json')

function loadBaseline() {
  if (!existsSync(baselinePath)) return null
  try {
    return JSON.parse(readFileSync(baselinePath, 'utf8'))
  } catch {
    return null
  }
}

function padRight(str, len) {
  return String(str).padEnd(len, ' ')
}

function padLeft(str, len) {
  return String(str).padStart(len, ' ')
}

function printMarkdownTable(report, baseline) {
  const baselineById = new Map((baseline?.metrics ?? []).map((m) => [m.id, m]))
  const header = [
    padRight('Metric ID', 38),
    padLeft('P50(ms)', 9),
    padLeft('P95(ms)', 9),
    padLeft('P99(ms)', 9),
    padLeft('Ops/s', 11),
    padLeft('BudgetP95', 10),
    padLeft('vs Base', 10)
  ].join(' | ')
  const sep = '-'.repeat(header.length)

  console.log('\n=== BaiShou Core Performance Benchmark Results ===')
  console.log(
    `Runtime: Node ${report.runtime.node} (${report.runtime.platform}/${report.runtime.arch})`
  )
  console.log(sep)
  console.log(header)
  console.log(sep)

  for (const m of report.metrics) {
    const base = baselineById.get(m.id)
    let deltaText = 'n/a'
    if (base && base.p95Ms > 0) {
      const pct = ((m.p95Ms - base.p95Ms) / base.p95Ms) * 100
      deltaText = `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`
    }
    const row = [
      padRight(m.id, 38),
      padLeft(m.p50Ms.toFixed(3), 9),
      padLeft(m.p95Ms.toFixed(3), 9),
      padLeft(m.p99Ms.toFixed(3), 9),
      padLeft(m.opsPerSec.toFixed(1), 11),
      padLeft(`${m.budgetMaxP95Ms}ms`, 10),
      padLeft(deltaText, 10)
    ].join(' | ')
    console.log(row)
  }
  console.log(sep)
}

function evaluateRegression(report, baseline) {
  const baselineById = new Map((baseline?.metrics ?? []).map((m) => [m.id, m]))
  const failures = []
  // 允许合理的 CI/机器抖动冗余：相对基线 P95 允许 3x 且不超过绝对预算上限
  const REGRESSION_MULTIPLIER = 3.0
  const MICRO_OP_JITTER_FLOOR_MS = 2.0

  for (const m of report.metrics) {
    if (m.p95Ms > m.budgetMaxP95Ms) {
      failures.push(
        `[BUDGET EXCEEDED] ${m.id}: p95=${m.p95Ms}ms > budgetMaxP95Ms=${m.budgetMaxP95Ms}ms`
      )
      continue
    }
    const base = baselineById.get(m.id)
    if (base) {
      const allowedByBaseline = Math.max(
        base.p95Ms * REGRESSION_MULTIPLIER,
        base.p95Ms + MICRO_OP_JITTER_FLOOR_MS
      )
      if (m.p95Ms > allowedByBaseline) {
        failures.push(
          `[REGRESSION] ${m.id}: p95=${m.p95Ms}ms > allowed=${allowedByBaseline.toFixed(3)}ms (baseline p95=${base.p95Ms}ms)`
        )
      }
    }
  }

  return failures
}

function loadAggregatedReport() {
  if (existsSync(reportDir)) {
    const partFiles = readdirSync(reportDir)
      .filter((name) => name.endsWith('.json'))
      .sort()
    if (partFiles.length > 0) {
      let baseMeta = null
      const allMetrics = []
      for (const fileName of partFiles) {
        const parsed = JSON.parse(readFileSync(join(reportDir, fileName), 'utf8'))
        if (!baseMeta) {
          baseMeta = {
            schemaVersion: parsed.schemaVersion ?? 1,
            generatedAt: parsed.generatedAt ?? new Date().toISOString(),
            runtime: parsed.runtime ?? {
              node: process.version,
              platform: process.platform,
              arch: process.arch
            }
          }
        }
        if (Array.isArray(parsed.metrics)) {
          allMetrics.push(...parsed.metrics)
        }
      }
      if (baseMeta) {
        return {
          ...baseMeta,
          metrics: allMetrics
        }
      }
    }
  }
  if (existsSync(reportFile)) {
    return JSON.parse(readFileSync(reportFile, 'utf8'))
  }
  return null
}

function run() {
  const result = spawnSync(
    process.execPath,
    [vitestEntry, 'run', '--config', vitestConfig, ...(jsonMode ? ['--reporter=dot'] : [])],
    {
      cwd: repoRoot,
      env: {
        ...process.env,
        BAISHOU_BENCH_REPORT_DIR: reportDir,
        BAISHOU_BENCH_REPORT_FILE: reportFile
      },
      stdio: jsonMode ? ['ignore', 'pipe', 'pipe'] : 'inherit'
    }
  )

  if (result.status !== 0) {
    if (jsonMode) {
      if (result.stdout) process.stderr.write(result.stdout)
      if (result.stderr) process.stderr.write(result.stderr)
    }
    return result.status ?? 1
  }

  const report = loadAggregatedReport()
  if (!report) {
    console.error('[bench] Benchmark runner did not emit report JSON.')
    return 1
  }

  const baseline = loadBaseline()

  if (writeBaseline) {
    writeFileSync(baselinePath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
    if (!jsonMode) {
      console.log(
        `[bench] 已更新基线快照：benchmarks/baseline.json (${report.metrics.length} 项指标)`
      )
    }
  }

  if (jsonMode) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
  } else {
    printMarkdownTable(report, baseline)
  }

  if (checkMode) {
    const failures = evaluateRegression(report, baseline)
    if (failures.length > 0) {
      console.error('\n[bench:check] 检测到性能超预算或显著回归：')
      for (const failure of failures) {
        console.error(`  - ${failure}`)
      }
      return 1
    }
    console.log(
      `[bench:check] 全部 ${report.metrics.length} 项热路径指标均通过 P95 预算与基线回归校验。`
    )
  }

  return 0
}

let exitCode = 0
try {
  exitCode = run()
} finally {
  rmSync(tempDir, { recursive: true, force: true })
}
if (exitCode !== 0) {
  process.exit(exitCode)
}
