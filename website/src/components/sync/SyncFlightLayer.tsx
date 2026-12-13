import type { FC } from 'react';
import { FileText, Lock } from 'lucide-react';
import type { SyncChannelMode } from '../../i18n/sections/sync';
import type { SyncFlight, SyncLaneId } from './sync-timeline';
import { lanePath, pointOnLane, type SyncLaneGeometry } from './useSyncLanes';

const LANE_IDS: readonly SyncLaneId[] = ['up', 'phone', 'laptop'];

/** 胶囊在航道两端淡入淡出，落到卡片边缘时自然消失 */
const flightOpacity = (p: number): number =>
  Math.min(1, p / 0.08, (1 - p) / 0.1);

interface SyncFlightLayerProps {
  mode: SyncChannelMode;
  geometry: SyncLaneGeometry | null;
  flights: SyncFlight[];
  activeLanes: Record<SyncLaneId, boolean>;
}

/** SVG 航道 + 沿航道飞行的胶囊（官方云显示小锁密文，自建直连显示原文文件） */
export const SyncFlightLayer: FC<SyncFlightLayerProps> = ({
  mode,
  geometry,
  flights,
  activeLanes,
}) => {
  if (!geometry) return null;
  const { width, height, lanes } = geometry;

  return (
    <div className="sync-flight-layer" aria-hidden="true">
      <svg
        className="sync-lanes"
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
      >
        {LANE_IDS.map((id) => {
          const d = lanePath(lanes[id]);
          return (
            <g
              key={id}
              className={`sync-lane${activeLanes[id] ? ' is-active' : ''}`}
            >
              <path d={d} className="sync-lane-base" />
              <path d={d} className="sync-lane-flow" />
            </g>
          );
        })}
      </svg>

      {flights.map((flight) => {
        const { x, y } = pointOnLane(lanes[flight.lane], flight.progress);
        return (
          <span
            key={flight.key}
            className="sync-capsule"
            style={{
              transform: `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%)`,
              opacity: flightOpacity(flight.progress),
            }}
          >
            {mode === 'official' ? (
              <Lock size={10} strokeWidth={2.4} />
            ) : (
              <FileText size={10} strokeWidth={2.2} />
            )}
            <b>{flight.size}</b>
          </span>
        );
      })}
    </div>
  );
};

export default SyncFlightLayer;
