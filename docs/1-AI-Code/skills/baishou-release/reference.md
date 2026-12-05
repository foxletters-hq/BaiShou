# 发版参考

## 关键路径

| 用途              | 路径 / 命令                                               |
| ----------------- | --------------------------------------------------------- |
| 桌面版本清单      | `apps/desktop/src/version.json`                           |
| 移动版本清单      | `apps/mobile/src/version.json`（含 `versionCode`）        |
| Release 说明草稿  | `releases/notes/{mobile\|desktop}-{version}.md`           |
| 提取提交摘要      | `pnpm release:notes -- --platform mobile --version 2.0.0` |
| 预览 Release 正文 | `node scripts/compose-release-body.mjs`                   |
| 版本同步脚本      | `scripts/sync-app-version.mjs`（含于 `pnpm sync`）        |
| 打 tag 脚本       | `scripts/release-tag.mjs` → `pnpm release:tag`            |
| 发版前本地全量 CI | `pnpm ci:check` → `scripts/ci-check.ps1` / `ci-check.sh`  |
| 发版构建工作流    | `.github/workflows/release.yml`                           |
| 下载清单          | `releases/channel.json`（同步至 `dl.foxletters.com`）     |
| 发版与打包文档    | `docs/发版流程.md`                                        |
| 公开仓库          | https://github.com/foxletters-hq/BaiShou                  |
| 官网              | https://foxletters.com                                    |

## Tag 与发布机制

- 日常编码与推送免跑全量 CI；正式发版前在本地运行 `pnpm ci:check`
- `Build & Release` 工作流的 tag 自动触发仅在公开仓 `foxletters-hq/BaiShou` 生效，私有开发仓 `BaiShou-Dev` 推送 tag 不会误触发公开发版
- `mobile/v*` → 构建并发布 Android；`desktop/v*` → 构建并发布 Windows
- GitHub Release 展示版本统一取 `v{max(mobile.version, desktop.version)}`，双端产物合并到同一条 Release，并自动同步 `releases/channel.json` 与腾讯云 COS CDN
