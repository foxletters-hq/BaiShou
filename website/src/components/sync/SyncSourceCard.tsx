import { forwardRef } from 'react';
import {
  ArrowUpRight,
  CloudOff,
  Database,
  FileJson,
  FileText,
  Image as ImageIcon,
  Laptop,
  Lock,
} from 'lucide-react';
import type {
  SyncChannelMessages,
  SyncChannelMode,
  SyncStageMessages,
} from '../../i18n/sections/sync';
import { SYNC_FILES } from './sync-timeline';

type SyncDemoDict = SyncStageMessages['demo'];

interface SyncSourceCardProps {
  demo: SyncDemoDict;
  mode: SyncChannelMode;
  channel: SyncChannelMessages;
  sent: boolean[];
}

/** 左：主力电脑本地库——Markdown 原文按通道发出，重型索引始终留在本机 */
export const SyncSourceCard = forwardRef<HTMLDivElement, SyncSourceCardProps>(
  ({ demo, mode, channel, sent }, ref) => (
    <div ref={ref} className="sync-node sync-node--source">
      <div className="sync-node-head">
        <span className="sync-node-icon" aria-hidden="true">
          <Laptop size={17} strokeWidth={1.8} />
        </span>
        <div className="sync-node-name">
          <strong>{demo.pcTitle}</strong>
          <small>{demo.pcSub}</small>
        </div>
      </div>

      <ul className="sync-file-list">
        {SYNC_FILES.map((file, i) => (
          <li
            key={file.name}
            className={`sync-file${sent[i] ? ' is-sent' : ''}`}
          >
            {file.kind === 'img' ? (
              <ImageIcon size={14} strokeWidth={1.9} aria-hidden="true" />
            ) : file.kind === 'json' ? (
              <FileJson size={14} strokeWidth={1.9} aria-hidden="true" />
            ) : (
              <FileText size={14} strokeWidth={1.9} aria-hidden="true" />
            )}
            <span className="sync-file-name">{file.name}</span>
            <span className="sync-file-size">{file.size}</span>
            <span className="sync-file-tag">
              {mode === 'official' ? (
                <Lock size={10} strokeWidth={2.2} aria-hidden="true" />
              ) : (
                <ArrowUpRight size={10} strokeWidth={2.4} aria-hidden="true" />
              )}
              {channel.fileSentTag}
            </span>
          </li>
        ))}
      </ul>

      <div className="sync-local-index">
        <div className="sync-local-row">
          <Database size={14} strokeWidth={1.9} aria-hidden="true" />
          <span>{demo.localIndexLabel}</span>
        </div>
        <span className="sync-local-stay">
          <Lock size={11} strokeWidth={2.2} aria-hidden="true" />
          {demo.localOnlyTag}
          <CloudOff size={12} strokeWidth={2} aria-hidden="true" />
        </span>
      </div>
    </div>
  ),
);

SyncSourceCard.displayName = 'SyncSourceCard';

export default SyncSourceCard;
