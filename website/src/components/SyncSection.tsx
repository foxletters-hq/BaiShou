import type { FC } from 'react';
import { FileText, LockKeyhole, RefreshCcw, Server } from 'lucide-react';
import { useApp } from '../context/AppContext';
import SectionIntro from './SectionIntro';
import SyncLiveStage from './sync/SyncLiveStage';

const FEATURE_ICONS = [FileText, LockKeyhole, Server] as const;

/** 第四章：本地优先与多端同步（上方导语 + 三张特性小卡，下方整行双通道舞台） */
export const SyncSection: FC = () => {
  const { dict } = useApp();
  const { sync } = dict.stages;

  return (
    <section id="sync" className="section">
      <div className="container">
        <div className="section-stack">
          <div className="sync-head">
            <SectionIntro
              icon={<RefreshCcw size={20} strokeWidth={1.8} />}
              eyebrow={sync.eyebrow}
              title={sync.title}
              lead={sync.lead}
              badge={sync.badge}
            />
            <ul className="sync-feature-grid reveal">
              {sync.features.map((feature, i) => {
                const Icon = FEATURE_ICONS[i];
                return (
                  <li key={feature.title} className="sync-feature">
                    <div className="sync-feature-head">
                      <span className="sync-feature-icon" aria-hidden="true">
                        <Icon size={15} strokeWidth={1.8} />
                      </span>
                      <strong>{feature.title}</strong>
                    </div>
                    <span>{feature.desc}</span>
                  </li>
                );
              })}
            </ul>
          </div>

          <SyncLiveStage demo={sync.demo} />
        </div>
      </div>
    </section>
  );
};

export default SyncSection;
