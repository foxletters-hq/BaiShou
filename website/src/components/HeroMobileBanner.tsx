import { useMemo, useState, type FC } from 'react';
import { Maximize2 } from 'lucide-react';
import { useApp } from '../context/AppContext';
import ImageLightbox, { type LightboxSlide } from './ImageLightbox';

const LIGHT_BANNER_SRC = '/assets/images/Latte-Banner-Pier.jpg';
const DARK_BANNER_SRC = '/assets/images/Latte-Banner-Main.jpg';

/** 移动端首屏顶部主视觉横幅：浅色展示晴空栈桥回眸，深色自动切换为星夜银河怀表，支持点击灯箱鉴赏 */
export const HeroMobileBanner: FC = () => {
  const { dict, theme } = useApp();
  const { mascot } = dict;
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);

  const slides = useMemo<LightboxSlide[]>(
    () => [
      {
        src: LIGHT_BANNER_SRC,
        alt: mascot.gallery.pier.title,
        title: mascot.gallery.pier.title,
        caption: mascot.gallery.pier.caption,
      },
      {
        src: DARK_BANNER_SRC,
        alt: mascot.gallery.main.title,
        title: mascot.gallery.main.title,
        caption: mascot.gallery.main.caption,
      },
    ],
    [mascot],
  );

  const activeIndex = theme === 'dark' ? 1 : 0;
  const activeSlide = slides[activeIndex];

  return (
    <>
      <div className="hero-mobile-banner animate-in">
        <button
          type="button"
          className="hero-mobile-banner-trigger"
          aria-label={`${mascot.zoomAction}: ${activeSlide.title}`}
          onClick={() => setLightboxIdx(activeIndex)}
        >
          <span className="hero-mobile-banner-media">
            <img
              src={LIGHT_BANNER_SRC}
              alt={slides[0].alt}
              width="1600"
              height="893"
              className="hero-mobile-banner-img hero-mobile-banner-img--light"
              loading="eager"
              decoding="async"
            />
            <img
              src={DARK_BANNER_SRC}
              alt={slides[1].alt}
              width="1600"
              height="893"
              className="hero-mobile-banner-img hero-mobile-banner-img--dark"
              loading="eager"
              decoding="async"
            />
          </span>
          <span className="hero-mobile-banner-zoom" aria-hidden="true">
            <Maximize2 size={14} />
          </span>
        </button>
      </div>

      <ImageLightbox
        slides={slides}
        activeIndex={lightboxIdx}
        closeLabel={mascot.lightboxClose}
        prevLabel={mascot.lightboxPrev}
        nextLabel={mascot.lightboxNext}
        onClose={() => setLightboxIdx(null)}
        onChange={setLightboxIdx}
      />
    </>
  );
};

export default HeroMobileBanner;
