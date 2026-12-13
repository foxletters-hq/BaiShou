# 桌面端 Electron E2E 回归指南

本目录提供白守桌面端（Electron）的独立全流程沙盒 E2E 回归套件，与日常 `pnpm test`、`pnpm typecheck`、`pnpm ci:check` 保持清晰隔离，不引入额外 Chromium 浏览器二进制下载负担。

## 为什么采用零重型依赖的 Electron CDP 驱动

- 仓库内已安装 `electron`（`apps/desktop` 依赖），未安装 `playwright` / Chromium 浏览器二进制。
- 本套件直接基于 Node 20+ 原生 `fetch` + `WebSocket` + `node:http` 连接 Electron Chrome DevTools Protocol，在 `os.tmpdir()` 下的 100% 物理隔离临时沙盒中自动走通首次引导、日记与历史时光机、伙伴会话、本地 FTS5 记忆检索、知识图谱与系统设置（含官方云分级预警），零额外锁文件膨胀。
- 严格物理隔离：测试启动时自动分配空闲 CDP 端口（默认 `19333` 起步）并将 `--user-data-dir`、`APPDATA`、`LOCALAPPDATA`、`HOME` 及测试小窝指向 `os.tmpdir()` 临时目录，退出时仅精准终止测试子进程 PID 并清理沙盒目录，绝不触碰本机真实应用进程或用户数据。

## 运行命令

```bash
# 1. 环境自检（校验本地 Electron 二进制、构建产物与显示环境，无需图形界面）
pnpm test:e2e:desktop -- --dry-run

# 2. 附着已运行的开发实例（先在物理屏幕运行 pnpm dev:desktop）：
#    - 快速只读冒烟检查：
pnpm test:e2e:desktop -- --attach
#    - 在运行中开发窗口现场执行全模块无损可视化巡检（新建临时演示小窝，结束后 100% 自动回滚原状）：
pnpm test:e2e:desktop -- --attach --showcase --step-delay=850
#    - 连接本机开发桌面端 (:9333) 与本地开发版 BaiShou-Cloud (:3100) 执行端到端四大深水区真联调
#      （零知识 E2EE 密钥流转、四季兑换码与计费、COS 加密增量同步与云端时光机解密回退、只读宽限期分级警告与
#       5 分钟自动同步退避、15 天注销冷静期、图片附件渲染、伙伴 CRUD、MCP 探活、AI 记忆 CRUD 与全量 ZIP 备份，
#       并在 finally 中 100% 原子无痕恢复宿主原云会话、原小窝与主题配置）：
pnpm test:e2e:desktop -- --attach --deep --step-delay=450

# 3. 独立隔离沙盒启动已构建桌面端并跑通全模块回归
pnpm build:desktop
pnpm test:e2e:desktop

# 4. 前台置顶慢放观赏模式（窗口 1180x760 居中 AlwaysOnTop 浮于顶层，每步停顿可调，虚拟点击不抢宿主机物理鼠标）
pnpm test:e2e:desktop -- --showcase --step-delay=800 --screenshot-dir=./tmp/desktop-e2e-shots

# Linux 无头 CI 环境（需系统已安装 xvfb）：
xvfb-run -a pnpm test:e2e:desktop
```

## 目录说明

- `desktop-e2e.config.mjs`：Electron 二进制解析、空闲 CDP 端口探测与 CLI 参数解析
- `cdp-client.mjs`：持久 WebSocket CDP 会话、虚拟鼠标/键盘派发、PNG 截图与异常监控
- `sandbox-launcher.mjs`：100% 物理隔离 `tmpdir()` 沙盒目录构造、进程启动与 PID 级精准清理
- `mock-official-cloud.mjs`：本地回环 (`127.0.0.1:0`) 官方云 Mock Server（覆盖只读宽限期分级预警场景）
- `dom-helpers.mjs`：可见控件定位、React 受控输入写入与条件等待工具
- `flows/onboarding-and-diary.flow.mjs`：首次引导、主壳导航、日记新建/筛选/搜索与历史版本时光机用例
- `flows/companion-and-memory.flow.mjs`：伙伴会话增删改查、多行输入/模型浮层、AI 记忆 FTS5 与知识图谱用例
- `flows/settings-and-cloud.flow.mjs`：系统设置全标签页、浅色/深色 Token、多小窝隔离与官方云红/琥珀强警告用例
- `deep/`：`:9333 × :3100` 四大深水区全链路真联调模块（`cloud-dev-bridge.mjs`、`deep-host-guard.mjs`、`deep-official-cloud.flow.mjs`、`deep-diary-companion-mcp.flow.mjs`、`deep-mcp.helper.mjs`、`deep-memory-and-backup.flow.mjs`、`deep-cloud-lifecycle-and-runner.mjs`）
- `smoke-regression.e2e.mjs`：套件编排与健康度汇总断言
- `run-desktop-e2e.mjs`：命令行入口
