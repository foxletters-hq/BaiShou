import type { CSSProperties, FC } from 'react';
import type { VectorHitBlockId, VectorLabeledBlockId } from '../../i18n/sections/vector';
import {
  VEC_BLOCKS,
  VEC_BLOCK_MAP,
  VEC_NEBULAE,
  VEC_VIEW,
  type VectorHit,
  type VectorQueryPlan,
} from '../../data/vector-space';
import FoxBadge from './FoxBadge';

type VarStyle = CSSProperties & Record<`--${string}`, string>;

const clusterVar = (cluster: string): string => `var(--vec-c-${cluster})`;

/** 小狐狸到命中块的平滑弧线路径 */
function linkPath(fx: number, fy: number, bx: number, by: number): string {
  const cx = (fx + bx) / 2 - (by - fy) * 0.14;
  const cy = (fy + by) / 2 + (bx - fx) * 0.14;
  return `M${fx} ${fy} Q${cx.toFixed(1)} ${cy.toFixed(1)} ${bx} ${by}`;
}

/** 极简背景：仅保留极淡的主题簇氛围晕影，无杂斑 */
const SpaceBackdrop: FC = () => (
  <g className="vec-backdrop" aria-hidden="true">
    <defs>
      {VEC_NEBULAE.map((n) => (
        <radialGradient key={n.cluster} id={`vec-neb-${n.cluster}`}>
          <stop offset="0%" style={{ stopColor: clusterVar(n.cluster), stopOpacity: 0.11 }} />
          <stop offset="100%" style={{ stopColor: clusterVar(n.cluster), stopOpacity: 0 }} />
        </radialGradient>
      ))}
    </defs>
    {VEC_NEBULAE.map((n) => (
      <circle key={n.cluster} cx={n.x} cy={n.y} r={n.r} fill={`url(#vec-neb-${n.cluster})`} />
    ))}
  </g>
);

interface LinksProps {
  plan: VectorQueryPlan;
  activeBlock: VectorHitBlockId;
}

/** 柔和呼吸发光实线：纯净平滑实线 + 缓慢呼吸柔光，无虚线与流动粒子 */
const SpaceLinks: FC<LinksProps> = ({ plan, activeBlock }) => (
  <g className="vec-links" aria-hidden="true">
    {plan.hits.map((hit, idx) => {
      const block = VEC_BLOCK_MAP.get(hit.block);
      if (!block) return null;
      const d = linkPath(plan.fox.x, plan.fox.y, block.x, block.y);
      const style = {
        '--c': clusterVar(block.cluster),
        '--delay': `${0.55 + idx * 0.12}s`,
        '--pulse-delay': `${idx * 0.55}s`,
      } as VarStyle;
      return (
        <g
          key={hit.block}
          className={['vec-link', hit.block === activeBlock && 'is-active'].filter(Boolean).join(' ')}
          style={style}
        >
          <path className="vec-link-glow" d={d} />
          <path className="vec-link-base" d={d} pathLength={100} />
        </g>
      );
    })}
  </g>
);

interface BlocksProps {
  hitIds: ReadonlySet<string>;
  activeBlock: VectorHitBlockId;
  labels: Record<VectorLabeledBlockId, string>;
  onPick: (id: VectorHitBlockId) => void;
}

/** 向量块：按主题簇着色，命中时放大发光 */
const SpaceBlocks: FC<BlocksProps> = ({ hitIds, activeBlock, labels, onPick }) => (
  <g className="vec-blocks">
    {VEC_BLOCKS.map((block, idx) => {
      const isHit = hitIds.has(block.id);
      const className = [
        'vec-block',
        block.label && 'has-label',
        isHit ? 'is-hit' : 'is-dim',
        block.id === activeBlock && 'is-active',
      ]
        .filter(Boolean)
        .join(' ');
      const style = {
        '--c': clusterVar(block.cluster),
        '--d': `${(idx % 8) * 0.5}s`,
      } as VarStyle;
      return (
        <g
          key={block.id}
          className={className}
          transform={`translate(${block.x} ${block.y})`}
          style={style}
          onClick={isHit ? () => onPick(block.id as VectorHitBlockId) : undefined}
        >
          <circle className="vec-block-halo" r="12" />
          <rect className="vec-block-core" x="-5" y="-5" width="10" height="10" rx="3" />
          {block.label && (
            <text className="vec-block-label" y={block.below ? 21 : -12} textAnchor="middle">
              {labels[block.label]}
            </text>
          )}
        </g>
      );
    })}
  </g>
);

/** 相似度分值胶囊 */
const ScorePill: FC<{ hit: VectorHit; index: number }> = ({ hit, index }) => {
  const block = VEC_BLOCK_MAP.get(hit.block);
  if (!block) return null;
  const offset = hit.side === 'r' ? 11 : -45;
  const style = {
    '--c': clusterVar(block.cluster),
    '--delay': `${0.85 + index * 0.12}s`,
  } as VarStyle;
  return (
    <g className="vec-score" transform={`translate(${block.x + offset} ${block.y})`} style={style}>
      <g className="vec-score-pop">
        <rect x="0" y="-8.5" width="34" height="17" rx="8.5" />
        <text x="17" y="0.5" textAnchor="middle" dominantBaseline="central">
          {hit.score}
        </text>
      </g>
    </g>
  );
};

export interface VectorSpaceSvgProps {
  plan: VectorQueryPlan;
  queryIndex: number;
  activeBlock: VectorHitBlockId;
  labels: Record<VectorLabeledBlockId, string>;
  spaceAria: string;
  foxLabel: string;
  onPick: (id: VectorHitBlockId) => void;
}

/** 二维语义星空：向量块 + 小狐狸检索 + 呼吸发光连线 */
export const VectorSpaceSvg: FC<VectorSpaceSvgProps> = ({
  plan,
  queryIndex,
  activeBlock,
  labels,
  spaceAria,
  foxLabel,
  onPick,
}) => {
  const hitIds = new Set<string>(plan.hits.map((hit) => hit.block));
  const foxStyle: CSSProperties = {
    transform: `translate(${plan.fox.x}px, ${plan.fox.y}px)`,
  };
  return (
    <svg
      className="vec-space-svg"
      viewBox={`0 0 ${VEC_VIEW.w} ${VEC_VIEW.h}`}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label={spaceAria}
    >
      <SpaceBackdrop />
      <SpaceLinks key={`links-${queryIndex}`} plan={plan} activeBlock={activeBlock} />
      <SpaceBlocks hitIds={hitIds} activeBlock={activeBlock} labels={labels} onPick={onPick} />
      <g key={`scores-${queryIndex}`} className="vec-scores" aria-hidden="true">
        {plan.hits.map((hit, idx) => (
          <ScorePill key={hit.block} hit={hit} index={idx} />
        ))}
      </g>
      <g className="vec-fox" style={foxStyle}>
        <title>{foxLabel}</title>
        <g key={`hop-${queryIndex}`} className="vec-fox-hop">
          <FoxBadge />
        </g>
      </g>
    </svg>
  );
};

export default VectorSpaceSvg;
