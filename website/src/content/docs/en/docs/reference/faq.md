---
title: FAQ
description: Common BaiShou questions — free use, privacy, platforms, models, sync, RAG, and migration.
---

## Is BaiShou free?

The core features are free and open source forever. Local diaries, long-term memory, self-hosted S3 / WebDAV sync, and custom model APIs never sit behind a paywall; when you want out-of-the-box convenience, you can optionally choose **BaiShou Official Cloud** for zero-knowledge end-to-end encrypted (E2EE) multi-device sync and version history Time Machine. See [Privacy & open source](/en/docs/reference/privacy/).

## Where is my data stored, and is it safe?

On your local device by default (including Markdown diaries, image attachments, and local SQLite vector & relationship graph databases). Self-hosted S3 / WebDAV sync and backup connect directly from your device to your own remote (never passing through Official Cloud and without Official Cloud’s client-side E2EE wrapper); when using **BaiShou Official Cloud**, diaries, image attachments, and relationship graph data are encrypted client-side with zero-knowledge `AES-256-GCM` E2EE before upload so the cloud stores only ciphertext envelopes and necessary metadata, unable to decrypt plaintext or touch your master password; AI requests go directly to the model providers you configured. See [Workspaces & data location](/en/docs/configure/workspace/) and [Privacy & open source](/en/docs/reference/privacy/).

## Which platforms are supported?

Officially, Windows and Android. You can compile Linux yourself; there’s no iOS or macOS client for now. See [Install & platforms](/en/docs/getting-started/install/).

## How is it different from Notion or Obsidian?

Note-taking tools lean toward organizing and writing; BaiShou leans toward long-term memory built out of AI companions, memory rings, and RAG. See [What is BaiShou](/en/docs/getting-started/what-is-baishou/).

## How do I configure models?

To click through the UI once, see [Chat in ten minutes](/en/docs/getting-started/quick-start/). Add a provider under **Settings → Provider management**, then go to **Global default models** and assign the chat, summary, and embedding models. Reference: [AI providers & models](/en/docs/configure/ai-providers/).

## My companion doesn’t remember the diaries I wrote

First check that the companion type is intimate companion, that the embedding model is configured, and that RAG isn’t showing unindexed warnings — then run a full scan. See [RAG memory](/en/docs/configure/rag/).

## Can I use incremental sync and backup interchangeably?

No — don’t treat them as one mechanism; the cloud paths and the scope are both different. See [Which method to use](/en/docs/sync/overview/).

## What’s the difference between memories, shared memories, and RAG?

| Term | In one line |
|------|-------------|
| Memory rings | Weekly journals, monthly reports, quarterly reports, yearbooks; by default each layer only reads the one below |
| Shared memories | Folds several summary layers into one block you can copy or inject |
| RAG | Semantic search over vectorized diaries |

See [Memories & shared recall](/en/docs/basics/memories/) and [RAG memory](/en/docs/configure/rag/).

## How do I migrate from the legacy version?

Install over the old app, then run the in-app version migration; the recommended order is in [Migrate from legacy BaiShou](/en/docs/migrate/from-legacy/). Remember to rescan RAG when you’re done.

## Can I export my data?

Yes. Markdown export, full ZIP backup, LAN transfer, and sync to your own S3 or WebDAV are always available, plus version history Time Machine rollback when using BaiShou Official Cloud. You’re never locked to a platform.

## Are the costs shown in the client accurate?

Treat them as a rough guide only; your model provider’s bill is what counts.

## Still have questions?

- GitHub Issues: https://github.com/foxletters-hq/BaiShou/issues
- Community links on the website: [foxletters.com](/)
