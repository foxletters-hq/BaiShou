#!/usr/bin/env bash
# 在克隆目录内任意位置执行均可；自动定位仓库根目录
# 本地与 GitHub Actions 使用同一套检查（见 .github/workflows/ci.yml）
# 支持参数：--skip-install 跳过依赖校验；--force-install 强制重跑 pnpm install
set -euo pipefail

root="$(git rev-parse --show-toplevel 2>/dev/null)" || {
  echo '请在白守仓库目录内运行此脚本' >&2
  exit 1
}

cd "$root"

skip_install=false
force_install=false
for arg in "$@"; do
  case "$arg" in
    --skip-install) skip_install=true ;;
    --force-install) force_install=true ;;
  esac
done

# 与 GitHub Actions 一致使用 Node 22（避免 better-sqlite3 等原生模块 ABI 不匹配）
ci_node_major=22
if [ "$(node -p "process.versions.node.split('.')[0]")" != "$ci_node_major" ]; then
  if [ -n "${NVM_DIR:-}" ] && [ -s "$NVM_DIR/nvm.sh" ]; then
    # shellcheck source=/dev/null
    . "$NVM_DIR/nvm.sh"
  elif [ -s "$HOME/.nvm/nvm.sh" ]; then
    # shellcheck source=/dev/null
    . "$HOME/.nvm/nvm.sh"
  fi
  if command -v nvm >/dev/null 2>&1; then
    nvm use "$ci_node_major" >/dev/null 2>&1 || true
  fi
fi
if [ "$(node -p "process.versions.node.split('.')[0]")" != "$ci_node_major" ]; then
  echo "警告: CI 使用 Node ${ci_node_major}，当前为 $(node -v)。请切换后再跑，否则原生依赖测试可能失败。" >&2
fi

if [ "$skip_install" = true ]; then
  echo '已通过 --skip-install 跳过依赖安装。'
elif [ "$force_install" = false ] && [ -f node_modules/.modules.yaml ] && [ ! pnpm-lock.yaml -nt node_modules/.modules.yaml ]; then
  echo 'node_modules 与 pnpm-lock.yaml 已同步，跳过重复 install（可传 --force-install 强制执行）。'
else
  pnpm install --frozen-lockfile
fi

# ── 第一阶段：Fail-Fast 快速门禁 ──
pnpm format:check
pnpm check:privacy
pnpm sync:check
pnpm audit:cache-invalidation
pnpm lint:css

# ── 第二阶段：Turborepo 并行调度全仓 lint / typecheck / test / mobile 编辑器打包 ──
# 按逻辑核心数均衡 Turborepo 任务并发与单包 Vitest worker 数，避免全仓冷跑时过度争抢 CPU 与磁盘 I/O
cpu_count="$(node -p "Math.max(2, require('node:os').availableParallelism())")"
turbo_concurrency=$(( cpu_count / 4 ))
if [ "$turbo_concurrency" -lt 2 ]; then turbo_concurrency=2; fi
if [ "$turbo_concurrency" -gt 4 ]; then turbo_concurrency=4; fi
vitest_workers="${VITEST_MAX_WORKERS:-$(( cpu_count / turbo_concurrency ))}"
if [ "$vitest_workers" -lt 2 ]; then vitest_workers=2; fi
if [ "$vitest_workers" -gt 5 ]; then vitest_workers=5; fi
VITEST_MAX_WORKERS="$vitest_workers" pnpm turbo run lint typecheck test build:diary-editor "--concurrency=${turbo_concurrency}"

# 单测可能把 better-sqlite3 编成系统 Node ABI；收尾按 Electron ABI 恢复，减少下次开桌面时的重编。
# 若桌面端正在运行导致文件占用，仅警告：下次 `pnpm dev:desktop` 的 ensure:native 仍会自动重试。
echo ''
echo '正在按 Electron ABI 校验/恢复桌面原生模块…'
if ! pnpm --filter @baishou/desktop run ensure:native; then
  echo "警告: 未能恢复 Electron 原生模块（常见原因：桌面端正在运行占用 .node）。下次启动桌面端会自动重试。" >&2
fi

echo ''
echo '正在校验移动端原生预置（sqlite-vec / 真机 ABI）…'
if ! pnpm --filter @baishou/mobile run ensure:native; then
  echo "警告: 移动端原生检查未通过。无设备时多为配置问题；有设备时请 pnpm dev:mobile:clear 重装开发版。" >&2
fi

echo ''
echo 'CI 本地检查全部通过。'
