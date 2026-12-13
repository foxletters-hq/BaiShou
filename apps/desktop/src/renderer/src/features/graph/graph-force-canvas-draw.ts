import { type GraphAppearanceSettings } from '@baishou/shared'
import {
  createGraphLabelLayoutController,
  type GraphLabelLayoutController
} from './graph-label-layout'
import {
  resolveDesktopGraphNodeColor,
  resolveGraphCanvasSurfacePalette,
  withGraphHexAlpha,
  type GraphCanvasSurfacePalette
} from './graph-force-canvas-theme'
import type { GraphForceSimLink, GraphForceSimNode } from './graph-force-canvas.types'
import {
  collectGraphHoverNeighborhood,
  graphCanvasNodeRadius,
  graphCanvasShouldDrawLinks,
  graphCanvasVisibleWorldRect,
  graphCanvasWorldRectContains,
  graphCanvasWorldSegmentMayShow,
  isGraphCanvasPending
} from './graph-force-canvas.util'

import { CANVAS_LABEL_FONT_STACK, drawPlannedGraphLabels } from './graph-force-canvas-label-render'

export function drawGraphArrowHead(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  size: number
): void {
  const angle = Math.atan2(y2 - y1, x2 - x1)
  const t = 0.82
  const ax = x1 + (x2 - x1) * t
  const ay = y1 + (y2 - y1) * t
  ctx.beginPath()
  ctx.moveTo(ax, ay)
  ctx.lineTo(ax - size * Math.cos(angle - 0.4), ay - size * Math.sin(angle - 0.4))
  ctx.lineTo(ax - size * Math.cos(angle + 0.4), ay - size * Math.sin(angle + 0.4))
  ctx.closePath()
  ctx.fill()
}

export function drawGraphForceFrame(opts: {
  ctx: CanvasRenderingContext2D
  canvas?: HTMLCanvasElement | null
  palette?: GraphCanvasSurfacePalette
  width: number
  height: number
  transform: { x: number; y: number; k: number }
  nodes: GraphForceSimNode[]
  links: GraphForceSimLink[]
  appearance: GraphAppearanceSettings
  hoveredId?: string | null
  draggedId?: string | null
  isDragging?: boolean
  highlightIds?: Set<string>
  highlightEdgeIds?: Set<string>
  focusIds?: Set<string>
  selectedId?: string | null
  selectedIds?: Set<string>
  degreeById: Map<string, number>
  labelLayout?: GraphLabelLayoutController
}): { labelAlphaAnimating: boolean } {
  const { ctx, width: w, height: h, transform, nodes, links, appearance, degreeById } = opts
  ctx.clearRect(0, 0, w, h)
  const { x: tx, y: ty, k } = transform
  if (k <= 0) return { labelAlphaAnimating: false }

  const palette = opts.palette ?? resolveGraphCanvasSurfacePalette(opts.canvas ?? ctx.canvas)
  const highlights = opts.highlightIds
  const selected = opts.selectedId ?? null
  const hovered = opts.hoveredId ?? null
  const dragged = opts.draggedId ?? null
  const focus = opts.focusIds
  const nodeScale = appearance.nodeSize
  const lineScale = appearance.lineThickness
  const textAlpha = appearance.textOpacity

  const hoverInfo = collectGraphHoverNeighborhood(hovered, links)
  const selectionFocusing = Boolean(selected && focus && focus.size > 0)
  const activeFocusing = Boolean(hoverInfo || selectionFocusing)

  const view = graphCanvasVisibleWorldRect(w, h, transform)
  const drawLinks = graphCanvasShouldDrawLinks({
    linkCount: links.length,
    nodeCount: nodes.length,
    zoomK: k
  })
  const drawArrows = appearance.showArrows && drawLinks

  ctx.save()
  ctx.translate(tx, ty)
  ctx.scale(k, k)

  // Pass 1: Delicate low-noise edges at rest, smoothly brightening along active paths
  if (drawLinks || opts.highlightEdgeIds?.size || hoverInfo?.incidentEdgeIds.size) {
    const restLinks: Array<[number, number, number, number]> = []
    const pendingLinks: Array<[number, number, number, number]> = []
    const activeSolidLinks: Array<[number, number, number, number]> = []
    const activePendingLinks: Array<[number, number, number, number]> = []
    const explicitLinks: Array<[number, number, number, number]> = []

    for (const link of links) {
      const s = link.source as GraphForceSimNode
      const t = link.target as GraphForceSimNode
      if (s.x == null || t.x == null || s.y == null || t.y == null) continue
      if (!graphCanvasWorldSegmentMayShow(s.x, s.y, t.x, t.y, view)) continue

      const edgeHighlighted = opts.highlightEdgeIds?.has(link.id) === true
      if (edgeHighlighted) {
        explicitLinks.push([s.x, s.y, t.x, t.y])
        continue
      }

      const isActivePath = hoverInfo
        ? hoverInfo.incidentEdgeIds.has(link.id)
        : selectionFocusing
          ? s.id === selected ||
            t.id === selected ||
            (focus?.has(s.id) === true && focus?.has(t.id) === true)
          : false

      if (!drawLinks && !isActivePath) continue

      const pending = isGraphCanvasPending(link.reviewStatus)
      const seg: [number, number, number, number] = [s.x, s.y, t.x, t.y]

      if (isActivePath) {
        if (pending) activePendingLinks.push(seg)
        else activeSolidLinks.push(seg)
      } else if (pending) {
        pendingLinks.push(seg)
      } else {
        restLinks.push(seg)
      }
    }

    if (restLinks.length > 0) {
      ctx.beginPath()
      ctx.strokeStyle = activeFocusing ? palette.edgeDim : palette.edgeRest
      ctx.lineWidth = ((activeFocusing ? 0.8 : 0.95) * lineScale) / k
      for (const [x1, y1, x2, y2] of restLinks) {
        ctx.moveTo(x1, y1)
        ctx.lineTo(x2, y2)
      }
      ctx.stroke()
    }

    if (pendingLinks.length > 0) {
      ctx.setLineDash([3.5 / k, 3.5 / k])
      ctx.beginPath()
      ctx.strokeStyle = activeFocusing ? palette.edgePendingDim : palette.edgePending
      ctx.lineWidth = (0.85 * lineScale) / k
      for (const [x1, y1, x2, y2] of pendingLinks) {
        ctx.moveTo(x1, y1)
        ctx.lineTo(x2, y2)
      }
      ctx.stroke()
      ctx.setLineDash([])
    }

    if (activePendingLinks.length > 0) {
      ctx.setLineDash([4 / k, 3.5 / k])
      ctx.beginPath()
      ctx.strokeStyle = palette.edgeActive
      ctx.lineWidth = (1.45 * lineScale) / k
      for (const [x1, y1, x2, y2] of activePendingLinks) {
        ctx.moveTo(x1, y1)
        ctx.lineTo(x2, y2)
      }
      ctx.stroke()
      ctx.setLineDash([])
    }

    if (activeSolidLinks.length > 0) {
      ctx.beginPath()
      ctx.strokeStyle = palette.edgeActive
      ctx.lineWidth = (1.55 * lineScale) / k
      for (const [x1, y1, x2, y2] of activeSolidLinks) {
        ctx.moveTo(x1, y1)
        ctx.lineTo(x2, y2)
      }
      ctx.stroke()
    }

    if (explicitLinks.length > 0) {
      ctx.beginPath()
      ctx.strokeStyle = palette.edgeHighlight
      ctx.lineWidth = (2.4 * lineScale) / k
      for (const [x1, y1, x2, y2] of explicitLinks) {
        ctx.moveTo(x1, y1)
        ctx.lineTo(x2, y2)
      }
      ctx.stroke()
    }

    if (drawArrows) {
      const arrowTargets = activeFocusing ? activeSolidLinks : restLinks
      ctx.fillStyle = activeFocusing ? palette.edgeActive : palette.edgeRest
      const arrowSize = (5.2 * lineScale) / k
      for (const [x1, y1, x2, y2] of arrowTargets) {
        drawGraphArrowHead(ctx, x1, y1, x2, y2, arrowSize)
      }
    }
  }

  ctx.setLineDash([])

  // Pass 2: Stratified nodes (dimmed -> regular -> foreground active/hovered/selected)
  type PreparedNode = {
    node: GraphForceSimNode
    x: number
    y: number
    r: number
    degree: number
    color: string
    pending: boolean
    dim: boolean
    isSelected: boolean
    isMultiSelected: boolean
    isHovered: boolean
    isDragged: boolean
    isHighlighted: boolean
    inActiveNeighborhood: boolean
    zOrder: number
  }

  const prepared: PreparedNode[] = []
  for (const n of nodes) {
    if (n.x == null || n.y == null) continue
    if (!graphCanvasWorldRectContains(n.x, n.y, view)) continue

    const degree = degreeById.get(n.id) ?? 0
    const r = graphCanvasNodeRadius(n.mentionCount, nodeScale, degree)
    const isSelected = n.id === selected
    const isMultiSelected = opts.selectedIds?.has(n.id) === true
    const isHovered = n.id === hovered
    const isDragged = n.id === dragged
    const isHighlighted = highlights?.has(n.id) === true
    const pending = isGraphCanvasPending(n.reviewStatus)

    const inNeighborhood = hoverInfo
      ? hoverInfo.neighborIds.has(n.id)
      : selectionFocusing
        ? focus?.has(n.id) === true
        : false

    const inFocus =
      !activeFocusing ||
      inNeighborhood ||
      isSelected ||
      isMultiSelected ||
      isHovered ||
      isDragged ||
      isHighlighted
    const dim = activeFocusing && !inFocus

    const zOrder =
      isSelected || isDragged
        ? 5
        : isHovered
          ? 4
          : isMultiSelected || isHighlighted
            ? 3
            : inNeighborhood
              ? 2
              : dim
                ? 0
                : 1

    prepared.push({
      node: n,
      x: n.x,
      y: n.y,
      r,
      degree,
      color: resolveDesktopGraphNodeColor(n.nodeType, palette.scheme),
      pending,
      dim,
      isSelected,
      isMultiSelected,
      isHovered,
      isDragged,
      isHighlighted,
      inActiveNeighborhood: inNeighborhood && !isSelected && !isHovered && !isDragged,
      zOrder
    })
  }

  prepared.sort((a, b) => a.zOrder - b.zOrder || a.degree - b.degree)

  for (const item of prepared) {
    const {
      node: n,
      x,
      y,
      r,
      degree,
      color,
      pending,
      dim,
      isSelected,
      isMultiSelected,
      isHovered,
      isDragged,
      isHighlighted
    } = item
    void n
    const emphasized = isSelected || isMultiSelected || isHovered || isDragged || isHighlighted

    ctx.globalAlpha = dim ? (pending ? 0.15 : 0.22) : pending && !emphasized ? 0.56 : 1

    // Soft outer halo for hubs, hovered, selected, or active neighborhood nodes
    const showHalo =
      !dim &&
      (emphasized ||
        item.inActiveNeighborhood ||
        (degree >= Math.max(4, appearance.hubLabelMinDegree) && !pending))
    if (showHalo) {
      const haloPad =
        (isSelected || isHovered || isDragged ? 4.8 : item.inActiveNeighborhood ? 3.2 : 2.6) / k
      const haloAlpha =
        isSelected || isHovered || isDragged ? 0.22 : item.inActiveNeighborhood ? 0.15 : 0.11
      ctx.fillStyle = withGraphHexAlpha(color, haloAlpha)
      ctx.beginPath()
      ctx.arc(x, y, r + haloPad, 0, Math.PI * 2)
      ctx.fill()
    }

    // Main node circle + crisp 1.5px surface-colored separation ring
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fill()

    ctx.strokeStyle = palette.nodeRing
    ctx.lineWidth = 1.5 / k
    ctx.stroke()

    // Accent ring for selected / hovered / pending states
    if (isMultiSelected) {
      ctx.beginPath()
      ctx.arc(x, y, r + 1.4 / k, 0, Math.PI * 2)
      ctx.strokeStyle = palette.multiSelectRing
      ctx.lineWidth = (2.1 * lineScale) / k
      ctx.stroke()
    } else if (isSelected || isHighlighted) {
      ctx.setLineDash(pending ? [3 / k, 2.5 / k] : [])
      ctx.beginPath()
      ctx.arc(x, y, r + 1.4 / k, 0, Math.PI * 2)
      ctx.strokeStyle = palette.selectedRing
      ctx.lineWidth = (2 * lineScale) / k
      ctx.stroke()
      ctx.setLineDash([])
    } else if (isHovered || isDragged) {
      ctx.beginPath()
      ctx.arc(x, y, r + 1.2 / k, 0, Math.PI * 2)
      ctx.strokeStyle = palette.hoverRing
      ctx.lineWidth = (1.75 * lineScale) / k
      ctx.stroke()
    } else if (pending && !dim) {
      ctx.setLineDash([2.8 / k, 2.8 / k])
      ctx.beginPath()
      ctx.arc(x, y, r + 0.9 / k, 0, Math.PI * 2)
      ctx.strokeStyle = palette.pendingStroke
      ctx.lineWidth = (1.2 * lineScale) / k
      ctx.stroke()
      ctx.setLineDash([])
    }
  }

  ctx.globalAlpha = 1
  ctx.restore()

  // Pass 3: Translation-invariant scaled-world label collision + late viewport culling
  const layoutController = opts.labelLayout ?? createGraphLabelLayoutController()
  const { labels: plannedLabels, animating: labelAlphaAnimating } =
    layoutController.resolveFrameLabels({
      nodes,
      degreeById,
      appearance: {
        ...appearance,
        showIsolatedNodes: appearance.showIsolatedNodes
      },
      showIsolatedLabels: appearance.showIsolatedNodes,
      transform,
      viewportWidth: w,
      viewportHeight: h,
      selectedId: selected,
      selectedIds: opts.selectedIds,
      hoveredId: hovered,
      draggedId: dragged,
      isDragging: opts.isDragging,
      highlightIds: highlights,
      focusIds: focus,
      hoverNeighborIds: hoverInfo?.neighborIds,
      activeFocusing,
      smoothing: Boolean(opts.labelLayout),
      measureText:
        typeof ctx.measureText === 'function'
          ? (text, fontSize, fontWeight) => {
              ctx.font = `${fontWeight} ${fontSize}px ${CANVAS_LABEL_FONT_STACK}`
              return ctx.measureText(text).width
            }
          : undefined
    })

  drawPlannedGraphLabels(ctx, plannedLabels, palette, textAlpha)
  return { labelAlphaAnimating }
}
