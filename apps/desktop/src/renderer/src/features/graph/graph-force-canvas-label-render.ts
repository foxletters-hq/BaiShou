import type { PlannedGraphCanvasLabel } from './graph-force-canvas-labels'
import type { GraphCanvasSurfacePalette } from './graph-force-canvas-theme'

export const CANVAS_LABEL_FONT_STACK =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif"

export const PILL_PAD_X = 7
export const PILL_PAD_Y = 3.5
export const PILL_OUTER_HALO_PX = 4.8
export const PILL_HALO_CLEARANCE_PX = 5.7
/** Distance from node circle edge (`screenRadius`) to `lbl.topY` so `pillTopY = topY - PILL_PAD_Y` leaves ~5.7px below outer halo. */
export const PILL_LABEL_OFFSET_GAP = PILL_OUTER_HALO_PX + PILL_HALO_CLEARANCE_PX + PILL_PAD_Y
export const PLAIN_LABEL_OFFSET_GAP = 6

const opticalBaselineOffsetCache = new Map<string, number>()

export function drawRoundedPill(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + rad, y)
  ctx.lineTo(x + w - rad, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad)
  ctx.lineTo(x + w, y + h - rad)
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h)
  ctx.lineTo(x + rad, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad)
  ctx.lineTo(x, y + rad)
  ctx.quadraticCurveTo(x, y, x + rad, y)
  ctx.closePath()
}

/**
 * Computes the exact Canvas `textBaseline = 'middle'` Y coordinate so the rendered glyph
 * bounding box `[y - ascent, y + descent]` is optically and mathematically centered at `centerY`.
 */
export function resolveCanvasMiddleTextY(
  ctx: CanvasRenderingContext2D,
  text: string,
  centerY: number,
  cacheKey?: string
): number {
  if (cacheKey && opticalBaselineOffsetCache.has(cacheKey)) {
    return centerY + opticalBaselineOffsetCache.get(cacheKey)!
  }
  let offset = 0
  if (typeof ctx.measureText === 'function') {
    const metrics = ctx.measureText(text) as TextMetrics
    const asc = metrics?.actualBoundingBoxAscent
    const desc = metrics?.actualBoundingBoxDescent
    if (
      typeof asc === 'number' &&
      typeof desc === 'number' &&
      Number.isFinite(asc) &&
      Number.isFinite(desc) &&
      asc + desc > 0
    ) {
      offset = (asc - desc) * 0.5
    }
  }
  if (cacheKey) {
    if (opticalBaselineOffsetCache.size > 512) opticalBaselineOffsetCache.clear()
    opticalBaselineOffsetCache.set(cacheKey, offset)
  }
  return centerY + offset
}

export function drawPlannedGraphLabels(
  ctx: CanvasRenderingContext2D,
  plannedLabels: readonly PlannedGraphCanvasLabel[],
  palette: GraphCanvasSurfacePalette,
  textAlpha: number
): void {
  if (plannedLabels.length === 0) return

  ctx.save()
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  ctx.miterLimit = 2

  // Draw lower-priority labels first so pinned/hovered pills sit cleanly on top if ever adjacent
  for (let i = plannedLabels.length - 1; i >= 0; i--) {
    const lbl = plannedLabels[i]!
    const fadeAlpha = lbl.alpha ?? 1
    const alpha = (lbl.pending && !lbl.pinned ? 0.62 : 1) * textAlpha * fadeAlpha
    if (alpha <= 0.01) continue
    ctx.globalAlpha = alpha
    const fontSpec = `${lbl.fontWeight} ${lbl.fontSize}px ${CANVAS_LABEL_FONT_STACK}`
    ctx.font = fontSpec

    const centerY = lbl.topY + lbl.height * 0.5
    const drawY = resolveCanvasMiddleTextY(
      ctx,
      lbl.text,
      centerY,
      `${lbl.fontWeight}:${lbl.fontSize}:${lbl.text}`
    )

    if (lbl.showPill) {
      const pillTopY = lbl.topY - PILL_PAD_Y
      const pillHeight = lbl.height + PILL_PAD_Y * 2
      drawRoundedPill(
        ctx,
        lbl.x - lbl.width / 2 - PILL_PAD_X,
        pillTopY,
        lbl.width + PILL_PAD_X * 2,
        pillHeight,
        6
      )
      ctx.fillStyle = palette.pillBg
      ctx.fill()
      ctx.strokeStyle = palette.pillBorder
      ctx.lineWidth = 1
      ctx.stroke()
      ctx.fillStyle = palette.labelPrimary
      ctx.fillText(lbl.text, lbl.x, drawY)
    } else {
      ctx.strokeStyle = palette.textHalo
      ctx.lineWidth = 3.2
      ctx.strokeText(lbl.text, lbl.x, drawY)
      ctx.fillStyle = lbl.tier <= 3 ? palette.labelPrimary : palette.labelSecondary
      ctx.fillText(lbl.text, lbl.x, drawY)
    }
  }

  ctx.globalAlpha = 1
  ctx.restore()
}
