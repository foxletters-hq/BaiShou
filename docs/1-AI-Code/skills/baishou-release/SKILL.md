---
name: baishou-release
description: Runs BaiShou pre-release local CI (pnpm ci:check), bumps desktop or mobile version, writes clean Chinese release notes, commits, pushes dual-repo release tags (private dev repo + orphan history-free public snapshot), and builds local artifacts. Use when the user asks to release, ship, bump version, tag, or run the desktop/mobile publish workflow.
version: 2026-12-08
---

# 白守（BaiShou）发版

端到端双仓发版流程：**发版前本地全量 CI（`pnpm ci:check`）** → 升版本并同步生成物 → **撰写并复核中文 Release 说明** → 提交并预演核对 → **一键双仓推送（开发仓 + 公开仓无历史快照与分端 tag 触发 CI）** →（可选）本地打包与发布后核验。

详细背景见 [reference.md](reference.md) 与 `docs/发版流程.md`。

## 前置条件与执行铁律

- 在私有开发仓 `foxletters-hq/BaiShou-Dev` 根目录且处于 `main` 分支执行（`git rev-parse --show-toplevel`）
- 日常编码与推送不跑全量 CI，但**正式发版前必须在本地完整跑通 `pnpm ci:check`**
- 发版前无未提交的无关改动；若有，先处理或向用户确认
- **未经用户明确指令，绝不擅自 `git commit` / `git push` / 打 tag / 推送公开仓**
- **发版内容前置确认**：若自上一公开版本以来的提交区间内包含不确定是否对外公开的新特性、内部实验或半成品，**必须先向用户列出清单确认**，并在确认后从 `releases/notes/` 中隐藏不公开项
- **一旦用户明确要求“推送 tag / 发版”**：直接执行标准命令 `pnpm release:tag <mobile|desktop|all> --push`，脚本会自动同步开发仓与公开仓（无历史 orphan 快照 + 官方作者身份 + 公开仓分端 tag 触发 GitHub Actions），**不要**再询问“是否/如何推送公开仓”，也**不要**手动 `git remote add public`

## 工作流

复制进度清单并逐项完成：

```
发版进度：
- [ ] 1. 发版前本地全量 CI 通过（pnpm ci:check）
- [ ] 2. 确认发版平台、新版本号与拟公开特性清单
- [ ] 3. 更新 version.json 并执行 pnpm sync
- [ ] 4. 撰写并确认中文 Release 更新说明（releases/notes/）
- [ ] 5. 提交发版变更至开发仓 main，并运行 pnpm release:tag 预演复核
- [ ] 6. 执行 pnpm release:tag <platform> --push 一次性双仓同步与触发公开仓 CI
- [ ] 7. 验证双仓提交/tag、公开仓无历史身份及 GitHub Actions 运行状态
```

### 1. 发版前本地全量 CI

```powershell
cd <repo-root>
pnpm ci:check
```

失败则修复后重跑，直到退出码为 `0`。**不要**用 `--no-verify` 跳过检查。

### 2. 确认平台、版本号与公开范围

与用户确认：

1. **发版平台**：`desktop`（Windows）或 `mobile`（Android），或两端同时发版（`all`）
2. **新版本号**（semver，如 `2.0.15`）
3. **拟公开范围**：排查自上一公开版本 tag 以来新增提交中是否存在暂不公开的特性或实验项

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
pnpm release:notes -- --platform mobile --version 2.0.15
# 或 desktop
pnpm release:notes -- --platform desktop --version 2.0.15
```

#### 4.2 写入说明文件

路径：`releases/notes/{platform}-{version}.md`

**撰写要求**（用自然简洁的中文，面向终端用户）：

1. **3～6 条**更新亮点，合并相近改动，避免堆砌技术黑话或 commit hash
2. **不要**写入用户要求隐藏或尚未公开的内部特性
3. **不要**写贡献者 `@` 列表或致谢套话（项目为独立维护，不接受外部 PR）
4. **不要**手写「各平台下载」表格（发版脚本会自动拼接各端最新下载直链与官网入口）
5. 严格遵守隐私与数据脱敏规范，不包含任何本机路径或私人信息

#### 4.3 预览完整 Release 正文（可选）

```powershell
node scripts/compose-release-body.mjs --scope desktop --version 2.0.15 --append false
```

### 5. 提交发版变更并运行预演

提交说明使用中文，单次改动超过 30 个文件时先重新审查再分批提交：

```
chore(release): 升级桌面端与移动端至 v2.0.15 并更新发版日志
```

先跑不带 `--push` 的预演（dry-run），自动完成 `main` 分支、工作区干净、`pnpm sync:check`、严格隐私门禁、`releases/notes/` 非空校验，并打印完整 Release Notes 与自上一公开版本以来的新增 commit 清单：

```powershell
pnpm release:tag desktop
pnpm release:tag mobile
# 或双端同版本齐发
pnpm release:tag all
```

### 6. 双仓同步推送并触发公开发版

确认用户已明确下达“推送 tag / 发版”指令后，直接执行带 `--push` 的标准命令：

```powershell
# 正式双仓发布（默认同步：开发仓 main+tag + 公开仓无历史快照 main+tag 触发 CI）
pnpm release:tag desktop --push
pnpm release:tag mobile --push
# 两端版本号一致时双端齐发
pnpm release:tag all --push

# 仅同步私有开发仓备份（极端内部测试用，不推公开仓、不触发公开发版）
pnpm release:tag all --push --dev-only
```

脚本内置安全保障（`scripts/publish-public.mjs`）：

- 开发仓 `foxletters-hq/BaiShou-Dev`：普通快进推送 `main`，并推送指向开发仓真实 `HEAD` 的分端 tag；
- 公开仓 `foxletters-hq/BaiShou`：自动基于 `HEAD^{tree}` 生成 `parents=[]` 无历史 orphan 单快照（Author/Committer 强制覆写为 `Foxletters <noreply@foxletters.com>`，并智能合并保留公开仓较新的 `releases/channel.json`），经本地二次安全验真后强推 `main`，再逐个推送指向该 orphan 快照的分端 lightweight tag 触发 `Build & Release`。

### 7. 本地打包（按需）

| 平台    | 命令                       | 产物                                                  |
| ------- | -------------------------- | ----------------------------------------------------- |
| desktop | `pnpm release:desktop:win` | `apps/desktop/dist/BaiShou-v{版本}-Windows-Setup.exe` |
| mobile  | `pnpm release:android`     | `release/BaiShou-v{版本}-Android.apk`                 |

## 发版后自检

- [ ] 私有开发仓 `main` 与分端 tag 指向最新开发仓 commit
- [ ] 公开仓 `main` 与分端 tag 均为 `parents=[]` orphan 快照、作者为 `Foxletters <noreply@foxletters.com>`、无私有历史泄露
- [ ] `gh run list -R foxletters-hq/BaiShou --limit 5` 显示对应分端 `Build & Release` 已触发且正常运行（非 `skipped`）
- [ ] GitHub Release 正文含各平台下载表 + 官网链接 + 中文更新亮点（无隐藏特性泄露）
- [ ] GitHub Release 附件含版本化文件名 + 固定别名，且已同步至 `dl.foxletters.com`
- [ ] `releases/channel.json` 已自动更新，客户端「检查更新」可识别新版本

## 禁止事项

- 不要在未通过本地 `pnpm ci:check` 时升版本或打 tag
- 不要跳过 mobile 的 `versionCode` 递增
- 不要未经用户确认就提交、推送或打 tag
- **绝对禁止**手工把指向开发仓带父提交历史 commit 的 tag 直接推送到公开仓 `foxletters-hq/BaiShou`
