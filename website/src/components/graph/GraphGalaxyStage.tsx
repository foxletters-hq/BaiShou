import { useCallback, useEffect, useMemo, useRef, useState, type FC, type PointerEvent } from 'react';
import { MousePointerClick } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import type { GraphNodeId, GraphRouteId } from '../../i18n/sections/graph';
import {
  GRAPH_CATEGORIES,
  GRAPH_ROUTES,
  GRAPH_ROUTE_ORDER,
  getGalaxyModel,
  routeForNode,
} from '../../data/graph-galaxy';
import GraphGalaxyCanvas from './GraphGalaxyCanvas';
import GraphRoutePanel from './GraphRoutePanel';
import { useInView, useReducedMotion } from './graph-hooks';

/** 第三章舞台窗口：图例 + 星系画布 + 多跳寻路召回面板 */
export const GraphGalaxyStage: FC = () => {
  const { dict } = useApp();
  const graph = dict.stages.graph;
  const demo = graph.demo;
  const shellRef = useRef<HTMLDivElement>(null);
  const inView = useInView(shellRef);
  const reducedMotion = useReducedMotion();
  const [routeId, setRouteId] = useState<GraphRouteId>('family');
  const [cycle, setCycle] = useState(0);
  const [hovering, setHovering] = useState(false);
  const routeKey = `${routeId}-${cycle}`;

  const model = getGalaxyModel();
  const status = demo.status
    .replace('{nodes}', String(model.nodes.length))
    .replace('{edges}', String(model.edges.length));

  const labels = useMemo(() => {
    const out = {} as Record<GraphNodeId, string>;
    (Object.keys(demo.nodes) as GraphNodeId[]).forEach((id) => {
      out[id] = demo.nodes[id].label;
    });
    return out;
  }, [demo]);

  /** 进入视口时从头播放当前剧本，保证画布脉冲与路径胶囊同步 */
  useEffect(() => {
    if (inView) setCycle((c) => c + 1);
  }, [inView]);

  const select = useCallback((id: GraphRouteId) => {
    setRouteId(id);
    setCycle((c) => c + 1);
  }, []);

  const advance = useCallback(() => {
    setRouteId((cur) => GRAPH_ROUTE_ORDER[(GRAPH_ROUTE_ORDER.indexOf(cur) + 1) % GRAPH_ROUTE_ORDER.length]);
    setCycle((c) => c + 1);
  }, []);

  const onNodeClick = useCallback(
    (id: GraphNodeId) => select(routeForNode(id, routeId)),
    [routeId, select],
  );

  const onPointer = (entering: boolean) => (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse') setHovering(entering);
  };

  return (
    <div
      ref={shellRef}
      className="stage-window graph-galaxy-shell reveal"
      onPointerEnter={onPointer(true)}
      onPointerLeave={onPointer(false)}
    >
      <div className="stage-window-bar">
        <span className="stage-window-title">
          <span className="stage-window-dots" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          {demo.windowTitle}
        </span>
        <span className="stage-window-status">{status}</span>
      </div>

      <div className="stage-window-body graph-galaxy-body">
        <div className="graph-galaxy-toolbar">
          <ul className="graph-legend">
            {GRAPH_CATEGORIES.map((cat) => (
              <li key={cat} className="graph-legend-item" data-cat={cat}>
                <i aria-hidden="true" />
                {graph.legend[cat]}
              </li>
            ))}
          </ul>
          <span className="graph-galaxy-hint">
            <MousePointerClick size={14} strokeWidth={1.9} aria-hidden="true" />
            {demo.hint}
          </span>
        </div>

        <div className="graph-galaxy-stage">
          <GraphGalaxyCanvas
            labels={labels}
            catLabels={graph.legend}
            route={GRAPH_ROUTES[routeId]}
            routeKey={routeKey}
            inView={inView}
            reducedMotion={reducedMotion}
            ariaLabel={demo.canvasLabel}
            onNodeClick={onNodeClick}
          />
        </div>

        <GraphRoutePanel
          demo={demo}
          routeId={routeId}
          routeKey={routeKey}
          paused={hovering || !inView}
          onSelect={select}
          onCycleEnd={advance}
        />
      </div>
    </div>
  );
};

export default GraphGalaxyStage;
