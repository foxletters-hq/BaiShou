# AI 协作规则入口

动手前先读本文件。这里只说明**当前工作该打开哪一份**，不要通读全部文档。

规则本体始终留在 `docs/1-AI-Code/`。工具专用目录里只放两类东西：本文件给出的**长期提示词**，以及从 [skills/](./skills/) 复制过去的**项目技能**；不要把规则再抄一份进工具配置。

## 版本

当前版本统一用日期 `YYYY-MM-DD` 表示。改动 `3-AI-Prompt.md` 或任一 `skills/<name>/` 后，把对应版本改成当天日期并同步本表。

| 项目                | 源文件                                                                   | 当前版本   |
| ------------------- | ------------------------------------------------------------------------ | ---------- |
| 长期提示词          | [3-AI-Prompt.md](./3-AI-Prompt.md)                                       | 2026-12-13 |
| `baishou-release`   | [skills/baishou-release/SKILL.md](./skills/baishou-release/SKILL.md)     | 2026-12-08 |
| `code-review`       | [skills/code-review/SKILL.md](./skills/code-review/SKILL.md)             | 2026-11-16 |
| `mobile-adb-e2e`    | [skills/mobile-adb-e2e/SKILL.md](./skills/mobile-adb-e2e/SKILL.md)       | 2026-11-29 |
| `ui-design-mockups` | [skills/ui-design-mockups/SKILL.md](./skills/ui-design-mockups/SKILL.md) | 2026-12-13 |

## 按工作打开

| 当前工作                                      | 打开这一份                                                         |
| --------------------------------------------- | ------------------------------------------------------------------ |
| 首次接入、核对与更新提示词和 skills           | 本文件 [§首次接入](#首次接入)                                      |
| 写界面、查现成组件、增删改公开组件            | [../../packages/ui/COMPONENTS.md](../../packages/ui/COMPONENTS.md) |
| 改颜色、顶栏、卡片、弹窗圆角、表单描边与布局  | [2-UI-Theme-Rule.md](./2-UI-Theme-Rule.md)                         |
| 样式方向未定、需要出多版视觉方案让用户挑选    | [skills/ui-design-mockups/](./skills/ui-design-mockups/)           |
| 设计模块、写业务代码、修 Bug、测试与提交      | [1-AI-Code-Rule.md](./1-AI-Code-Rule.md)                           |
| 代码审查、找回归与一致性隐患                  | [skills/code-review/](./skills/code-review/)                       |
| 移动端真机 ADB 全功能实测、官方云与多账号验证 | [skills/mobile-adb-e2e/](./skills/mobile-adb-e2e/)                 |
| 版本升级、本地打包与发布 Release              | [skills/baishou-release/](./skills/baishou-release/)               |

## 本目录结构

| 文档                                       | 说明                                                                                      |
| ------------------------------------------ | ----------------------------------------------------------------------------------------- |
| [1-AI-Code-Rule.md](./1-AI-Code-Rule.md)   | 工程与编码规范：根因准则、模块边界、测试、脱敏、提交与发版前门禁                          |
| [2-UI-Theme-Rule.md](./2-UI-Theme-Rule.md) | UI 语义色、三层表面分层、圆角、边框与设置区布局规范（Token SSOT）                         |
| [3-AI-Prompt.md](./3-AI-Prompt.md)         | 配置到 AI 编码工具里的简短长期指令                                                        |
| [skills/](./skills/)                       | 项目技能源目录（`baishou-release`、`code-review`、`mobile-adb-e2e`、`ui-design-mockups`） |

## 首次接入

1. 核对已安装的指令文件（如 `AGENTS.md`、`.cursor/rules/ai.mdc`、`CLAUDE.md`、`.agents/rules/ai.md`）中的 `本提示词版本：YYYY-MM-DD`，以及已安装 skill 的 `version: YYYY-MM-DD`。一致则跳过，只重装缺失或版本不一致的项。
2. 安装提示词：把 [3-AI-Prompt.md](./3-AI-Prompt.md) 代码块全文写入当前工具读取的项目指令文件（若文件已有用户自定义内容则追加在末尾）。
3. 安装 skills：把 [skills/](./skills/) 下的每个目录复制到当前工具的项目技能目录（`.cursor/skills/`、`.claude/skills/`、`.agents/skills/` 或 `.opencode/skills/`）。这些本地安装产物已被 `.gitignore` 忽略，不要提交。
