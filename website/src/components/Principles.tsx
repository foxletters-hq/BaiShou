import { useMemo, useState, type FC } from 'react';
import {
  Feather,
  HardDrive,
  Maximize2,
  Network,
  PenLine,
  Unlock,
} from 'lucide-react';
import { PRINCIPLE_IDS } from '../data/site';
import { useApp } from '../context/AppContext';
import ImageLightbox, { type LightboxSlide } from './ImageLightbox';
import SectionIntro from './SectionIntro';

const PRINCIPLES_ART = '/assets/images/Latte-Banner-Rain.jpg';

const principleIcons = {
  local: HardDrive,
  open: Unlock,
  ai: Network,
  pure: PenLine,
} as const;

/** 产品理念：导语 + 宣言引言，下方「可放大精选插画 + 2×2 等高理念卡」 */
export const Principles: FC = () => {
  const { dict } = useApp();
  const { principles } = dict;
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);

  const slides = useMemo<LightboxSlide[]>(
    () => [
      {
        src: PRINCIPLES_ART,
        alt: principles.artAlt,
        title: principles.title,
        caption: principles.artCaption,
      },
    ],
    [principles],
  );

  return (
    <section id="principles" className="section principles-section">
      <div className="container">
        <div className="principles-head">
          <SectionIntro
            icon={<Feather size={20} strokeWidth={1.8} />}
            eyebrow={principles.eyebrow}
            title={principles.title}
            lead={principles.lead}
          />
          <figure className="principles-manifesto reveal">
            <span className="principles-manifesto-label">
              {principles.manifestoLabel}
            </span>
            <blockquote>{principles.manifestoQuote}</blockquote>
          </figure>
        </div>

        <div className="principles-board reveal">
          <figure className="principles-art">
            <button
              type="button"
              className="principles-art-trigger"
              aria-label={`${dict.mascot.zoomAction}: ${principles.artAlt}`}
              onClick={() => setLightboxIdx(0)}
            >
              <img
                src={PRINCIPLES_ART}
                alt={principles.artAlt}
                title={principles.artCaption}
                width="1600"
                height="893"
                loading="lazy"
                decoding="async"
              />
              <span className="editorial-figure-zoom" aria-hidden="true">
                <Maximize2 size={14} />
              </span>
            </button>
          </figure>

          <div className="principles-grid">
            {PRINCIPLE_IDS.map((id, idx) => {
              const Icon = principleIcons[id];
              const item = principles.items[id];
              return (
                <article key={id} className="principle-tile">
                  <div className="principle-tile-head">
                    <span className="principle-tile-index" aria-hidden="true">
                      {`0${idx + 1}`}
                    </span>
                    <span className="principle-tile-icon" aria-hidden="true">
                      <Icon size={18} strokeWidth={1.8} />
                    </span>
                  </div>
                  <h3>{item.title}</h3>
                  <p>{item.desc}</p>
                  {item.badge && (
                    <span className="feature-badge">{item.badge}</span>
                  )}
                </article>
              );
            })}
          </div>
        </div>
      </div>

      <ImageLightbox
        slides={slides}
        activeIndex={lightboxIdx}
        closeLabel={dict.mascot.lightboxClose}
        prevLabel={dict.mascot.lightboxPrev}
        nextLabel={dict.mascot.lightboxNext}
        onClose={() => setLightboxIdx(null)}
        onChange={setLightboxIdx}
      />
    </section>
  );
};

export default Principles;
