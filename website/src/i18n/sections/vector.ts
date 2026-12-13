/** 第二章「语义向量数据库」文案类型（归属：vector 章节） */

/** 语义空间中的主题簇 */
export type VectorClusterId = 'sea' | 'weather' | 'coffee' | 'mood' | 'family' | 'work';

/** 会被检索命中、需要展示原文切片的向量块 */
export type VectorHitBlockId =
  | 'pier'
  | 'breeze'
  | 'beachPhoto'
  | 'sunset'
  | 'rainDiary'
  | 'videoCall'
  | 'pourOver'
  | 'nightRide'
  | 'familyDinner'
  | 'momSoup'
  | 'dadFishing';

/** 舞台上带短标题的向量块（命中块 + 若干氛围块） */
export type VectorLabeledBlockId =
  | VectorHitBlockId
  | 'firstSnow'
  | 'latteArt'
  | 'moduleDone'
  | 'weeklyNote'
  | 'release';

export interface VectorStepCopy {
  title: string;
  desc: string;
}

export interface VectorStageMessages {
  eyebrow: string;
  title: string;
  badge: string;
  lead: string;
  steps: readonly [VectorStepCopy, VectorStepCopy, VectorStepCopy];
  stage: {
    windowTitle: string;
    status: string;
    queriesAria: string;
    spaceAria: string;
    foxLabel: string;
    legendAria: string;
    hitsLabel: string;
    scoreLabel: string;
    sourceLabel: string;
  };
  /** 顶部三个语义提问，顺序与 data/vector-space.ts 的检索剧本一一对应 */
  queries: readonly [string, string, string];
  clusters: Record<VectorClusterId, string>;
  blocks: Record<VectorLabeledBlockId, string>;
  /** 命中块对应的本地 .md 原文切片（每行一句） */
  excerpts: Record<VectorHitBlockId, readonly string[]>;
}
