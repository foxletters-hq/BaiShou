import type { CSSProperties, FC } from 'react';
import { ChevronRight, FileText } from 'lucide-react';
import type { VectorHitBlockId, VectorStageMessages } from '../../i18n/sections/vector';
import { VEC_BLOCK_MAP, type VectorQueryPlan } from '../../data/vector-space';

type VarStyle = CSSProperties & Record<`--${string}`, string>;

export interface VectorHitPanelProps {
  st: VectorStageMessages;
  plan: VectorQueryPlan;
  queryIndex: number;
  activeBlock: VectorHitBlockId;
  onPick: (id: VectorHitBlockId) => void;
}

/** 舞台下方：命中切片列表 + 联动的本地 .md 原文切片 */
export const VectorHitPanel: FC<VectorHitPanelProps> = ({
  st,
  plan,
  queryIndex,
  activeBlock,
  onPick,
}) => {
  const active = plan.hits.find((hit) => hit.block === activeBlock) ?? plan.hits[0];
  const lines = st.excerpts[active.block];
  const lineEnd = active.line + lines.length - 1;
  const activeCluster = VEC_BLOCK_MAP.get(active.block)?.cluster ?? 'sea';

  return (
    <div className="vec-results">
      <div className="vec-hits">
        <div className="vec-results-head">
          <span>{st.stage.hitsLabel}</span>
          <span>{st.stage.scoreLabel}</span>
        </div>
        <ol key={queryIndex} className="vec-hit-list">
          {plan.hits.map((hit, idx) => {
            const cluster = VEC_BLOCK_MAP.get(hit.block)?.cluster ?? 'sea';
            const isActive = hit.block === active.block;
            const style = {
              '--c': `var(--vec-c-${cluster})`,
              '--w': `${Math.round(Number(hit.score) * 100)}%`,
              '--delay': `${1.1 + idx * 0.12}s`,
            } as VarStyle;
            return (
              <li key={hit.block} style={style}>
                <button
                  type="button"
                  className={['vec-hit', isActive && 'is-active'].filter(Boolean).join(' ')}
                  aria-pressed={isActive}
                  onClick={() => onPick(hit.block)}
                >
                  <i className="vec-hit-dot" aria-hidden="true" />
                  <span className="vec-hit-title">{st.blocks[hit.block]}</span>
                  <span className="vec-hit-bar" aria-hidden="true">
                    <b />
                  </span>
                  <span className="vec-hit-score">{hit.score}</span>
                  <ChevronRight className="vec-hit-arrow" size={14} strokeWidth={2} aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ol>
      </div>

      <div
        className="vec-source"
        style={{ '--c': `var(--vec-c-${activeCluster})` } as VarStyle}
        aria-live="polite"
      >
        <div className="vec-results-head">
          <span>{st.stage.sourceLabel}</span>
        </div>
        <div key={`${queryIndex}-${active.block}`} className="vec-source-file">
          <div className="vec-source-name">
            <FileText size={14} strokeWidth={1.9} aria-hidden="true" />
            <code>{active.file}</code>
            <span className="vec-source-anchor">
              #L{active.line}–L{lineEnd}
            </span>
          </div>
          <div className="vec-source-lines">
            {lines.map((text, idx) => (
              <div key={idx} className="vec-source-line">
                <span className="vec-ln">{active.line + idx}</span>
                <span className="vec-line-text">{text}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

export default VectorHitPanel;
