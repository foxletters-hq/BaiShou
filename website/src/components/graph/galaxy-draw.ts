/** 图谱画布逐帧绘制：边 → 寻路流光 → 外围星群 → 核心节点 → 标签（纯绘制，不持有状态） */
import { GALAXY_H, GALAXY_W, type GalaxyModel } from '../../data/graph-galaxy';
import { withAlpha, type GalaxyPalette } from './galaxy-theme';

export interface Viewport {
  sx: number;
  sy: number;
  ox: number;
  oy: number;
  /** 节点半径缩放 */
  rs: number;
}

export function makeViewport(w: number, h: number): Viewport {
  const compact = w < 520;
  const padX = compact ? Math.max(30, w * 0.085) : Math.min(40, w * 0.04);
  const padY = compact ? 24 : 22;
  const sx = (w - padX * 2) / GALAXY_W;
  const sy = Math.min((h - padY * 2) / GALAXY_H, sx * (compact ? 2.05 : 1.7));
  return { sx, sy, ox: padX, oy: (h - GALAXY_H * sy) / 2, rs: Math.max(0.72, Math.min(1.22, (sx + sy) / 2)) };
}

export interface FrameInput {
  ctx: CanvasRenderingContext2D;
  model: GalaxyModel;
  palette: GalaxyPalette;
  vp: Viewport;
  px: Float32Array;
  py: Float32Array;
  alpha: Float32Array;
  hover: number;
  route: readonly number[];
  /** 已走过的跳数（浮点，0 ~ route.length - 1） */
  progress: number;
  labels: readonly string[];
  hoverTip: string;
}

const ease = (t: number): number => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

function drawEdges(f: FrameInput): void {
  const { ctx, model, palette, px, py, alpha, hover, vp } = f;
  for (const e of model.edges) {
    const touch = hover >= 0 && (e.a === hover || e.b === hover);
    const coreEdge = model.nodes[e.a].core && model.nodes[e.b].core;
    const base = touch ? 0.85 : coreEdge ? 0.42 : 0.24;
    const a = Math.min(alpha[e.a], alpha[e.b]) * base;
    if (a < 0.02) continue;
    ctx.strokeStyle = touch ? withAlpha(palette.cats[model.nodes[hover].cat], a) : withAlpha(palette.edge, a);
    ctx.lineWidth = (touch ? 1.8 : coreEdge ? 1.15 : 0.8) * vp.rs;
    ctx.beginPath();
    ctx.moveTo(px[e.a], py[e.a]);
    ctx.lineTo(px[e.b], py[e.b]);
    ctx.stroke();
  }
}

function drawRoute(f: FrameInput): void {
  const { ctx, model, palette, px, py, route, progress, vp } = f;
  for (let k = 0; k < route.length - 1; k++) {
    const t = Math.max(0, Math.min(1, progress - k));
    if (t <= 0) break;
    const a = route[k];
    const b = route[k + 1];
    const e = ease(t);
    const hx = px[a] + (px[b] - px[a]) * e;
    const hy = py[a] + (py[b] - py[a]) * e;
    const ca = palette.cats[model.nodes[a].cat];
    const cb = palette.cats[model.nodes[b].cat];
    const grad = ctx.createLinearGradient(px[a], py[a], px[b], py[b]);
    grad.addColorStop(0, ca);
    grad.addColorStop(1, cb);
    ctx.save();
    ctx.shadowColor = withAlpha(cb, 0.8);
    ctx.shadowBlur = 14 * vp.rs;
    ctx.strokeStyle = grad;
    ctx.lineWidth = 3 * vp.rs;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(px[a], py[a]);
    ctx.lineTo(hx, hy);
    ctx.stroke();
    ctx.restore();
    if (t < 1) {
      const r = 9.5 * vp.rs;
      const glow = ctx.createRadialGradient(hx, hy, 0, hx, hy, r);
      glow.addColorStop(0, withAlpha(cb, 0.9));
      glow.addColorStop(0.5, withAlpha(cb, 0.45));
      glow.addColorStop(1, withAlpha(cb, 0));
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(hx, hy, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function drawNode(f: FrameInput, i: number, reachedFor: number): void {
  const { ctx, model, palette, px, py, alpha, vp } = f;
  const n = model.nodes[i];
  const a = alpha[i];
  if (a < 0.02) return;
  const color = palette.cats[n.cat];
  const isHot = reachedFor >= 0 || i === f.hover;
  const r = n.r * vp.rs * (i === f.hover ? 1.15 : 1);
  const x = px[i];
  const y = py[i];
  // 仅核心与当前激活节点保留均匀同心柔光晕，绝无偏心高光球体感
  if (n.core || isHot) {
    const haloR = r * (isHot ? 2.5 : 1.95);
    const haloAlpha = isHot
      ? palette.dark
        ? 0.36
        : 0.24
      : palette.dark
        ? 0.22
        : 0.14;
    const halo = ctx.createRadialGradient(x, y, r * 0.85, x, y, haloR);
    halo.addColorStop(0, withAlpha(color, haloAlpha * a));
    halo.addColorStop(1, withAlpha(color, 0));
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(x, y, haloR, 0, Math.PI * 2);
    ctx.fill();
  }
  if (reachedFor >= 0 && reachedFor < 1) {
    const u = reachedFor;
    const burstR = r * (1.8 + u * 2.4);
    const burst = ctx.createRadialGradient(x, y, r, x, y, burstR);
    burst.addColorStop(0, withAlpha(color, 0.38 * (1 - u)));
    burst.addColorStop(1, withAlpha(color, 0));
    ctx.fillStyle = burst;
    ctx.beginPath();
    ctx.arc(x, y, burstR, 0, Math.PI * 2);
    ctx.fill();
  }
  // 现代 2D 扁平纯色实心圆点
  ctx.globalAlpha = n.core ? a : a * 0.88;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;
}

interface LabelBox {
  l: number;
  r: number;
  t: number;
  b: number;
}

function overlaps(a: LabelBox, placed: readonly LabelBox[]): boolean {
  for (const p of placed) {
    if (a.l < p.r && a.r > p.l && a.t < p.b && a.b > p.t) return true;
  }
  return false;
}

function drawLabel(
  f: FrameInput,
  i: number,
  strong: boolean,
  w: number,
  h: number,
  placed: LabelBox[] | null,
): void {
  const { ctx, model, palette, px, py, alpha, vp } = f;
  const n = model.nodes[i];
  const text = f.labels[i];
  if (!text) return;
  const a = Math.max(alpha[i], strong ? 1 : 0);
  if (a < 0.05) return;
  const isMe = n.id === 'me';
  const compact = w < 520;
  const baseSize = isMe ? (compact ? 13.5 : 14.5) : strong ? (compact ? 11.8 : 13) : compact ? 11 : 12.2;
  const size = baseSize * Math.max(0.9, Math.min(1.1, vp.rs));
  ctx.font = `${isMe || strong ? 700 : 600} ${size.toFixed(1)}px ${palette.font}`;
  const halfW = ctx.measureText(text).width / 2;
  const lx = Math.max(halfW + 6, Math.min(w - halfW - 6, px[i]));
  const nr = n.r * vp.rs;
  const belowY = Math.min(h - size - 4, py[i] + nr + 5);
  const aboveY = Math.max(4, py[i] - nr - size - 5);
  let y = belowY;
  if (placed) {
    const pad = 2;
    const mk = (top: number): LabelBox => ({ l: lx - halfW - pad, r: lx + halfW + pad, t: top - 1, b: top + size + 2 });
    const boxBelow = mk(belowY);
    if (overlaps(boxBelow, placed)) {
      const boxAbove = mk(aboveY);
      if (!overlaps(boxAbove, placed)) {
        y = aboveY;
        placed.push(boxAbove);
      } else if (!strong && !isMe && i !== f.hover) {
        return;
      } else {
        placed.push(boxBelow);
      }
    } else {
      placed.push(boxBelow);
    }
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.globalAlpha = a;
  ctx.lineJoin = 'round';
  ctx.lineWidth = 4;
  ctx.strokeStyle = palette.halo;
  ctx.strokeText(text, lx, y);
  ctx.fillStyle = palette.label;
  ctx.fillText(text, lx, y);
  ctx.globalAlpha = 1;
}

function drawTip(f: FrameInput): void {
  const { ctx, palette, px, py, hover, model, vp } = f;
  if (hover < 0 || model.nodes[hover].core || !f.hoverTip) return;
  ctx.font = `600 12px ${palette.font}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  const y = py[hover] - model.nodes[hover].r * vp.rs - 6;
  ctx.lineWidth = 4;
  ctx.strokeStyle = palette.halo;
  ctx.strokeText(f.hoverTip, px[hover], y);
  ctx.fillStyle = palette.cats[model.nodes[hover].cat];
  ctx.fillText(f.hoverTip, px[hover], y);
}

export function drawGalaxy(f: FrameInput, w: number, h: number): void {
  const { ctx, model, route, progress } = f;
  ctx.clearRect(0, 0, w, h);
  drawEdges(f);
  drawRoute(f);
  const reached = new Map<number, number>();
  route.forEach((idx, k) => {
    if (progress >= k) reached.set(idx, Math.min(1, (progress - k) * 1.2));
  });
  for (const n of model.nodes) if (!n.core) drawNode(f, n.index, reached.get(n.index) ?? -1);
  for (const n of model.nodes) if (n.core) drawNode(f, n.index, reached.get(n.index) ?? -1);
  const placed: LabelBox[] | null = w < 520 ? [] : null;
  const coreNodes = model.nodes.filter((n) => n.core);
  if (placed) {
    const priority = (idx: number, id: string | null): number =>
      id === 'me' ? 0 : idx === f.hover ? 1 : reached.has(idx) ? 2 : route.includes(idx) ? 3 : 4;
    coreNodes.sort((a, b) => priority(a.index, a.id) - priority(b.index, b.id));
  }
  for (const n of coreNodes) drawLabel(f, n.index, reached.has(n.index), w, h, placed);
  drawTip(f);
}
