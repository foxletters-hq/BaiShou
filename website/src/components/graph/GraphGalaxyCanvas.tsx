import { useEffect, useMemo, useRef, type FC } from 'react';
import type { GraphCategory, GraphNodeId } from '../../i18n/sections/graph';
import { getGalaxyModel } from '../../data/graph-galaxy';
import { GalaxyEngine } from './galaxy-engine';
import { useLatest } from './graph-hooks';

interface GraphGalaxyCanvasProps {
  labels: Readonly<Record<GraphNodeId, string>>;
  catLabels: Record<GraphCategory, string>;
  route: readonly GraphNodeId[];
  /** 剧本切换或重播时变化，用于重置寻路进度 */
  routeKey: string;
  inView: boolean;
  reducedMotion: boolean;
  ariaLabel: string;
  onNodeClick: (id: GraphNodeId) => void;
}

/** 高清 Canvas 力导向星系：SSR 只输出 canvas 元素与无障碍描述，绘制全部在 useEffect 中进行 */
export const GraphGalaxyCanvas: FC<GraphGalaxyCanvasProps> = ({
  labels,
  catLabels,
  route,
  routeKey,
  inView,
  reducedMotion,
  ariaLabel,
  onNodeClick,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<GalaxyEngine | null>(null);
  const clickRef = useLatest(onNodeClick);
  const model = getGalaxyModel();
  const nodeLabels = useMemo(
    () => model.nodes.map((n) => (n.id ? labels[n.id] : '')),
    [model, labels],
  );
  const routeIdx = useMemo(
    () => route.map((id) => model.indexOf.get(id) ?? 0),
    [model, route],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const engine = new GalaxyEngine(canvas, {
      labels: [],
      catLabels,
      reducedMotion: false,
      onNodeClick: (id) => clickRef.current?.(id),
    });
    engineRef.current = engine;
    const ro = new ResizeObserver(() => engine.resize());
    ro.observe(canvas);
    const mo = new MutationObserver(() => engine.refreshPalette());
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => {
      ro.disconnect();
      mo.disconnect();
      engine.destroy();
      engineRef.current = null;
    };
    // 引擎只在挂载时创建一次，其余参数通过下方 effect 同步
  }, []);

  useEffect(() => {
    engineRef.current?.setOptions({ labels: nodeLabels, catLabels, reducedMotion });
  }, [nodeLabels, catLabels, reducedMotion]);

  useEffect(() => {
    engineRef.current?.setRoute(routeIdx, performance.now());
  }, [routeIdx, routeKey]);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (inView) engine.start();
    else engine.stop();
  }, [inView]);

  return (
    <canvas ref={canvasRef} className="graph-galaxy-canvas" role="img" aria-label={ariaLabel}>
      {ariaLabel}
    </canvas>
  );
};

export default GraphGalaxyCanvas;
