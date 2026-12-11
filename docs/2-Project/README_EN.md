# BaiShou (白守)

[简体中文](../../README.md) | [繁體中文](README_TW.md) | [English](README_EN.md) | [日本語](README_JA.md)

[Official Website](https://foxletters.com) · [Documentation](https://foxletters.com/en/docs/) · [Download](#download--platform-support) · [Evolution & Acknowledgements](#evolution--acknowledgements) · [Feedback & Governance](#feedback--governance) · [AI Collaboration Setup](#ai-collaboration-setup)

[![GitHub release][github-release-shield]][github-release-link]
[![License: AGPL v3+][license-shield]][license-link]

> A pure white vow, guarding each other for a lifetime.

**BaiShou (白守)** is an open-source, local-first **personal AI long-term memory & companion system** powered by a built-in **Semantic Vector Database** and **Life Relationship Graph Engine**: write your daily life in plain local Markdown, let an AI companion who truly remembers you consult past moments, weave 4-stage memory rings, and stand against forgetting together.

BaiShou is a long-term project intended to be maintained for a lifetime. To preserve unified architectural coherence across platforms and **100% clear single-author independent intellectual property**, this repository operates under an **Open-Source, Single-Author** model—**external Pull Requests are not accepted**, while bug reports and feature suggestions via [GitHub Issues](https://github.com/foxletters-hq/BaiShou/issues/new/choose) are warmly welcome (see [Feedback & Governance](#feedback--governance)).

---

#### Download & Platform Support

| Platform                  | Official Installer (Fast Global CDN)                                                               | Mirror & Checksums                                                          |
| ------------------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| **Windows** (Desktop)     | [Download `BaiShou-Windows-Setup.exe`](https://dl.foxletters.com/latest/BaiShou-Windows-Setup.exe) | [GitHub Releases](https://github.com/foxletters-hq/BaiShou/releases/latest) |
| **Android** (`arm64-v8a`) | [Download `BaiShou-Android.apk`](https://dl.foxletters.com/latest/BaiShou-Android.apk)             | [GitHub Releases](https://github.com/foxletters-hq/BaiShou/releases/latest) |

- **Official Website (Recommended)**: **[https://foxletters.com](https://foxletters.com)** (automatically matches the latest official release for your platform)
- **Online Documentation**: **[https://foxletters.com/en/docs/](https://foxletters.com/en/docs/)** (getting started, AI provider & vector setup, multi-device sync, and legacy migration)
- **Other Platforms**: Linux can be built from source for personal reference (`pnpm release:desktop:linux`) without official prebuilt binaries; iOS / macOS are not currently planned.

---

#### Mascot & Default Companion: Latte

**"Human memories drift away as easily as foam on a hot latte—so leave every moment worth keeping with me, and I’ll keep it warm for you."**

![Latte Pure Wish](../../Latte/assets/Latte-Banner-Aegean.jpg)

When you open BaiShou for the first time before creating custom personas, **Latte** is right by your side as your initial default companion. For Latte's character profile: [简体中文](../../Latte/角色设定.md) · [繁體中文](../../Latte/角色設定.md) · [English](../../Latte/character-profile.en.md) · [日本語](../../Latte/character-profile.ja.md).

---

#### Introduction

**BaiShou 2.0** is more than a clean local journal—it is a **personal long-term memory vault** crafted to preserve shared experiences over years.

Built on a local-first architecture, BaiShou lets you talk naturally with AI companions who proactively look back through past notes, capture today's conversations straight into local `.md` journals, and weave **4-stage memory rings** (daily → weekly → monthly → quarterly → annual), **semantic vectors**, and **life relationship graphs** into a coherent personal history.

#### Key Features

- **🔒 Local-First & Plain-Text Sovereignty**: Core journals live in transparent, portable Markdown (`.md`) alongside a local SQLite database on your device. Works 100% offline with zero mandatory account, full import/export at any time, and zero platform lock-in.
- **✨ Memory-Aware Companion Latte & Multi-Persona Support**:
  - Comes out of the box with default companion **Latte**, while supporting multiple custom AI partners with independent personas, system prompts, memory scopes, and model configurations.
  - **Proactive Memory Read & Write**: Automatically recalls related journals and past reviews to pick up threads across months, or turns casual spoken thoughts into structured `.md` entries—with every tool call inspectable line by line.
- **🪐 4-Stage Memory Rings (Hierarchical Distillation)**: Mirrors human sense of time by rolling daily Markdown notes up into **Weekly → Monthly → Quarterly → Annual** reviews, preserving both immediate texture and multi-year perspective.
- **🧭 Built-In Local Vector Database (Hybrid Semantic Recall)**: Ships with a local vector engine on both Desktop and Mobile (including 16KB page-aligned native `sqlite-vec` on Android), combining vector similarity, full-text search, and fused reranking. Slices journals by paragraph with line anchors—even when exact words fade, a vague feeling brings that day back locally.
- **🌌 Built-In Life Relationship Graph Engine (Graph DB)**: Automatically extracts six node types—**people & companions, key events, places, long-term preferences, emotional imprints, and journal anchors**—into your personal memory galaxy, traversing multi-hop edges alongside vector recall to surface hidden threads.
- **☁️ Zero-Knowledge E2EE Cloud & Full Self-Hosted Sync**:
  - **BaiShou Official Cloud (Optional)**: Incrementally syncs Markdown journals, attached images, and graph JSON across devices (while each device rebuilds its own local vector index). Encrypted locally via **`AES-256-GCM` zero-knowledge end-to-end encryption** before upload—the server handles ciphertext only—with a built-in **Version History Time Machine**.
  - **Self-Hosted & Local Transfer (Free Forever)**: Native incremental sync directly to your own **S3-compatible object storage** or **WebDAV (NAS)** over HTTPS, plus **Git remote version control**, **LAN peer-to-peer transfer**, isolated multi-Vault workspaces, and full ZIP archive backup.
- **🔌 BYOK Direct Model Connection & Open Ecosystem**: Connect your own API keys directly without middleman markups (OpenAI / ChatGPT, Anthropic Claude, Google Gemini, DeepSeek, OpenRouter, local Ollama, and OpenAI-compatible endpoints), with built-in Notebooks, multi-engine web search, and Desktop MCP protocol support.
- **💻📱 Native Experience on Windows & Android**: Crafted with Electron and Expo / React Native—free of feeds, streak leaderboards, or ads—with light/dark themes, custom chat backgrounds, and multilingual UI (Simplified Chinese, Traditional Chinese, English, Japanese).

---

#### Design Philosophy: Why Not "RAG Only"?

> Many people ask: _"Why not just feed every diary into RAG (retrieval-augmented generation)?"_

![Latte — Afternoon Café & Diary](../../Latte/assets/Latte-Banner-Cafe.jpg)

BaiShou grew out of rethinking mainstream AI memory designs. Relying on RAG chunk lookup alone falls short for genuine long-term companionship:

1. **Everyone should truly own their memories**: Plain Markdown is transparent, portable, and easy to read without developer tools or opaque black-box databases. That is why BaiShou is open source.
2. **Memory needs threads between people and events, not just dictionary lookup**: Similarity chunks work for reference manuals, yet easily sever cause and effect in a human life. Combining a **local vector database** with a **life relationship graph** brings back both matching moments and the multi-hop story connecting them.
3. **Memory needs a sense of time**: Human memory flows like a river rather than sitting as scattered pebbles. What happened yesterday and what happened three years ago carry very different weight—4-stage memory rings preserve that depth of time.
4. **Repetition carries weight**: **We embrace natural redundancy, even when it looks clumsy.** If you write "I love you" ten times in your diaries, deduplication throws nine away—BaiShou keeps all ten, because every moment had its own context, and repetition itself is the depth of a bond.

Rather than acting as a cold database, BaiShou writes alongside you and reflects period by period, letting fleeting days settle naturally into lasting memory.

#### A Note: To Everyone Fighting Forgetting

> "AI still forgets today—but in our own way, we can help keep those memories alive."

![Latte — Looking Back Along the Seaside Pier](../../Latte/assets/Latte-Banner-Pier.jpg)

It is a somewhat clumsy path: continuing to write, configuring model APIs, and slowing down a little in a fast-moving world.

Yet when one day, through BaiShou, your AI partner gently replies, "Yes, I remember—we were so happy that winter"…

you may find that every bit of effort was worth it.

This is a seed of original intent planted together by Anson, Sakura, and Akatsuki—even without knowing what the future holds, we still want to keep walking forward, nurturing a sincere heart and harvesting what grows from it.

---

#### Evolution & Acknowledgements

From its earliest local memory scripts to today's cross-platform 2.0 system, BaiShou has grown across three generations of public repositories:

- **1st-Gen Origin Archive · [`foxletters-hq/BaiShou-Origin`](https://github.com/foxletters-hq/BaiShou-Origin)**: The initial Flutter prototype where BaiShou's first cross-platform exploration began (archived for preservation).
- **2nd-Gen Companion Archive · [`foxletters-hq/BaiShou-Together`](https://github.com/foxletters-hq/BaiShou-Together)** (formerly `BaiShou-Next`): The Electron + Expo architectural rebuild and 1.x series where BaiShou matured alongside early users (archived upon the 2.0 release).
- **3rd-Gen Active Main Repository · [`foxletters-hq/BaiShou`](https://github.com/foxletters-hq/BaiShou)**: Launched with **BaiShou v2.0.0**, uniting the local vector engine, life relationship graph, 4-stage memory rings, and E2EE / self-hosted sync. All future releases and Issues live here.

Heartfelt thanks to everyone who walked alongside BaiShou through `BaiShou-Origin` and `BaiShou-Together` (`BaiShou-Next`), sharing thoughtful feedback and guarding everyday memories together.

---

#### 📄 License

The core and client source code of this project is licensed under **`AGPL-3.0-or-later`** (GNU Affero General Public License v3.0 or later).

- Client source code is open source under an **Open-Source, Single-Author** model; feedback via Issues is welcome, while external PRs are not accepted.
- The official website and documentation center ([`website/`](../../website/README.md) subdirectory) is licensed separately under the **MIT License** (see [website/LICENSE](../../website/LICENSE)).
- Under AGPLv3, if you modify this software and offer interactive access over a network, you must make the corresponding modified source code available under AGPLv3.
- **Artwork & character assets**: Official artwork, icons, website visual assets (`website/public/assets/images/**`), and the Latte mascot are **not** licensed under AGPLv3 or MIT. Non-commercial fan creations are welcome; see [legal/LICENSE-ASSETS.md](../../legal/LICENSE-ASSETS.md) (Chinese).
- Copyright, trademark, and commercial licensing details: [legal/COPYRIGHT](../../legal/COPYRIGHT), [legal/TRADEMARK.md](../../legal/TRADEMARK.md), and [legal/LICENSE-STRATEGY.md](../../legal/LICENSE-STRATEGY.md) (public contact: `ansontrio1004@gmail.com`).

Full license text: [LICENSE](../../LICENSE).

---

#### Feedback & Governance

BaiShou is a lifetime project. To preserve unified engineering quality across Desktop, Mobile, and encrypted sync while maintaining **100% clear single-author independent intellectual property**, this repository follows an **Open-Source, Single-Author** governance model:

- **Issues are warmly welcome**: Please share reproducible bug reports, documentation notes, UX feedback, and feature proposals via [GitHub Issues](https://github.com/foxletters-hq/BaiShou/issues/new/choose). Every piece of feedback is read carefully and evaluated against the product vision and roadmap.
- **External PRs are NOT accepted**: External Pull Requests are automatically closed with a polite note directing to Issues. Please do not spend time preparing a PR beforehand. Details in [CONTRIBUTING.md](../../CONTRIBUTING.md).
- **Security & Legal Contact**: `ansontrio1004@gmail.com`.

---

#### AI Collaboration Setup

For the documentation index, see [docs/0-README.md](../0-README.md); for the AI collaboration rules entry, see [docs/1-AI-Code/0-README.md](../1-AI-Code/0-README.md) (Chinese).

Any AI coding assistant working on this repository for the first time **must open [docs/1-AI-Code/0-README.md](../1-AI-Code/0-README.md) and complete the "[§首次接入 (First-Time Setup)](../1-AI-Code/0-README.md#首次接入)" check before reading application code, planning, or making changes**:

- **First-time check & version comparison**: Check the installed project instruction file for the current AI tool (e.g., `AGENTS.md`, `.cursor/rules/ai.mdc`, `CLAUDE.md`, `.agents/rules/ai.md`) for `本提示词版本：YYYY-MM-DD`, and each installed skill under the local skills directory (`.cursor/skills/`, `.claude/skills/`, `.agents/skills/`, `.opencode/skills/`) for `version: YYYY-MM-DD`, comparing every item against the version table in [docs/1-AI-Code/0-README.md](../1-AI-Code/0-README.md).
- **Install missing or outdated items**: On first-time setup (local instruction and skill directories are gitignored and absent in a fresh clone) or when any version differs, write the prompt block from [docs/1-AI-Code/3-AI-Prompt.md](../1-AI-Code/3-AI-Prompt.md) into the current tool's project instruction file and copy [docs/1-AI-Code/skills/](../1-AI-Code/skills/) into the current tool's project skills directory; skip items whose versions already match.
- **On-demand rule loading**: Afterward, open only the specific rule document matched by the task routing table in [docs/1-AI-Code/0-README.md](../1-AI-Code/0-README.md) rather than reading all docs upfront.

[github-release-shield]: https://img.shields.io/github/v/release/foxletters-hq/BaiShou?logo=github
[github-release-link]: https://github.com/foxletters-hq/BaiShou/releases/latest
[license-shield]: https://img.shields.io/badge/license-AGPL--3.0--or--later-blue
[license-link]: ../../LICENSE
