import type { FC } from 'react';
import { Link } from 'react-router-dom';
import { Coffee } from 'lucide-react';
import { docsHref } from '../data/docs-nav';
import { useApp } from '../context/AppContext';
import MascotVoice from './editorial/MascotVoice';
import SectionIntro from './SectionIntro';

const tagKeys = ['t1', 't2', 't3', 't4'] as const;

/** 07 看板娘初见：左侧放大全身立绘 + 右侧设定简介与日常台词小剧场 */
export const Mascot: FC = () => {
  const { locale, dict } = useApp();
  const { mascot } = dict;

  return (
    <section id="mascot" className="section mascot-section">
      <div className="container mascot-pavilion">
        <div className="mascot-profile">
          <div className="mascot-visual reveal">
            <div className="mascot-aura" aria-hidden="true" />
            <img
              src="/assets/images/latte-companion.png"
              alt={mascot.name}
              className="mascot-avatar"
              width="390"
              height="505"
              loading="lazy"
              decoding="async"
              draggable={false}
            />
          </div>

          <div className="mascot-head">
            <SectionIntro
              icon={<Coffee size={20} strokeWidth={1.8} />}
              eyebrow={mascot.eyebrow}
              title={mascot.title}
              lead={mascot.lead}
              badge={mascot.role}
            />
          </div>

          <div className="mascot-body reveal">
            <blockquote className="mascot-quote">{mascot.quote}</blockquote>
            <div className="mascot-prose">
              <p>{mascot.p1}</p>
              <p>{mascot.p2}</p>
            </div>
            <MascotVoice mascot={mascot} />
            <div className="mascot-footer">
              <div className="mascot-tags">
                {tagKeys.map((k) => (
                  <span key={k} className="mascot-tag">
                    {mascot.tags[k]}
                  </span>
                ))}
              </div>
              <Link
                to={docsHref(locale, 'basics/latte')}
                className="mascot-link"
              >
                {mascot.cta}
              </Link>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};

export default Mascot;
