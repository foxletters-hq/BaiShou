---
title: Incremental sync
description: Scope and flow of incremental sync, differences from full backup, and risk notes.
---

Incremental sync aligns files across your devices incrementally—transferring only what changed rather than moving the whole library. You can choose out-of-the-box **BaiShou Official Cloud** (client-side `AES-256-GCM` zero-knowledge E2EE & version Time Machine) or connect directly to your own free self-hosted S3 / WebDAV (direct to your private storage, bypassing Official Cloud and without Official Cloud’s client-side E2EE wrapper).

## Running it once

1. Sign in and unlock your E2EE master password on **BaiShou Official Cloud**, or configure your self-hosted remote (S3 / WebDAV endpoint, bucket or path, credentials).
2. Click **Preview plan** and see exactly which files this run will touch.
3. Once it looks right, run the sync.

Before your first run, it’s worth reading the sync notes and risk warnings inside the client.

The sync scope covers Markdown diaries, memory summaries, relationship graph data (JSON), sessions, companions, image attachments, some settings directories, and workspace registry info (local SQLite vector indexes rebuild automatically on each device rather than uploading the whole index).

:::caution[This is not the same system as full backup]
- The cloud paths are separate by default; incremental typically uses a directory like `memories_sync`.
- The scope differs too — whether the full database and vector cache are included isn’t the same.
- Never point both features at the same directory and let them overwrite each other.

For the differences, see [Which method to use](/en/docs/sync/overview/).
:::

## Per-platform advice

On desktop you can run bidirectional sync without worrying much, and it’s worth keeping [Git version control](/en/docs/advanced/desktop/) on so you can roll back.

On mobile both the network and the permissions are more fragile, so always check the preview plan first. If you hit a conflict, back up before syncing.

Also, don’t let app versions on your devices drift too far apart — that’s a good way to get strange problems.

## Your keys travel with it

If the sync scope includes the settings directory, your API keys can end up in the cloud. Restrict access to that bucket or directory, and don’t pull your full config down onto a device you don’t trust.
