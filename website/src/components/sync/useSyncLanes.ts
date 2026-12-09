import { useEffect, useState, type RefObject } from 'react';
import type { SyncLaneId } from './sync-timeline';

export interface Point {
  x: number;
  y: number;
}

/** 三次贝塞尔航道：p0 起点、p1/p2 控制点、p3 终点（单位：舞台内像素） */
export interface SyncLane {
  p0: Point;
  p1: Point;
  p2: Point;
  p3: Point;
}

export interface SyncLaneGeometry {
  width: number;
  height: number;
  lanes: Record<SyncLaneId, SyncLane>;
}

export interface SyncLaneRefs {
  flow: RefObject<HTMLDivElement>;
  source: RefObject<HTMLDivElement>;
  hub: RefObject<HTMLDivElement>;
  phone: RefObject<HTMLDivElement>;
  laptop: RefObject<HTMLDivElement>;
}

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
  cx: number;
  cy: number;
}

/** 两端点之间的平滑 S 形航道；横排时沿 x 轴舒展，竖排时沿 y 轴舒展 */
function bend(p0: Point, p3: Point, horizontal: boolean): SyncLane {
  if (horizontal) {
    const dx = (p3.x - p0.x) * 0.55;
    return {
      p0,
      p1: { x: p0.x + dx, y: p0.y },
      p2: { x: p3.x - dx, y: p3.y },
      p3,
    };
  }
  const dy = (p3.y - p0.y) * 0.55;
  return {
    p0,
    p1: { x: p0.x, y: p0.y + dy },
    p2: { x: p3.x, y: p3.y - dy },
    p3,
  };
}

/** 根据四个锚点盒子算出三条航道：电脑 → 云，云 → 手机 / 轻薄本 */
export function computeLanes(
  source: Box,
  hub: Box,
  phone: Box,
  laptop: Box,
  hubContainer?: Box,
): Record<SyncLaneId, SyncLane> {
  const horizontal = hub.left >= source.right - 1;
  if (horizontal) {
    const out = { x: hub.right, y: hub.cy };
    return {
      up: bend(
        { x: source.right, y: source.cy },
        { x: hub.left, y: hub.cy },
        true,
      ),
      phone: bend(out, { x: phone.left, y: phone.cy }, true),
      laptop: bend(out, { x: laptop.left, y: laptop.cy }, true),
    };
  }
  const outY = hubContainer ? hubContainer.bottom : hub.bottom;
  const out = { x: hub.cx, y: outY };
  return {
    up: bend(
      { x: source.cx, y: source.bottom },
      { x: hub.cx, y: hub.top },
      false,
    ),
    phone: bend(out, { x: phone.cx, y: phone.top }, false),
    laptop: bend(out, { x: laptop.cx, y: laptop.top }, false),
  };
}

/** 贝塞尔曲线上进度 s 处的坐标 */
export function pointOnLane(lane: SyncLane, s: number): Point {
  const u = 1 - s;
  const a = u * u * u;
  const b = 3 * u * u * s;
  const c = 3 * u * s * s;
  const d = s * s * s;
  return {
    x: a * lane.p0.x + b * lane.p1.x + c * lane.p2.x + d * lane.p3.x,
    y: a * lane.p0.y + b * lane.p1.y + c * lane.p2.y + d * lane.p3.y,
  };
}

export const lanePath = ({ p0, p1, p2, p3 }: SyncLane): string =>
  `M ${p0.x} ${p0.y} C ${p1.x} ${p1.y}, ${p2.x} ${p2.y}, ${p3.x} ${p3.y}`;

function boxOf(el: HTMLElement, origin: DOMRect): Box {
  const r = el.getBoundingClientRect();
  const left = r.left - origin.left;
  const top = r.top - origin.top;
  return {
    left,
    top,
    right: left + r.width,
    bottom: top + r.height,
    cx: left + r.width / 2,
    cy: top + r.height / 2,
  };
}

/** 测量舞台内各卡片位置并随尺寸变化重算航道（仅在客户端 effect 中运行） */
export function useSyncLanes(refs: SyncLaneRefs): SyncLaneGeometry | null {
  const [geometry, setGeometry] = useState<SyncLaneGeometry | null>(null);
  const { flow, source, hub, phone, laptop } = refs;

  useEffect(() => {
    const root = flow.current;
    if (!root) return undefined;
    let frame = 0;
    const measure = (): void => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const els = [
          source.current,
          hub.current,
          phone.current,
          laptop.current,
        ];
        if (els.some((el) => !el)) return;
        const origin = root.getBoundingClientRect();
        const [s, h, p, l] = els.map((el) => boxOf(el as HTMLElement, origin));
        const hubShell = (hub.current as HTMLElement).closest<HTMLElement>('.sync-hub');
        const hubBox = hubShell ? boxOf(hubShell, origin) : undefined;
        setGeometry({
          width: origin.width,
          height: origin.height,
          lanes: computeLanes(s, h, p, l, hubBox),
        });
      });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    [source, hub, phone, laptop].forEach((ref) => {
      if (ref.current) observer.observe(ref.current);
    });
    measure();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [flow, source, hub, phone, laptop]);

  return geometry;
}
