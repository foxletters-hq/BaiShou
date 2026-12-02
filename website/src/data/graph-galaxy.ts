/**
 * 人生关系图谱 · 星系数据模型
 * 20 颗核心节点（带标签）+ 56 颗外围星群 = 76 颗彩色实心节点；布局见 graph-galaxy-layout.ts。
 */
import type { GraphCategory, GraphNodeId, GraphRouteId } from '../i18n/sections/graph';
import { relaxGalaxy, seeded, type LayoutEdge, type LayoutNode } from './graph-galaxy-layout';

export { GALAXY_H, GALAXY_W } from './graph-galaxy-layout';

export const GRAPH_CATEGORIES: readonly GraphCategory[] = [
  'person',
  'event',
  'place',
  'preference',
  'emotion',
  'entry',
];

/** [id, 类别, 锚点 x, 锚点 y, 半径]（虚拟画布 1000 × 520） */
type CoreSpec = readonly [GraphNodeId, GraphCategory, number, number, number];

export const GRAPH_CORE_SPECS: readonly CoreSpec[] = [
  ['me', 'person', 500, 262, 17],
  ['latte', 'person', 622, 168, 13.5],
  ['mom', 'person', 352, 150, 12],
  ['dad', 'person', 218, 92, 11],
  ['sister', 'person', 372, 342, 12],
  ['dinner', 'event', 222, 248, 12.5],
  ['sunrise', 'event', 742, 92, 12],
  ['release', 'event', 690, 300, 12.5],
  ['zhengzhou', 'place', 462, 456, 11],
  ['pier', 'place', 880, 158, 10.5],
  ['cafe', 'place', 812, 372, 10.5],
  ['coffee', 'preference', 912, 448, 10.5],
  ['ride', 'preference', 600, 404, 10.5],
  ['huilatang', 'preference', 102, 336, 10.5],
  ['steady', 'emotion', 318, 452, 10.5],
  ['happy', 'emotion', 488, 82, 10.5],
  ['entryFamily', 'entry', 92, 168, 9.5],
  ['entrySunrise', 'entry', 912, 276, 9.5],
  ['entryRelease', 'entry', 724, 470, 9.5],
  ['entryRide', 'entry', 168, 462, 9.5],
];

/** 核心关系边（无向） */
export const GRAPH_CORE_EDGES: readonly (readonly [GraphNodeId, GraphNodeId])[] = [
  ['me', 'latte'], ['me', 'mom'], ['me', 'dad'], ['me', 'sister'],
  ['mom', 'dad'], ['mom', 'sister'], ['me', 'dinner'], ['sister', 'dinner'],
  ['mom', 'dinner'], ['dad', 'dinner'], ['mom', 'huilatang'], ['dinner', 'huilatang'],
  ['huilatang', 'entryFamily'], ['dinner', 'entryFamily'], ['dinner', 'zhengzhou'], ['dinner', 'happy'],
  ['me', 'sunrise'], ['latte', 'sunrise'], ['sunrise', 'pier'], ['pier', 'entrySunrise'],
  ['sunrise', 'happy'], ['sunrise', 'entrySunrise'], ['me', 'release'], ['latte', 'release'],
  ['release', 'cafe'], ['cafe', 'coffee'], ['coffee', 'entryRelease'], ['release', 'happy'],
  ['me', 'coffee'], ['coffee', 'steady'], ['me', 'ride'], ['ride', 'zhengzhou'],
  ['zhengzhou', 'steady'], ['steady', 'entryRide'], ['dad', 'ride'], ['latte', 'happy'],
];

/** 四条预设寻路剧本：我 ──▶ 人物/事件 ──▶ 地点/偏好 ──▶ 关联日记 */
export const GRAPH_ROUTES: Record<GraphRouteId, readonly GraphNodeId[]> = {
  family: ['me', 'sister', 'dinner', 'huilatang', 'entryFamily'],
  sunrise: ['me', 'latte', 'sunrise', 'pier', 'entrySunrise'],
  release: ['me', 'release', 'cafe', 'coffee', 'entryRelease'],
  ride: ['me', 'ride', 'zhengzhou', 'steady', 'entryRide'],
};

export const GRAPH_ROUTE_ORDER: readonly GraphRouteId[] = ['family', 'sunrise', 'release', 'ride'];

/** 寻路动画节奏（画布脉冲与底部路径胶囊共用） */
export const GRAPH_ROUTE_LEAD_MS = 450;
export const GRAPH_HOP_MS = 950;
export const GRAPH_ROUTE_CYCLE_MS = 8200;

const PERIPHERAL_COUNT = 56;
const SEED = 20261130;

export interface GalaxyNode extends LayoutNode {
  index: number;
  id: GraphNodeId | null;
  cat: GraphCategory;
  /** 呼吸浮动的相位与角速度 */
  phase: number;
  speed: number;
}

export interface GalaxyModel {
  nodes: GalaxyNode[];
  edges: LayoutEdge[];
  neighbors: number[][];
  indexOf: Map<GraphNodeId, number>;
}

function edgeKey(a: number, b: number): string {
  return a < b ? `${a}-${b}` : `${b}-${a}`;
}

function buildModel(): GalaxyModel {
  const rnd = seeded(SEED);
  const indexOf = new Map<GraphNodeId, number>();
  const nodes: GalaxyNode[] = GRAPH_CORE_SPECS.map(([id, cat, x, y, r], index) => {
    indexOf.set(id, index);
    return { index, id, cat, x, y, r, core: true, phase: rnd() * Math.PI * 2, speed: 0.5 + rnd() * 0.4 };
  });
  const edges: LayoutEdge[] = [];
  const seen = new Set<string>();
  const addEdge = (a: number, b: number): void => {
    const key = edgeKey(a, b);
    if (a === b || seen.has(key)) return;
    seen.add(key);
    edges.push({ a, b });
  };
  for (const [from, to] of GRAPH_CORE_EDGES) addEdge(indexOf.get(from) ?? 0, indexOf.get(to) ?? 0);

  const coreCount = nodes.length;
  for (let i = 0; i < PERIPHERAL_COUNT; i++) {
    const parent = 1 + Math.floor(rnd() * (coreCount - 1));
    const host = nodes[parent];
    const angle = rnd() * Math.PI * 2;
    const dist = 38 + rnd() * 52;
    const cat = rnd() < 0.5 ? host.cat : GRAPH_CATEGORIES[Math.floor(rnd() * GRAPH_CATEGORIES.length)];
    const index = nodes.length;
    nodes.push({
      index,
      id: null,
      cat,
      x: host.x + Math.cos(angle) * dist,
      y: host.y + Math.sin(angle) * dist * 0.8,
      r: 3.2 + rnd() * 2.6,
      core: false,
      phase: rnd() * Math.PI * 2,
      speed: 0.6 + rnd() * 0.7,
    });
    addEdge(index, parent);
    const roll = rnd();
    if (roll < 0.34 && index - 1 >= coreCount) addEdge(index, index - 1);
    else if (roll < 0.52) addEdge(index, 1 + Math.floor(rnd() * (coreCount - 1)));
  }

  relaxGalaxy(nodes, edges);
  const neighbors: number[][] = nodes.map(() => []);
  for (const e of edges) {
    neighbors[e.a].push(e.b);
    neighbors[e.b].push(e.a);
  }
  return { nodes, edges, neighbors, indexOf };
}

let cached: GalaxyModel | null = null;

/** 惰性构建并缓存星系模型（纯计算，SSR 安全） */
export function getGalaxyModel(): GalaxyModel {
  if (!cached) cached = buildModel();
  return cached;
}

/** 点击核心节点时应播放的寻路剧本（「我」→ 轮到下一条） */
export function routeForNode(id: GraphNodeId, current: GraphRouteId): GraphRouteId {
  if (id === 'me') {
    const i = GRAPH_ROUTE_ORDER.indexOf(current);
    return GRAPH_ROUTE_ORDER[(i + 1) % GRAPH_ROUTE_ORDER.length];
  }
  const hit = GRAPH_ROUTE_ORDER.find((rid) => GRAPH_ROUTES[rid].includes(id));
  if (hit) return hit;
  const model = getGalaxyModel();
  const idx = model.indexOf.get(id) ?? 0;
  const near = GRAPH_ROUTE_ORDER.find((rid) =>
    GRAPH_ROUTES[rid].some((nid) => model.neighbors[idx].includes(model.indexOf.get(nid) ?? -1)),
  );
  return near ?? current;
}

/** 两个核心节点之间是否存在关系边 */
export function hasGraphEdge(a: GraphNodeId, b: GraphNodeId): boolean {
  const model = getGalaxyModel();
  const ia = model.indexOf.get(a);
  const ib = model.indexOf.get(b);
  if (ia === undefined || ib === undefined) return false;
  return model.neighbors[ia].includes(ib);
}
