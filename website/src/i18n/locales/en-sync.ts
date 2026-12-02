import type { SyncStageMessages } from '../sections/sync';

export const enSync: SyncStageMessages = {
  eyebrow: '04 · Local-First & Multi-Device Sync',
  title: 'Sync Core Memory Data, Restore Indexes on Every Device',
  badge: 'Official Cloud E2EE · Self-Hosted S3 / WebDAV',
  lead: 'Your memories stay on your own devices by default. When you enable multi-device sync, incremental updates transfer your Markdown journal notes, attached images, and graph data (JSON) used to restore people and event threads across devices, while local semantic vector indexes rebuild automatically on each device. Choose optional end-to-end encrypted BaiShou Cloud, or connect your own private S3 / WebDAV directly for free.',
  features: [
    {
      title: 'Incremental Core Sync, Automatic Local Restore',
      desc: 'Sync Markdown entries, attached photos, and relationship graph data (JSON) incrementally so every device restores your full story threads while rebuilding its own local vector index.',
    },
    {
      title: 'BaiShou Official Cloud · Zero-Knowledge E2EE',
      desc: 'Optional turnkey sync. Core memory data is encrypted locally with AES-256-GCM before upload, the cloud handles only ciphertext, and version history comes built in.',
    },
    {
      title: 'Self-Hosted S3 / WebDAV · Direct Private Storage',
      desc: 'Free and open forever. Sync Markdown notes, image attachments, and graph data over HTTPS straight to your own private bucket or NAS with a clean folder layout.',
    },
  ],
  demo: {
    windowTitle: 'Multi-device sync demo',
    channelAria: 'Choose sync channel',
    replayLabel: 'Replay',
    pcTitle: 'Main computer · Local vault',
    pcSub: 'Markdown · Images · Graph JSON',
    localIndexLabel: 'Local semantic vector index',
    localOnlyTag: 'Built locally on each device',
    phoneTitle: 'Phone',
    laptopTitle: 'Second ultrabook',
    fileWaiting: 'Waiting',
    indexLabel: 'Local index restore',
    waitingLabel: 'Waiting for data',
    rebuildingLabel: 'Restoring locally',
    rebuiltLabel: 'Synced & restored on device',
    channels: {
      official: {
        tabLabel: 'BaiShou Cloud · E2EE',
        status: {
          idle: 'Ready for E2EE sync',
          uploading: 'Encrypting locally (AES-256-GCM)',
          fanout: 'Distributing ciphertext',
          rebuilding: 'Decrypting & restoring local index',
          done: 'E2EE sync complete',
        },
        fileSentTag: 'Encrypted',
        hubTitle: 'BaiShou Official Cloud',
        hubSub: 'Managed relay · Version history',
        hubBadge: 'AES-256-GCM ciphertext only',
        deviceSub: 'Ciphertext in · Local decrypt',
        fileArrivedTag: 'Decrypted',
        summary: [
          'Syncs Markdown · Images · Graph JSON',
          'Local vector index rebuilt per device',
          'Zero-knowledge cloud · Time machine',
        ],
      },
      selfhosted: {
        tabLabel: 'Self-Hosted S3 · WebDAV',
        status: {
          idle: 'Ready for direct sync',
          uploading: 'Direct HTTPS upload to private storage',
          fanout: 'Pulling memory data to devices',
          rebuilding: 'Restoring local indexes',
          done: 'Direct private sync complete',
        },
        fileSentTag: 'Sent',
        hubTitle: 'Self-Hosted S3 / WebDAV',
        hubSub: 'Your private bucket / NAS',
        hubBadge: 'Direct HTTPS · Clean folder structure',
        deviceSub: 'Data pulled · Local restore',
        fileArrivedTag: 'Synced',
        summary: [
          'Markdown · Images · Graph synced directly',
          'Local vector index rebuilt per device',
          'Your private storage · Free forever',
        ],
      },
    },
  },
};
