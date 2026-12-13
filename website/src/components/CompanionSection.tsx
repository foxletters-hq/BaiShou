import type { FC } from 'react';
import { MessagesSquare } from 'lucide-react';
import { useApp } from '../context/AppContext';
import SectionIntro from './SectionIntro';
import CompanionChatDemo from './companion/CompanionChatDemo';

/** 第一章 · 懂记忆的 AI 伙伴：桌面端左 Latte 伙伴对话（7fr）· 右导语与要点（5fr），窄屏文上画下 */
export const CompanionSection: FC = () => {
  const { dict } = useApp();
  const st = dict.stages.companion;

  return (
    <section id="companion" className="section">
      <div className="container">
        <div className="section-split section-split--reverse comp-split">
          <SectionIntro
            icon={<MessagesSquare size={20} strokeWidth={1.8} />}
            eyebrow={st.eyebrow}
            title={st.title}
            lead={st.lead}
            badge={st.badge}
          >
            <ul className="point-list comp-points">
              {st.points.map((pt) => (
                <li key={pt.title} className="point-item">
                  <div>
                    <strong>{pt.title}</strong>
                    <span>{pt.desc}</span>
                  </div>
                </li>
              ))}
            </ul>
          </SectionIntro>

          <CompanionChatDemo demo={st.demo} />
        </div>
      </div>
    </section>
  );
};

export default CompanionSection;
