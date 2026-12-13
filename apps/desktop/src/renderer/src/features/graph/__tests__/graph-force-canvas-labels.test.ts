import { describe, expect, it, vi } from 'vitest'
import { GRAPH_APPEARANCE_DEFAULTS } from '@baishou/shared'
import { drawGraphForceFrame } from '../graph-force-canvas-draw'
import {
  PILL_OUTER_HALO_PX,
  PILL_PAD_Y,
  resolveCanvasMiddleTextY
} from '../graph-force-canvas-label-render'
import {
  boxesOverlap,
  formatGraphCanvasLabel,
  planGraphCanvasLabels,
  type GraphLabelCandidateInput,
  type GraphScreenBox
} from '../graph-force-canvas-labels'
import { resolveGraphCanvasSurfacePalette, withGraphHexAlpha } from '../graph-force-canvas-theme'
import type { GraphForceSimLink, GraphForceSimNode } from '../graph-force-canvas.types'

function candidate(
  id: string,
  name: string,
  screenX: number,
  screenY: number,
  overrides?: Partial<GraphLabelCandidateInput>
): GraphLabelCandidateInput {
  return {
    id,
    name,
    screenX,
    screenY,
    screenRadius: 6,
    degree: 4,
    mentionCount: 3,
    pending: false,
    dim: false,
    isSelected: false,
    isMultiSelected: false,
    isHovered: false,
    isHighlighted: false,
    inActiveNeighborhood: false,
    isHub: true,
    ...overrides
  }
}

describe('formatGraphCanvasLabel', () => {
  it('truncates ugly machine-generated names compactly at rest and reveals full name on hover/selection', () => {
    expect(formatGraphCanvasLabel('pasted_17945074281920.png')).toBe('pasted_179…')
    expect(formatGraphCanvasLabel('pasted_17945074281920.png', { expanded: true })).toBe(
      'pasted_17945074281920.png'
    )
  })

  it('truncates overly long human labels with ellipsis at rest while keeping normal labels intact', () => {
    expect(formatGraphCanvasLabel('街头艺人')).toBe('街头艺人')
    expect(formatGraphCanvasLabel('分享家乡小吃的做法')).toBe('分享家乡小吃的做法')
    const truncated = formatGraphCanvasLabel('周末在城市独立书店整理技术笔记与读书心得')
    expect(truncated.endsWith('…')).toBe(true)
    expect(Array.from(truncated).length).toBeLessThanOrEqual(13)
    expect(
      formatGraphCanvasLabel('周末在城市独立书店整理技术笔记与读书心得', { expanded: true })
    ).toBe('周末在城市独立书店整理技术笔记与读书心得')
  })
})

describe('planGraphCanvasLabels priority & screen-space AABB collision culling', () => {
  it('places labels below nodes, guarantees pinned labels, and culls overlapping lower-priority labels', () => {
    const candidates: GraphLabelCandidateInput[] = [
      candidate('low-hub', '低优节点标签', 200, 200, { degree: 3, screenRadius: 5 }),
      candidate('high-hub', '高优核心节点', 202, 200, { degree: 14, screenRadius: 10 }),
      candidate('selected', '当前选中的完整长标题展示测试', 420, 200, {
        degree: 1,
        isHub: false,
        isSelected: true
      }),
      candidate('hovered', 'pasted_179450742888', 420, 204, {
        degree: 1,
        isHub: false,
        isHovered: true
      }),
      candidate('matched', '搜索命中节点', 420, 208, {
        degree: 1,
        isHub: false,
        isHighlighted: true
      })
    ]

    const planned = planGraphCanvasLabels({
      candidates,
      viewportWidth: 900,
      viewportHeight: 600,
      zoomK: 1,
      totalNodeCount: 120,
      showIsolatedLabels: true,
      textAlpha: 1
    })

    const ids = planned.map((p) => p.id)
    // Selected, hovered, and search-matched are always drawn
    expect(ids).toContain('selected')
    expect(ids).toContain('hovered')
    expect(ids).toContain('matched')
    // High-degree hub beats colliding low-degree hub at the same coordinates
    expect(ids).toContain('high-hub')
    expect(ids).not.toContain('low-hub')

    // High-hub label sits cleanly below its circle
    const highHub = planned.find((p) => p.id === 'high-hub')!
    expect(highHub.topY).toBeGreaterThan(200 + 10)

    // Hovered node shows full un-truncated label with pill backdrop
    const hovered = planned.find((p) => p.id === 'hovered')!
    expect(hovered.text).toBe('pasted_179450742888')
    expect(hovered.showPill).toBe(true)
  })

  it('flips a 1-hop neighbor label above its circle when the slot below is blocked', () => {
    const planned = planGraphCanvasLabels({
      candidates: [
        candidate('focus', '中心焦点', 300, 226, { isHovered: true, screenRadius: 8 }),
        candidate('nb-above', '上方邻居', 300, 200, {
          degree: 1,
          isHub: false,
          inActiveNeighborhood: true,
          screenRadius: 5
        })
      ],
      viewportWidth: 800,
      viewportHeight: 600,
      zoomK: 1,
      totalNodeCount: 80,
      showIsolatedLabels: true,
      textAlpha: 1
    })

    const nb = planned.find((p) => p.id === 'nb-above')
    expect(nb).toBeDefined()
    expect(nb!.topY + nb!.height).toBeLessThanOrEqual(200 - 5)
  })

  it('reveals progressively more non-overlapping labels as zoom increases', () => {
    const denseGrid: GraphLabelCandidateInput[] = []
    for (let i = 0; i < 24; i++) {
      const col = i % 6
      const row = Math.floor(i / 6)
      denseGrid.push({
        id: `n-${i}`,
        name: `语义主题节点${i}`,
        // World coords tightly spaced by 34px
        screenX: 0,
        screenY: 0,
        screenRadius: 5,
        degree: i % 3 === 0 ? 5 : 2,
        mentionCount: 2,
        pending: false,
        dim: false,
        isSelected: false,
        isMultiSelected: false,
        isHovered: false,
        isHighlighted: false,
        inActiveNeighborhood: false,
        isHub: i % 3 === 0
      })
      void col
      void row
    }

    const runAtZoom = (k: number) => {
      const scaled = denseGrid.map((c, i) => ({
        ...c,
        screenX: 120 + (i % 6) * 36 * k,
        screenY: 100 + Math.floor(i / 6) * 28 * k,
        screenRadius: 5 * k
      }))
      const out = planGraphCanvasLabels({
        candidates: scaled,
        viewportWidth: 1200,
        viewportHeight: 900,
        zoomK: k,
        totalNodeCount: 160,
        showIsolatedLabels: true,
        textAlpha: 1
      })
      // Verify zero pairwise AABB overlap among placed non-pinned labels
      const boxes: GraphScreenBox[] = out.map((l) => ({
        minX: l.x - l.width / 2,
        maxX: l.x + l.width / 2,
        minY: l.topY,
        maxY: l.topY + l.height
      }))
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          expect(boxesOverlap(boxes[i]!, boxes[j]!)).toBe(false)
        }
      }
      return out.length
    }

    const countFar = runAtZoom(0.55)
    const countMid = runAtZoom(1.0)
    const countClose = runAtZoom(1.85)
    expect(countMid).toBeGreaterThanOrEqual(countFar)
    expect(countClose).toBeGreaterThan(countMid)
  })
})

describe('drawGraphForceFrame interactive hover focus & crisp styling', () => {
  it('dims unrelated background nodes (~0.22 alpha) while highlighting hovered node and 1-hop neighbors', () => {
    const alphas: number[] = []
    const strokeTexts: string[] = []
    const fillTexts: string[] = []
    let currentAlpha = 1

    const ctx = {
      clearRect: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      scale: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      quadraticCurveTo: vi.fn(),
      closePath: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(() => {
        alphas.push(currentAlpha)
      }),
      stroke: vi.fn(),
      setLineDash: vi.fn(),
      strokeText: vi.fn((t: string) => strokeTexts.push(t)),
      fillText: vi.fn((t: string) => fillTexts.push(t)),
      measureText: (t: string) => ({ width: t.length * 10 }),
      set globalAlpha(v: number) {
        currentAlpha = v
      },
      get globalAlpha() {
        return currentAlpha
      }
    } as unknown as CanvasRenderingContext2D

    const nHover: GraphForceSimNode = {
      id: 'h',
      name: '悬停中心',
      nodeType: 'person',
      x: 200,
      y: 200
    }
    const nNeighbor: GraphForceSimNode = {
      id: 'nb',
      name: '直接邻居',
      nodeType: 'place',
      x: 310,
      y: 200
    }
    const nUnrelated: GraphForceSimNode = {
      id: 'bg',
      name: '无关背景节点',
      nodeType: 'topic',
      x: 500,
      y: 350
    }
    const links: GraphForceSimLink[] = [
      { id: 'e1', source: nHover, target: nNeighbor, edgeType: 'relates_to' }
    ]
    const degreeById = new Map([
      ['h', 1],
      ['nb', 1],
      ['bg', 0]
    ])

    drawGraphForceFrame({
      ctx,
      palette: resolveGraphCanvasSurfacePalette(null),
      width: 800,
      height: 600,
      transform: { x: 0, y: 0, k: 1 },
      nodes: [nHover, nNeighbor, nUnrelated],
      links,
      appearance: { ...GRAPH_APPEARANCE_DEFAULTS },
      hoveredId: 'h',
      degreeById
    })

    // Unrelated node was drawn at subtle dim alpha (0.22), while active nodes drew at alpha 1
    expect(alphas).toContain(0.22)
    expect(alphas).toContain(1)
    // Hovered node + 1-hop neighbor labels drawn, unrelated dimmed node label suppressed
    expect(fillTexts).toContain('悬停中心')
    expect(fillTexts).toContain('直接邻居')
    expect(fillTexts).not.toContain('无关背景节点')
    expect(strokeTexts).toContain('直接邻居')
    expect(withGraphHexAlpha('#4c82f7', 0.22)).toBe('rgba(76, 130, 247, 0.22)')
  })

  it('leaves >= 5px breathing clearance outside node outer halo and optically centers CJK text inside pill', () => {
    const planned = planGraphCanvasLabels({
      candidates: [
        candidate('sel', '线上公开课', 300, 200, {
          screenRadius: 10,
          isSelected: true
        })
      ],
      viewportWidth: 800,
      viewportHeight: 600,
      zoomK: 1,
      totalNodeCount: 20,
      showIsolatedLabels: true,
      textAlpha: 1
    })
    const sel = planned.find((p) => p.id === 'sel')!
    expect(sel.showPill).toBe(true)
    const pillTopBorderY = sel.topY - PILL_PAD_Y
    const outerHaloBottomY = 200 + 10 + PILL_OUTER_HALO_PX
    // Clear breathing room of ~5-6px between outermost halo and pill top border
    expect(pillTopBorderY - outerHaloBottomY).toBeGreaterThanOrEqual(5)

    // Verify exact symmetric vertical centering inside pill when CJK glyph metrics are skewed at middle baseline
    let pillBoxMinY = Number.POSITIVE_INFINITY
    let pillBoxMaxY = Number.NEGATIVE_INFINITY
    let drawnTextY = 0
    let usedBaseline = ''
    const cjkAscentAtMiddle = 7.4
    const cjkDescentAtMiddle = 4.6

    const ctx = {
      clearRect: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      scale: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn((_x: number, y: number) => {
        pillBoxMinY = Math.min(pillBoxMinY, y)
        pillBoxMaxY = Math.max(pillBoxMaxY, y)
      }),
      lineTo: vi.fn((_x: number, y: number) => {
        pillBoxMinY = Math.min(pillBoxMinY, y)
        pillBoxMaxY = Math.max(pillBoxMaxY, y)
      }),
      quadraticCurveTo: vi.fn((_cx: number, cy: number, _x: number, y: number) => {
        pillBoxMinY = Math.min(pillBoxMinY, cy, y)
        pillBoxMaxY = Math.max(pillBoxMaxY, cy, y)
      }),
      closePath: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      setLineDash: vi.fn(),
      strokeText: vi.fn(),
      fillText: vi.fn((_t: string, _x: number, y: number) => {
        drawnTextY = y
      }),
      measureText: (t: string) => ({
        width: t.length * 12.5,
        actualBoundingBoxAscent: cjkAscentAtMiddle,
        actualBoundingBoxDescent: cjkDescentAtMiddle
      }),
      set textBaseline(v: string) {
        usedBaseline = v
      },
      get textBaseline() {
        return usedBaseline
      }
    } as unknown as CanvasRenderingContext2D

    drawGraphForceFrame({
      ctx,
      palette: resolveGraphCanvasSurfacePalette(null),
      width: 800,
      height: 600,
      transform: { x: 0, y: 0, k: 1 },
      nodes: [{ id: 'sel', name: '线上公开课', nodeType: 'event', x: 300, y: 200 }],
      links: [],
      appearance: { ...GRAPH_APPEARANCE_DEFAULTS },
      selectedId: 'sel',
      degreeById: new Map([['sel', 3]])
    })

    expect(usedBaseline).toBe('middle')
    const glyphTopY = drawnTextY - cjkAscentAtMiddle
    const glyphBottomY = drawnTextY + cjkDescentAtMiddle
    const topInnerPad = glyphTopY - pillBoxMinY
    const bottomInnerPad = pillBoxMaxY - glyphBottomY
    expect(Math.abs(topInnerPad - bottomInnerPad)).toBeLessThan(0.01)
    expect(resolveCanvasMiddleTextY(ctx, '测试', 100)).toBeCloseTo(
      100 + (cjkAscentAtMiddle - cjkDescentAtMiddle) / 2,
      5
    )
  })
})
