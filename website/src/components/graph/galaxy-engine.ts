/**
 * 图谱画布引擎：尺寸 / 主题 / 呼吸浮动 / 悬停高亮 / 拖拽回弹 / 寻路进度。
 * 仅在浏览器 useEffect 中实例化；离屏时 stop() 暂停 rAF。
 */
import type { GraphCategory, GraphNodeId } from '../../i18n/sections/graph';
import {
  GRAPH_HOP_MS,
  GRAPH_ROUTE_LEAD_MS,
  getGalaxyModel,
  type GalaxyModel,
} from '../../data/graph-galaxy';
import { drawGalaxy, makeViewport, type Viewport } from './galaxy-draw';
import { readPalette, type GalaxyPalette } from './galaxy-theme';

export interface EngineOptions {
  labels: readonly string[];
  catLabels: Record<GraphCategory, string>;
  reducedMotion: boolean;
  onNodeClick: (id: GraphNodeId) => void;
}

export class GalaxyEngine {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly model: GalaxyModel = getGalaxyModel();
  private readonly neighborSets: Set<number>[];
  private palette: GalaxyPalette;
  private vp: Viewport = makeViewport(1, 1);
  private w = 1;
  private h = 1;
  private readonly ox: Float32Array;
  private readonly oy: Float32Array;
  private readonly vx: Float32Array;
  private readonly vy: Float32Array;
  private readonly px: Float32Array;
  private readonly py: Float32Array;
  private readonly alpha: Float32Array;
  private hover = -1;
  private drag = -1;
  private touchTap = -1;
  private dragMoved = false;
  private downX = 0;
  private downY = 0;
  private ptrX = 0;
  private ptrY = 0;
  private last = 0;
  private raf = 0;
  private running = false;
  private route: readonly number[] = [];
  private routeStart = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private opts: EngineOptions,
  ) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    this.ctx = ctx;
    const n = this.model.nodes.length;
    this.ox = new Float32Array(n);
    this.oy = new Float32Array(n);
    this.vx = new Float32Array(n);
    this.vy = new Float32Array(n);
    this.px = new Float32Array(n);
    this.py = new Float32Array(n);
    this.alpha = new Float32Array(n).fill(1);
    this.neighborSets = this.model.neighbors.map((list) => new Set(list));
    this.palette = readPalette(canvas);
    canvas.addEventListener('pointermove', this.onMove);
    canvas.addEventListener('pointerdown', this.onDown);
    canvas.addEventListener('pointerup', this.onUp);
    canvas.addEventListener('pointercancel', this.onCancel);
    canvas.addEventListener('pointerleave', this.onLeave);
    this.resize();
  }

  setOptions(patch: Partial<EngineOptions>): void {
    this.opts = { ...this.opts, ...patch };
    this.redrawIfIdle();
  }

  setRoute(route: readonly number[], startedAt: number): void {
    this.route = route;
    this.routeStart = startedAt;
  }

  resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = Math.max(1, rect.width);
    this.h = Math.max(1, rect.height);
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.vp = makeViewport(this.w, this.h);
    this.redrawIfIdle();
  }

  refreshPalette(): void {
    this.palette = readPalette(this.canvas);
    this.redrawIfIdle();
  }

  start(): void {
    this.running = true;
    if (!this.raf) this.raf = requestAnimationFrame(this.frame);
  }

  stop(): void {
    this.running = false;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  destroy(): void {
    this.stop();
    this.canvas.removeEventListener('pointermove', this.onMove);
    this.canvas.removeEventListener('pointerdown', this.onDown);
    this.canvas.removeEventListener('pointerup', this.onUp);
    this.canvas.removeEventListener('pointercancel', this.onCancel);
    this.canvas.removeEventListener('pointerleave', this.onLeave);
  }

  private redrawIfIdle(): void {
    if (!this.running) this.render(performance.now(), 1);
  }

  private readonly frame = (now: number): void => {
    this.raf = 0;
    if (!this.running) return;
    const dt = this.last ? Math.min(3, (now - this.last) / 16.67) : 1;
    this.last = now;
    this.render(now, dt);
    this.raf = requestAnimationFrame(this.frame);
  };

  private render(now: number, dt: number): void {
    const hops = Math.max(0, this.route.length - 1);
    const progress = this.opts.reducedMotion
      ? hops
      : Math.max(0, Math.min(hops, (now - this.routeStart - GRAPH_ROUTE_LEAD_MS) / GRAPH_HOP_MS));
    this.stepPhysics(dt);
    this.updatePositions(now / 1000);
    this.updateAlpha(dt, progress);
    const hoverNode = this.hover >= 0 ? this.model.nodes[this.hover] : null;
    drawGalaxy(
      {
        ctx: this.ctx,
        model: this.model,
        palette: this.palette,
        vp: this.vp,
        px: this.px,
        py: this.py,
        alpha: this.alpha,
        hover: this.drag >= 0 ? this.drag : this.hover,
        route: this.route,
        progress,
        labels: this.opts.labels,
        hoverTip: hoverNode ? this.opts.catLabels[hoverNode.cat] : '',
      },
      this.w,
      this.h,
    );
  }

  private homeX(i: number): number {
    return this.vp.ox + this.model.nodes[i].x * this.vp.sx;
  }

  private homeY(i: number): number {
    return this.vp.oy + this.model.nodes[i].y * this.vp.sy;
  }

  /** 拖拽节点跟手，直接邻居被轻轻牵动；松手后以过阻尼柔顺漂移回原位，绝不猛弹 */
  private stepPhysics(dt: number): void {
    const d = this.drag;
    let dox = 0;
    let doy = 0;
    if (d >= 0) {
      this.ox[d] = this.ptrX - this.homeX(d);
      this.oy[d] = this.ptrY - this.homeY(d);
      this.vx[d] = 0;
      this.vy[d] = 0;
      dox = this.ox[d];
      doy = this.oy[d];
    }
    const near = d >= 0 ? this.neighborSets[d] : null;
    for (let i = 0; i < this.ox.length; i++) {
      if (i === d) continue;
      const pull = near?.has(i) ? 0.28 : 0;
      this.vx[i] += ((dox * pull - this.ox[i]) * 0.011 - this.vx[i] * 0.22) * dt;
      this.vy[i] += ((doy * pull - this.oy[i]) * 0.011 - this.vy[i] * 0.22) * dt;
      this.ox[i] += this.vx[i] * dt;
      this.oy[i] += this.vy[i] * dt;
    }
  }

  private updatePositions(t: number): void {
    const still = this.opts.reducedMotion;
    for (const n of this.model.nodes) {
      const i = n.index;
      const amp = still ? 0 : (n.id === 'me' ? 0.8 : n.core ? 1.7 : 2.9) * this.vp.rs;
      const bx = Math.sin(t * n.speed + n.phase) * amp;
      const by = Math.cos(t * n.speed * 1.3 + n.phase) * amp;
      this.px[i] = this.homeX(i) + this.ox[i] + bx;
      this.py[i] = this.homeY(i) + this.oy[i] + by;
    }
  }

  private updateAlpha(dt: number, progress: number): void {
    const focus = this.drag >= 0 ? this.drag : this.hover;
    const near = focus >= 0 ? this.neighborSets[focus] : null;
    const k = this.opts.reducedMotion ? 1 : Math.min(1, 0.14 * dt);
    for (const n of this.model.nodes) {
      const i = n.index;
      let target = 1;
      if (near) {
        target = i === focus || near.has(i) ? 1 : 0.16;
      } else if (this.route.length) {
        const step = this.route.indexOf(i);
        if (step >= 0) target = progress >= step ? 1 : 0.7;
        else target = n.core ? 0.5 : 0.34;
      }
      this.alpha[i] += (target - this.alpha[i]) * k;
    }
  }

  private local(e: PointerEvent): [number, number] {
    const rect = this.canvas.getBoundingClientRect();
    return [e.clientX - rect.left, e.clientY - rect.top];
  }

  private hit(x: number, y: number): number {
    let best = -1;
    let bestScore = Infinity;
    for (const n of this.model.nodes) {
      const dist = Math.hypot(this.px[n.index] - x, this.py[n.index] - y);
      if (dist > n.r * this.vp.rs + (n.core ? 9 : 6)) continue;
      const score = n.core ? dist - 1000 : dist;
      if (score < bestScore) {
        bestScore = score;
        best = n.index;
      }
    }
    return best;
  }

  private readonly onMove = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') {
      if (this.touchTap >= 0) {
        const [tx, ty] = this.local(e);
        if (Math.hypot(tx - this.downX, ty - this.downY) > 10) this.touchTap = -1;
      }
      return;
    }
    const [x, y] = this.local(e);
    this.ptrX = x;
    this.ptrY = y;
    if (this.drag >= 0) {
      if (Math.hypot(x - this.downX, y - this.downY) > 4) this.dragMoved = true;
      return;
    }
    this.hover = this.hit(x, y);
    const node = this.hover >= 0 ? this.model.nodes[this.hover] : null;
    this.canvas.style.cursor = node ? (node.core ? 'pointer' : 'grab') : 'default';
    this.redrawIfIdle();
  };

  private readonly onDown = (e: PointerEvent): void => {
    const [x, y] = this.local(e);
    const i = this.hit(x, y);
    if (i < 0) return;
    this.downX = x;
    this.downY = y;
    if (e.pointerType === 'touch') {
      // 触屏不抢占拖拽与滚动，仅记录轻触点以保证页面上下滑动零阻塞
      this.touchTap = i;
      return;
    }
    this.drag = i;
    this.dragMoved = false;
    this.ptrX = x;
    this.ptrY = y;
    this.canvas.setPointerCapture(e.pointerId);
    this.canvas.style.cursor = 'grabbing';
  };

  private readonly onUp = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') {
      if (this.touchTap >= 0) {
        const [x, y] = this.local(e);
        const node = this.model.nodes[this.touchTap];
        if (Math.hypot(x - this.downX, y - this.downY) <= 10 && node.id) {
          this.opts.onNodeClick(node.id);
        }
        this.touchTap = -1;
      }
      return;
    }
    if (this.drag < 0) return;
    const node = this.model.nodes[this.drag];
    if (!this.dragMoved && node.id) this.opts.onNodeClick(node.id);
    this.onCancel(e);
  };

  private readonly onCancel = (e: PointerEvent): void => {
    this.drag = -1;
    this.touchTap = -1;
    if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
    this.canvas.style.cursor = 'default';
  };

  private readonly onLeave = (): void => {
    if (this.drag >= 0) return;
    this.hover = -1;
    this.redrawIfIdle();
  };
}
