import { describe, expect, it, vi } from 'vitest'
import { GRAPH_APPEARANCE_DEFAULTS } from '@baishou/shared'
import { createGraphLabelLayoutController } from '../graph-label-layout'
import type { GraphForceSimNode } from '../graph-force-canvas.types'

function buildDenseChainNodes(
  count: number,
  spacingX: number
): {
  nodes: GraphForceSimNode[]
  degreeById: Map<string, number>
} {
  const nodes: GraphForceSimNode[] = []
  const degreeById = new Map<string, number>()
  for (let i = 0; i < count; i++) {
    const id = `node-${String(i).padStart(2, '0')}`
    nodes.push({
      id,
      name: `记忆主题节点${i}`,
      nodeType: 'topic',
      mentionCount: 5,
      x: i * spacingX,
      y: 220
    })
    // Equal degree & mentionCount so without global invariant layout, edge culling would domino-flip every alternating winner!
    degreeById.set(id, 5)
  }
  return { nodes, degreeById }
}

describe('createGraphLabelLayoutController anti-flicker invariants', () => {
  it('keeps collision winners 100% invariant across pure canvas pan (tx, ty) even as edge nodes cross viewport bounds', () => {
    const { nodes, degreeById } = buildDenseChainNodes(20, 42)
    const measureSpy = vi.fn((text: string, fontSize: number) => text.length * fontSize * 0.95)
    const controller = createGraphLabelLayoutController()

    // Full-world reference winners (large viewport covering all nodes)
    const refController = createGraphLabelLayoutController()
    const fullRef = refController.resolveFrameLabels({
      nodes,
      degreeById,
      appearance: { ...GRAPH_APPEARANCE_DEFAULTS },
      transform: { x: 400, y: 100, k: 1 },
      viewportWidth: 4000,
      viewportHeight: 2000,
      activeFocusing: false,
      measureText: measureSpy
    })
    const globalWinnerIds = new Set(fullRef.labels.map((l) => l.id))
    expect(globalWinnerIds.size).toBeGreaterThan(4)
    expect(globalWinnerIds.size).toBeLessThan(nodes.length)

    // Sweep pan tx continuously across [-650, +350] through a narrow 320px viewport so edge nodes repeatedly enter/exit
    let measureCallsAfterFirstPan = 0
    for (let tx = 350; tx >= -650; tx -= 17) {
      const ty = Math.sin(tx * 0.05) * 45
      const res = controller.resolveFrameLabels({
        nodes,
        degreeById,
        appearance: { ...GRAPH_APPEARANCE_DEFAULTS },
        transform: { x: tx, y: ty, k: 1 },
        viewportWidth: 320,
        viewportHeight: 280,
        activeFocusing: false,
        nowMs: (400 - tx) * 16,
        measureText: measureSpy
      })
      if (tx === 350) {
        measureCallsAfterFirstPan = measureSpy.mock.calls.length
      } else {
        // Pure pan hits scaled-world cache with zero collision recomputation and zero extra animation frames
        expect(measureSpy.mock.calls.length).toBe(measureCallsAfterFirstPan)
        expect(res.animating).toBe(false)
      }

      // Every visible label in the narrow panned viewport MUST belong to the exact same global winner set at alpha=1
      for (const lbl of res.labels) {
        expect(globalWinnerIds.has(lbl.id)).toBe(true)
        expect(lbl.alpha).toBe(1)
      }

      // Conversely, any node comfortably inside the viewport MUST be shown iff it is in globalWinnerIds
      for (const n of nodes) {
        const sx = n.x! + tx
        if (sx >= 90 && sx <= 230) {
          const shown = res.labels.some((l) => l.id === n.id)
          expect(shown).toBe(globalWinnerIds.has(n.id))
        }
      }
    }
  })

  it('prevents boolean oscillation under micro-jitter within the spatial hysteresis deadband and smooths alpha on real crossings', () => {
    const a: GraphForceSimNode = {
      id: 'hub-a',
      name: '核心人物甲',
      nodeType: 'person',
      mentionCount: 8,
      x: 200,
      y: 200
    }
    const b: GraphForceSimNode = {
      id: 'hub-b',
      name: '关联事件乙',
      nodeType: 'event',
      mentionCount: 6,
      x: 282,
      y: 200
    }
    const degreeById = new Map([
      ['hub-a', 8],
      ['hub-b', 5]
    ])
    const measureText = (t: string) => t.length * 12

    const controller = createGraphLabelLayoutController()
    // Frame 0: both hubs are just clear enough to both win at rest
    const f0 = controller.resolveFrameLabels({
      nodes: [a, b],
      degreeById,
      appearance: { ...GRAPH_APPEARANCE_DEFAULTS },
      transform: { x: 0, y: 0, k: 1 },
      viewportWidth: 800,
      viewportHeight: 600,
      activeFocusing: false,
      nowMs: 0,
      measureText
    })
    expect(f0.labels.map((l) => l.id)).toEqual(['hub-a', 'hub-b'])

    // Simulate 20 frames of force-simulation micro-jitter (±1.6px) pushing b slightly closer into the nominal pad zone
    const jitterOffsets = [-1.4, -1.8, -0.9, -1.7, -1.2, -1.9, -0.6, -1.5, -1.8, -1.1]
    let tMs = 16
    for (const dx of jitterOffsets) {
      b.x = 274 + dx
      const frame = controller.resolveFrameLabels({
        nodes: [a, b],
        degreeById,
        appearance: { ...GRAPH_APPEARANCE_DEFAULTS },
        transform: { x: 0, y: 0, k: 1 },
        viewportWidth: 800,
        viewportHeight: 600,
        activeFocusing: false,
        nowMs: tMs,
        measureText
      })
      tMs += 16
      const bLabel = frame.labels.find((l) => l.id === 'hub-b')
      expect(bLabel).toBeDefined()
      expect(bLabel!.alpha).toBe(1)
    }

    // Now move b right on top of a so it genuinely collides: alpha fades smoothly instead of instant 0 snap
    b.x = 205
    const collideFrame1 = controller.resolveFrameLabels({
      nodes: [a, b],
      degreeById,
      appearance: { ...GRAPH_APPEARANCE_DEFAULTS },
      transform: { x: 0, y: 0, k: 1 },
      viewportWidth: 800,
      viewportHeight: 600,
      activeFocusing: false,
      nowMs: tMs,
      measureText
    })
    const fadingB = collideFrame1.labels.find((l) => l.id === 'hub-b')
    expect(collideFrame1.animating).toBe(true)
    expect(fadingB).toBeDefined()
    expect(fadingB!.alpha).toBeGreaterThan(0.5)
    expect(fadingB!.alpha).toBeLessThan(1)
  })

  it('keeps dragged, selected, and hovered focus node labels stably pinned at alpha=1 through dense neighbor crowding', () => {
    const dragged: GraphForceSimNode = {
      id: 'drag-target',
      name: '正在拖拽的节点完整名称',
      nodeType: 'person',
      mentionCount: 1,
      x: 300,
      y: 300
    }
    const crowdHub: GraphForceSimNode = {
      id: 'big-hub',
      name: '超高权重枢纽',
      nodeType: 'person',
      mentionCount: 50,
      x: 300,
      y: 302
    }
    const degreeById = new Map([
      ['drag-target', 1],
      ['big-hub', 30]
    ])

    const controller = createGraphLabelLayoutController()
    for (let step = 0; step < 8; step++) {
      dragged.x = 296 + step * 1.5
      dragged.y = 298 + (step % 2) * 2
      const res = controller.resolveFrameLabels({
        nodes: [crowdHub, dragged],
        degreeById,
        appearance: { ...GRAPH_APPEARANCE_DEFAULTS },
        transform: { x: 0, y: 0, k: 0.7 },
        viewportWidth: 800,
        viewportHeight: 600,
        draggedId: 'drag-target',
        hoveredId: 'drag-target',
        activeFocusing: true,
        hoverNeighborIds: new Set(['drag-target', 'big-hub']),
        nowMs: step * 16
      })
      const dragLbl = res.labels.find((l) => l.id === 'drag-target')
      expect(dragLbl).toBeDefined()
      expect(dragLbl!.pinned).toBe(true)
      expect(dragLbl!.showPill).toBe(true)
      expect(dragLbl!.alpha).toBe(1)
    }
  })

  it('smoothly fades out dense ordinary labels while isDragging is true and smoothly restores them upon release', () => {
    const { nodes, degreeById } = buildDenseChainNodes(14, 90)
    const controller = createGraphLabelLayoutController()
    const measureSpy = vi.fn((text: string, fontSize: number) => text.length * fontSize)

    // Initial stationary frame: multiple hub labels + 1 selected focal label visible
    const rest0 = controller.resolveFrameLabels({
      nodes,
      degreeById,
      appearance: { ...GRAPH_APPEARANCE_DEFAULTS },
      transform: { x: 0, y: 0, k: 1 },
      viewportWidth: 1600,
      viewportHeight: 800,
      selectedId: 'node-00',
      activeFocusing: false,
      nowMs: 0,
      measureText: measureSpy
    })
    expect(rest0.labels.length).toBeGreaterThan(5)

    // Active drag frames (pan + neighbor micro-motion): collision replanning stays frozen and ordinary labels fade out
    const measureCallsAtDragStart = measureSpy.mock.calls.length
    let dragRes = rest0
    for (let step = 1; step <= 6; step++) {
      // Wiggle background nodes during force drag — should NOT trigger replanning while isDragging=true!
      nodes[3]!.x = 3 * 90 + step * 3
      dragRes = controller.resolveFrameLabels({
        nodes,
        degreeById,
        appearance: { ...GRAPH_APPEARANCE_DEFAULTS },
        transform: { x: step * 24, y: step * 10, k: 1 },
        viewportWidth: 1600,
        viewportHeight: 800,
        selectedId: 'node-00',
        isDragging: true,
        activeFocusing: false,
        nowMs: step * 20,
        measureText: measureSpy
      })
    }
    expect(measureSpy.mock.calls.length).toBe(measureCallsAtDragStart)
    // Only focal pinned label remains visible once drag damping settles to 0
    expect(dragRes.labels.map((l) => l.id)).toEqual(['node-00'])
    expect(dragRes.labels[0]!.alpha).toBe(1)

    // Release pointer (isDragging=false): ordinary labels smoothly ramp back up to alpha=1
    const releaseFrame1 = controller.resolveFrameLabels({
      nodes,
      degreeById,
      appearance: { ...GRAPH_APPEARANCE_DEFAULTS },
      transform: { x: 144, y: 60, k: 1 },
      viewportWidth: 1600,
      viewportHeight: 800,
      selectedId: 'node-00',
      isDragging: false,
      activeFocusing: false,
      nowMs: 140,
      measureText: measureSpy
    })
    expect(releaseFrame1.animating).toBe(true)
    const recoveringBg = releaseFrame1.labels.find((l) => !l.pinned)
    expect(recoveringBg).toBeDefined()
    expect(recoveringBg!.alpha).toBeGreaterThan(0)
    expect(recoveringBg!.alpha).toBeLessThan(1)

    let settled = releaseFrame1
    for (let t = 160; t <= 360; t += 25) {
      settled = controller.resolveFrameLabels({
        nodes,
        degreeById,
        appearance: { ...GRAPH_APPEARANCE_DEFAULTS },
        transform: { x: 144, y: 60, k: 1 },
        viewportWidth: 1600,
        viewportHeight: 800,
        selectedId: 'node-00',
        isDragging: false,
        activeFocusing: false,
        nowMs: t,
        measureText: measureSpy
      })
    }
    expect(settled.animating).toBe(false)
    expect(settled.labels.length).toBeGreaterThan(5)
    for (const lbl of settled.labels) {
      expect(lbl.alpha).toBe(1)
    }
  })
})
