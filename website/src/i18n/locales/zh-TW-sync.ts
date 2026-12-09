import type { SyncStageMessages } from '../sections/sync';

export const zhTWSync: SyncStageMessages = {
  eyebrow: '04 · 本地優先與多端同步',
  title: '同步核心記憶資料，各端自動還原索引',
  badge: '官方雲 E2EE · 自建 S3 / WebDAV',
  lead: '你的記憶預設留存在本地裝置。開啟多端同步時，按變更增量傳輸日記原文（Markdown）、附件圖片，以及用於在多裝置間恢復人物與事件脈絡的圖譜資料（JSON），本地語意向量索引則在各端自動還原。你可以按需選配端對端零知識加密的「白守官方雲」，也可以免費直連自建 S3 或 WebDAV。',
  features: [
    {
      title: '核心資料增量同步，索引各端還原',
      desc: '跨裝置按變更同步日記 Markdown、附件圖片與圖譜資料（JSON），在新裝置上完整恢復過往人物與事件脈絡，本地向量索引自動重建。',
    },
    {
      title: '白守官方雲 · 端對端零知識加密',
      desc: '按需選配的省心託管方案。上傳前在本機完成 AES-256-GCM 加密，雲端只經手密文，並內建歷史版本時光機。',
    },
    {
      title: '自建 S3 / WebDAV · 私有儲存原生直連',
      desc: '永久免費開放。透過 HTTPS 將日記 Markdown、附件圖片與圖譜資料增量同步到你自己的私有儲存桶或 NAS，目錄清晰可控。',
    },
  ],
  demo: {
    windowTitle: '多端同步示範',
    channelAria: '選擇同步通道',
    replayLabel: '重播',
    pcTitle: '主力電腦 · 本地庫',
    pcSub: '日記 · 圖片 · 圖譜資料',
    localIndexLabel: '本地向量檢索索引',
    localOnlyTag: '由各端本地自動建構',
    phoneTitle: '手機',
    laptopTitle: '另一台輕薄本',
    fileWaiting: '等待',
    indexLabel: '本地索引還原',
    waitingLabel: '等待資料到達',
    rebuildingLabel: '本地還原索引中',
    rebuiltLabel: '已完成同步與索引還原',
    channels: {
      official: {
        tabLabel: '白守官方雲 · 端對端加密',
        status: {
          idle: '準備加密同步',
          uploading: '本機 AES-256-GCM 加密上傳',
          fanout: '密文分發到各端',
          rebuilding: '各端解密並還原本地索引',
          done: '端對端加密同步完成',
        },
        fileSentTag: '已加密',
        hubTitle: '白守官方雲',
        hubSub: '官方託管 · 歷史版本時光機',
        hubBadge: '僅流轉 AES-256-GCM 密文',
        deviceSub: '收到密文 · 本地解密還原',
        fileArrivedTag: '已解密',
        summary: [
          '同步日記 · 圖片 · 圖譜資料',
          '本地向量索引各端自動重建',
          '官方雲零知識 · 含歷史時光機',
        ],
      },
      selfhosted: {
        tabLabel: '自建 S3 · WebDAV 私有直連',
        status: {
          idle: '準備直連同步',
          uploading: 'HTTPS 直傳私有儲存',
          fanout: '各端增量拉取記憶資料',
          rebuilding: '各端本地還原索引',
          done: '私有直連同步完成',
        },
        fileSentTag: '已直傳',
        hubTitle: '自建 S3 / WebDAV',
        hubSub: '你的私有物件儲存桶 / NAS',
        hubBadge: 'HTTPS 私有直連 · 目錄清晰可控',
        deviceSub: '增量拉取 · 本地還原索引',
        fileArrivedTag: '已同步',
        summary: [
          '日記 · 圖片 · 圖譜增量直傳',
          '本地向量索引各端自動重建',
          '私有儲存自主可控 · 永久免費',
        ],
      },
    },
  },
};
