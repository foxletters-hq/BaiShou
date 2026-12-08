# 发版参考

## 关键路径

| 用途                 | 路径 / 命令                                               |
| -------------------- | --------------------------------------------------------- |
| 桌面版本清单         | `apps/desktop/src/version.json`                           |
| 移动版本清单         | `apps/mobile/src/version.json`（含 `versionCode`）        |
| Release 说明草稿     | `releases/notes/{mobile\|desktop}-{version}.md`           |
| 提取提交摘要         | `pnpm release:notes -- --platform mobile --version 2.0.0` |
| 预览 Release 正文    | `node scripts/compose-release-body.mjs`                   |
| 版本同步脚本         | `scripts/sync-app-version.mjs`（含于 `pnpm sync`）        |
| 双仓打 tag 入口      | `scripts/release-tag.mjs` → `pnpm release:tag`            |
| 公开仓无历史快照模块 | `scripts/publish-public.mjs`（由 `release-tag.mjs` 调用） |
| 发版前本地全量 CI    | `pnpm ci:check` → `scripts/ci-check.ps1` / `ci-check.sh`  |
| 发版构建工作流       | `.github/workflows/release.yml`                           |
| 下载清单             | `releases/channel.json`（同步至 `dl.foxletters.com`）     |
| 发版与打包文档       | `docs/发版流程.md`                                        |
| 私有开发仓           | https://github.com/foxletters-hq/BaiShou-Dev              |
| 公开仓库             | https://github.com/foxletters-hq/BaiShou                  |
| 官网                 | https://foxletters.com                                    |

## 双仓同步与 Tag 发布机制

- 日常编码与推送免跑全量 CI；正式发版前在本地运行 `pnpm ci:check`
- `pnpm release:tag <mobile|desktop|all>` 默认执行 **dry-run 预演**（校验 `main` 分支、工作区干净、`pnpm sync:check`、严格隐私门禁、`releases/notes/` 非空，并回显更新说明与自上一公开版本以来的新增提交）
- `pnpm release:tag <mobile|desktop|all> --push` 默认一次性完成**双仓同步**：
  1. 推送私有开发仓 `foxletters-hq/BaiShou-Dev` 的 `main` 与指向开发仓真实 `HEAD` 的分端 tag；
  2. 基于开发仓 `HEAD^{tree}` 生成 **`parents=[]` 无历史 orphan 单快照**（Author/Committer 强制覆写为 `Foxletters <noreply@foxletters.com>`，提交说明 `feat: 白守 (BaiShou) v{version} 正式发布`），本地二次安全断言通过后强推公开仓 `foxletters-hq/BaiShou` 的 `main`，再逐个推送指向该 orphan 快照的公开仓分端 lightweight tag；
  3. 生成公开仓快照前自动拉取公开仓当前 `main` 的 `releases/channel.json` 做防回退合并，确保单端发版或 CI 构建空窗期不回退另一端版本，同时保留开发仓同版本协议更新；
  4. 零本机 remote 配置依赖（内置公开仓地址，支持 `BAISHOU_DEV_REMOTE` / `BAISHOU_PUBLIC_REMOTE` 覆盖）；极端内部测试需要跳过公开仓时可追加 `--dev-only`。
- `Build & Release` 工作流的 tag 自动触发仅在公开仓 `foxletters-hq/BaiShou` 生效，私有开发仓 `BaiShou-Dev` 推送 tag 不会误触发公开发版
- `mobile/v*` → 构建并发布 Android；`desktop/v*` → 构建并发布 Windows
- GitHub Release 展示版本统一取 `v{max(mobile.version, desktop.version)}`，双端产物合并到同一条 Release，由 `softprops/action-gh-release` 自动挂载 `v{display}` tag，并自动同步 `releases/channel.json` 与腾讯云 COS CDN
