import type { SyncStageMessages } from '../sections/sync';

export const zhCNSync: SyncStageMessages = {
  eyebrow: '04 · 本地优先与多端同步',
  title: '同步核心记忆数据，各端自动还原索引',
  badge: '官方云 E2EE · 自建 S3 / WebDAV',
  lead: '你的记忆默认留存在本地设备。开启多端同步时，按变更增量传输日记原文（Markdown）、附件图片，以及用于在多设备间恢复人物与事件脉络的图谱数据（JSON），本地语义向量索引则在各端自动还原。你可以按需选配端到端零知识加密的「白守官方云」，也可以免费直连自建 S3 或 WebDAV。',
  features: [
    {
      title: '核心数据增量同步，索引各端还原',
      desc: '跨设备按变更同步日记 Markdown、附件图片与图谱数据（JSON），在新设备上完整恢复过往人物与事件脉络，本地向量索引自动重建。',
    },
    {
      title: '白守官方云 · 端到端零知识加密',
      desc: '按需选配的省心托管方案。上传前在本机完成 AES-256-GCM 加密，云端只经手密文，并自带历史版本时光机。',
    },
    {
      title: '自建 S3 / WebDAV · 私有存储原生直连',
      desc: '永久免费开放。通过 HTTPS 将日记 Markdown、附件图片与图谱数据增量同步到你自己的私有存储桶或 NAS，目录清晰可控。',
    },
  ],
  demo: {
    windowTitle: '多端同步演示',
    channelAria: '选择同步通道',
    replayLabel: '重播',
    pcTitle: '主力电脑 · 本地库',
    pcSub: '日记 · 图片 · 图谱数据',
    localIndexLabel: '本地向量检索索引',
    localOnlyTag: '由各端本地自动构建',
    phoneTitle: '手机',
    laptopTitle: '另一台轻薄本',
    fileWaiting: '等待',
    indexLabel: '本地索引还原',
    waitingLabel: '等待数据到达',
    rebuildingLabel: '本地还原索引中',
    rebuiltLabel: '已完成同步与索引还原',
    channels: {
      official: {
        tabLabel: '白守官方云 · 端到端加密',
        status: {
          idle: '准备加密同步',
          uploading: '本机 AES-256-GCM 加密上传',
          fanout: '密文分发到各端',
          rebuilding: '各端解密并还原本地索引',
          done: '端到端加密同步完成',
        },
        fileSentTag: '已加密',
        hubTitle: '白守官方云',
        hubSub: '官方托管 · 历史版本时光机',
        hubBadge: '仅流转 AES-256-GCM 密文',
        deviceSub: '收到密文 · 本地解密还原',
        fileArrivedTag: '已解密',
        summary: [
          '同步日记 · 图片 · 图谱数据',
          '本地向量索引各端自动重建',
          '官方云零知识 · 含历史时光机',
        ],
      },
      selfhosted: {
        tabLabel: '自建 S3 · WebDAV 私有直连',
        status: {
          idle: '准备直连同步',
          uploading: 'HTTPS 直传私有存储',
          fanout: '各端增量拉取记忆数据',
          rebuilding: '各端本地还原索引',
          done: '私有直连同步完成',
        },
        fileSentTag: '已直传',
        hubTitle: '自建 S3 / WebDAV',
        hubSub: '你的私有对象存储桶 / NAS',
        hubBadge: 'HTTPS 私有直连 · 目录清晰可控',
        deviceSub: '增量拉取 · 本地还原索引',
        fileArrivedTag: '已同步',
        summary: [
          '日记 · 图片 · 图谱增量直传',
          '本地向量索引各端自动重建',
          '私有存储自主可控 · 永久免费',
        ],
      },
    },
  },
};
