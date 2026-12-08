import type { FC } from 'react';
import { PawPrint } from 'lucide-react';
import { useApp } from '../context/AppContext';
import SectionIntro from './SectionIntro';
import VectorStage from './vector/VectorStage';

/** 第二章 · 语义向量数据库：左侧导语与三步要点，右侧「语义空间」检索舞台 */
export const VectorSection: FC = () => {
  const { dict } = useApp();
  const st = dict.stages.vector;

  return (
    <section id="vector" className="section">
      <div className="container">
        <div className="section-split vec-split">
          <SectionIntro
            icon={<PawPrint size={20} strokeWidth={1.8} />}
            eyebrow={st.eyebrow}
            title={st.title}
            lead={st.lead}
            badge={st.badge}
          >
            <ul className="point-list vec-steps">
              {st.steps.map((step) => (
                <li key={step.title} className="point-item">
                  <div>
                    <strong>{step.title}</strong>
                    <span>{step.desc}</span>
                  </div>
                </li>
              ))}
            </ul>
          </SectionIntro>
          <VectorStage st={st} />
        </div>
      </div>
    </section>
  );
};

export default VectorSection;
