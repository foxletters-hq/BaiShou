import type { CrystalGlobeRawShape } from './crystal-globe.types'

/** 生成星形多边形顶点字符串（默认五角星，第一个尖角朝上） */
export function crystalGlobeStarPoints(
  cx: number,
  cy: number,
  outer: number,
  inner: number,
  spikes = 5
): string {
  const points: string[] = []
  for (let i = 0; i < spikes * 2; i += 1) {
    const radius = i % 2 === 0 ? outer : inner
    const angle = -Math.PI / 2 + (Math.PI * i) / spikes
    points.push(`${round(cx + Math.cos(angle) * radius)},${round(cy + Math.sin(angle) * radius)}`)
  }
  return points.join(' ')
}

/** 四角星芒路径（以 cx, cy 为中心，`size` 为尖角半径） */
export function crystalGlobeSparklePath(cx: number, cy: number, size: number): string {
  const s = size
  const w = size * 0.28
  return `M ${round(cx)} ${round(cy - s)} L ${round(cx + w)} ${round(cy - w)} L ${round(cx + s)} ${round(
    cy
  )} L ${round(cx + w)} ${round(cy + w)} L ${round(cx)} ${round(cy + s)} L ${round(cx - w)} ${round(
    cy + w
  )} L ${round(cx - s)} ${round(cy)} L ${round(cx - w)} ${round(cy - w)} Z`
}

/** 一枚多面晶簇：渐变主体 + 左侧受光面 + 棱线 */
export function buildCrystalShardShapes(
  x: number,
  y: number,
  w: number,
  h: number,
  lean: number,
  opacity = 1
): CrystalGlobeRawShape[] {
  const half = w / 2
  const shoulderY = y - h * 0.7
  const tipX = x + lean
  const outline = `${round(x - half)},${round(y)} ${round(x - half + lean * 0.3)},${round(
    shoulderY
  )} ${round(tipX)},${round(y - h)} ${round(x + half + lean * 0.3)},${round(shoulderY)} ${round(
    x + half
  )},${round(y)}`
  const facet = `${round(x - half)},${round(y)} ${round(x - half + lean * 0.3)},${round(
    shoulderY
  )} ${round(tipX)},${round(y - h)} ${round(x + lean * 0.2)},${round(y)}`
  return [
    { kind: 'polygon', points: outline, fill: '$crystalFacet', opacity },
    { kind: 'polygon', points: facet, fill: '@white', opacity: round(0.22 * opacity) },
    {
      kind: 'line',
      x1: round(tipX),
      y1: round(y - h),
      x2: round(x + lean * 0.2),
      y2: round(y),
      stroke: '@crystalLight',
      strokeWidth: 0.6,
      opacity: round(0.65 * opacity)
    }
  ]
}

/** 树冠 / 物体底边的一道积雪（halfWidth 为半宽，y 为底边高度） */
export function buildSnowCapPath(halfWidth: number, y: number): string {
  const w = halfWidth
  return `M ${-w} ${y} C ${round(-w * 0.6)} ${y + 4} ${round(w * 0.6)} ${y + 4} ${w} ${y} C ${round(
    w * 0.88
  )} ${y - 2.4} ${round(w * 0.76)} ${y + 0.6} ${round(w * 0.64)} ${y - 1.4} C ${round(
    w * 0.46
  )} ${y + 1.6} ${round(w * 0.24)} ${y - 2.2} 0 ${y + 0.8} C ${round(-w * 0.24)} ${y - 2.2} ${round(
    -w * 0.46
  )} ${y + 1.6} ${round(-w * 0.64)} ${y - 1.4} C ${round(-w * 0.76)} ${y + 0.6} ${round(
    -w * 0.88
  )} ${y - 2.4} ${-w} ${y} Z`
}

/** 统一保留两位小数，保证几何数据稳定可快照 */
export function round(value: number): number {
  return Math.round(value * 100) / 100
}
