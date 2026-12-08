import { useRef, useState, type FC } from 'react';
import {
  Laptop,
  RotateCcw,
  Server,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import type {
  SyncChannelMode,
  SyncStageMessages,
} from '../../i18n/sections/sync';
import { syncSnapshotAt } from './sync-timeline';
import { useSyncClock } from './useSyncClock';
import { useSyncLanes } from './useSyncLanes';
import SyncSourceCard from './SyncSourceCard';
import SyncCloudHub from './SyncCloudHub';
import SyncDeviceCard from './SyncDeviceCard';
import SyncFlightLayer from './SyncFlightLayer';

type SyncDemoDict = SyncStageMessages['demo'];

const CHANNEL_ORDER: readonly SyncChannelMode[] = ['official', 'selfhosted'];

const SyncChannelTabs: FC<{
  demo: SyncDemoDict;
  mode: SyncChannelMode;
  onSelect: (next: SyncChannelMode) => void;
}> = ({ demo, mode, onSelect }) => (
  <div className="sync-channels" role="tablist" aria-label={demo.channelAria}>
    {CHANNEL_ORDER.map((id) => {
      const active = id === mode;
      return (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={active}
          className={`sync-channel-tab${active ? ' is-active' : ''}`}
          onClick={() => onSelect(id)}
        >
          {id === 'official' ? (
            <ShieldCheck size={14} strokeWidth={2} aria-hidden="true" />
          ) : (
            <Server size={14} strokeWidth={2} aria-hidden="true" />
          )}
          <span>{demo.channels[id].tabLabel}</span>
        </button>
      );
    })}
  </div>
);

/** 整行全宽的多端同步舞台：支持切换「白守官方云 E2EE」与「自建 S3 · WebDAV 私有直连」 */
export const SyncLiveStage: FC<{ demo: SyncDemoDict }> = ({ demo }) => {
  const shellRef = useRef<HTMLDivElement>(null);
  const flowRef = useRef<HTMLDivElement>(null);
  const sourceRef = useRef<HTMLDivElement>(null);
  const hubRef = useRef<HTMLDivElement>(null);
  const phoneRef = useRef<HTMLDivElement>(null);
  const laptopRef = useRef<HTMLDivElement>(null);

  const [mode, setMode] = useState<SyncChannelMode>('official');
  const { time, replay } = useSyncClock(shellRef);
  const geometry = useSyncLanes({
    flow: flowRef,
    source: sourceRef,
    hub: hubRef,
    phone: phoneRef,
    laptop: laptopRef,
  });

  const channel = demo.channels[mode];
  const snap = syncSnapshotAt(time);
  const hubPulsing = snap.activeLanes.up || snap.activeLanes.phone;

  const switchChannel = (next: SyncChannelMode): void => {
    setMode(next);
    replay();
  };

  return (
    // className 必须保持不变：reveal 的 is-visible 由外部脚本追加，动态类名会把它冲掉
    <div
      ref={shellRef}
      className="stage-window sync-live-shell reveal"
      data-phase={snap.phase}
      data-channel={mode}
    >
      <div className="stage-window-bar">
        <span className="stage-window-title">
          <span className="stage-window-dots">
            <i />
            <i />
            <i />
          </span>
          {demo.windowTitle}
        </span>
        <div className="sync-bar-actions">
          <span className="stage-window-status sync-status" aria-live="polite">
            {channel.status[snap.phase]}
          </span>
          <button type="button" className="sync-replay-btn" onClick={replay}>
            <RotateCcw size={13} strokeWidth={2.2} aria-hidden="true" />
            {demo.replayLabel}
          </button>
        </div>
      </div>

      <div className="stage-window-body sync-body">
        <SyncChannelTabs demo={demo} mode={mode} onSelect={switchChannel} />

        <div ref={flowRef} className="sync-flow">
          <SyncFlightLayer
            mode={mode}
            geometry={geometry}
            flights={snap.flights}
            activeLanes={snap.activeLanes}
          />
          <SyncSourceCard
            ref={sourceRef}
            demo={demo}
            mode={mode}
            channel={channel}
            sent={snap.sent}
          />
          <SyncCloudHub
            ref={hubRef}
            mode={mode}
            channel={channel}
            relayed={snap.relayed}
            pulsing={hubPulsing}
          />
          <div className="sync-devices">
            <SyncDeviceCard
              ref={phoneRef}
              demo={demo}
              channel={channel}
              icon={<Smartphone size={17} strokeWidth={1.8} />}
              title={demo.phoneTitle}
              state={snap.devices.phone}
            />
            <SyncDeviceCard
              ref={laptopRef}
              demo={demo}
              channel={channel}
              icon={<Laptop size={17} strokeWidth={1.8} />}
              title={demo.laptopTitle}
              state={snap.devices.laptop}
            />
          </div>
        </div>

        <ul className="sync-summary">
          {channel.summary.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </div>
    </div>
  );
};

export default SyncLiveStage;
