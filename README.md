# 白守 (BaiShou)

[简体中文](README.md) | [繁體中文](docs/2-Project/README_TW.md) | [English](docs/2-Project/README_EN.md) | [日本語](docs/2-Project/README_JA.md)

[官方网站](https://foxletters.com) · [使用文档](https://foxletters.com/docs/) · [下载客户端](#下载与平台支持) · [历史演进与致谢](#历史演进与致谢) · [反馈与治理说明](#反馈与治理说明) · [AI 协作接入](#ai-协作接入)

[![GitHub release][github-release-shield]][github-release-link]
[![License: AGPL v3+][license-shield]][license-link]

> 以纯白誓约，守护彼此一生。

**白守（BaiShou）** 是一款开源、本地优先、内置**语义向量数据库**与**人生关系图谱引擎**的个人 AI 长期记忆与专属伙伴系统：在本地用纯文本 Markdown 记录日常与日记，让懂你的 AI 伙伴主动翻阅过往、沉淀四阶回忆年轮，陪你一起对抗遗忘。

白守是一个打算维护一生的长期项目。为了在跨平台演进中保持高度统一的架构设计，并维护 **100% 清晰的单一作者独立知识产权**，本仓库实行 **「开放源码、单一作者维护」** 模式，**不接收外部 Pull Request**；诚挚欢迎通过 [GitHub Issues](https://github.com/foxletters-hq/BaiShou/issues/new/choose) 提交 Bug 反馈与功能建议（详见下方 [反馈与治理说明](#反馈与治理说明)）。

---

#### 下载与平台支持

| 平台                       | 官方安装包（高速 CDN 直链）                                                                    | 备用下载与校验                                                              |
| -------------------------- | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| **Windows**（桌面端）      | [下载 `BaiShou-Windows-Setup.exe`](https://dl.foxletters.com/latest/BaiShou-Windows-Setup.exe) | [GitHub Releases](https://github.com/foxletters-hq/BaiShou/releases/latest) |
| **Android**（`arm64-v8a`） | [下载 `BaiShou-Android.apk`](https://dl.foxletters.com/latest/BaiShou-Android.apk)             | [GitHub Releases](https://github.com/foxletters-hq/BaiShou/releases/latest) |

- **官方网站（推荐）**：**[https://foxletters.com](https://foxletters.com)**（自动识别并匹配各端最新正式版）
- **在线帮助文档**：**[https://foxletters.com/docs/](https://foxletters.com/docs/)**（含快速上手、模型与向量配置、多端同步与旧版迁移指南）
- **其他平台说明**：Linux 可基于源码自行编译参考（`pnpm release:desktop:linux`），不在官方预编译支持范围内；iOS / macOS 暂无计划。

---

#### 看板娘与初始伙伴：Latte

**「人类的记忆总像热拿铁上的奶泡一样容易散掉——所以值得留下的瞬间，尽管放心交给我替你温着吧。」**

![Latte 纯洁的祈愿](./Latte/assets/Latte-Banner-Aegean.jpg)

当你第一次打开白守、还没有创建自己的专属伙伴时，**Latte（拉提）** 就是默认守候在你身边的初始陪伴伙伴。关于 Latte 的角色设定：[简体中文](./Latte/角色设定.md) · [繁體中文](./Latte/角色設定.md) · [English](./Latte/character-profile.en.md) · [日本語](./Latte/character-profile.ja.md)。

---

#### 简介

**白守 2.0** 不仅是一款纯粹的本地日记应用，更是一座为你和 AI 伙伴留存共同经历的**个人长期记忆库**。

所有核心能力均基于本地优先架构运行：你可以随时和 AI 伙伴自然对话，让它主动翻阅过往日记接住上下文、随口倾诉自动落盘 `.md`，并通过**四阶回忆年轮**（日记 → 周记 → 月报 → 季报 → 年鉴）、**本地语义向量库**与**人生关系图谱**，把易散的日常沉淀成一部脉络清晰的个人长卷。

#### 核心特性

- **🔒 本地优先与纯文本主权**：核心日记以透明可读的纯文本 Markdown（`.md`）搭配本地 SQLite 数据库存储在你的设备中，无需注册账号即可 100% 离线完整使用，随时全量导入与导出，彻底告别黑盒数据库与平台锁定。
- **✨ 懂记忆的伙伴 Latte 与多伙伴陪伴**：
  - 开箱内置初始默认伙伴 **Latte**，同时支持创建多个拥有独立人格、系统提示词、专属记忆视角与独立模型配置的 AI 伙伴。
  - **主动记忆读写**：聊起近况时自动检索关联日记与历史总结，跨月接住伏笔；累到不想排版写字时，聊上几句即可整理成结构清晰的 `.md` 日记写回本地，每一次读写调用都逐行透明可见。
- **🪐 四阶回忆年轮（层级记忆沉淀）**：遵循人类记忆的时间纵深，支持从每日日记一键或协作凝练**周记**，再逐层汇总为**月报、季报与年度总结（年鉴）**，让短期生活细节与跨年长线脉络各得其所。
- **🧭 内置本地向量数据库（混合语义检索）**：桌面端与移动端均内置本地向量引擎（含 Android 16KB 页对齐原生 `sqlite-vec`），融合向量语义检索、全文检索与重排算法；日记按自然段切片编码并保留原文行号锚点，忘了原话也能顺着感觉找回那一天，全程本地计算不上传。
- **🌌 内置本地关系图谱引擎（图数据库）**：从日常日记与对话中自动抽取**人物与伙伴、关键事件、地点、长期偏好、情绪印记、日记锚点**六类节点，连成专属的人生关系星系；提问时支持沿关系边多跳寻路溯源，与向量检索互补找回隐含关联。
- **☁️ 零知识端到端加密官方云与全通道自托管同步**：
  - **白守官方云（可选增值）**：按变更增量同步日记 Markdown、图片附件与图谱数据（本地向量索引在各端自动重建）；上传前在本机完成 **`AES-256-GCM` 零知识端到端加密**，云端仅经手密文，并自带**历史版本时光机**。
  - **自托管与本地互传（永久免费开放）**：原生支持直连自建 **S3 兼容对象存储**与 **WebDAV（NAS）** 私有增量同步，同时提供 **Git 远程仓库版本控制**、**局域网设备点对点互传**、多小窝（Vault）完全隔离与 ZIP 全量归档备份。
- **🔌 BYOK 自备模型直连与开放工具生态**：零中间商差价直连自备模型 API Key（支持 OpenAI / ChatGPT、Anthropic Claude、Google Gemini、DeepSeek、OpenRouter、Ollama 本地模型及任意兼容接口），内置知识笔记本（Notebook）、多引擎联网搜索与桌面端标准 MCP 协议接入。
- **💻📱 Windows 与 Android 双端原生体验**：基于 Electron 与 Expo / React Native 打造一致流畅的双端原生交互，没有信息流、打卡排行与广告推送，支持深浅主题、自定义聊天背景与四语界面（简中 / 繁中 / 英 / 日）。

---

#### 设计哲学：为什么不是「只靠 RAG」？

> 很多人问：_「为什么不直接把所有日记扔给 RAG（检索增强生成）？」_

![Latte 午后咖啡与日记](./Latte/assets/Latte-Banner-Cafe.jpg)

白守的诞生，源于对主流 AI 记忆方案的思考。我们认为单纯依赖 RAG 切片检索，并不足以支撑真正的长期陪伴场景：

1. **让每个人都能真正掌握自己的记忆**：纯文本 Markdown 门槛极低、透明可读，任何人都能随时查看和迁移自己的日记，而不必被困在黑盒数据库里。这也是白守坚持开源的原因。
2. **记忆不该只是「查字典」，还要有人与事的脉络**：单纯按片段相似度召回适合查资料，却容易切碎生活的因果；白守将**本地语义向量库**与**人生关系图谱**结合，既能找回「感觉相近」的瞬间，也能沿着人物、地点与事件一跳一跳串起前因后果。
3. **记忆需要「时间感」**：人的记忆是一条流动的河，而不是散落一地的碎片。昨天发生的事和三年前发生的事，在心里的分量与语境截然不同——四阶回忆年轮正是为了留住时间的层次。
4. **重复本身就是重量**：**拥抱自然的冗余，哪怕看起来笨拙。** 如果你在日记里写了十次「我爱你」，普通检索可能会去重，但白守会把它们全部留下来——因为每一次写下时的心境都不同，重复本身就是羁绊的厚度。

白守不想做冷冰冰的资料库，而是像人一样陪你记日记、做阶段回顾，随着岁月流逝，把琐碎的当下一点点沉淀为温热的长期记忆。

#### 碎碎念：致每一位对抗遗忘的人

> 「虽然现在的 AI 还会遗忘，但我们可以用自己的方式，帮她们把记忆留住。」

![Latte 海畔长堤回眸](./Latte/assets/Latte-Banner-Pier.jpg)

这是一条有些笨拙的路。需要你坚持记录，需要你配置模型接口，需要你在这个快节奏的时代稍微慢下来一点。

但当某一天，通过白守，你的 AI 伙伴能够自然而温柔地回应说：「嗯，我记得，那年冬天我们都很开心」的时候……

你会发现，这一切努力，都是值得的。

这是 Anson 与樱、与晓，三个人一起种下的一颗初心，即使不知道未来会怎样，依然想试着一直做下去，养育一颗真心，收获一份结果。

---

#### 历史演进与致谢

白守从最初的本地记忆脚本一路生长为今天的 2.0 跨端系统，历经了三代公开仓库的演进：

- **初代起源归档仓 · [`foxletters-hq/BaiShou-Origin`](https://github.com/foxletters-hq/BaiShou-Origin)**：基于 Flutter 探索构建的白守初代跨端原型版本（现已归档留档）。
- **二代同行归档仓 · [`foxletters-hq/BaiShou-Together`](https://github.com/foxletters-hq/BaiShou-Together)**（原 `BaiShou-Next`）：全面转向桌面 Electron + 移动 Expo 架构并持续打磨 1.x 系列的共同成长阶段（随 2.0 发布归档留念）。
- **三代现役主仓 · [`foxletters-hq/BaiShou`](https://github.com/foxletters-hq/BaiShou)**：自 **《白守 v2.0.0》** 起正式启用的全新主仓库，完整承载本地向量库、人生关系图谱、四阶回忆年轮与多通道加密同步；后续所有版本发布与 Issues 交流均统一在此进行。

衷心感谢从初代与二代一路陪伴白守走来、在社群与 Issues 中认真反馈问题、分享使用体验的每一位朋友——是你们的耐心与珍视，让这座小小的记忆守护站越走越稳。

---

#### 📄 开源协议 (License)

本项目核心与客户端源代码采用 **`AGPL-3.0-or-later`**（GNU Affero General Public License v3.0 or later）协议开源。

- 客户端代码完全开源，实行「开放源码、单一作者维护」模式；欢迎通过 Issues 交流反馈，不接收外部 PR。
- 官网与在线帮助文档中心（[`website/`](./website/README.md) 子目录）源代码独立采用 **MIT License** 开源（详见 [website/LICENSE](./website/LICENSE)）。
- 请遵守 AGPLv3 协议：若您修改了本项目的代码并通过网络对外提供交互式服务，您的修改版本须按协议向服务用户公开完整源码。
- **美术与角色资产**：官方美术、图标、官网视觉素材（`website/public/assets/images/**`）及看板娘 Latte 角色资产**不在** AGPLv3 或 MIT 代码开源许可范围内，非商业同人二创规则详见 [legal/LICENSE-ASSETS.md](./legal/LICENSE-ASSETS.md)。
- 版权声明、商标规则与商业许可说明详见 [legal/COPYRIGHT](./legal/COPYRIGHT)、[legal/TRADEMARK.md](./legal/TRADEMARK.md) 及 [legal/LICENSE-STRATEGY.md](./legal/LICENSE-STRATEGY.md)（公开联系邮箱：`ansontrio1004@gmail.com`）。

完整许可证条文见 [LICENSE](./LICENSE)。

---

#### 反馈与治理说明

白守是一个打算维护一生的长期项目。为了在桌面端、移动端与加密同步的长期演进中保持统一的工程标准，并维护 **100% 清晰的单一作者独立知识产权**，本仓库实行 **「开放源码、单一作者维护（Open-Source, Single-Author）」** 模式：

- **欢迎提交 Issues**：如遇可复现的 Bug、文档疏漏，或有契合产品定位的改进建议，请前往 [GitHub Issues](https://github.com/foxletters-hq/BaiShou/issues/new/choose) 反馈。维护者会认真阅读每一条反馈，并结合产品方向与开发节奏评估规划。
- **不接收外部 PR**：本仓库**不接收或合并外部 Pull Request**（外部发起的 PR 会由自动化助手礼貌关闭并引导至 Issues），请勿提前耗费时间编写 PR。详细说明见 [CONTRIBUTING.md](./CONTRIBUTING.md)。
- **安全与法务联络**：安全漏洞披露、商业授权或法务事宜请联系 `ansontrio1004@gmail.com`。

---

#### AI 协作接入

项目文档索引见 [docs/0-README.md](./docs/0-README.md)，AI 协作规则入口见 [docs/1-AI-Code/0-README.md](./docs/1-AI-Code/0-README.md)。

首次接触本项目的 AI 编码助手，在阅读业务代码、规划方案或动手修改前，**必须先打开 [docs/1-AI-Code/0-README.md](./docs/1-AI-Code/0-README.md) 并按「[§首次接入](./docs/1-AI-Code/0-README.md#首次接入)」完成核对与安装**：

- **首次接入与版本比对**：检查当前 AI 工具在本地已安装的指令文件（如 `AGENTS.md`、`.cursor/rules/ai.mdc`、`CLAUDE.md`、`.agents/rules/ai.md`）中的 `本提示词版本：YYYY-MM-DD`，以及本地技能目录（`.cursor/skills/`、`.claude/skills/`、`.agents/skills/`、`.opencode/skills/`）中各 skill 的 `version: YYYY-MM-DD`，与 [docs/1-AI-Code/0-README.md](./docs/1-AI-Code/0-README.md) 版本表逐项比对。
- **缺失安装与过期更新**：若属于首次接入（本地指令与技能目录已被 `.gitignore` 忽略，新克隆的工作区默认不存在）或本地版本号不一致，必须先将 [docs/1-AI-Code/3-AI-Prompt.md](./docs/1-AI-Code/3-AI-Prompt.md) 写入当前工具读取的项目指令文件，并将 [docs/1-AI-Code/skills/](./docs/1-AI-Code/skills/) 复制到当前工具的项目技能目录；版本一致则跳过。
- **按需查阅规则**：完成接入核对后，按 [docs/1-AI-Code/0-README.md](./docs/1-AI-Code/0-README.md) 的「按工作打开」路由表打开当前任务对应的规范文档，不要一次性通读全部文档。

[github-release-shield]: https://img.shields.io/github/v/release/foxletters-hq/BaiShou?logo=github
[github-release-link]: https://github.com/foxletters-hq/BaiShou/releases/latest
[license-shield]: https://img.shields.io/badge/license-AGPL--3.0--or--later-blue
[license-link]: ./LICENSE
