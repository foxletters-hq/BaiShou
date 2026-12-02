import { useMemo, useState, type FC } from 'react';
import { Download, Snowflake } from 'lucide-react';
import { BILIBILI_URL, REPO_URL } from '../data/site';
import { useApp } from '../context/AppContext';
import BilibiliIcon from './BilibiliIcon';
import EditorialFigure, { type EditorialPhoto } from './editorial/EditorialFigure';
import GithubIcon from './GithubIcon';
import ImageLightbox from './ImageLightbox';
import QqIcon from './QqIcon';
import SectionIntro from './SectionIntro';

const FINALE_ART = '/assets/images/finale-trio-snowball.jpg';

/** 终章：左侧誓约标题与下载入口，右侧可放大的三人打雪仗插画 */
export const Finale: FC = () => {
  const { dict, openCommunityModal, openDownloadModal } = useApp();
  const { finale } = dict;
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);

  const photo = useMemo<EditorialPhoto>(
    () => ({ src: FINALE_ART, alt: finale.artAlt, caption: finale.artCaption }),
    [finale],
  );
  const slides = useMemo(() => [{ ...photo, title: finale.slogan }], [photo, finale.slogan]);

  return (
    <section id="finale" className="section finale-section">
      <div className="container">
        <div className="finale-stage">
          <div className="finale-glow" aria-hidden="true" />

          <div className="finale-copy">
            <SectionIntro
              icon={<Snowflake size={20} strokeWidth={1.8} />}
              eyebrow={finale.eyebrow}
              title={finale.slogan}
              lead={finale.lead}
              className="finale-intro"
            />

            <div className="finale-actions reveal">
              <button
                type="button"
                className="btn btn-primary finale-main-btn"
                onClick={openDownloadModal}
              >
                <Download size={18} strokeWidth={2.2} aria-hidden="true" />
                <span>{finale.ctaDownload}</span>
              </button>

              <div className="finale-links-row">
                <button
                  type="button"
                  className="btn btn-outline btn-compact"
                  onClick={openCommunityModal}
                >
                  <QqIcon size={16} />
                  <span>{finale.ctaCommunity}</span>
                </button>
                <a
                  href={BILIBILI_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-outline btn-bilibili btn-compact"
                >
                  <BilibiliIcon size={16} />
                  <span>{finale.ctaBilibili}</span>
                </a>
                <a
                  href={REPO_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-outline btn-compact"
                >
                  <GithubIcon size={16} />
                  <span>{finale.ctaGithub}</span>
                </a>
              </div>
            </div>
          </div>

          <div className="finale-art reveal">
            <EditorialFigure
              photo={photo}
              zoomHint={finale.zoomHint}
              onZoom={() => setLightboxIdx(0)}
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
        onChange={setLightboxIdx}
      />
    </section>
  );
};

export default Finale;
