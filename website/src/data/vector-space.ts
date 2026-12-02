import type {
  VectorClusterId,
  VectorHitBlockId,
  VectorLabeledBlockId,
} from '../i18n/sections/vector';

/** 语义空间 SVG 的 viewBox 尺寸（宽高比决定舞台星空高度） */
export const VEC_VIEW = { w: 640, h: 330 } as const;

export const VEC_CLUSTERS: readonly VectorClusterId[] = [
  'sea',
  'weather',
  'coffee',
  'mood',
  'family',
  'work',
];

/** 主题簇的星云中心与半径（只做柔光背景） */
export const VEC_NEBULAE: readonly { cluster: VectorClusterId; x: number; y: number; r: number }[] = [
  { cluster: 'sea', x: 140, y: 112, r: 86 },
  { cluster: 'weather', x: 306, y: 64, r: 64 },
  { cluster: 'coffee', x: 494, y: 78, r: 74 },
  { cluster: 'mood', x: 338, y: 182, r: 72 },
  { cluster: 'family', x: 168, y: 254, r: 88 },
  { cluster: 'work', x: 530, y: 240, r: 82 },
];

export interface VectorBlock {
  id: string;
  x: number;
  y: number;
  cluster: VectorClusterId;
  /** 有短标题的块；标题文案来自 i18n blocks */
  label?: VectorLabeledBlockId;
  /** 标题放在块下方（默认上方），用来错开拥挤处 */
  below?: boolean;
}

/** 32 个向量块：6 个主题簇，16 个带短标题 */
export const VEC_BLOCKS: readonly VectorBlock[] = [
  { id: 'pier', x: 112, y: 84, cluster: 'sea', label: 'pier' },
  { id: 'breeze', x: 172, y: 122, cluster: 'sea', label: 'breeze' },
  { id: 'beachPhoto', x: 92, y: 142, cluster: 'sea', label: 'beachPhoto', below: true },
  { id: 'sea-4', x: 158, y: 66, cluster: 'sea' },
  { id: 'sea-5', x: 200, y: 94, cluster: 'sea' },
  { id: 'sea-6', x: 136, y: 168, cluster: 'sea' },
  { id: 'sunset', x: 266, y: 58, cluster: 'weather', label: 'sunset' },
  { id: 'firstSnow', x: 338, y: 44, cluster: 'weather', label: 'firstSnow' },
  { id: 'weather-3', x: 312, y: 88, cluster: 'weather' },
  { id: 'weather-4', x: 360, y: 80, cluster: 'weather' },
  { id: 'pourOver', x: 462, y: 66, cluster: 'coffee', label: 'pourOver' },
  { id: 'latteArt', x: 536, y: 52, cluster: 'coffee', label: 'latteArt' },
  { id: 'coffee-3', x: 506, y: 100, cluster: 'coffee' },
  { id: 'coffee-4', x: 446, y: 104, cluster: 'coffee' },
  { id: 'coffee-5', x: 560, y: 96, cluster: 'coffee' },
  { id: 'rainDiary', x: 312, y: 178, cluster: 'mood', label: 'rainDiary', below: true },
  { id: 'nightRide', x: 384, y: 196, cluster: 'mood', label: 'nightRide', below: true },
  { id: 'mood-3', x: 352, y: 150, cluster: 'mood' },
  { id: 'mood-4', x: 336, y: 222, cluster: 'mood' },
  { id: 'mood-5', x: 402, y: 160, cluster: 'mood' },
  { id: 'familyDinner', x: 146, y: 240, cluster: 'family', label: 'familyDinner' },
  { id: 'momSoup', x: 210, y: 270, cluster: 'family', label: 'momSoup', below: true },
  { id: 'dadFishing', x: 96, y: 282, cluster: 'family', label: 'dadFishing', below: true },
  { id: 'videoCall', x: 238, y: 222, cluster: 'family', label: 'videoCall' },
  { id: 'family-5', x: 168, y: 300, cluster: 'family' },
  { id: 'family-6', x: 104, y: 206, cluster: 'family' },
  { id: 'moduleDone', x: 494, y: 214, cluster: 'work', label: 'moduleDone' },
  { id: 'weeklyNote', x: 566, y: 246, cluster: 'work', label: 'weeklyNote', below: true },
  { id: 'release', x: 498, y: 280, cluster: 'work', label: 'release', below: true },
  { id: 'work-4', x: 576, y: 200, cluster: 'work' },
  { id: 'work-5', x: 456, y: 252, cluster: 'work' },
  { id: 'work-6', x: 610, y: 280, cluster: 'work' },
];

export const VEC_BLOCK_MAP: ReadonlyMap<string, VectorBlock> = new Map(
  VEC_BLOCKS.map((block) => [block.id, block]),
);

export interface VectorHit {
  block: VectorHitBlockId;
  score: string;
  file: string;
  /** 原文切片起始行号 */
  line: number;
  /** 分值胶囊放在块的左侧或右侧 */
  side: 'l' | 'r';
}

export interface VectorQueryPlan {
  fox: { x: number; y: number };
  hits: readonly [VectorHit, VectorHit, VectorHit, VectorHit];
}

/** 三条检索剧本：小狐狸落点 + 按相似度排序的 4 个命中块 */
export const VEC_QUERIES: readonly [VectorQueryPlan, VectorQueryPlan, VectorQueryPlan] = [
  {
    fox: { x: 214, y: 172 },
    hits: [
      { block: 'pier', score: '0.92', file: '2026-08-16.md', line: 12, side: 'l' },
      { block: 'breeze', score: '0.87', file: '2026-08-16.md', line: 15, side: 'r' },
      { block: 'beachPhoto', score: '0.81', file: '2026-08-17.md', line: 4, side: 'l' },
      { block: 'sunset', score: '0.74', file: '2026-08-16.md', line: 9, side: 'r' },
    ],
  },
  {
    fox: { x: 290, y: 126 },
    hits: [
      { block: 'rainDiary', score: '0.89', file: '2026-11-18.md', line: 6, side: 'l' },
      { block: 'videoCall', score: '0.84', file: '2026-10-23.md', line: 20, side: 'r' },
      { block: 'pourOver', score: '0.79', file: '2026-11-02.md', line: 3, side: 'l' },
      { block: 'nightRide', score: '0.72', file: '2026-09-27.md', line: 11, side: 'r' },
    ],
  },
  {
    fox: { x: 270, y: 290 },
    hits: [
      { block: 'familyDinner', score: '0.94', file: '2026-10-23.md', line: 8, side: 'l' },
      { block: 'momSoup', score: '0.88', file: '2026-10-23.md', line: 14, side: 'l' },
      { block: 'dadFishing', score: '0.83', file: '2026-09-14.md', line: 5, side: 'r' },
      { block: 'videoCall', score: '0.76', file: '2026-10-23.md', line: 20, side: 'r' },
    ],
  },
];
