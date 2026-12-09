---
title: Privacy & open source
description: Local-first design, where data goes, open-source license, and pricing stance.
---

## What local-first means

Markdown diaries, image attachments, and local SQLite semantic vector indexes and relationship graph data stay on your own device by default.

Apart from the model APIs you configure yourself and the sync or backup remotes you point at, BaiShou doesn’t upload your diaries to “BaiShou’s own servers” to make basic features work, and neither the client nor the server ships any ad trackers or anonymous telemetry.

## When data does leave your device

| What you did | Where the data goes |
|--------------|---------------------|
| Chatting with AI, generating summaries, embedding | The model providers you configured (direct from your device, never proxied through BaiShou servers) |
| Web search | The search engine service you chose; fetched page text also enters the model’s context |
| BaiShou Official Cloud sync (optional) | Encrypted client-side with zero-knowledge `AES-256-GCM` E2EE before upload (covering Markdown diaries, image attachments, and relationship graph JSON); servers store only ciphertext envelopes and necessary sync metadata, and cannot decrypt plaintext or access your master password |
| Self-hosted S3 / WebDAV sync & cloud backup | Connects directly from your device to your own storage service—never passes through BaiShou Official Cloud and does not include Official Cloud’s client-side E2EE wrapper; always keep your bucket or directory private |

All of these are triggered by configuration you set up yourself. It’s worth reading the privacy policy of each service you use, and keeping the sync scope to what you actually need.

## How pricing works

The core capabilities are free and open source forever: local diaries, long-term memory, self-hosted S3 / WebDAV sync, and custom model APIs have no paywall.

When you want out-of-the-box multi-device convenience, you can opt into **BaiShou Official Cloud** (four fixed-term tiers—Sakura, Breeze, Amber, Serene—with zero silent auto-renewal, zero-knowledge E2EE real-time sync, version history Time Machine, a 30-day read-only grace period upon expiry, and 15-day self-service account deletion cooling-off; optional 10GB download add-on packs only top up download quota and do not extend membership or the read-only grace period). Without paying you can still use all local and self-hosted features in full, and take your data with you at any time.

## Open-source license, legal terms & contact

BaiShou is published as open source (AGPLv3 for the core client repository and MIT for `website/`; official brand visuals and Latte mascot artwork assets are not covered by AGPLv3 or MIT—see `legal/LICENSE-ASSETS.md` in the repository). The project follows an **open-source, single-author maintenance** model and does not accept external Pull Requests; bug reports, feature ideas, and documentation suggestions via GitHub Issues are always welcome.

The full *BaiShou Client Privacy Policy* and *BaiShou Cloud Terms of Service & Privacy Statement* (last updated: December 2026) can be read anytime inside the client under **Settings → About BaiShou / Philosophy & Privacy**. For privacy, legal, or support inquiries, contact `ansontrio1004@gmail.com`.
