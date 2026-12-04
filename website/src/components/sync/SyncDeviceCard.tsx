import { forwardRef, type ReactNode } from 'react';
import {
  Check,
  FileJson,
  FileText,
  Image as ImageIcon,
  LoaderCircle,
  Network,
} from 'lucide-react';
import type {
  SyncChannelMessages,
  SyncStageMessages,
} from '../../i18n/sections/sync';
import { SYNC_FILES, type SyncDeviceState } from './sync-timeline';

type SyncDemoDict = SyncStageMessages['demo'];

interface SyncDeviceCardProps {
  demo: SyncDemoDict;
  channel: SyncChannelMessages;
  icon: ReactNode;
  title: string;
  state: SyncDeviceState;
}

/** 右：接收设备——拉取或解密原文后，在本机独立重建向量与图谱索引 */
export const SyncDeviceCard = forwardRef<HTMLDivElement, SyncDeviceCardProps>(
  ({ demo, channel, icon, title, state }, ref) => {
    const statusText = {
      waiting: demo.waitingLabel,
      rebuilding: demo.rebuildingLabel,
      done: demo.rebuiltLabel,
    }[state.status];

    return (
      <div
        ref={ref}
        className={`sync-node sync-node--device is-${state.status}`}
      >
        <div className="sync-node-head">
          <span className="sync-node-icon" aria-hidden="true">
            {icon}
          </span>
          <div className="sync-node-name">
            <strong>{title}</strong>
            <small>{channel.deviceSub}</small>
          </div>
        </div>

        <ul className="sync-recv-list">
          {SYNC_FILES.map((file, i) => (
            <li
              key={file.name}
              className={`sync-recv${state.received[i] ? ' is-arrived' : ''}`}
            >
              {file.kind === 'img' ? (
                <ImageIcon size={12} strokeWidth={1.9} aria-hidden="true" />
              ) : file.kind === 'json' ? (
                <FileJson size={12} strokeWidth={1.9} aria-hidden="true" />
              ) : (
                <FileText size={12} strokeWidth={1.9} aria-hidden="true" />
              )}
              <span className="sync-recv-name">{file.name}</span>
              <span className="sync-recv-tag">
                {state.received[i] && (
                  <Check size={10} strokeWidth={2.6} aria-hidden="true" />
                )}
                {state.received[i] ? channel.fileArrivedTag : demo.fileWaiting}
              </span>
            </li>
          ))}
        </ul>

        <div className="sync-rebuild">
          <div className="sync-rebuild-row">
            <Network size={13} strokeWidth={1.9} aria-hidden="true" />
            <span className="sync-rebuild-label">{demo.indexLabel}</span>
            <b className="sync-rebuild-pct">{state.percent}%</b>
          </div>
          <span className="sync-progress" aria-hidden="true">
            <i style={{ width: `${state.percent}%` }} />
          </span>
          <span className="sync-rebuild-status">
            {state.status === 'done' && (
              <Check size={11} strokeWidth={2.6} aria-hidden="true" />
            )}
            {state.status === 'rebuilding' && (
              <LoaderCircle
                size={11}
                strokeWidth={2.4}
                className="sync-spin"
                aria-hidden="true"
              />
            )}
            {statusText}
          </span>
        </div>
      </div>
    );
  },
);

SyncDeviceCard.displayName = 'SyncDeviceCard';

export default SyncDeviceCard;
