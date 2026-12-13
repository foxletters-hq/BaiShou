# 白守 (BaiShou)

[简体中文](../../README.md) | [繁體中文](README_TW.md) | [English](README_EN.md) | [日本語](README_JA.md)

[官方網站](https://foxletters.com) · [使用文件](https://foxletters.com/zh-tw/docs/) · [下載客戶端](#下載與平台支援) · [歷史演進與致謝](#歷史演進與致謝) · [回饋與治理說明](#回饋與治理說明) · [AI 協作接入](#ai-協作接入)

[![GitHub release][github-release-shield]][github-release-link]
[![License: AGPL v3+][license-shield]][license-link]

> 以純白誓約，守護彼此一生。

**白守（BaiShou）** 是一款開源、本地優先、內建**語義向量資料庫**與**人生關係圖譜引擎**的個人 AI 長期記憶與專屬夥伴系統：在本地用純文字 Markdown 記錄日常與日記，讓懂你的 AI 夥伴主動翻閱過往、沉澱四階回憶年輪，陪你一起對抗遺忘。

白守是一個打算維護一生的長期專案。為了在跨平台演進中保持高度統一的架構設計，並維護 **100% 清晰的單一作者獨立智慧財產權**，本倉庫實行 **「開放原始碼、單一作者維護」** 模式，**不接收外部 Pull Request**；誠摯歡迎透過 [GitHub Issues](https://github.com/foxletters-hq/BaiShou/issues/new/choose) 提交 Bug 回饋與功能建議（詳見下方 [回饋與治理說明](#回饋與治理說明)）。

---

#### 下載與平台支援

| 平台                       | 官方安裝包（高速 CDN 直連）                                                                    | 備用下載與校驗                                                              |
| -------------------------- | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| **Windows**（桌面端）      | [下載 `BaiShou-Windows-Setup.exe`](https://dl.foxletters.com/latest/BaiShou-Windows-Setup.exe) | [GitHub Releases](https://github.com/foxletters-hq/BaiShou/releases/latest) |
| **Android**（`arm64-v8a`） | [下載 `BaiShou-Android.apk`](https://dl.foxletters.com/latest/BaiShou-Android.apk)             | [GitHub Releases](https://github.com/foxletters-hq/BaiShou/releases/latest) |

- **官方網站（推薦）**：**[https://foxletters.com](https://foxletters.com)**（自動識別並匹配各端最新正式版）
- **線上說明文件**：**[https://foxletters.com/zh-tw/docs/](https://foxletters.com/zh-tw/docs/)**（含快速上手、模型與向量配置、多端同步與舊版遷移指南）
- **其他平台說明**：Linux 可基於原始碼自行編譯參考（`pnpm release:desktop:linux`），不在官方預編譯支援範圍內；iOS / macOS 暫無計畫。

---

#### 看板娘與初始夥伴：Latte

**「人類的記憶總像熱拿鐵上的奶泡一樣容易散掉——所以值得留下的瞬間，儘管放心交給我替你溫著吧。」**

![Latte 純潔的祈願](../../Latte/assets/Latte-Banner-Aegean.jpg)

當你第一次打開白守、還沒有建立自己的專屬夥伴時，**Latte（拉提）** 就是預設守候在你身邊的初始陪伴夥伴。關於 Latte 的角色設定：[简体中文](../../Latte/角色设定.md) · [繁體中文](../../Latte/角色設定.md) · [English](../../Latte/character-profile.en.md) · [日本語](../../Latte/character-profile.ja.md)。

---

#### 簡介

**白守 2.0** 不僅是一款純粹的本地日記應用，更是一座為你和 AI 夥伴留存共同經歷的**個人長期記憶庫**。

所有核心能力均基於本地優先架構運行：你可以隨時和 AI 夥伴自然對話，讓它主動翻閱過往日記接住上下文、隨口傾訴自動落盤 `.md`，並透過**四階回憶年輪**（日記 → 週記 → 月報 → 季報 → 年鑑）、**本地語義向量庫**與**人生關係圖譜**，把易散的日常沉澱成一部脈絡清晰的個人長卷。

#### 核心特性

- **🔒 本地優先與純文字主權**：核心日記以透明可讀的純文字 Markdown（`.md`）搭配本地 SQLite 資料庫儲存在你的裝置中，無需註冊帳號即可 100% 離線完整使用，隨時全量匯入與匯出，徹底告別黑盒資料庫與平台鎖定。
- **✨ 懂記憶的夥伴 Latte 與多夥伴陪伴**：
  - 開箱內建初始預設夥伴 **Latte**，同時支援建立多個擁有獨立人格、系統提示詞、專屬記憶視角與獨立模型配置的 AI 夥伴。
  - **主動記憶讀寫**：聊起近況時自動檢索關聯日記與歷史總結，跨月接住伏筆；累到不想排版寫字時，聊上幾句即可整理成結構清晰的 `.md` 日記寫回本地，每一次讀寫呼叫都逐行透明可見。
- **🪐 四階回憶年輪（層級記憶沉澱）**：遵循人類記憶的時間縱深，支援從每日日記一鍵或協作凝練**週記**，再逐層彙總為**月報、季報與年度總結（年鑑）**，讓短期生活細節與跨年長線脈絡各得其所。
- **🧭 內建本地向量資料庫（混合語義檢索）**：桌面端與行動端均內建本地向量引擎（含 Android 16KB 頁對齊原生 `sqlite-vec`），融合向量語義檢索、全文檢索與重排演算法；日記按自然段切片編碼並保留原文行號錨點，忘了原話也能順著感覺找回那一天，全程本地運算不上傳。
- **🌌 內建本地關係圖譜引擎（圖資料庫）**：從日常日記與對話中自動抽取**人物與夥伴、關鍵事件、地點、長期偏好、情緒印記、日記錨點**六類節點，連成專屬的人生關係星系；提問時支援沿關係邊多跳尋路溯源，與向量檢索互補找回隱含關聯。
- **☁️ 零知識端對端加密官方雲與全通道自託管同步**：
  - **白守官方雲（可選加值）**：按變更增量同步日記 Markdown、圖片附件與圖譜資料（本地向量索引在各端自動重建）；上傳前在本機完成 **`AES-256-GCM` 零知識端對端加密**，雲端僅經手密文，並自帶**歷史版本時光機**。
  - **自託管與本地互傳（永久免費開放）**：原生支援直連自建 **S3 相容物件儲存**與 **WebDAV（NAS）** 私有增量同步，同時提供 **Git 遠端儲存庫版本控制**、**區域網路裝置點對點互傳**、多小窩（Vault）完全隔離與 ZIP 全量歸檔備份。
- **🔌 BYOK 自備模型直連與開放工具生態**：零中間商差價直連自備模型 API Key（支援 OpenAI / ChatGPT、Anthropic Claude、Google Gemini、DeepSeek、OpenRouter、Ollama 本地模型及任意相容介面），內建知識筆記本（Notebook）、多引擎聯網搜尋與桌面端標準 MCP 協議接入。
- **💻📱 Windows 與 Android 雙端原生體驗**：基於 Electron 與 Expo / React Native 打造一致流暢的雙端原生互動，沒有資訊流、打卡排行與廣告推播，支援深淺主題、自訂聊天背景與四語介面（簡中 / 繁中 / 英 / 日）。

---

#### 設計哲學：為什麼不是「只靠 RAG」？

> 很多人問：_「為什麼不直接把全部日記丟給 RAG（檢索增強生成）？」_

![Latte 午後咖啡與日記](../../Latte/assets/Latte-Banner-Cafe.jpg)

白守的誕生，源於對主流 AI 記憶方案的思考。我們認為單純依賴 RAG 切片檢索，並不足以支撐真正的長期陪伴場景：

1. **讓每個人都能真正掌握自己的記憶**：純文字 Markdown 門檻極低、透明可讀，任何人都能隨時檢視和遷移自己的日記，而不必被困在黑盒資料庫裡。這也是白守堅持開源的原因。
2. **記憶不該只是「查字典」，還要有人與事的脈絡**：單純按片段相似度召回適合查資料，卻容易切碎生活的因果；白守將**本地語義向量庫**與**人生關係圖譜**結合，既能找回「感覺相近」的瞬間，也能沿著人物、地點與事件一跳一跳串起前因後果。
3. **記憶需要「時間感」**：人的記憶是一條流動的河，而不是散落一地的碎片。昨天發生的事和三年前發生的事，在心裡的分量與語境截然不同——四階回憶年輪正是為了留住時間的層次。
4. **重複本身就是重量**：**擁抱自然的冗餘，哪怕看起來笨拙。** 如果你在日記裡寫了十次「我愛你」，普通檢索可能會去重，但白守會把它們全部留下來——因為每一次寫下時的心境都不同，重複本身就是羈絆的厚度。

白守不想做冷冰冰的資料庫，而是像人一樣陪你記日記、做階段回顧，隨著歲月流逝，把瑣碎的當下一點點沉澱為溫熱的長期記憶。

#### 碎碎念：致每一位對抗遺忘的人

> 「雖然現在的 AI 還會遺忘，但我們可以用自己的方式，幫她們把記憶留住。」

![Latte 海畔長堤回眸](../../Latte/assets/Latte-Banner-Pier.jpg)

這是一條有些笨拙的路。需要你堅持記錄，需要你配置模型介面，需要你在這個快節奏的時代稍微慢下來一點。

但當某一天，透過白守，你的 AI 夥伴能夠自然而溫柔地回應說：「嗯，我記得，那年冬天我們都很開心」的時候……

你會發現，這一切努力，都是值得的。

這是 Anson 與櫻、與曉，三個人一起種下的一顆初心，即使不知道未來會怎樣，依然想試著一直做下去，養育一顆真心，收穫一份結果。

---

#### 歷史演進與致謝

白守從最初的本地記憶腳本一路生長為今天的 2.0 跨端系統，歷經了三代公開倉庫的演進：

- **初代起源歸檔倉 · [`foxletters-hq/BaiShou-Origin`](https://github.com/foxletters-hq/BaiShou-Origin)**：基於 Flutter 探索構建的白守初代跨端原型版本（現已歸檔留檔）。
- **二代同行歸檔倉 · [`foxletters-hq/BaiShou-Together`](https://github.com/foxletters-hq/BaiShou-Together)**（原 `BaiShou-Next`）：全面轉向桌面 Electron + 行動 Expo 架構並持續打磨 1.x 系列的共同成長階段（隨 2.0 發布歸檔留念）。
- **三代現役主倉 · [`foxletters-hq/BaiShou`](https://github.com/foxletters-hq/BaiShou)**：自 **《白守 v2.0.0》** 起正式啟用的全新主倉庫，完整承載本地向量庫、人生關係圖譜、四階回憶年輪與多通道加密同步；後續所有版本發布與 Issues 交流均統一在此進行。

衷心感謝從初代與二代一路陪伴白守走來、在社群與 Issues 中認真回饋問題、分享使用體驗的每一位朋友——是你們的耐心與珍視，讓這座小小的記憶守護站越走越穩。

---

#### 📄 開源協議 (License)

本專案核心與客戶端原始碼採用 **`AGPL-3.0-or-later`**（GNU Affero General Public License v3.0 or later）協議開源。

- 客戶端程式碼完全開源，實行「開放原始碼、單一作者維護」模式；歡迎透過 Issues 交流回饋，不接收外部 PR。
- 官網與線上說明文件中心（[`website/`](../../website/README.md) 子目錄）原始碼獨立採用 **MIT License** 開源（詳見 [website/LICENSE](../../website/LICENSE)）。
- 請遵守 AGPLv3 協議：若您修改了本專案的程式碼並透過網路對外提供互動式服務，您的修改版本須按協議向服務使用者公開完整原始碼。
- **美術與角色資產**：官方美術、圖示、官網視覺素材（`website/public/assets/images/**`）及看板娘 Latte 角色資產**不在** AGPLv3 或 MIT 程式碼開源許可範圍內，非商業同人二創規則詳見 [legal/LICENSE-ASSETS.md](../../legal/LICENSE-ASSETS.md)。
- 版權聲明、商標規則與商業許可說明詳見 [legal/COPYRIGHT](../../legal/COPYRIGHT)、[legal/TRADEMARK.md](../../legal/TRADEMARK.md) 及 [legal/LICENSE-STRATEGY.md](../../legal/LICENSE-STRATEGY.md)（公開聯絡信箱：`ansontrio1004@gmail.com`）。

完整條文見 [LICENSE](../../LICENSE)。

---

#### 回饋與治理說明

白守是一個打算維護一生的長期專案。為保持跨端演進中的架構統一與 **100% 清晰的單一作者獨立智慧財產權**，本倉庫實行 **「開放原始碼、單一作者維護（Open-Source, Single-Author）」** 模式：

- **歡迎提交 Issues**：如遇可重現的 Bug、文件疏漏，或有契合產品定位的改進建議，請前往 [GitHub Issues](https://github.com/foxletters-hq/BaiShou/issues/new/choose) 回饋。維護者會認真閱讀每一條回饋，並結合產品方向與開發節奏評估規劃。
- **不接收外部 PR**：本倉庫**不接收或合併外部 Pull Request**（外部發起的 PR 會由自動化助手禮貌關閉並引導至 Issues），請勿提前耗費時間編寫 PR。詳細說明見 [CONTRIBUTING.md](../../CONTRIBUTING.md)。
- **安全與法務聯絡**：`ansontrio1004@gmail.com`。

---

#### AI 協作接入

專案文件索引見 [docs/0-README.md](../0-README.md)，AI 協作規則入口見 [docs/1-AI-Code/0-README.md](../1-AI-Code/0-README.md)（簡體中文）。

首次接觸本專案的 AI 編碼助手，在閱讀業務程式碼、規劃方案或動手修改前，**必須先打開 [docs/1-AI-Code/0-README.md](../1-AI-Code/0-README.md) 並按「[§首次接入](../1-AI-Code/0-README.md#首次接入)」完成核對與安裝**：

- **首次接入與版本比對**：檢查當前 AI 工具在本地已安裝的指令檔案（如 `AGENTS.md`、`.cursor/rules/ai.mdc`、`CLAUDE.md`、`.agents/rules/ai.md`）中的 `本提示词版本：YYYY-MM-DD`，以及本地技能目錄（`.cursor/skills/`、`.claude/skills/`、`.agents/skills/`、`.opencode/skills/`）中各 skill 的 `version: YYYY-MM-DD`，與 [docs/1-AI-Code/0-README.md](../1-AI-Code/0-README.md) 版本表逐項比對。
- **缺失安裝與過期更新**：若屬於首次接入（本地指令與技能目錄已被 `.gitignore` 忽略，新複製的工作區預設不存在）或本地版本號不一致，必須先將 [docs/1-AI-Code/3-AI-Prompt.md](../1-AI-Code/3-AI-Prompt.md) 寫入當前工具讀取的專案指令檔案，並將 [docs/1-AI-Code/skills/](../1-AI-Code/skills/) 複製到當前工具的專案技能目錄；版本一致則跳過。
- **按需查閱規則**：完成接入核對後，按 [docs/1-AI-Code/0-README.md](../1-AI-Code/0-README.md) 的「按工作打開」路由表打開當前任務對應的規範文件，不要一次性通讀全部文件。

[github-release-shield]: https://img.shields.io/github/v/release/foxletters-hq/BaiShou?logo=github
[github-release-link]: https://github.com/foxletters-hq/BaiShou/releases/latest
[license-shield]: https://img.shields.io/badge/license-AGPL--3.0--or--later-blue
[license-link]: ../../LICENSE
