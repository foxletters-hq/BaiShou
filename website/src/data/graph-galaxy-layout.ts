/**
 * 人生关系图谱 · 确定性力导向布局（纯函数，SSR 与浏览器结果一致）
 * 核心节点按手工锚点固定（保证标签排布清爽），外围星群用带种子的力导向迭代散开。
 */

/** 布局所用的虚拟画布尺寸，渲染时再按真实舞台缩放 */
export const GALAXY_W = 1000;
export const GALAXY_H = 520;

export interface LayoutNode {
  x: number;
  y: number;
  r: number;
  core: boolean;
}

export interface LayoutEdge {
  a: number;
  b: number;
}

/** mulberry32：小巧的确定性伪随机数发生器 */
export function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 核心节点标签的避让盒（标签画在节点正下方） */
const LABEL_HALF_W = 52;
const LABEL_HALF_H = 11;
const LABEL_GAP = 15;
const MARGIN = 26;
const ITERATIONS = 280;

interface Velocity {
  vx: number;
  vy: number;
}

function pushApart(a: LayoutNode, b: LayoutNode, va: Velocity, vb: Velocity, alpha: number): void {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d2 = dx * dx + dy * dy + 0.01;
  if (d2 > 170 * 170) return;
  const d = Math.sqrt(d2);
  const ux = dx / d;
  const uy = dy / d;
  const minD = a.r + b.r + (a.core || b.core ? 24 : 12);
  let f = ((a.core || b.core ? 1500 : 820) / d2) * alpha;
  if (d < minD) f += (minD - d) * 0.5;
  if (!a.core) {
    va.vx -= ux * f;
    va.vy -= uy * f;
  }
  if (!b.core) {
    vb.vx += ux * f;
    vb.vy += uy * f;
  }
}

/** 外围节点不得压住核心节点下方的标签 */
function avoidLabel(core: LayoutNode, p: LayoutNode, v: Velocity): void {
  const cy = core.y + core.r + LABEL_GAP;
  const halfW = LABEL_HALF_W + p.r + 4;
  const halfH = LABEL_HALF_H + p.r + 4;
  const dx = p.x - core.x;
  const dy = p.y - cy;
  if (Math.abs(dx) >= halfW || Math.abs(dy) >= halfH) return;
  const pushX = halfW - Math.abs(dx);
  const pushY = halfH - Math.abs(dy);
  if (pushY < pushX) v.vy += (dy >= 0 ? 1 : -1) * pushY * 0.4;
  else v.vx += (dx >= 0 ? 1 : -1) * pushX * 0.4;
}

function pullEdges(nodes: LayoutNode[], edges: readonly LayoutEdge[], vel: Velocity[], alpha: number): void {
  for (const e of edges) {
    const A = nodes[e.a];
    const B = nodes[e.b];
    if (A.core && B.core) continue;
    const dx = B.x - A.x;
    const dy = B.y - A.y;
    const d = Math.sqrt(dx * dx + dy * dy) || 1;
    const rest = A.core || B.core ? 54 : 40;
    const f = (d - rest) * 0.035 * alpha;
    const fx = (dx / d) * f;
    const fy = (dy / d) * f;
    if (!A.core) {
      vel[e.a].vx += fx;
      vel[e.a].vy += fy;
    }
    if (!B.core) {
      vel[e.b].vx -= fx;
      vel[e.b].vy -= fy;
    }
  }
}

/**
 * 对外围节点做力导向迭代：互斥 + 沿边弹簧 + 标签避让 + 边界约束。
 * 会原地修改 nodes 的 x / y，核心节点保持锚点不动。
 */
export function relaxGalaxy(nodes: LayoutNode[], edges: readonly LayoutEdge[]): void {
  const vel: Velocity[] = nodes.map(() => ({ vx: 0, vy: 0 }));
  const cores = nodes.filter((n) => n.core);
  for (let it = 0; it < ITERATIONS; it++) {
    const alpha = 1 - it / ITERATIONS;
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        pushApart(nodes[i], nodes[j], vel[i], vel[j], alpha);
      }
    }
    pullEdges(nodes, edges, vel, alpha);
    nodes.forEach((n, i) => {
      if (n.core) return;
      for (const c of cores) avoidLabel(c, n, vel[i]);
      const v = vel[i];
      v.vx *= 0.55;
      v.vy *= 0.55;
      n.x = Math.max(MARGIN, Math.min(GALAXY_W - MARGIN, n.x + v.vx));
      n.y = Math.max(MARGIN, Math.min(GALAXY_H - MARGIN, n.y + v.vy));
    });
  }
}
