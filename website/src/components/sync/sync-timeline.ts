/**
 * 同步演示的纯时间轴：给定播放时间 t（毫秒）推导出整个舞台的状态。
 * 不触碰 DOM，SSR 与单测均可直接调用。
 */

export const SYNC_FILES = [
  { name: '2026-11-30.md', size: '6 KB', kind: 'md', cipher: 'c7e2·91ab' },
  { name: 'snow-photo.jpg', size: '180 KB', kind: 'img', cipher: '5f0d·e38c' },
  { name: 'graph-delta.json', size: '18 KB', kind: 'json', cipher: '2b6a·f147' },
] as const;

export type SyncDeviceId = 'phone' | 'laptop';
export type SyncLaneId = 'up' | SyncDeviceId;
export type SyncPhase = 'idle' | 'uploading' | 'fanout' | 'rebuilding' | 'done';

const START = 700;
const STAGGER = 460;
const UP_DUR = 1300;
const HOLD = 260;
const DOWN_DUR = 1350;
const REBUILD_GAP = 380;
const REBUILD_DUR: Record<SyncDeviceId, number> = { phone: 2900, laptop: 2200 };
/** 演示完成后停留多久再自动重播 */
const TAIL = 4600;

const uploadStart = (i: number): number => START + i * STAGGER;
const uploadEnd = (i: number): number => uploadStart(i) + UP_DUR;
const downStart = (i: number): number => uploadEnd(i) + HOLD;
const downEnd = (i: number): number => downStart(i) + DOWN_DUR;

const LAST = SYNC_FILES.length - 1;
const REBUILD_START = downEnd(LAST) + REBUILD_GAP;

/** 动画进入终态的时刻（prefers-reduced-motion 与 SSR 都直接给出这一帧） */
export const SYNC_END =
  REBUILD_START + Math.max(REBUILD_DUR.phone, REBUILD_DUR.laptop);
/** 一轮循环的总时长 */
export const SYNC_LOOP = SYNC_END + TAIL;

export interface SyncFlight {
  key: string;
  lane: SyncLaneId;
  /** 沿航道的进度 0~1（已做缓动） */
  progress: number;
  size: string;
}

export interface SyncDeviceState {
  received: boolean[];
  percent: number;
  status: 'waiting' | 'rebuilding' | 'done';
}

export interface SyncSnapshot {
  phase: SyncPhase;
  /** 左侧每篇日记是否已加密发出 */
  sent: boolean[];
  /** 云端每份密文是否已到达 */
  relayed: boolean[];
  flights: SyncFlight[];
  activeLanes: Record<SyncLaneId, boolean>;
  devices: Record<SyncDeviceId, SyncDeviceState>;
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
const easeInOut = (x: number): number =>
  x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
const easeOut = (x: number): number => 1 - (1 - x) ** 2.2;

function phaseAt(t: number): SyncPhase {
  if (t < uploadStart(0)) return 'idle';
  if (t < uploadEnd(LAST)) return 'uploading';
  if (t < downEnd(LAST)) return 'fanout';
  if (t < SYNC_END) return 'rebuilding';
  return 'done';
}

function deviceAt(t: number, id: SyncDeviceId): SyncDeviceState {
  const received = SYNC_FILES.map((_, i) => t >= downEnd(i));
  const raw = clamp01((t - REBUILD_START) / REBUILD_DUR[id]);
  const percent = Math.round(easeOut(raw) * 100);
  if (t < REBUILD_START) return { received, percent: 0, status: 'waiting' };
  return { received, percent, status: raw >= 1 ? 'done' : 'rebuilding' };
}

function flightsAt(t: number): SyncFlight[] {
  const flights: SyncFlight[] = [];
  SYNC_FILES.forEach((file, i) => {
    if (t >= uploadStart(i) && t < uploadEnd(i)) {
      const p = easeInOut((t - uploadStart(i)) / UP_DUR);
      flights.push({
        key: `up-${i}`,
        lane: 'up',
        progress: p,
        size: file.size,
      });
    }
    if (t >= downStart(i) && t < downEnd(i)) {
      const p = easeInOut((t - downStart(i)) / DOWN_DUR);
      flights.push({
        key: `phone-${i}`,
        lane: 'phone',
        progress: p,
        size: file.size,
      });
      flights.push({
        key: `laptop-${i}`,
        lane: 'laptop',
        progress: p,
        size: file.size,
      });
    }
  });
  return flights;
}

/** 推导任意时刻的舞台快照 */
export function syncSnapshotAt(rawT: number): SyncSnapshot {
  const t = Math.min(Math.max(rawT, 0), SYNC_END);
  const flights = flightsAt(t);
  const activeLanes: Record<SyncLaneId, boolean> = {
    up: false,
    phone: false,
    laptop: false,
  };
  flights.forEach((f) => {
    activeLanes[f.lane] = true;
  });
  return {
    phase: phaseAt(t),
    sent: SYNC_FILES.map((_, i) => t >= uploadStart(i)),
    relayed: SYNC_FILES.map((_, i) => t >= uploadEnd(i)),
    flights,
    activeLanes,
    devices: { phone: deviceAt(t, 'phone'), laptop: deviceAt(t, 'laptop') },
  };
}
