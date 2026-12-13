import type { FC } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, Download } from 'lucide-react';
import { docsHref } from '../data/docs-nav';
import { BILIBILI_URL, REPO_URL } from '../data/site';
import { useApp } from '../context/AppContext';
import BilibiliIcon from './BilibiliIcon';
import GithubIcon from './GithubIcon';
import HeroMobileBanner from './HeroMobileBanner';
import HeroStage from './HeroStage';
import QqIcon from './QqIcon';

export const Hero: FC = () => {
  const { locale, dict, openCommunityModal, openDownloadModal } = useApp();

  return (
    <section id="hero" className="section hero">
      <div className="container hero-grid">
        <div className="hero-copy">
          <HeroMobileBanner />
          <h1
            className="hero-title animate-in"
            data-i18n="hero.title"
          >
            {dict.hero.title}
          </h1>
          <p
            className="hero-tagline animate-in animate-in-delay-2"
            data-i18n="hero.tagline"
          >
            {dict.hero.tagline}
          </p>
          <p
            className="hero-positioning animate-in animate-in-delay-2"
            data-i18n="hero.positioning"
          >
            {dict.hero.positioning}
          </p>
          <p
            className="hero-desc animate-in animate-in-delay-3"
            data-i18n="hero.desc"
          >
            {dict.hero.desc}
          </p>

          <div className="hero-cta-group animate-in animate-in-delay-4">
            <div className="hero-primary-actions">
              <button
                type="button"
                className="btn btn-primary hero-btn-main"
                data-dl-open
                onClick={openDownloadModal}
              >
                <Download size={18} strokeWidth={2.2} aria-hidden="true" />
                <span data-i18n="hero.ctaDownload">{dict.hero.ctaDownload}</span>
              </button>
              <Link
                to={docsHref(locale, 'getting-started/what-is-baishou')}
                className="btn btn-glass hero-btn-main"
              >
                <BookOpen size={18} strokeWidth={2} aria-hidden="true" />
                <span data-i18n="hero.ctaDocs">{dict.hero.ctaDocs}</span>
              </Link>
            </div>

            <div className="hero-actions">
              <button
                type="button"
                className="btn btn-outline btn-compact"
                data-community-open
                onClick={openCommunityModal}
              >
                <QqIcon size={16} />
                <span data-i18n="hero.ctaCommunity">{dict.hero.ctaCommunity}</span>
              </button>
              <a
                href={BILIBILI_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-outline btn-bilibili btn-compact"
              >
                <BilibiliIcon size={16} />
                <span data-i18n="hero.ctaBilibili">{dict.hero.ctaBilibili}</span>
              </a>
              <a
                href={REPO_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-outline btn-compact"
              >
                <GithubIcon size={16} />
                <span data-i18n="hero.ctaGithub">{dict.hero.ctaGithub}</span>
              </a>
            </div>
          </div>
        </div>

        <HeroStage />
      </div>
    </section>
  );
};

export default Hero;
