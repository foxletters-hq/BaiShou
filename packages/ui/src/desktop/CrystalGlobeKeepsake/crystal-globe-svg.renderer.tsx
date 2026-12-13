import React from 'react'
import type { CrystalGlobeGradient, CrystalGlobeShape } from '../../shared/crystal-globe'

/** 将平台无关的渐变数据渲染为 DOM SVG `<linearGradient>` / `<radialGradient>` 列表 */
export function renderCrystalGlobeGradients(
  gradients: readonly CrystalGlobeGradient[]
): React.ReactNode {
  return gradients.map((grad) => {
    const stops = grad.stops.map((stop, idx) => (
      <stop
        key={`${grad.id}-s${idx}`}
        offset={`${Math.round(stop.offset * 1000) / 10}%`}
        stopColor={stop.color}
        stopOpacity={stop.opacity}
      />
    ))
    if (grad.type === 'linear') {
      return (
        <linearGradient
          key={grad.id}
          id={grad.id}
          x1={grad.x1}
          y1={grad.y1}
          x2={grad.x2}
          y2={grad.y2}
        >
          {stops}
        </linearGradient>
      )
    }
    return (
      <radialGradient
        key={grad.id}
        id={grad.id}
        cx={grad.cx}
        cy={grad.cy}
        r={grad.r}
        fx={grad.fx}
        fy={grad.fy}
      >
        {stops}
      </radialGradient>
    )
  })
}

/** 递归将平台无关图元数组渲染为 DOM SVG 节点（零 filter/mask） */
export function renderCrystalGlobeShapes(
  shapes: readonly CrystalGlobeShape[],
  keyPrefix: string
): React.ReactNode {
  return shapes.map((shape, idx) => {
    const key = `${keyPrefix}-${idx}`
    const commonProps: React.SVGProps<SVGElement> = {
      fill: shape.fill,
      fillOpacity: shape.fillOpacity,
      stroke: shape.stroke,
      strokeWidth: shape.strokeWidth,
      strokeOpacity: shape.strokeOpacity,
      strokeLinecap: shape.strokeLinecap,
      strokeLinejoin: shape.strokeLinejoin,
      opacity: shape.opacity,
      transform: shape.transform
    }
    switch (shape.kind) {
      case 'path':
        return <path key={key} {...(commonProps as React.SVGProps<SVGPathElement>)} d={shape.d} />
      case 'circle':
        return (
          <circle
            key={key}
            {...(commonProps as React.SVGProps<SVGCircleElement>)}
            cx={shape.cx}
            cy={shape.cy}
            r={shape.r}
          />
        )
      case 'ellipse':
        return (
          <ellipse
            key={key}
            {...(commonProps as React.SVGProps<SVGEllipseElement>)}
            cx={shape.cx}
            cy={shape.cy}
            rx={shape.rx}
            ry={shape.ry}
          />
        )
      case 'rect':
        return (
          <rect
            key={key}
            {...(commonProps as React.SVGProps<SVGRectElement>)}
            x={shape.x}
            y={shape.y}
            width={shape.width}
            height={shape.height}
            rx={shape.rx}
          />
        )
      case 'line':
        return (
          <line
            key={key}
            {...(commonProps as React.SVGProps<SVGLineElement>)}
            x1={shape.x1}
            y1={shape.y1}
            x2={shape.x2}
            y2={shape.y2}
          />
        )
      case 'polygon':
        return (
          <polygon
            key={key}
            {...(commonProps as React.SVGProps<SVGPolygonElement>)}
            points={shape.points}
          />
        )
      case 'group':
        return (
          <g key={key} {...(commonProps as React.SVGProps<SVGGElement>)}>
            {renderCrystalGlobeShapes(shape.children, key)}
          </g>
        )
    }
  })
}

/** 估算铭牌文字在 viewBox 下的视觉宽度并给出适配字号（保证最多 16 码点不溢出铭牌框） */
export function resolvePlaqueTextMetrics(
  text: string,
  baseFontSize: number,
  maxWidth: number
): { fontSize: number; textLength?: number } {
  let weightedUnits = 0
  for (const ch of Array.from(text)) {
    const cp = ch.codePointAt(0) ?? 0
    weightedUnits += cp > 0x2e7f ? 1.05 : 0.62
  }
  const estimated = weightedUnits * baseFontSize + Math.max(0, weightedUnits - 1) * 0.6
  if (estimated <= maxWidth) {
    return { fontSize: baseFontSize }
  }
  const scaled = Math.max(6.4, Math.floor(baseFontSize * (maxWidth / estimated) * 10) / 10)
  const scaledEst = weightedUnits * scaled
  return scaledEst > maxWidth ? { fontSize: scaled, textLength: maxWidth } : { fontSize: scaled }
}
