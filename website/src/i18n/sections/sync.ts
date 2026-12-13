/** 第四章「本地优先与多端同步」文案类型（归属：sync 章节） */

export type SyncChannelMode = 'official' | 'selfhosted';

/** 章节上方的一张核心特性小卡 */
export interface SyncFeatureMessage {
  title: string;
  desc: string;
}

/** 舞台标题栏随时间轴推进的状态文字 */
export interface SyncStatusMessages {
  idle: string;
  uploading: string;
  fanout: string;
  rebuilding: string;
  done: string;
}

/** 单个同步通道（白守官方云 E2EE / 自建 S3 · WebDAV 私有直连）的专属文案 */
export interface SyncChannelMessages {
  tabLabel: string;
  status: SyncStatusMessages;
  fileSentTag: string;
  hubTitle: string;
  hubSub: string;
  hubBadge: string;
  deviceSub: string;
  fileArrivedTag: string;
  summary: readonly [string, string, string];
}

export interface SyncStageMessages {
  eyebrow: string;
  title: string;
  badge: string;
  lead: string;
  features: readonly [
    SyncFeatureMessage,
    SyncFeatureMessage,
    SyncFeatureMessage,
  ];
  demo: {
    windowTitle: string;
    channelAria: string;
    replayLabel: string;
    /** 左：主力电脑本地库 */
    pcTitle: string;
    pcSub: string;
    localIndexLabel: string;
    localOnlyTag: string;
    /** 右：两台接收设备共享标签 */
    phoneTitle: string;
    laptopTitle: string;
    fileWaiting: string;
    indexLabel: string;
    waitingLabel: string;
    rebuildingLabel: string;
    rebuiltLabel: string;
    /** 双通道专属文案 */
    channels: Record<SyncChannelMode, SyncChannelMessages>;
  };
}
