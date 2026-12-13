/** 第三章「人生关系图谱」文案类型（归属：graph 章节） */

/** 六大节点类别：人物与伙伴 / 关键事件 / 地点 / 长期偏好 / 情绪印记 / 日记锚点 */
export type GraphCategory =
  | 'person'
  | 'event'
  | 'place'
  | 'preference'
  | 'emotion'
  | 'entry';

/** 带标签的核心节点（外围星群无需标签） */
export type GraphNodeId =
  | 'me'
  | 'latte'
  | 'mom'
  | 'dad'
  | 'sister'
  | 'dinner'
  | 'sunrise'
  | 'release'
  | 'zhengzhou'
  | 'pier'
  | 'cafe'
  | 'coffee'
  | 'ride'
  | 'huilatang'
  | 'steady'
  | 'happy'
  | 'entryFamily'
  | 'entrySunrise'
  | 'entryRelease'
  | 'entryRide';

/** 预设的多跳寻路剧本 */
export type GraphRouteId = 'family' | 'sunrise' | 'release' | 'ride';

export interface GraphNodeMeta {
  label: string;
}

export interface GraphRouteMeta {
  /** 底部切换标签上的短标题 */
  tab: string;
  /** 用户向伙伴提出的问题 */
  question: string;
  /** 路径上相邻节点之间的关系名，长度 = 路径节点数 - 1 */
  relations: readonly string[];
  /** 一句召回说明 */
  recall: string;
}

export interface GraphPoint {
  title: string;
  desc: string;
}

export interface GraphDemoMessages {
  windowTitle: string;
  /** 例：「{nodes} 个节点 · {edges} 条关系边」 */
  status: string;
  hint: string;
  routeTag: string;
  /** 例：「{n} 跳」 */
  hops: string;
  /** 画布的无障碍描述 */
  canvasLabel: string;
  nodes: Record<GraphNodeId, GraphNodeMeta>;
  routes: Record<GraphRouteId, GraphRouteMeta>;
}

export interface GraphStageMessages {
  eyebrow: string;
  title: string;
  badge: string;
  lead: string;
  points: readonly [GraphPoint, GraphPoint, GraphPoint];
  legend: Record<GraphCategory, string>;
  demo: GraphDemoMessages;
}
