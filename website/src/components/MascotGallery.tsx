import { useMemo, useState, type FC } from 'react';
import { ChevronLeft, ChevronRight, Images, Maximize2 } from 'lucide-react';
import { MASCOT_GALLERY_ITEMS } from '../data/site';
import { useApp } from '../context/AppContext';
import type { MascotMessages } from '../i18n/types';
import ImageLightbox, { type LightboxSlide } from './ImageLightbox';
import SectionIntro from './SectionIntro';

const pad = (n: number) => String(n).padStart(2, '0');

const MascotThumbs: FC<{
  gallery: MascotMessages['gallery'];
  activeIdx: number;
  onSelect: (idx: number) => void;
}> = ({ gallery, activeIdx, onSelect }) => (
  <div className="mascot-gallery-thumbs" role="tablist">
    {MASCOT_GALLERY_ITEMS.map((item, idx) => (
      <button
        key={item.id}
        type="button"
        role="tab"
        aria-selected={idx === activeIdx}
        aria-label={gallery[item.id].title}
        className={
          idx === activeIdx
            ? 'mascot-gallery-thumb is-active'
            : 'mascot-gallery-thumb'
        }
        onClick={() => onSelect(idx)}
      >
        <img
          src={item.src}
          alt=""
          width="320"
          height="179"
          loading="lazy"
          decoding="async"
        />
      </button>
    ))}
  </div>
);

/** 08 四季官方插画集（独立一屏板块）：上方导语，下方左侧无遮挡影院大图 + 右侧场景卡片与缩略图 */
export const MascotGallery: FC = () => {
  const { dict } = useApp();
  const { mascot } = dict;
  const [activeIdx, setActiveIdx] = useState(0);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const total = MASCOT_GALLERY_ITEMS.length;

  const slides = useMemo<LightboxSlide[]>(
    () =>
      MASCOT_GALLERY_ITEMS.map((item) => ({
        src: item.src,
        alt: mascot.gallery[item.id].title,
        title: mascot.gallery[item.id].title,
        caption: mascot.gallery[item.id].caption,
      })),
    [mascot],
  );

  const current = MASCOT_GALLERY_ITEMS[activeIdx];
  const meta = mascot.gallery[current.id];
  const step = (delta: number) =>
    setActiveIdx((activeIdx + delta + total) % total);

  return (
    <section id="gallery" className="section gallery-section">
      <div className="container gallery-shell">
        <SectionIntro
          icon={<Images size={20} strokeWidth={1.8} />}
          eyebrow={mascot.galleryEyebrow}
          title={mascot.galleryTitle}
          lead={mascot.gallerySub}
        />

        <div className="mascot-gallery reveal">
          <button
            type="button"
            className="mascot-gallery-stage"
            aria-label={`${mascot.zoomAction}: ${meta.title}`}
            onClick={() => setLightboxIdx(activeIdx)}
          >
            <img
              key={current.id}
              src={current.src}
              alt={meta.title}
              width="1600"
              height="893"
              loading="lazy"
              decoding="async"
            />
            <span className="mascot-gallery-zoom" aria-hidden="true">
              <Maximize2 size={14} />
            </span>
          </button>

          <div className="mascot-gallery-side">
            <div
              key={current.id}
              className="mascot-gallery-meta"
              aria-live="polite"
            >
              <span className="mascot-gallery-index">
                {pad(activeIdx + 1)} / {pad(total)}
              </span>
              <strong>{meta.title}</strong>
              <p>{meta.caption}</p>
            </div>

            <div className="mascot-gallery-controls">
              <button
                type="button"
                className="mascot-gallery-arrow"
                aria-label={mascot.lightboxPrev}
                onClick={() => step(-1)}
              >
                <ChevronLeft size={17} />
              </button>
              <button
                type="button"
                className="mascot-gallery-arrow"
                aria-label={mascot.lightboxNext}
                onClick={() => step(1)}
              >
                <ChevronRight size={17} />
              </button>
              <button
                type="button"
                className="btn btn-outline btn-compact mascot-gallery-zoom-btn"
                onClick={() => setLightboxIdx(activeIdx)}
              >
                <Maximize2 size={15} aria-hidden="true" />
                <span>{mascot.zoomAction}</span>
              </button>
            </div>

            <MascotThumbs
              gallery={mascot.gallery}
              activeIdx={activeIdx}
              onSelect={setActiveIdx}
            />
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
        onChange={(next) => {
          setActiveIdx(next);
          setLightboxIdx(next);
        }}
      />
    </section>
  );
};

export default MascotGallery;
