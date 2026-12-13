import { describe, expect, it, vi } from 'vitest'
import { forceSimulation, type ForceCollide, type Simulation } from 'd3-force'
import { GRAPH_APPEARANCE_DEFAULTS, GRAPH_FORCE_DEFAULTS } from '@baishou/shared'
import {
  GRAPH_CANVAS_DRAG_ALPHA_TARGET,
  GRAPH_CANVAS_DRAG_IDLE_DECAY_MS,
  bindGraphForceCanvasPointer
} from '../bind-graph-force-canvas-pointer'
import {
  GRAPH_FORCE_COLLIDE_STRENGTH,
  createGraphForceTickDrawScheduler,
  graphForcePrewarmTicks,
  prewarmGraphForceSimulation,
  rebuildGraphForceSimulation
} from '../graph-force-canvas-simulation'
import { startGraphForceCameraEase } from '../graph-force-canvas-camera'
import type { GraphForceCanvasEngineRefs } from '../graph-force-canvas-engine.types'
import type {
  GraphCanvasEdge,
  GraphCanvasNode,
  GraphForceSimLink,
  GraphForceSimNode
} from '../graph-force-canvas.types'

function createMockEngineRefs(): GraphForceCanvasEngineRefs {
  return {
    canvasRef: { current: null },
    simRef: { current: null },
    nodesRef: { current: [] },
    linksRef: { current: [] },
    degreeByIdRef: { current: new Map() },
    transformRef: { current: { x: 0, y: 0, k: 1 } },
    hoveredRef: { current: null },
    highlightRef: { current: undefined },
    focusRef: { current: undefined },
    selectedRef: { current: null },
    selectedIdsRef: { current: undefined },
    highlightEdgeRef: { current: undefined },
    locateIdsRef: { current: undefined },
    locateSeqRef: { current: 0 },
    onSelectRef: { current: undefined },
    onClearRef: { current: undefined },
    appearanceRef: { current: { ...GRAPH_APPEARANCE_DEFAULTS } },
    forceRef: { current: { ...GRAPH_FORCE_DEFAULTS } },
    graphFpRef: { current: '' },
    dragRef: {
      current: {
        id: null,
        pan: false,
        dragging: false,
        pointerId: null,
        lastX: 0,
        lastY: 0,
        startX: 0,
        startY: 0
      }
    },
    followUntilRef: { current: 0 },
    centerRafRef: { current: null },
    suppressCameraRef: { current: false },
    cameraAnimRef: { current: false },
    interactingRef: { current: false },
    pendingZoomRef: { current: false },
    drawRef: { current: () => {} },
    kickFollowRef: { current: () => {} },
    easeCameraTowardSelectedRef: { current: () => false }
  }
}

function createFakeCanvas(width = 800, height = 600) {
  const listeners = new Map<string, Set<(ev: any) => void>>()
  const canvas = {
    clientWidth: width,
    clientHeight: height,
    style: { cursor: 'default' },
    getBoundingClientRect: () => ({ left: 0, top: 0, width, height }),
    setPointerCapture: vi.fn(),
    releasePointerCapture: vi.fn(),
    addEventListener: (type: string, fn: (ev: any) => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type)!.add(fn)
    },
    removeEventListener: (type: string, fn: (ev: any) => void) => {
      listeners.get(type)?.delete(fn)
    }
  } as unknown as HTMLCanvasElement

  const emit = (type: string, ev: Record<string, unknown>) => {
    for (const fn of listeners.get(type) ?? []) fn(ev)
  }

  return { canvas, emit }
}

describe('createGraphForceTickDrawScheduler', () => {
  it('should draw once when several ticks arrive before the scheduled frame', () => {
    let draws = 0
    let flush: (() => void) | null = null
    const onTick = createGraphForceTickDrawScheduler(
      () => {
        draws += 1
      },
      (cb) => {
        flush = cb
      }
    )
    onTick()
    onTick()
    onTick()
    expect(draws).toBe(0)
    flush?.()
    expect(draws).toBe(1)
  })

  it('skips scheduling and cancels queued frames when paused', () => {
    let draws = 0
    let paused = false
    let flush: (() => void) | null = null
    const cancelledHandles: unknown[] = []
    const onTick = createGraphForceTickDrawScheduler(
      () => {
        draws += 1
      },
      (cb) => {
        flush = cb
        return 42
      },
      (handle) => {
        cancelledHandles.push(handle)
      },
      () => paused
    )

    onTick()
    onTick.cancel()
    expect(cancelledHandles).toEqual([42])

    paused = true
    flush = null
    onTick()
    expect(flush).toBeNull()
    expect(draws).toBe(0)
  })

  it('snaps camera without starting RAF or polling timers when canvas is paused in background', () => {
    const refs = createMockEngineRefs()
    const { canvas } = createFakeCanvas(800, 600)
    refs.canvasRef = { current: canvas }
    refs.pausedRef = { current: true }
    refs.nodesRef.current = [{ id: 'n1', name: 'Node 1', nodeType: 'person', x: 100, y: 120 }]
    const drawSpy = vi.fn()
    refs.drawRef.current = drawSpy

    const cleanup = startGraphForceCameraEase(refs, { selectedId: 'n1' })
    expect(refs.centerRafRef.current).toBeNull()
    expect(refs.cameraAnimRef.current).toBe(false)
    expect(drawSpy).not.toHaveBeenCalled()
    expect(refs.transformRef.current.x).toBe(300)
    expect(refs.transformRef.current.y).toBe(180)
    cleanup()
  })
})

describe('prewarmGraphForceSimulation', () => {
  it('should use fewer ticks for larger graphs', () => {
    expect(graphForcePrewarmTicks(80)).toBe(200)
    expect(graphForcePrewarmTicks(500)).toBe(120)
    expect(graphForcePrewarmTicks(2000)).toBe(60)
  })

  it('should settle synchronously before the first paint and keep a low alpha', () => {
    const sim = forceSimulation([]) as Simulation<GraphForceSimNode, GraphForceSimLink>
    sim.stop()
    prewarmGraphForceSimulation(sim, 20)
    expect(sim.alpha()).toBeCloseTo(0.1)
  })

  it('should preserve existing node positions without ticking when skipTicks is true', () => {
    const nodes: GraphForceSimNode[] = [
      { id: 'a', name: 'A', nodeType: 'person', x: 120, y: 240, vx: 0, vy: 0 }
    ]
    const sim = forceSimulation(nodes) as Simulation<GraphForceSimNode, GraphForceSimLink>
    sim.stop()
    prewarmGraphForceSimulation(sim, nodes.length, { skipTicks: true })
    expect(nodes[0]!.x).toBe(120)
    expect(nodes[0]!.y).toBe(240)
    expect(sim.alpha()).toBeCloseTo(0.1)
  })
})

describe('GraphForceCanvas hold-node anti-jitter (#4)', () => {
  it('applies damped collision strength (0.65) when rebuilding simulation', () => {
    const refs = createMockEngineRefs()
    const { canvas } = createFakeCanvas()
    rebuildGraphForceSimulation(
      refs,
      canvas,
      [
        { id: 'n1', name: 'A', nodeType: 'person', mentionCount: 3 },
        { id: 'n2', name: 'B', nodeType: 'person', mentionCount: 2 }
      ],
      [{ id: 'e1', fromId: 'n1', toId: 'n2', edgeType: 'knows' }]
    )
    const collide = refs.simRef.current?.force('collide') as
      | ForceCollide<GraphForceSimNode>
      | undefined
    expect(collide?.strength()).toBeCloseTo(GRAPH_FORCE_COLLIDE_STRENGTH)
  })

  it('locks fx/fy without heating simulation on pointerdown, decays alphaTarget to 0 after 80ms hold, and converges neighbors to stillness', () => {
    vi.useFakeTimers()
    try {
      const refs = createMockEngineRefs()
      const { canvas, emit } = createFakeCanvas()
      rebuildGraphForceSimulation(
        refs,
        canvas,
        [
          { id: 'hub', name: 'Hub', nodeType: 'person', mentionCount: 5 },
          { id: 'nb1', name: 'N1', nodeType: 'person', mentionCount: 2 },
          { id: 'nb2', name: 'N2', nodeType: 'person', mentionCount: 2 }
        ],
        [
          { id: 'e1', fromId: 'hub', toId: 'nb1', edgeType: 'knows' },
          { id: 'e2', fromId: 'hub', toId: 'nb2', edgeType: 'knows' }
        ]
      )
      const sim = refs.simRef.current!
      sim.stop()
      const restartSpy = vi.spyOn(sim, 'restart').mockImplementation(() => sim)

      const unbind = bindGraphForceCanvasPointer(canvas, refs)
      const hub = refs.nodesRef.current.find((n) => n.id === 'hub')!
      const startX = hub.x!
      const startY = hub.y!

      // 1) pointerdown on hub: locks fx/fy, zero alphaTarget heat, zero restart
      emit('pointerdown', { button: 0, pointerId: 1, clientX: startX, clientY: startY })
      expect(hub.fx).toBe(startX)
      expect(hub.fy).toBe(startY)
      expect(sim.alphaTarget()).toBe(0)
      expect(restartSpy).not.toHaveBeenCalled()

      // 2) substantive drag move: heats gently to GRAPH_CANVAS_DRAG_ALPHA_TARGET (0.12)
      emit('pointermove', { pointerId: 1, clientX: startX + 24, clientY: startY + 18 })
      expect(hub.fx).toBe(startX + 24)
      expect(hub.fy).toBe(startY + 18)
      expect(sim.alphaTarget()).toBeCloseTo(GRAPH_CANVAS_DRAG_ALPHA_TARGET)
      expect(restartSpy).toHaveBeenCalledTimes(1)

      // 3) sub-pixel micro-tremor while holding button down is ignored
      emit('pointermove', { pointerId: 1, clientX: startX + 24.4, clientY: startY + 18.3 })
      expect(restartSpy).toHaveBeenCalledTimes(1)

      // 4) holding mouse button still for >= 80ms drops alphaTarget back to 0 while keeping fx/fy pinned
      vi.advanceTimersByTime(GRAPH_CANVAS_DRAG_IDLE_DECAY_MS + 5)
      expect(sim.alphaTarget()).toBe(0)
      expect(hub.fx).toBe(startX + 24)
      expect(hub.fy).toBe(startY + 18)

      // Neighbors converge completely to rest while hub remains held
      for (let i = 0; i < 240; i++) sim.tick()
      const nb1 = refs.nodesRef.current.find((n) => n.id === 'nb1')!
      const settledX = nb1.x!
      const settledY = nb1.y!
      sim.tick()
      expect(Math.hypot(nb1.x! - settledX, nb1.y! - settledY)).toBeLessThan(0.01)

      // 5) pointerup releases fx/fy cleanly
      emit('pointerup', { pointerId: 1, clientX: startX + 24, clientY: startY + 18 })
      expect(hub.fx).toBeNull()
      expect(hub.fy).toBeNull()
      expect(sim.alphaTarget()).toBe(0)

      unbind()
    } finally {
      vi.useRealTimers()
    }
  })

  it('spreads a 140-node multi-cluster graph into airy semantic clusters and tracks pointer hover', () => {
    const refs = createMockEngineRefs()
    const drawSpy = vi.fn()
    refs.drawRef.current = drawSpy
    const { canvas, emit } = createFakeCanvas(1100, 760)

    const nodes: GraphCanvasNode[] = []
    const edges: GraphCanvasEdge[] = []
    const clusterCount = 5
    const leavesPerCluster = 22

    for (let c = 0; c < clusterCount; c++) {
      const hubId = `hub-${c}`
      nodes.push({ id: hubId, name: `Cluster ${c}`, nodeType: 'person', mentionCount: 14 })
      for (let i = 0; i < leavesPerCluster; i++) {
        const leafId = `leaf-${c}-${i}`
        nodes.push({ id: leafId, name: `Leaf ${c}-${i}`, nodeType: 'topic', mentionCount: 2 })
        edges.push({ id: `e-${c}-${i}`, fromId: hubId, toId: leafId, edgeType: 'relates_to' })
      }
      if (c > 0) {
        edges.push({
          id: `bridge-${c}`,
          fromId: 'hub-0',
          toId: hubId,
          edgeType: 'relates_to'
        })
      }
    }
    for (let iso = 0; iso < 25; iso++) {
      nodes.push({ id: `iso-${iso}`, name: `Iso ${iso}`, nodeType: 'event', mentionCount: 1 })
    }

    rebuildGraphForceSimulation(refs, canvas, nodes, edges)

    // Bounding span should be airy rather than crushed into a tiny ball
    const simNodes = refs.nodesRef.current
    const xs = simNodes.map((n) => n.x!)
    const ys = simNodes.map((n) => n.y!)
    const spanX = Math.max(...xs) - Math.min(...xs)
    const spanY = Math.max(...ys) - Math.min(...ys)
    expect(spanX).toBeGreaterThan(520)
    expect(spanY).toBeGreaterThan(420)

    // Intra-cluster leaves sit noticeably closer to their own hub than to foreign hubs
    const hub1 = simNodes.find((n) => n.id === 'hub-1')!
    const hub2 = simNodes.find((n) => n.id === 'hub-2')!
    const cluster1Leaves = simNodes.filter((n) => n.id.startsWith('leaf-1-'))
    const avgOwnDist =
      cluster1Leaves.reduce((s, n) => s + Math.hypot(n.x! - hub1.x!, n.y! - hub1.y!), 0) /
      cluster1Leaves.length
    const avgForeignDist =
      cluster1Leaves.reduce((s, n) => s + Math.hypot(n.x! - hub2.x!, n.y! - hub2.y!), 0) /
      cluster1Leaves.length
    expect(avgOwnDist).toBeLessThan(avgForeignDist * 0.72)

    // Hovering over a node updates hoveredRef and redraws; pointerleave clears it
    const unbind = bindGraphForceCanvasPointer(canvas, refs)
    const { x: tx, y: ty, k } = refs.transformRef.current
    const screenHubX = hub1.x! * k + tx
    const screenHubY = hub1.y! * k + ty
    drawSpy.mockClear()
    emit('pointermove', { pointerId: 10, clientX: screenHubX, clientY: screenHubY })
    expect(refs.hoveredRef.current).toBe('hub-1')
    expect(canvas.style.cursor).toBe('pointer')
    expect(drawSpy).toHaveBeenCalledTimes(1)

    emit('pointerleave', {})
    expect(refs.hoveredRef.current).toBeNull()
    expect(drawSpy).toHaveBeenCalledTimes(2)
    unbind()
  })
})
