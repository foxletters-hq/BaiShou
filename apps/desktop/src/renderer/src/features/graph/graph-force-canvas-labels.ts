import {
  PILL_LABEL_OFFSET_GAP,
  PILL_PAD_X,
  PILL_PAD_Y,
  PLAIN_LABEL_OFFSET_GAP
} from './graph-force-canvas-label-render'

export interface GraphScreenBox {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

export type GraphLabelPriorityTier =
  | 0 // selected / multi-selected (pinned)
  | 1 // hovered (pinned)
  | 2 // search-matched / explicitly highlighted (pinned)
  | 3 // 1-hop / focus neighbors of hovered or selected node
  | 4 // qualified connected hubs
  | 5 // zoomed-in detail / isolated nodes

export interface GraphLabelCandidateInput {
  id: string
  name: string
  screenX: number
  screenY: number
  screenRadius: number
  degree: number
  mentionCount: number
  pending: boolean
  dim: boolean
  isSelected: boolean
  isMultiSelected: boolean
  isHovered: boolean
  isHighlighted: boolean
  isDragged?: boolean
  inActiveNeighborhood: boolean
  isHub: boolean
}

export type GraphLabelPlacementSlot = 'below' | 'above'

export interface PlannedGraphCanvasLabel {
  id: string
  text: string
  x: number
  topY: number
  width: number
  height: number
  fontSize: number
  fontWeight: 500 | 600
  tier: GraphLabelPriorityTier
  pinned: boolean
  showPill: boolean
  pending: boolean
  slot?: GraphLabelPlacementSlot
  alpha?: number
}

const MACHINE_LIKE_LABEL_RE =
  /^(?:pasted|img|image|clip|screenshot|wechatimg|mmexport|dsc|vid|audio|file|doc)[_-]?\d{5,}/i
const DENSE_ASCII_TOKEN_RE = /^[a-z0-9_./:-]{16,}$/i

const labelWidthCache = new Map<string, number>()
const LABEL_WIDTH_CACHE_MAX = 2000

export function boxesOverlap(a: GraphScreenBox, b: GraphScreenBox): boolean {
  return a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY
}

function isWideCodePoint(code: number): boolean {
  return (
    (code >= 0x2e80 && code <= 0x9fff) ||
    (code >= 0xac00 && code <= 0xd7af) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe4f) ||
    (code >= 0xff00 && code <= 0xffef) ||
    code >= 0x1f300
  )
}

/**
 * Truncates long or machine-generated node names cleanly at rest (`~12–14` chars with `…`),
 * while showing the full readable name when hovered or selected (`expanded: true`).
 */
export function formatGraphCanvasLabel(
  rawName: string,
  opts?: { expanded?: boolean; maxChars?: number }
): string {
  const cleaned = rawName.trim().replace(/\s+/g, ' ')
  if (!cleaned) return ''
  const chars = Array.from(cleaned)

  if (opts?.expanded) {
    const expandedCap = 56
    return chars.length > expandedCap ? `${chars.slice(0, expandedCap - 1).join('')}…` : cleaned
  }

  if (
    MACHINE_LIKE_LABEL_RE.test(cleaned) ||
    (DENSE_ASCII_TOKEN_RE.test(cleaned) && /\d/.test(cleaned))
  ) {
    return chars.length > 10 ? `${chars.slice(0, 10).join('')}…` : cleaned
  }

  const hardCharCap = opts?.maxChars ?? 13
  const maxVisualUnits = (opts?.maxChars ?? 12) - 0.2
  let units = 0
  let cutIndex = chars.length
  for (let i = 0; i < chars.length; i++) {
    const cp = chars[i]!.codePointAt(0) ?? 0
    units += isWideCodePoint(cp) ? 1 : 0.62
    if (i + 1 > hardCharCap || units > maxVisualUnits) {
      cutIndex = i
      break
    }
  }
  if (cutIndex >= chars.length) return cleaned
  const keep = Math.max(1, cutIndex)
  return `${chars.slice(0, keep).join('').trimEnd()}…`
}

export function estimateGraphLabelWidth(text: string, fontSize: number): number {
  let units = 0
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0
    units += isWideCodePoint(cp) ? 1.02 : 0.58
  }
  return Math.ceil(units * fontSize)
}

export function measureGraphLabelWidth(
  text: string,
  fontSize: number,
  fontWeight: number,
  measureText?: (text: string, fontSize: number, fontWeight: number) => number
): number {
  const key = `${fontWeight}:${fontSize.toFixed(1)}:${text}`
  const cached = labelWidthCache.get(key)
  if (cached != null) return cached

  let width = 0
  if (measureText) {
    const measured = measureText(text, fontSize, fontWeight)
    if (Number.isFinite(measured) && measured > 0) {
      width = Math.ceil(measured)
    }
  }
  if (width <= 0) {
    width = estimateGraphLabelWidth(text, fontSize)
  }
  if (labelWidthCache.size >= LABEL_WIDTH_CACHE_MAX) {
    labelWidthCache.clear()
  }
  labelWidthCache.set(key, width)
  return width
}

function resolveCandidateTier(
  c: GraphLabelCandidateInput,
  zoomK: number,
  totalNodeCount: number,
  showIsolatedLabels: boolean
): GraphLabelPriorityTier | null {
  if (c.isDragged || c.isSelected || c.isMultiSelected) return 0
  if (c.isHovered) return 1
  if (c.isHighlighted) return 2
  if (c.dim) return null
  if (c.inActiveNeighborhood) return 3

  const isolated = c.degree <= 0
  if (!isolated && c.isHub) {
    if (zoomK < 0.38 && c.degree < 6) return null
    if (zoomK < 0.55 && c.degree < 4 && c.mentionCount < 6) return null
    return 4
  }

  if (isolated) {
    if (!showIsolatedLabels) return null
    if (totalNodeCount <= 32 ? zoomK >= 0.75 : zoomK >= 1.15) return 5
    return null
  }

  // Progressive detail reveal for non-hub connected nodes as the user zooms in
  if (c.degree >= 2 && zoomK >= 1.32) return 5
  if (c.degree >= 1 && zoomK >= 1.68) return 5
  return null
}

function insetBox(box: GraphScreenBox, dx: number, dy: number): GraphScreenBox {
  if (dx === 0 && dy === 0) return box
  const maxDx = Math.max(0, (box.maxX - box.minX) * 0.45)
  const maxDy = Math.max(0, (box.maxY - box.minY) * 0.45)
  const sx = Math.min(dx, maxDx)
  const sy = Math.min(dy, maxDy)
  return {
    minX: box.minX + sx,
    maxX: box.maxX - sx,
    minY: box.minY + sy,
    maxY: box.maxY - sy
  }
}

export function planGraphCanvasLabels(opts: {
  candidates: GraphLabelCandidateInput[]
  viewportWidth?: number
  viewportHeight?: number
  zoomK: number
  totalNodeCount: number
  showIsolatedLabels: boolean
  textAlpha: number
  previousPlacements?: ReadonlyMap<string, GraphLabelPlacementSlot>
  hysteresisPx?: number
  measureText?: (text: string, fontSize: number, fontWeight: number) => number
}): PlannedGraphCanvasLabel[] {
  if (opts.textAlpha <= 0.01 || opts.candidates.length === 0) return []

  type RankedCandidate = {
    input: GraphLabelCandidateInput
    tier: GraphLabelPriorityTier
  }

  const ranked: RankedCandidate[] = []
  const nodeDiscs: Array<{ id: string; x: number; y: number; r: number }> = []

  for (const c of opts.candidates) {
    if (!c.dim) {
      nodeDiscs.push({
        id: c.id,
        x: c.screenX,
        y: c.screenY,
        r: Math.max(4, Math.min(18, c.screenRadius + 2))
      })
    }
    const tier = resolveCandidateTier(c, opts.zoomK, opts.totalNodeCount, opts.showIsolatedLabels)
    if (tier != null) {
      ranked.push({ input: c, tier })
    }
  }

  ranked.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier
    if (b.input.degree !== a.input.degree) return b.input.degree - a.input.degree
    const bm = b.input.mentionCount ?? 0
    const am = a.input.mentionCount ?? 0
    if (bm !== am) return bm - am
    return a.input.id < b.input.id ? -1 : a.input.id > b.input.id ? 1 : 0
  })

  const placedBoxes: GraphScreenBox[] = []
  const results: PlannedGraphCanvasLabel[] = []

  // Breathing padding scales gently: airier when zoomed out, tighter when zoomed in
  const padX = opts.zoomK < 0.85 ? 9 : opts.zoomK < 1.4 ? 6 : 4
  const padY = opts.zoomK < 0.85 ? 5 : 3
  const baseHysteresis = opts.previousPlacements ? (opts.hysteresisPx ?? 2.6) : 0
  const slackX = Math.min(baseHysteresis, padX * 0.6)
  const slackY = Math.min(baseHysteresis * 0.75, padY * 0.65)
  const discSlack = opts.previousPlacements ? Math.min(1.6, baseHysteresis * 0.6) : 0

  const hitsOtherNodeDisc = (nodeId: string, coreBox: GraphScreenBox, slack: number): boolean => {
    const probe = slack > 0 ? insetBox(coreBox, slack, slack) : coreBox
    for (const disc of nodeDiscs) {
      if (disc.id === nodeId) continue
      const discBox: GraphScreenBox = {
        minX: disc.x - disc.r,
        maxX: disc.x + disc.r,
        minY: disc.y - disc.r,
        maxY: disc.y + disc.r
      }
      if (boxesOverlap(probe, discBox)) return true
    }
    return false
  }

  const hitsPlacedLabel = (paddedBox: GraphScreenBox): boolean => {
    for (const placed of placedBoxes) {
      if (boxesOverlap(paddedBox, placed)) return true
    }
    return false
  }

  for (const { input: c, tier } of ranked) {
    const pinned = tier <= 2
    const expanded = Boolean(c.isDragged || c.isSelected || c.isHovered)
    const text = formatGraphCanvasLabel(c.name, { expanded })
    if (!text) continue

    const fontSize = expanded ? 12.5 : tier <= 3 ? 11.5 : c.degree >= 6 ? 11.5 : 11
    const fontWeight: 500 | 600 = expanded || tier <= 2 ? 600 : 500
    const textW = measureGraphLabelWidth(text, fontSize, fontWeight, opts.measureText)
    const textH = Math.ceil(fontSize * 1.2)
    const offsetGap = expanded ? PILL_LABEL_OFFSET_GAP : PLAIN_LABEL_OFFSET_GAP

    const belowTopY = c.screenY + c.screenRadius + offsetGap
    const aboveTopY = c.screenY - c.screenRadius - textH - offsetGap
    const prevSlot = opts.previousPlacements?.get(c.id)
    const wasVisible = prevSlot != null

    const makeBoxes = (topY: number): { core: GraphScreenBox; padded: GraphScreenBox } => {
      const core: GraphScreenBox = {
        minX: c.screenX - textW / 2,
        maxX: c.screenX + textW / 2,
        minY: topY,
        maxY: topY + textH
      }
      const extraPillX = expanded ? PILL_PAD_X : 0
      const extraPillY = expanded ? PILL_PAD_Y : 0
      const padded: GraphScreenBox = {
        minX: core.minX - padX - extraPillX,
        maxX: core.maxX + padX + extraPillX,
        minY: core.minY - padY - extraPillY,
        maxY: core.maxY + padY + extraPillY
      }
      return { core, padded }
    }

    const below = makeBoxes(belowTopY)
    const above = makeBoxes(aboveTopY)

    if (pinned) {
      let chosenSlot: GraphLabelPlacementSlot = 'below'
      let chosenTopY = belowTopY
      let chosenPadded = below.padded
      if (prevSlot === 'above' && !hitsPlacedLabel(insetBox(above.padded, slackX, slackY))) {
        const belowStrictlyClear = !hitsPlacedLabel(insetBox(below.padded, -1.5, -1.5))
        if (!belowStrictlyClear) {
          chosenSlot = 'above'
          chosenTopY = aboveTopY
          chosenPadded = above.padded
        }
      } else if (hitsPlacedLabel(below.padded) && !hitsPlacedLabel(above.padded)) {
        chosenSlot = 'above'
        chosenTopY = aboveTopY
        chosenPadded = above.padded
      }
      placedBoxes.push(
        wasVisible ? insetBox(chosenPadded, slackX * 0.5, slackY * 0.5) : chosenPadded
      )
      results.push({
        id: c.id,
        text,
        x: c.screenX,
        topY: chosenTopY,
        width: textW,
        height: textH,
        fontSize,
        fontWeight,
        tier,
        pinned: true,
        showPill: expanded,
        pending: c.pending,
        slot: chosenSlot,
        alpha: 1
      })
      continue
    }

    const testBelowPadded = wasVisible ? insetBox(below.padded, slackX, slackY) : below.padded
    const testDiscSlack = wasVisible ? discSlack : 0

    // Keep 'above' sticky for 1-hop neighbors if previously placed above and 'below' isn't wide open
    if (tier === 3 && prevSlot === 'above') {
      const belowWideOpen =
        !hitsPlacedLabel(insetBox(below.padded, -1.5, -1.5)) &&
        !hitsOtherNodeDisc(c.id, below.core, -1)
      if (!belowWideOpen) {
        const testAbovePadded = insetBox(above.padded, slackX, slackY)
        if (
          !hitsPlacedLabel(testAbovePadded) &&
          !hitsOtherNodeDisc(c.id, above.core, testDiscSlack)
        ) {
          placedBoxes.push(insetBox(above.padded, slackX * 0.5, slackY * 0.5))
          results.push({
            id: c.id,
            text,
            x: c.screenX,
            topY: aboveTopY,
            width: textW,
            height: textH,
            fontSize,
            fontWeight,
            tier,
            pinned: false,
            showPill: false,
            pending: c.pending,
            slot: 'above',
            alpha: 1
          })
          continue
        }
      }
    }

    const belowClear =
      !hitsPlacedLabel(testBelowPadded) && !hitsOtherNodeDisc(c.id, below.core, testDiscSlack)
    if (belowClear) {
      placedBoxes.push(
        wasVisible ? insetBox(below.padded, slackX * 0.5, slackY * 0.5) : below.padded
      )
      results.push({
        id: c.id,
        text,
        x: c.screenX,
        topY: belowTopY,
        width: textW,
        height: textH,
        fontSize,
        fontWeight,
        tier,
        pinned: false,
        showPill: false,
        pending: c.pending,
        slot: 'below',
        alpha: 1
      })
      continue
    }

    // For 1-hop neighbors of hovered/selected node, try flipping above the circle if below is blocked
    if (tier === 3) {
      const testAbovePadded = wasVisible ? insetBox(above.padded, slackX, slackY) : above.padded
      if (
        !hitsPlacedLabel(testAbovePadded) &&
        !hitsOtherNodeDisc(c.id, above.core, testDiscSlack)
      ) {
        placedBoxes.push(
          wasVisible ? insetBox(above.padded, slackX * 0.5, slackY * 0.5) : above.padded
        )
        results.push({
          id: c.id,
          text,
          x: c.screenX,
          topY: aboveTopY,
          width: textW,
          height: textH,
          fontSize,
          fontWeight,
          tier,
          pinned: false,
          showPill: false,
          pending: c.pending,
          slot: 'above',
          alpha: 1
        })
      }
    }
  }

  return results
}
