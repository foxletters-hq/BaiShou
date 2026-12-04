import type { FC } from 'react';
import { Waypoints } from 'lucide-react';
import { useApp } from '../context/AppContext';
import SectionIntro from './SectionIntro';
import GraphGalaxyStage from './graph/GraphGalaxyStage';

/** 第三章 · 人生关系图谱（图数据库）：单栏上下结构（导语在上，整宽星系舞台在下） */
export const GraphSection: FC = () => {
  const { dict } = useApp();
  const { graph } = dict.stages;

  return (
    <section id="graph" className="section">
      <div className="container">
        <div className="section-stack graph-section">
          <SectionIntro
            icon={<Waypoints size={20} strokeWidth={1.8} />}
            eyebrow={graph.eyebrow}
            title={graph.title}
            lead={graph.lead}
            badge={graph.badge}
          />
          <GraphGalaxyStage />
        </div>
      </div>
    </section>
  );
};

export default GraphSection;
