import { isGraphHubLabelVisible, type GraphAppearanceSettings } from '@baishou/shared'
import {
  planGraphCanvasLabels,
  type GraphLabelCandidateInput,
  type GraphLabelPlacementSlot,
  type PlannedGraphCanvasLabel
} from './graph-force-canvas-labels'
import type { GraphForceSimNode } from './graph-force-canvas.types'
import { graphCanvasNodeRadius, isGraphCanvasPending } from './graph-force-canvas.util'

const POSITION_RECOMPUTE_EPS_SQ = 0.35 * 0.35
const ZOOM_RECOMPUTE_REL_EPS = 0.002
const ALPHA_FADE_IN_MS = 100
const ALPHA_FADE_OUT_MS = 120
const DRAG_SUPPRESS_FADE_OUT_MS = 75
const DRAG_RESTORE_FADE_IN_MS = 160
const ALPHA_MIN_VISIBLE = 0.025

type CachedWinner = { label: PlannedGraphCanvasLabel; relTopY: number }
type LiveNodeSnap = {
  node: GraphForceSimNode
  sx: number
  sy: number
  degree: number
  meta: string
}

export interface ResolveGraphFrameLabelsOptions {
  nodes: readonly GraphForceSimNode[]
  degreeById: ReadonlyMap<string, number>
  appearance: GraphAppearanceSettings
  showIsolatedLabels?: boolean
  transform: { x: number; y: number; k: number }
  viewportWidth: number
  viewportHeight: number
  selectedId?: string | null
  selectedIds?: ReadonlySet<string>
  hoveredId?: string | null
  draggedId?: string | null
  isDragging?: boolean
  highlightIds?: ReadonlySet<string>
  focusIds?: ReadonlySet<string>
  hoverNeighborIds?: ReadonlySet<string>
  activeFocusing: boolean
  smoothing?: boolean
  nowMs?: number
  measureText?: (text: string, fontSize: number, fontWeight: number) => number
}

export interface GraphLabelLayoutController {
  resolveFrameLabels: (opts: ResolveGraphFrameLabelsOptions) => {
    labels: PlannedGraphCanvasLabel[]
    animating: boolean
  }
  reset: () => void
}

function serializeIdSet(ids?: ReadonlySet<string>): string {
  if (!ids || ids.size === 0) return ''
  return ids.size === 1 ? (ids.values().next().value ?? '') : Array.from(ids).sort().join('\u0001')
}

export function createGraphLabelLayoutController(): GraphLabelLayoutController {
  let cachedInteractionKey = ''
  let cachedZoomK = 0
  let cachedNodeSnapById = new Map<string, { sx: number; sy: number; meta: string }>()
  let cachedWinnersById = new Map<string, CachedWinner>()
  let cachedWinnerOrder: string[] = []
  let cachedSlotById = new Map<string, GraphLabelPlacementSlot>()
  const alphaStateById = new Map<string, { alpha: number; winner: CachedWinner }>()
  let initialized = false
  let lastStepMs = 0
  let dragVisibility = 1

  const reset = (): void => {
    cachedInteractionKey = ''
    cachedZoomK = 0
    cachedNodeSnapById.clear()
    cachedWinnersById.clear()
    cachedWinnerOrder = []
    cachedSlotById.clear()
    alphaStateById.clear()
    initialized = false
    lastStepMs = 0
    dragVisibility = 1
  }

  const resolveFrameLabels: GraphLabelLayoutController['resolveFrameLabels'] = (opts) => {
    const { nodes, degreeById, appearance, transform, viewportWidth: vw, viewportHeight: vh } = opts
    const { x: tx, y: ty, k } = transform
    if (appearance.textOpacity <= 0.01 || nodes.length === 0 || k <= 0) {
      reset()
      return { labels: [], animating: false }
    }

    const liveById = new Map<string, LiveNodeSnap>()
    for (const n of nodes) {
      if (n.x == null || n.y == null) continue
      const degree = degreeById.get(n.id) ?? 0
      const meta = `${n.name}\u0001${n.mentionCount ?? 0}\u0001${n.reviewStatus ?? ''}\u0001${degree}`
      liveById.set(n.id, { node: n, sx: n.x * k, sy: n.y * k, degree, meta })
    }
    if (liveById.size === 0) return { labels: [], animating: false }

    const showIsolated = opts.showIsolatedLabels ?? appearance.showIsolatedNodes
    const nbKey = opts.activeFocusing ? serializeIdSet(opts.hoverNeighborIds ?? opts.focusIds) : ''
    const interactionKey = `${opts.selectedId ?? ''}|${opts.hoveredId ?? ''}|${opts.draggedId ?? ''}|${serializeIdSet(opts.selectedIds)}|${serializeIdSet(opts.highlightIds)}|${nbKey}|${appearance.nodeSize.toFixed(3)}|${appearance.hubLabelMinDegree}|${appearance.hubLabelMinMentions}|${showIsolated ? 1 : 0}`

    let canReuse =
      initialized &&
      interactionKey === cachedInteractionKey &&
      cachedZoomK > 0 &&
      Math.abs(k - cachedZoomK) <= cachedZoomK * ZOOM_RECOMPUTE_REL_EPS &&
      liveById.size === cachedNodeSnapById.size

    if (canReuse) {
      for (const [id, live] of liveById) {
        const snap = cachedNodeSnapById.get(id)
        const dx = snap ? live.sx - snap.sx : 1
        const dy = snap ? live.sy - snap.sy : 1
        // Freeze position-drift collision replanning during active drag so background labels never churn/flicker.
        const posDrifted = !opts.isDragging && dx * dx + dy * dy > POSITION_RECOMPUTE_EPS_SQ
        if (!snap || snap.meta !== live.meta || posDrifted) {
          canReuse = false
          break
        }
      }
    }

    if (!canReuse) {
      const nextSnaps = new Map<string, { sx: number; sy: number; meta: string }>()
      const candidates: GraphLabelCandidateInput[] = []
      for (const [id, { node: n, sx, sy, degree, meta }] of liveById) {
        const r = graphCanvasNodeRadius(n.mentionCount, appearance.nodeSize, degree)
        const isSelected = id === (opts.selectedId ?? null)
        const isMultiSelected = opts.selectedIds?.has(id) === true
        const isHovered = id === (opts.hoveredId ?? null)
        const isDragged = id === (opts.draggedId ?? null)
        const isHighlighted = opts.highlightIds?.has(id) === true
        const inNb = opts.hoverNeighborIds
          ? opts.hoverNeighborIds.has(id)
          : opts.activeFocusing && opts.focusIds?.has(id) === true
        const pinned = isSelected || isMultiSelected || isHovered || isDragged || isHighlighted
        const mentionCount = n.mentionCount ?? 0
        nextSnaps.set(id, { sx, sy, meta })
        candidates.push({
          id,
          name: n.name,
          screenX: sx,
          screenY: sy,
          screenRadius: r * k,
          degree,
          mentionCount,
          pending: isGraphCanvasPending(n.reviewStatus),
          dim: opts.activeFocusing && !(inNb || pinned),
          isSelected,
          isMultiSelected,
          isHovered,
          isHighlighted,
          isDragged,
          inActiveNeighborhood: inNb && !isSelected && !isHovered && !isDragged,
          isHub: isGraphHubLabelVisible({
            degree,
            mentionCount,
            hubLabelMinDegree: appearance.hubLabelMinDegree,
            hubLabelMinMentions: appearance.hubLabelMinMentions,
            showIsolatedLabels: showIsolated
          })
        })
      }

      const planned = planGraphCanvasLabels({
        candidates,
        zoomK: k,
        totalNodeCount: nodes.length,
        showIsolatedLabels: showIsolated,
        textAlpha: appearance.textOpacity,
        previousPlacements: cachedSlotById.size > 0 ? cachedSlotById : undefined,
        measureText: opts.measureText
      })

      const nextWinners = new Map<string, CachedWinner>()
      const nextSlots = new Map<string, GraphLabelPlacementSlot>()
      const nextOrder: string[] = []
      for (const lbl of planned) {
        const live = liveById.get(lbl.id)
        if (!live) continue
        nextWinners.set(lbl.id, { label: lbl, relTopY: lbl.topY - live.sy })
        nextSlots.set(lbl.id, lbl.slot ?? 'below')
        nextOrder.push(lbl.id)
      }
      cachedNodeSnapById = nextSnaps
      cachedWinnersById = nextWinners
      cachedSlotById = nextSlots
      cachedWinnerOrder = nextOrder
      cachedInteractionKey = interactionKey
      cachedZoomK = k
    }

    const nowMs = opts.nowMs ?? (typeof performance !== 'undefined' ? performance.now() : 0)
    const targetDragVis = opts.isDragging ? 0 : 1
    let animating = false
    if (!initialized || opts.smoothing === false) {
      alphaStateById.clear()
      for (const id of cachedWinnerOrder) {
        const winner = cachedWinnersById.get(id)
        if (winner) alphaStateById.set(id, { alpha: 1, winner })
      }
      dragVisibility = targetDragVis
      initialized = true
      lastStepMs = nowMs
    } else {
      const dtMs = Math.min(50, Math.max(4, nowMs - lastStepMs || 16))
      lastStepMs = nowMs
      if (dragVisibility !== targetDragVis) {
        if (opts.isDragging) {
          const step = dtMs / DRAG_SUPPRESS_FADE_OUT_MS
          dragVisibility = dragVisibility - step <= ALPHA_MIN_VISIBLE ? 0 : dragVisibility - step
        } else {
          const step = dtMs / DRAG_RESTORE_FADE_IN_MS
          dragVisibility = dragVisibility + step >= 0.995 ? 1 : dragVisibility + step
        }
        if (dragVisibility !== targetDragVis) animating = true
      }
      const inStep = dtMs / ALPHA_FADE_IN_MS
      const outStep = dtMs / ALPHA_FADE_OUT_MS
      for (const id of cachedWinnerOrder) {
        const winner = cachedWinnersById.get(id)!
        const prev = alphaStateById.get(id)?.alpha ?? 0
        const next = winner.label.pinned || prev + inStep >= 0.995 ? 1 : prev + inStep
        if (next < 1) animating = true
        alphaStateById.set(id, { alpha: next, winner })
      }
      for (const [id, entry] of Array.from(alphaStateById.entries())) {
        if (cachedWinnersById.has(id)) continue
        const next = liveById.has(id) ? entry.alpha - outStep : 0
        if (next <= ALPHA_MIN_VISIBLE) alphaStateById.delete(id)
        else {
          entry.alpha = next
          animating = true
        }
      }
    }

    const emitIds = [...cachedWinnerOrder]
    for (const id of alphaStateById.keys()) {
      if (!cachedWinnersById.has(id)) emitIds.push(id)
    }

    const labels: PlannedGraphCanvasLabel[] = []
    for (const id of emitIds) {
      const entry = alphaStateById.get(id)
      const live = liveById.get(id)
      if (!entry || !live) continue
      const { label, relTopY } = entry.winner
      const effectiveAlpha = label.pinned ? entry.alpha : entry.alpha * dragVisibility
      if (effectiveAlpha <= ALPHA_MIN_VISIBLE) continue
      const x = live.sx + tx
      const topY = live.sy + relTopY + ty
      const pad = label.showPill ? 9 : 2
      const outX = x + label.width / 2 + pad < 0 || x - label.width / 2 - pad > vw
      if (outX || topY - pad > vh || topY + label.height + pad < 0) continue
      labels.push({ ...label, x, topY, alpha: effectiveAlpha })
    }
    return { labels, animating }
  }

  return { resolveFrameLabels, reset }
}
