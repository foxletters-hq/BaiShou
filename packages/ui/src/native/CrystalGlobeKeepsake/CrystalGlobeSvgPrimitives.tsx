import React from 'react'
import {
  Circle,
  Ellipse,
  G,
  Line,
  LinearGradient,
  Path,
  Polygon,
  RadialGradient,
  Rect,
  Stop
} from 'react-native-svg'
import type {
  CrystalGlobeGradient,
  CrystalGlobeShape,
  CrystalGlobeStyle
} from '../../shared/crystal-globe'
import { formatCrystalGlobePercent } from './crystal-globe-motion.utils'

function extractSvgPresentationProps(style: CrystalGlobeStyle<string>) {
  return {
    ...(style.fill !== undefined ? { fill: style.fill } : {}),
    ...(style.fillOpacity !== undefined ? { fillOpacity: style.fillOpacity } : {}),
    ...(style.stroke !== undefined ? { stroke: style.stroke } : {}),
    ...(style.strokeWidth !== undefined ? { strokeWidth: style.strokeWidth } : {}),
    ...(style.strokeOpacity !== undefined ? { strokeOpacity: style.strokeOpacity } : {}),
    ...(style.strokeLinecap !== undefined ? { strokeLinecap: style.strokeLinecap } : {}),
    ...(style.strokeLinejoin !== undefined ? { strokeLinejoin: style.strokeLinejoin } : {}),
    ...(style.opacity !== undefined ? { opacity: style.opacity } : {}),
    ...(style.transform !== undefined ? { transform: style.transform } : {})
  }
}

/** 渲染 `react-native-svg` 线性 / 径向渐变定义（坐标统一转百分比，避免 Android Fabric 单位歧义）。 */
export function renderCrystalGlobeGradients(
  gradients: readonly CrystalGlobeGradient[]
): React.ReactNode[] {
  return gradients.map((grad) => {
    const stops = grad.stops.map((stop, idx) => (
      <Stop
        key={`${grad.id}-s${idx}`}
        offset={formatCrystalGlobePercent(stop.offset)}
        stopColor={stop.color}
        {...(stop.opacity !== undefined ? { stopOpacity: stop.opacity } : {})}
      />
    ))

    if (grad.type === 'linear') {
      return (
        <LinearGradient
          key={grad.id}
          id={grad.id}
          x1={formatCrystalGlobePercent(grad.x1)}
          y1={formatCrystalGlobePercent(grad.y1)}
          x2={formatCrystalGlobePercent(grad.x2)}
          y2={formatCrystalGlobePercent(grad.y2)}
        >
          {stops}
        </LinearGradient>
      )
    }

    return (
      <RadialGradient
        key={grad.id}
        id={grad.id}
        cx={formatCrystalGlobePercent(grad.cx)}
        cy={formatCrystalGlobePercent(grad.cy)}
        r={formatCrystalGlobePercent(grad.r)}
        {...(grad.fx !== undefined ? { fx: formatCrystalGlobePercent(grad.fx) } : {})}
        {...(grad.fy !== undefined ? { fy: formatCrystalGlobePercent(grad.fy) } : {})}
      >
        {stops}
      </RadialGradient>
    )
  })
}

/** 递归渲染平台无关的纯数据矢量图元数组为 `react-native-svg` 元素。 */
export function renderCrystalGlobeShapes(
  shapes: readonly CrystalGlobeShape[],
  keyPrefix: string
): React.ReactNode[] {
  return shapes.map((shape, index) => {
    const key = `${keyPrefix}-${index}`
    const common = extractSvgPresentationProps(shape)

    switch (shape.kind) {
      case 'path':
        return <Path key={key} d={shape.d} {...common} />
      case 'circle':
        return <Circle key={key} cx={shape.cx} cy={shape.cy} r={shape.r} {...common} />
      case 'ellipse':
        return (
          <Ellipse key={key} cx={shape.cx} cy={shape.cy} rx={shape.rx} ry={shape.ry} {...common} />
        )
      case 'rect':
        return (
          <Rect
            key={key}
            x={shape.x}
            y={shape.y}
            width={shape.width}
            height={shape.height}
            {...(shape.rx !== undefined ? { rx: shape.rx } : {})}
            {...common}
          />
        )
      case 'line':
        return (
          <Line key={key} x1={shape.x1} y1={shape.y1} x2={shape.x2} y2={shape.y2} {...common} />
        )
      case 'polygon':
        return <Polygon key={key} points={shape.points} {...common} />
      case 'group':
        return (
          <G key={key} {...common}>
            {renderCrystalGlobeShapes(shape.children, `${key}-g`)}
          </G>
        )
    }
  })
}
