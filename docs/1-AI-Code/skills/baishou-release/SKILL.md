---
name: baishou-release
description: Runs BaiShou pre-release local CI (pnpm ci:check), bumps desktop or mobile version, writes clean Chinese release notes, commits, pushes release tags, and builds local artifacts. Use when the user asks to release, ship, bump version, tag, or run the desktop/mobile publish workflow.
version: 2026-12-01
---

# 白守（BaiShou）发版

端到端发版流程：**发版前本地全量 CI（`pnpm ci:check`）** → 升版本并同步生成物 → **撰写中文 Release 说明** → 提交推送 → 打分端 tag →（可选）本地打包。

详细背景见 [reference.md](reference.md) 与 `docs/发版流程.md`。

## 前置条件

- 在仓库根目录执行（`git rev-parse --show-toplevel`）
- 日常编码与推送不跑全量 CI，但**正式发版前必须在本地完整跑通 `pnpm ci:check`**
- 发版前无未提交的无关改动；若有，先处理或向用户确认
- **仅当用户明确要求**时才执行 `git commit` / `git push` / 打 tag

## 工作流

复制进度清单并逐项完成：

```
发版进度：
- [ ] 1. 发版前本地全量 CI 通过（pnpm ci:check）
- [ ] 2. 确认发版平台与新版本号
- [ ] 3. 更新 version.json 并执行 pnpm sync
- [ ] 4. 撰写中文 Release 更新说明（releases/notes/）
- [ ] 5. 提交并同步至发版仓库 main
- [ ] 6. 打分端 tag 并推送
- [ ] 7. （按需）本地打包验证
```

### 1. 发版前本地全量 CI

```powershell
cd <repo-root>
pnpm ci:check
```

失败则修复后重跑，直到退出码为 `0`。**不要**用 `--no-verify` 跳过检查。

### 2. 确认平台与版本号

与用户确认：

1. **发版平台**：`desktop`（Windows）或 `mobile`（Android），或两端同时发版
2. **新版本号**（semver，如 `2.0.0`）

读取当前版本：

```powershell
# desktop
node -p "require('./apps/desktop/src/version.json').version"
# mobile
node -p "JSON.stringify(require('./apps/mobile/src/version.json'))"
```

**版本规则**：

| 平台    | 文件                            | 字段                                                   |
| ------- | ------------------------------- | ------------------------------------------------------ |
| desktop | `apps/desktop/src/version.json` | `version`                                              |
| mobile  | `apps/mobile/src/version.json`  | `version` + `versionCode`（**必须 +1**，覆盖安装依据） |

两端版本号独立；仅在两端 `version` 完全一致且确认双端齐发时才使用 `release:tag all`。

### 3. 更新版本并同步

修改选定平台的 `version.json` 后执行：

```powershell
pnpm sync
node scripts/sync-app-version.mjs --check
pnpm ci:check
```

### 4. 撰写中文 Release 更新说明

#### 4.1 提取提交摘要

```powershell
pnpm release:notes -- --platform mobile --version 2.0.0
# 或 desktop
pnpm release:notes -- --platform desktop --version 2.0.0
```

#### 4.2 写入说明文件

路径：`releases/notes/{platform}-{version}.md`

**撰写要求**（用自然简洁的中文，面向终端用户）：

1. **3～6 条**更新亮点，合并相近改动，避免堆砌技术黑话或 commit hash
2. **不要**写贡献者 `@` 列表或致谢套话（项目为独立维护，不接受外部 PR）
3. **不要**手写「各平台下载」表格（发版脚本会自动拼接各端最新下载直链与官网入口）
4. 严格遵守隐私与数据脱敏规范，不包含任何本机路径或私人信息

#### 4.3 预览完整 Release 正文（可选）

```powershell
node scripts/compose-release-body.mjs --scope desktop --version 2.0.0 --append false
```

### 5. 提交并推送

提交说明使用中文，单次改动超过 30 个文件时先重新审查再分批提交：

```
chore(release): 升级 desktop 版本至 2.0.0
```

### 6. 打分端 Tag 并推送

在公开仓库 `foxletters-hq/BaiShou` 的 `main` 分支同步最新发版提交后：

```powershell
# 预览
pnpm release:tag desktop
pnpm release:tag mobile

# 创建并推送（触发 GitHub Actions Build & Release）
pnpm release:tag desktop --push
pnpm release:tag mobile --push
```

### 7. 本地打包（按需）

| 平台    | 命令                       | 产物                                                  |
| ------- | -------------------------- | ----------------------------------------------------- |
| desktop | `pnpm release:desktop:win` | `apps/desktop/dist/BaiShou-v{版本}-Windows-Setup.exe` |
| mobile  | `pnpm release:android`     | `release/BaiShou-v{版本}-Android.apk`                 |

## 发版后自检

- [ ] GitHub Release 正文含各平台下载表 + 官网链接 + 中文更新亮点
- [ ] GitHub Release 附件含版本化文件名 + 固定别名，且已同步至 `dl.foxletters.com`
- [ ] `releases/channel.json` 已自动更新
- [ ] 客户端「检查更新」可识别新版本

## 禁止事项

- 不要在未通过本地 `pnpm ci:check` 时升版本或打 tag
- 不要跳过 mobile 的 `versionCode` 递增
- 不要未经用户确认就提交、推送或打 tag
