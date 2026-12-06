import type { FC } from 'react';
import { ORIGIN_TRIO_IDS } from '../../data/site';
import type { OriginMessages } from '../../i18n/types';

const trioAvatars = {
  anson: '/assets/images/anson-avatar.jpg',
  sakura: '/assets/images/sakura-avatar.jpg',
  akatsuki: '/assets/images/akatsuki-avatar.jpg',
} as const;

/** 起源章节底部：守着这份记忆的三个人 */
export const OriginTrio: FC<{ origin: OriginMessages }> = ({ origin }) => (
  <div className="origin-trio reveal">
    <p className="origin-trio-label">{origin.trioLabel}</p>
    <div className="origin-trio-grid">
      {ORIGIN_TRIO_IDS.map((id) => {
        const member = origin.trio[id];
        return (
          <article key={id} className={`origin-member origin-member--${id}`}>
            <img
              src={trioAvatars[id]}
              alt={member.name}
              className="origin-member-avatar"
              width="56"
              height="56"
              loading="lazy"
              decoding="async"
            />
            <div className="origin-member-body">
              <div className="origin-member-titles">
                <h3>{member.name}</h3>
                <span>{member.role}</span>
              </div>
              <p>{member.desc}</p>
            </div>
          </article>
        );
      })}
    </div>
  </div>
);

export default OriginTrio;
