import { useEffect, useState, type FC } from 'react';
import { Network, PawPrint, Search, ShieldCheck } from 'lucide-react';
import { useApp } from '../context/AppContext';
import type { ShowcaseMessages } from '../i18n/types';

const HeroRingsDock: FC<{
  wb: ShowcaseMessages['workbench'];
  activeRing: number;
  onSelect: (idx: number) => void;
}> = ({ wb, activeRing, onSelect }) => (
  <div className="hero-wb-rings-dock" aria-label={wb.ringsLabel}>
    <div className="hero-wb-rings-head">
      <span className="hero-wb-rings-label">{wb.ringsLabel}</span>
      <span className="hero-wb-arch-whisper">{wb.statusBar.join(' · ')}</span>
    </div>

    <div className="hero-wb-rings-track" role="tablist">
      {wb.rings.map((ring, idx) => {
        const isActive = idx === activeRing;
        return (
          <button
            key={ring.tag}
            type="button"
            role="tab"
            aria-selected={isActive}
            className={['hero-wb-ring-step', isActive && 'is-active']
              .filter(Boolean)
              .join(' ')}
            onClick={() => onSelect(idx)}
          >
            <span className="hero-wb-ring-node" aria-hidden="true">
              <i />
            </span>
            <small>{ring.tag}</small>
            <span>{ring.title}</span>
          </button>
        );
      })}
    </div>
  </div>
);

export const HeroStage: FC = () => {
  const { dict } = useApp();
  const wb = dict.showcase.workbench;
  const [activeRing, setActiveRing] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (paused) return;
    const timer = window.setInterval(() => {
      setActiveRing((prev) => (prev + 1) % wb.rings.length);
    }, 2800);
    return () => window.clearInterval(timer);
  }, [paused, wb.rings.length]);

  return (
    <div className="hero-visual animate-in animate-in-delay-2">
      <div
        className="hero-stage"
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
      >
        <div className="card hero-workbench">
          <header className="hero-wb-header">
            <div className="hero-wb-window-left">
              <div className="hero-stage-dots" aria-hidden="true">
                <span />
                <span />
                <span />
              </div>
            </div>
            <span className="hero-wb-e2ee">
              <i className="hero-wb-e2ee-dot" aria-hidden="true" />
              <ShieldCheck size={13} aria-hidden="true" />
              <span>{wb.e2eeStatus}</span>
            </span>
          </header>

          <div className="hero-wb-divider" aria-hidden="true" />

          <div className="hero-wb-stream">
            <div className="hero-wb-user">
              <p>{wb.userPrompt}</p>
            </div>

            <div className="hero-wb-trace-rail" aria-hidden="true">
              <span className="hero-wb-trace-beacon" />
              <span className="hero-wb-trace-item">
                <Search size={12} />
                <span>{wb.chipDiary}</span>
              </span>
              <span className="hero-wb-trace-sep">·</span>
              <span className="hero-wb-trace-item">
                <Network size={12} />
                <span>{wb.chipGraph}</span>
              </span>
            </div>

            <div className="hero-wb-reply">
              <div className="hero-wb-avatar-wrap">
                <img
                  src="/assets/images/latte-avatar.jpg"
                  alt="Latte"
                  className="hero-wb-avatar"
                  width="42"
                  height="42"
                  loading="eager"
                  decoding="async"
                />
                <span className="hero-wb-online" aria-hidden="true" />
              </div>
              <div className="hero-wb-reply-body">
                <div className="hero-wb-reply-meta">
                  <strong>Latte</strong>
                  <PawPrint size={13} aria-hidden="true" />
                  <span>{dict.hero.vaultBadge}</span>
                </div>
                <p>{wb.latteReply}</p>
              </div>
            </div>
          </div>

          <div className="hero-wb-divider" aria-hidden="true" />

          <HeroRingsDock
            wb={wb}
            activeRing={activeRing}
            onSelect={setActiveRing}
          />
        </div>
      </div>
    </div>
  );
};

export default HeroStage;
