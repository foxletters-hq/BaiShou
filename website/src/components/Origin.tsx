import { useMemo, useState, type FC } from 'react';
import { Sprout } from 'lucide-react';
import { useApp } from '../context/AppContext';
import EditorialFigure, { type EditorialPhoto } from './editorial/EditorialFigure';
import OriginTrio from './editorial/OriginTrio';
import ImageLightbox from './ImageLightbox';
import SectionIntro from './SectionIntro';

const storyKeys = [
  ['t1', 'p1'],
  ['t2', 'p2'],
  ['t3', 'p3'],
] as const;

/** 起源：左侧三段时间线故事，右侧两张可放大的三人插画，底部三人档案 */
export const Origin: FC = () => {
  const { dict } = useApp();
  const { origin } = dict;
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);

  const photos = useMemo<EditorialPhoto[]>(
    () => [
      {
        index: '01',
        src: '/assets/images/origin-trio-snowball.jpg',
        alt: origin.photos.snowballAlt,
        caption: origin.photos.snowballCaption,
      },
      {
        index: '02',
        src: '/assets/images/origin-trio-winter.jpg',
        alt: origin.photos.winterAlt,
        caption: origin.photos.winterCaption,
      },
    ],
    [origin],
  );

  const slides = useMemo(
    () => photos.map((photo) => ({ ...photo, title: origin.title })),
    [photos, origin.title],
  );

  return (
    <section id="origin" className="section origin-section">
      <div className="container">
        <SectionIntro
          icon={<Sprout size={20} strokeWidth={1.8} />}
          eyebrow={origin.eyebrow}
          title={origin.title}
          lead={origin.lead}
        />

        <div className="origin-layout reveal">
          <div className="origin-story">
            <ol className="origin-timeline">
              {storyKeys.map(([markKey, textKey]) => (
                <li key={markKey} className="origin-step">
                  <div className="origin-step-mark">
                    <span>{origin.timeline[markKey].date}</span>
                    <strong>{origin.timeline[markKey].title}</strong>
                  </div>
                  <p>{origin.story[textKey]}</p>
                </li>
              ))}
            </ol>
            <blockquote className="origin-quote">{origin.story.quote}</blockquote>
          </div>

          <div className="origin-photos">
            {photos.map((photo, idx) => (
              <EditorialFigure
                key={photo.src}
                photo={photo}
                zoomHint={origin.photos.zoomHint}
                onZoom={() => setLightboxIdx(idx)}
              />
            ))}
          </div>
        </div>

        <OriginTrio origin={origin} />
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

export default Origin;
