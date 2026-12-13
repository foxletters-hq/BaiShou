import { forwardRef } from 'react';
import { Cloud, FolderSync, Server, ShieldCheck } from 'lucide-react';
import type {
  SyncChannelMessages,
  SyncChannelMode,
} from '../../i18n/sections/sync';
import { SYNC_FILES } from './sync-timeline';

interface SyncCloudHubProps {
  mode: SyncChannelMode;
  channel: SyncChannelMessages;
  relayed: boolean[];
  pulsing: boolean;
}

/** 中：按所选通道呈现「白守官方云 E2EE 密文」或「自建 S3 / WebDAV 私有目录」 */
export const SyncCloudHub = forwardRef<HTMLDivElement, SyncCloudHubProps>(
  ({ mode, channel, relayed, pulsing }, ref) => {
    const isOfficial = mode === 'official';
    return (
      <div className="sync-hub">
        <div
          ref={ref}
          className={`sync-hub-orb${pulsing ? ' is-pulsing' : ''}`}
        >
          {isOfficial ? (
            <Cloud size={30} strokeWidth={1.6} aria-hidden="true" />
          ) : (
            <Server size={28} strokeWidth={1.6} aria-hidden="true" />
          )}
          <span className="sync-hub-lock" aria-hidden="true">
            {isOfficial ? (
              <ShieldCheck size={13} strokeWidth={2.1} />
            ) : (
              <FolderSync size={13} strokeWidth={2.1} />
            )}
          </span>
        </div>
        <strong className="sync-hub-title">{channel.hubTitle}</strong>
        <small className="sync-hub-sub">{channel.hubSub}</small>
        <span className="sync-hub-badge">{channel.hubBadge}</span>
        <div className="sync-cipher-row" aria-hidden="true">
          {SYNC_FILES.map((file, i) => (
            <code
              key={file.name}
              className={`sync-cipher${relayed[i] ? ' is-on' : ''}`}
            >
              {isOfficial ? file.cipher : `/${file.name}`}
            </code>
          ))}
        </div>
      </div>
    );
  },
);

SyncCloudHub.displayName = 'SyncCloudHub';

export default SyncCloudHub;
