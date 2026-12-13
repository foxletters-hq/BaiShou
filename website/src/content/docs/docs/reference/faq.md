---
title: 常见问题
description: 白守使用中的常见问题：免费、隐私、平台、模型、同步、RAG 与迁移。
---

## 白守是免费的吗

核心功能永久免费开源。本地日记、长期记忆管理、自建 S3 / WebDAV 同步与自定义模型 API 都不设付费墙；想要开箱即用的省心体验时，可按需选配「白守官方云」零知识端到端加密（E2EE）多端同步与历史版本时光机。详见 [隐私与开源](/docs/reference/privacy/)。

## 数据存在哪里，安全吗

默认保存在本地设备上（包含 Markdown 日记、图片附件以及本地 SQLite 向量索引与关系图谱库）。自建 S3 / WebDAV 同步和备份只会由你的终端直连自有远端（不经过官方云亦不含官方云客户端 E2EE 封装）；启用「白守官方云」时，日记原文、附件图片与关系图谱数据均在本地客户端完成 `AES-256-GCM` 零知识端到端加密后再上传，云端仅存储密文信封与必要元数据，平台无法解密明文或触碰主密码；AI 请求只会直连你配置的模型商。详见 [工作区与数据位置](/docs/configure/workspace/) 和 [隐私与开源](/docs/reference/privacy/)。

## 支持哪些平台

官方有 Windows 和 Android。Linux 可以自己编译，暂时没有 iOS 和 macOS 客户端。详见 [安装与平台](/docs/getting-started/install/)。

## 和 Notion、Obsidian 有什么区别

笔记工具侧重整理和写作，白守侧重「AI 伙伴 + 回忆年轮 + RAG」这套长期记忆。详见 [白守是什么](/docs/getting-started/what-is-baishou/)。

## 模型怎么配

跟着界面点一遍见 [十分钟聊起来](/docs/getting-started/quick-start/)。**设置 → 供应商管理** 添加供应商，再到 **全局默认模型** 分别指定对话、总结、嵌入模型。对照说明见 [配置 AI 供应商与模型](/docs/configure/ai-providers/)。

## 伙伴不记得我写过的日记

先确认伙伴类型是亲密伙伴、嵌入模型配好了、RAG 没有未索引提示，然后做一次全量扫描。详见 [RAG 记忆管理](/docs/configure/rag/)。

## 增量同步和备份能混用吗

不能当成同一套机制用，云路径和覆盖范围都不一样。详见 [三种方式怎么选](/docs/sync/overview/)。

## 回忆、共同回忆、RAG 有什么区别

| 名词 | 一句话解释 |
|------|------------|
| 回忆年轮 | 周记、月报、季报、年鉴，默认每层只读下一层 |
| 共同回忆 | 把多层总结折叠聚合成可复制、可注入的一段内容 |
| RAG | 对日记做向量化的语义检索 |

详见 [回忆与共同回忆](/docs/basics/memories/) 和 [RAG 记忆管理](/docs/configure/rag/)。

## 从旧版怎么迁

覆盖安装后走应用内的版本迁移，推荐顺序见 [从旧版白守迁移](/docs/migrate/from-legacy/)。迁完记得重扫一次 RAG。

## 数据能导出吗

可以。Markdown 导出、全量 ZIP 备份、局域网互传、同步到自建 S3 或 WebDAV 随时可用，启用「白守官方云」时还支持历史版本时光机回溯，彻底告别平台锁定。

## 客户端显示的费用准吗

只能当参考，最终以模型服务商的账单为准。

## 还有别的问题

- GitHub Issues：https://github.com/foxletters-hq/BaiShou/issues
- 官网社群入口：[foxletters.com](/)
