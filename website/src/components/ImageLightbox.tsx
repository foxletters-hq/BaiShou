import { useEffect, type FC } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';

export interface LightboxSlide {
  src: string;
  alt: string;
  title?: string;
  caption?: string;
}

export interface ImageLightboxProps {
  slides: readonly LightboxSlide[];
  activeIndex: number | null;
  closeLabel: string;
  prevLabel: string;
  nextLabel: string;
  onClose: () => void;
  onChange: (nextIndex: number) => void;
}

export const ImageLightbox: FC<ImageLightboxProps> = ({
  slides,
  activeIndex,
  closeLabel,
  prevLabel,
  nextLabel,
  onClose,
  onChange,
}) => {
  const isOpen = activeIndex !== null && slides[activeIndex] != null;

  useEffect(() => {
    if (!isOpen || activeIndex === null) return;
    document.documentElement.classList.add('modal-open');

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      } else if (event.key === 'ArrowLeft' && slides.length > 1) {
        event.preventDefault();
        onChange((activeIndex - 1 + slides.length) % slides.length);
      } else if (event.key === 'ArrowRight' && slides.length > 1) {
        event.preventDefault();
        onChange((activeIndex + 1) % slides.length);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.documentElement.classList.remove('modal-open');
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, activeIndex, slides.length, onClose, onChange]);

  if (!isOpen || activeIndex === null || typeof document === 'undefined') {
    return null;
  }

  const current = slides[activeIndex];

  return createPortal(
    <div
      className="gallery-lightbox"
      role="dialog"
      aria-modal="true"
      aria-label={current.title || current.alt}
    >
      <div
        className="gallery-lightbox-backdrop"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="gallery-lightbox-dialog">
        <button
          type="button"
          className="gallery-lightbox-close"
          aria-label={closeLabel}
          onClick={onClose}
        >
          <X size={22} />
        </button>

        <div className="gallery-lightbox-stage">
          {slides.length > 1 && (
            <button
              type="button"
              className="gallery-lightbox-nav gallery-lightbox-nav--prev"
              aria-label={prevLabel}
              onClick={() =>
                onChange((activeIndex - 1 + slides.length) % slides.length)
              }
            >
              <ChevronLeft size={24} />
            </button>
          )}

          <img
            src={current.src}
            alt={current.alt}
            className="gallery-lightbox-img"
            decoding="async"
          />

          {slides.length > 1 && (
            <button
              type="button"
              className="gallery-lightbox-nav gallery-lightbox-nav--next"
              aria-label={nextLabel}
              onClick={() => onChange((activeIndex + 1) % slides.length)}
            >
              <ChevronRight size={24} />
            </button>
          )}
        </div>

        {(current.title || current.caption) && (
          <div className="gallery-lightbox-meta">
            {current.title && (
              <strong className="gallery-lightbox-title">
                {slides.length > 1
                  ? `${activeIndex + 1} / ${slides.length} · ${current.title}`
                  : current.title}
              </strong>
            )}
            {current.caption && (
              <p className="gallery-lightbox-caption">{current.caption}</p>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
};

export default ImageLightbox;
