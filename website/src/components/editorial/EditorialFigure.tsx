import type { FC } from 'react';
import { Maximize2 } from 'lucide-react';

export interface EditorialPhoto {
  src: string;
  alt: string;
  caption: string;
  /** 角标序号，如 01 */
  index?: string;
}

interface EditorialFigureProps {
  photo: EditorialPhoto;
  zoomHint: string;
  className?: string;
  onZoom: () => void;
}

/** 可点击放大的编辑式插画：说明文字放在图片下方，绝不覆盖画面 */
export const EditorialFigure: FC<EditorialFigureProps> = ({
  photo,
  zoomHint,
  className,
  onZoom,
}) => (
  <figure className={['editorial-figure', className].filter(Boolean).join(' ')}>
    <button
      type="button"
      className="editorial-figure-trigger"
      aria-label={`${zoomHint}: ${photo.caption}`}
      onClick={onZoom}
    >
      <img
        src={photo.src}
        alt={photo.alt}
        width="1600"
        height="893"
        loading="lazy"
        decoding="async"
      />
      <span className="editorial-figure-zoom" aria-hidden="true">
        <Maximize2 size={14} />
      </span>
    </button>
    <figcaption className="editorial-figure-caption">
      {photo.index && <span>{photo.index}</span>}
      <p>{photo.caption}</p>
    </figcaption>
  </figure>
);

export default EditorialFigure;
