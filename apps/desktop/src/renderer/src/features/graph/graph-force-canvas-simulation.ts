import {
  forceCollide,
  forceLink,
  forceSimulation,
  forceX,
  forceY,
  type ForceCollide,
  type ForceLink,
  type ForceX,
  type ForceY,
  type Simulation
} from 'd3-force'
import {
  GRAPH_FORCE_VELOCITY_DECAY,
  countIsolatedGraphForceNodes,
  fitGraphCameraToPoints,
  graphForceAlphaDecay,
  graphForceCenterNeedsUpdate,
  graphForceNodeCenterStrength,
  graphForceShouldCollide,
  type GraphForceSettings
} from '@baishou/shared'
import {
  createGraphAwareChargeForce,
  type GraphAwareChargeForce
} from './graph-force-canvas-charge'
import type {
  GraphCanvasEdge,
  GraphCanvasNode,
  GraphForceSimLink,
  GraphForceSimNode
} from './graph-force-canvas.types'
import {
  buildGraphCanvasDegreeMap,
  filterGraphCanvasTopology,
  graphCanvasNodeRadius,
  graphCanvasTopologyFingerprint,
  seedGraphForceNodePosition
} from './graph-force-canvas.util'
import type { GraphForceCanvasEngineRefs } from './graph-force-canvas-engine.types'

const lastForceCenter = new WeakMap<
  Simulation<GraphForceSimNode, GraphForceSimLink>,
  { x: number; y: number }
>()

/** 阻尼碰撞强度（默认 1.0 在紧邻连边拉力下易产生乒乓回弹抖动）。 */
export const GRAPH_FORCE_COLLIDE_STRENGTH = 0.65

export function graphForceSettingsSignature(force: GraphForceSettings): string {
  return [force.centerStrength, force.linkStrength, force.chargeStrength, force.linkDistance].join(
    ','
  )
}

export function desktopGraphLinkDistance(
  baseDistance: number,
  degSource: number,
  degTarget: number
): number {
  const scaledBase = baseDistance * 1.35
  const hubSpan = Math.min(
    72,
    (Math.sqrt(Math.max(1, degSource)) + Math.sqrt(Math.max(1, degTarget))) * 7.5
  )
  return scaledBase + hubSpan
}

export function desktopGraphLinkStrength(
  baseStrength: number,
  degSource: number,
  degTarget: number
): number {
  if (baseStrength <= 0) return 0
  const minDeg = Math.max(1, Math.min(degSource || 1, degTarget || 1))
  const maxDeg = Math.max(1, Math.max(degSource || 1, degTarget || 1))
  const attenuation = Math.pow(minDeg, 0.65) * Math.pow(maxDeg, 0.16)
  return Math.min(0.85, (baseStrength * 1.25) / Math.max(1, attenuation))
}

export function desktopGraphCenterStrength(
  centerStrength: number,
  degree: number,
  nodeCount: number
): number {
  const base = graphForceNodeCenterStrength(centerStrength, degree)
  const sizeDamp = Math.max(1, Math.pow(Math.max(1, nodeCount) / 48, 0.32))
  const isoDamp = degree <= 0 ? 0.32 : 1
  return (base * 0.2 * isoDamp) / sizeDamp
}

export function desktopGraphCollideRadius(
  node: GraphForceSimNode,
  nodeScale: number,
  degree: number
): number {
  const r = graphCanvasNodeRadius(node.mentionCount, nodeScale, degree)
  const gap = degree <= 0 ? 11 : Math.min(20, 10 + Math.sqrt(degree) * 2.2)
  return r + gap * Math.max(0.75, Math.min(1.35, nodeScale))
}

function linkEndpointDegree(
  end: string | number | GraphForceSimNode,
  degreeById: Map<string, number>
): number {
  const id = typeof end === 'object' && end !== null ? end.id : String(end)
  return degreeById.get(id) ?? 1
}

export type GraphForceTickDrawScheduler = (() => void) & {
  cancel: () => void
}

export function createGraphForceTickDrawScheduler(
  draw: () => void,
  schedule: (cb: () => void) => unknown = (cb) => requestAnimationFrame(cb),
  cancelSchedule: (handle: unknown) => void = (handle) => {
    if (typeof handle === 'number') cancelAnimationFrame(handle)
  },
  isPaused?: () => boolean
): GraphForceTickDrawScheduler {
  let queued = false
  let pendingHandle: unknown = null
  const onTick = (() => {
    if (queued || isPaused?.()) return
    queued = true
    pendingHandle = schedule(() => {
      queued = false
      pendingHandle = null
      if (!isPaused?.()) draw()
    })
  }) as GraphForceTickDrawScheduler
  onTick.cancel = () => {
    if (!queued) return
    queued = false
    const handle = pendingHandle
    pendingHandle = null
    if (handle != null) cancelSchedule(handle)
  }
  return onTick
}

/** 首帧前同步预热的 tick 数；大图少跑几轮，避免阻塞首屏。 */
export function graphForcePrewarmTicks(nodeCount: number): number {
  if (nodeCount > 1200) return 60
  if (nodeCount > 400) return 120
  return 200
}

/**
 * 首帧前把 d3 从初始 alpha=1 同步跑到接近冷却，避免整张图在用户眼前抖几秒。
 * 结束后保留低 alpha，拖拽 / 改参数时 restart 仍有响应。
 */
export function prewarmGraphForceSimulation(
  sim: Simulation<GraphForceSimNode, GraphForceSimLink>,
  nodeCount: number,
  opts?: { skipTicks?: boolean }
): void {
  if (!opts?.skipTicks) {
    const ticks = graphForcePrewarmTicks(nodeCount)
    for (let i = 0; i < ticks && sim.alpha() > 0.01; i++) sim.tick()
  }
  sim.alpha(0.1)
  sim.stop()
}

export function applyGraphForceCenter(
  sim: Simulation<GraphForceSimNode, GraphForceSimLink>,
  x: number,
  y: number
): void {
  const next = { x, y }
  if (!graphForceCenterNeedsUpdate(lastForceCenter.get(sim), next)) return
  lastForceCenter.set(sim, next)
  const fx = sim.force('x') as ForceX<GraphForceSimNode> | undefined
  const fy = sim.force('y') as ForceY<GraphForceSimNode> | undefined
  fx?.x(x)
  fy?.y(y)
}

export function applyGraphForceStrengths(
  sim: Simulation<GraphForceSimNode, GraphForceSimLink>,
  forces: GraphForceSettings,
  degreeById: Map<string, number>
): void {
  const nodeCount = sim.nodes().length
  const link = sim.force('link') as ForceLink<GraphForceSimNode, GraphForceSimLink> | undefined
  const charge = sim.force('charge') as GraphAwareChargeForce | undefined
  const fx = sim.force('x') as ForceX<GraphForceSimNode> | undefined
  const fy = sim.force('y') as ForceY<GraphForceSimNode> | undefined
  link
    ?.distance((l) =>
      desktopGraphLinkDistance(
        forces.linkDistance,
        linkEndpointDegree(l.source, degreeById),
        linkEndpointDegree(l.target, degreeById)
      )
    )
    .strength((l) =>
      desktopGraphLinkStrength(
        forces.linkStrength,
        linkEndpointDegree(l.source, degreeById),
        linkEndpointDegree(l.target, degreeById)
      )
    )
  charge?.configure(forces.chargeStrength, degreeById, forces.linkDistance)
  fx?.strength((d) =>
    desktopGraphCenterStrength(forces.centerStrength, degreeById.get(d.id) ?? 0, nodeCount)
  )
  fy?.strength((d) =>
    desktopGraphCenterStrength(forces.centerStrength, degreeById.get(d.id) ?? 0, nodeCount)
  )
}

export function patchGraphForceSimulationMeta(
  refs: GraphForceCanvasEngineRefs,
  nodes: GraphCanvasNode[],
  links: Array<{ id: string; edgeType: string; reviewStatus?: string }>
): void {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  for (const n of refs.nodesRef.current) {
    const fresh = byId.get(n.id)
    if (!fresh) continue
    n.name = fresh.name
    n.nodeType = fresh.nodeType
    n.mentionCount = fresh.mentionCount
    n.reviewStatus = fresh.reviewStatus
  }
  const linkMeta = new Map(links.map((l) => [l.id, l]))
  for (const l of refs.linksRef.current) {
    const fresh = linkMeta.get(l.id)
    if (!fresh) continue
    l.edgeType = fresh.edgeType
    l.reviewStatus = fresh.reviewStatus
  }
}

export function fitInitialGraphCanvasCamera(
  refs: GraphForceCanvasEngineRefs,
  width: number,
  height: number
): boolean {
  const simNodes = refs.nodesRef.current
  if (simNodes.length < 24 || width < 120 || height < 120) return false
  const corePts: Array<{ x: number; y: number }> = []
  const allPts: Array<{ x: number; y: number }> = []
  for (const n of simNodes) {
    if (n.x == null || n.y == null) continue
    const pt = { x: n.x, y: n.y }
    allPts.push(pt)
    if ((refs.degreeByIdRef.current.get(n.id) ?? 0) > 0) {
      corePts.push(pt)
    }
  }
  let targetPts = corePts.length >= 12 ? corePts : allPts
  if (targetPts.length >= 30) {
    const xs = targetPts.map((p) => p.x).sort((a, b) => a - b)
    const ys = targetPts.map((p) => p.y).sort((a, b) => a - b)
    const lo = Math.floor(targetPts.length * 0.02)
    const hi = Math.max(lo, Math.ceil(targetPts.length * 0.98) - 1)
    targetPts = [
      { x: xs[lo]!, y: ys[lo]! },
      { x: xs[hi]!, y: ys[hi]! }
    ]
  }
  const fitted = fitGraphCameraToPoints(targetPts, width, height, {
    padding: 56,
    maxK: 1,
    minK: 0.58
  })
  if (!fitted) return false
  refs.transformRef.current = fitted
  return true
}

export function rebuildGraphForceSimulation(
  refs: GraphForceCanvasEngineRefs,
  canvas: HTMLCanvasElement,
  nodes: GraphCanvasNode[],
  edges: GraphCanvasEdge[]
): boolean {
  const topology = filterGraphCanvasTopology(nodes, edges)
  const fp = graphCanvasTopologyFingerprint(
    topology.nodes.map((n) => n.id),
    topology.links.map((l) => l.id)
  )

  if (fp === refs.graphFpRef.current && refs.simRef.current) {
    patchGraphForceSimulationMeta(refs, topology.nodes, topology.links)
    return false
  }

  refs.degreeByIdRef.current = buildGraphCanvasDegreeMap(topology.links)
  refs.graphFpRef.current = fp
  const prevById = new Map(refs.nodesRef.current.map((n) => [n.id, n]))
  const w = Math.max(1, canvas.clientWidth)
  const h = Math.max(1, canvas.clientHeight)
  const cx = w / 2
  const cy = h / 2
  const locating = refs.followUntilRef.current > performance.now() || refs.pendingZoomRef.current
  const selected = refs.selectedRef.current
  const isolatedCount = countIsolatedGraphForceNodes(
    topology.nodes.map((n) => n.id),
    refs.degreeByIdRef.current
  )

  const simNodes: GraphForceSimNode[] = topology.nodes.map((n) => {
    const prev = prevById.get(n.id)
    const pos = seedGraphForceNodePosition({
      prev,
      locating,
      isSelected: n.id === selected,
      isolated: (refs.degreeByIdRef.current.get(n.id) ?? 0) <= 0,
      isolatedCount,
      cx,
      cy,
      nodeCount: topology.nodes.length
    })
    return {
      ...n,
      x: pos.x,
      y: pos.y,
      vx: pos.vx,
      vy: pos.vy
    }
  })
  const simLinks: GraphForceSimLink[] = topology.links.map((e) => ({ ...e }))

  refs.nodesRef.current = simNodes
  refs.linksRef.current = simLinks

  const forces = refs.forceRef.current
  refs.simRef.current?.stop()
  const sim = forceSimulation(simNodes)
    .velocityDecay(GRAPH_FORCE_VELOCITY_DECAY)
    .alphaDecay(graphForceAlphaDecay(simNodes.length))
    .force(
      'link',
      forceLink<GraphForceSimNode, GraphForceSimLink>(simLinks).id((d) => d.id)
    )
    .force('charge', createGraphAwareChargeForce())
    .force('x', forceX(cx))
    .force('y', forceY(cy))
    .on(
      'tick',
      createGraphForceTickDrawScheduler(
        () => refs.drawRef.current(),
        undefined,
        undefined,
        () => Boolean(refs.pausedRef?.current)
      )
    )

  if (graphForceShouldCollide(simNodes.length)) {
    const collide: ForceCollide<GraphForceSimNode> = forceCollide<GraphForceSimNode>()
      .radius((d) =>
        desktopGraphCollideRadius(
          d,
          refs.appearanceRef.current.nodeSize,
          refs.degreeByIdRef.current.get(d.id) ?? 0
        )
      )
      .strength(GRAPH_FORCE_COLLIDE_STRENGTH)
      .iterations(2)
    sim.force('collide', collide)
  }

  const reusedAllPositions =
    simNodes.length > 0 &&
    prevById.size > 0 &&
    topology.nodes.every((n) => {
      const prev = prevById.get(n.id)
      return prev?.x != null && prev?.y != null
    })

  applyGraphForceStrengths(sim, forces, refs.degreeByIdRef.current)
  prewarmGraphForceSimulation(sim, simNodes.length, { skipTicks: reusedAllPositions })
  refs.simRef.current = sim

  if (
    prevById.size === 0 &&
    !locating &&
    !selected &&
    !(refs.locateIdsRef.current && refs.locateIdsRef.current.length > 0)
  ) {
    fitInitialGraphCanvasCamera(refs, w, h)
  }

  return true
}
