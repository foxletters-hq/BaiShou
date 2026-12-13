# 在克隆目录内任意位置执行均可；自动定位仓库根目录
# 本地与 GitHub Actions 使用同一套检查（见 .github/workflows/ci.yml）
# 支持参数：-SkipInstall 跳过依赖校验；-ForceInstall 强制重跑 pnpm install
param(
  [switch]$SkipInstall,
  [switch]$ForceInstall
)

$ErrorActionPreference = 'Stop'
$root = git rev-parse --show-toplevel 2>$null
if (-not $root) { throw '请在白守仓库目录内运行此脚本' }

Push-Location $root
try {
  $modulesMarker = Join-Path $root 'node_modules\.modules.yaml'
  $lockfile = Join-Path $root 'pnpm-lock.yaml'
  $needInstall =
    $ForceInstall -or
    (-not (Test-Path $modulesMarker)) -or
    ((Get-Item $lockfile).LastWriteTimeUtc -gt (Get-Item $modulesMarker).LastWriteTimeUtc)

  if ($SkipInstall) {
    Write-Host '已通过 -SkipInstall 跳过依赖安装。'
  }
  elseif (-not $needInstall) {
    Write-Host 'node_modules 与 pnpm-lock.yaml 已同步，跳过重复 install（可传 -ForceInstall 强制执行）。'
  }
  else {
    pnpm install --frozen-lockfile
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  }

  # ── 第一阶段：Fail-Fast 快速门禁 ──
  pnpm format:check
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

  pnpm check:privacy
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

  pnpm sync:check
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

  pnpm audit:cache-invalidation
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

  pnpm lint:css
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

  # ── 第二阶段：Turborepo 并行调度全仓 lint / typecheck / test / mobile 编辑器打包 ──
  # 按逻辑核心数均衡 Turborepo 任务并发与单包 Vitest worker 数，避免全仓冷跑时数十个 worker 互相争抢 CPU 与 NTFS 句柄
  $cpuCount = [Math]::Max(2, [Environment]::ProcessorCount)
  $turboConcurrency = [Math]::Min(4, [Math]::Max(2, [int][Math]::Floor($cpuCount / 4)))
  $prevVitestWorkers = $env:VITEST_MAX_WORKERS
  if (-not $env:VITEST_MAX_WORKERS) {
    $env:VITEST_MAX_WORKERS = [string][Math]::Min(5, [Math]::Max(2, [int][Math]::Floor($cpuCount / $turboConcurrency)))
  }
  try {
    pnpm turbo run lint typecheck test build:diary-editor "--concurrency=$turboConcurrency"
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  }
  finally {
    if ($null -eq $prevVitestWorkers) {
      Remove-Item Env:VITEST_MAX_WORKERS -ErrorAction SilentlyContinue
    }
    else {
      $env:VITEST_MAX_WORKERS = $prevVitestWorkers
    }
  }

  # 单测可能把 better-sqlite3 编成系统 Node ABI；收尾按 Electron ABI 恢复，减少下次开桌面时的重编。
  # 若桌面端正在运行导致文件占用，仅警告：下次 `pnpm dev:desktop` 的 ensure:native 仍会自动重试。
  Write-Host ''
  Write-Host '正在按 Electron ABI 校验/恢复桌面原生模块…'
  pnpm --filter @baishou/desktop run ensure:native
  if ($LASTEXITCODE -ne 0) {
    Write-Host '警告: 未能恢复 Electron 原生模块（常见原因：桌面端正在运行占用 .node）。下次启动桌面端会自动重试。' -ForegroundColor Yellow
  }

  Write-Host ''
  Write-Host '正在校验移动端原生预置（sqlite-vec / 真机 ABI）…'
  pnpm --filter @baishou/mobile run ensure:native
  if ($LASTEXITCODE -ne 0) {
    Write-Host '警告: 移动端原生检查未通过。无设备时多为配置问题；有设备时请 pnpm dev:mobile:clear 重装开发版。' -ForegroundColor Yellow
  }

  Write-Host ''
  Write-Host 'CI 本地检查全部通过。' -ForegroundColor Green
}
finally {
  Pop-Location
}
