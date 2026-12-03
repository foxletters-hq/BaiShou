import { useState, type CSSProperties, type FC } from 'react';
import { Search } from 'lucide-react';
import type { VectorHitBlockId, VectorStageMessages } from '../../i18n/sections/vector';
import { VEC_CLUSTERS, VEC_QUERIES } from '../../data/vector-space';
import VectorSpaceSvg from './VectorSpaceSvg';
import VectorHitPanel from './VectorHitPanel';
import { useVectorAutoplay } from './useVectorAutoplay';

type VarStyle = CSSProperties & Record<`--${string}`, string>;

/** 每条语义提问的停留时长 */
const QUERY_INTERVAL_MS = 7000;

/** 「语义空间」毛玻璃舞台窗口：提问胶囊 → 星空检索 → 命中列表与原文切片 */
export const VectorStage: FC<{ st: VectorStageMessages }> = ({ st }) => {
  const { ref, index, select, inView, hoverOn, hoverOff } = useVectorAutoplay(
    VEC_QUERIES.length,
    QUERY_INTERVAL_MS,
  );
  const [picked, setPicked] = useState<{ query: number; block: VectorHitBlockId } | null>(null);
  const plan = VEC_QUERIES[index];
  const activeBlock = picked && picked.query === index ? picked.block : plan.hits[0].block;

  const pickBlock = (block: VectorHitBlockId): void => {
    select(index);
    setPicked({ query: index, block });
  };

  return (
    <div
      ref={ref}
      // className 保持静态：reveal 入场脚本会命令式追加 is-visible，动态改 className 会把它冲掉
      className="stage-window vec-stage-shell reveal"
      data-paused={inView ? undefined : 'true'}
      onMouseEnter={hoverOn}
      onMouseLeave={hoverOff}
      onFocus={hoverOn}
      onBlur={hoverOff}
    >
      <div className="stage-window-bar">
        <span className="stage-window-title">
          <span className="stage-window-dots" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          {st.stage.windowTitle}
        </span>
        <span className="stage-window-status">{st.stage.status}</span>
      </div>

      <div className="stage-window-body vec-stage-body">
        <div className="vec-queries" role="tablist" aria-label={st.stage.queriesAria}>
          {st.queries.map((query, idx) => (
            <button
              key={idx}
              type="button"
              role="tab"
              aria-selected={idx === index}
              className={['vec-query', idx === index && 'is-active'].filter(Boolean).join(' ')}
              onClick={() => select(idx)}
            >
              <Search size={13} strokeWidth={2.2} aria-hidden="true" />
              <span>{query}</span>
            </button>
          ))}
        </div>

        <div className="vec-space">
          <VectorSpaceSvg
            plan={plan}
            queryIndex={index}
            activeBlock={activeBlock}
            labels={st.blocks}
            spaceAria={st.stage.spaceAria}
            foxLabel={st.stage.foxLabel}
            onPick={pickBlock}
          />
          <ul className="vec-legend" aria-label={st.stage.legendAria}>
            {VEC_CLUSTERS.map((cluster) => (
              <li key={cluster} style={{ '--c': `var(--vec-c-${cluster})` } as VarStyle}>
                {st.clusters[cluster]}
              </li>
            ))}
          </ul>
        </div>

        <VectorHitPanel
          st={st}
          plan={plan}
          queryIndex={index}
          activeBlock={activeBlock}
          onPick={pickBlock}
        />
      </div>
    </div>
  );
};

export default VectorStage;
