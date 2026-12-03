import type { CSSProperties, FC } from 'react';
import { ArrowRight, Sparkles } from 'lucide-react';
import type { GraphDemoMessages, GraphRouteId } from '../../i18n/sections/graph';
import {
  GRAPH_CORE_SPECS,
  GRAPH_HOP_MS,
  GRAPH_ROUTES,
  GRAPH_ROUTE_CYCLE_MS,
  GRAPH_ROUTE_LEAD_MS,
  GRAPH_ROUTE_ORDER,
} from '../../data/graph-galaxy';

const CATEGORY_OF = new Map(GRAPH_CORE_SPECS.map(([id, cat]) => [id, cat]));

interface GraphRoutePanelProps {
  demo: GraphDemoMessages;
  routeId: GraphRouteId;
  routeKey: string;
  paused: boolean;
  onSelect: (id: GraphRouteId) => void;
  onCycleEnd: () => void;
}

/** 舞台底部：寻路剧本切换 + 路径胶囊（与画布脉冲同节奏依次点亮）+ 一句召回说明 */
export const GraphRoutePanel: FC<GraphRoutePanelProps> = ({
  demo,
  routeId,
  routeKey,
  paused,
  onSelect,
  onCycleEnd,
}) => {
  const route = GRAPH_ROUTES[routeId];
  const meta = demo.routes[routeId];
  const timing = {
    '--graph-hop': `${GRAPH_HOP_MS}ms`,
    '--graph-lead': `${GRAPH_ROUTE_LEAD_MS}ms`,
    '--graph-cycle': `${GRAPH_ROUTE_CYCLE_MS}ms`,
  } as CSSProperties;

  return (
    <div className={`graph-route-panel${paused ? ' is-paused' : ''}`} style={timing}>
      <div className="graph-route-tabs" role="tablist" aria-label={demo.routeTag}>
        {GRAPH_ROUTE_ORDER.map((id) => {
          const active = id === routeId;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={active}
              className={`graph-route-tab${active ? ' is-active' : ''}`}
              onClick={() => onSelect(id)}
            >
              <span>{demo.routes[id].tab}</span>
              {active && (
                <i key={routeKey} className="graph-route-timer" aria-hidden="true" onAnimationEnd={onCycleEnd} />
              )}
            </button>
          );
        })}
      </div>

      <div key={routeKey} className="graph-route-detail" aria-live="polite">
        <p className="graph-route-question">
          <span className="graph-route-tag">
            <Sparkles size={13} strokeWidth={2} aria-hidden="true" />
            {demo.routeTag}
            <em>{demo.hops.replace('{n}', String(route.length - 1))}</em>
          </span>
          <q>{meta.question}</q>
        </p>
        <ol className="graph-route-path">
          {route.map((id, k) => (
            <li key={id} className="graph-route-step" style={{ '--i': k } as CSSProperties}>
              {k > 0 && (
                <span className="graph-route-rel">
                  {meta.relations[k - 1]}
                  <ArrowRight size={12} strokeWidth={2.2} aria-hidden="true" />
                </span>
              )}
              <span className="graph-route-node" data-cat={CATEGORY_OF.get(id)}>
                <i aria-hidden="true" />
                {demo.nodes[id].label}
              </span>
            </li>
          ))}
        </ol>
        <p className="graph-route-recall">{meta.recall}</p>
      </div>
    </div>
  );
};

export default GraphRoutePanel;
