/**
 * 水晶球信物 · 平台无关场景图元类型。
 *
 * 只描述纯数据（path / circle / ellipse / rect / line / polygon / group），
 * 桌面端渲染为 DOM SVG，移动端渲染为 react-native-svg，两端共用同一份几何。
 * 不使用 filter / mask，只用渐变、透明度与 transform 字符串。
 */

/**
 * 原始图元上的颜料引用：
 * - `@role`：颜色角色（由前景/后景派生，或插画固有色），见 `CrystalGlobeColorRole`；
 * - `$name`：渐变引用，见 `CrystalGlobeGradientName`；
 * - `none`：不填充 / 不描边。
 */
export type CrystalGlobePaintRef = `@${string}` | `$${string}` | 'none'

export interface CrystalGlobeStyle<P extends string = string> {
  fill?: P
  fillOpacity?: number
  stroke?: P
  strokeWidth?: number
  strokeOpacity?: number
  strokeLinecap?: 'butt' | 'round' | 'square'
  strokeLinejoin?: 'miter' | 'round' | 'bevel'
  opacity?: number
  /** SVG transform 字符串（如 `translate(10 20) rotate(-8) scale(0.55)`），两端均支持 */
  transform?: string
}

export type CrystalGlobeShapeOf<P extends string> =
  | (CrystalGlobeStyle<P> & { kind: 'path'; d: string })
  | (CrystalGlobeStyle<P> & { kind: 'circle'; cx: number; cy: number; r: number })
  | (CrystalGlobeStyle<P> & { kind: 'ellipse'; cx: number; cy: number; rx: number; ry: number })
  | (CrystalGlobeStyle<P> & {
      kind: 'rect'
      x: number
      y: number
      width: number
      height: number
      rx?: number
    })
  | (CrystalGlobeStyle<P> & { kind: 'line'; x1: number; y1: number; x2: number; y2: number })
  | (CrystalGlobeStyle<P> & { kind: 'polygon'; points: string })
  | (CrystalGlobeStyle<P> & { kind: 'group'; children: CrystalGlobeShapeOf<P>[] })

/** 原始数据图元（颜料为角色 / 渐变引用） */
export type CrystalGlobeRawShape = CrystalGlobeShapeOf<CrystalGlobePaintRef>

/** 已解析图元：颜料为具体颜色（`#RRGGBB`）、`url(#<prefix>-<name>)` 或 `none` */
export type CrystalGlobeShape = CrystalGlobeShapeOf<string>

export interface CrystalGlobeGradientStopOf<P extends string> {
  offset: number
  color: P
  opacity?: number
}

export type CrystalGlobeGradientOf<P extends string> =
  | {
      type: 'linear'
      /** objectBoundingBox 坐标（0~1） */
      x1: number
      y1: number
      x2: number
      y2: number
      stops: CrystalGlobeGradientStopOf<P>[]
    }
  | {
      type: 'radial'
      /** objectBoundingBox 坐标（0~1） */
      cx: number
      cy: number
      r: number
      fx?: number
      fy?: number
      stops: CrystalGlobeGradientStopOf<P>[]
    }

export type CrystalGlobeRawGradient = CrystalGlobeGradientOf<`@${string}`>

/** 已解析渐变：`id` 已带实例前缀，`stops[].color` 为具体颜色 */
export type CrystalGlobeGradient = CrystalGlobeGradientOf<string> & { id: string }

export type CrystalGlobeParticleMotion = 'fall' | 'rise' | 'drift' | 'twinkle'

export type CrystalGlobeParticleGlyph =
  | 'flake'
  | 'bubble'
  | 'eighth_note'
  | 'beamed_notes'
  | 'sparkle'
  | 'dot'

/** 粒子布局种子：坐标相对球心（viewBox 单位），动画参数为无量纲系数 */
export interface CrystalGlobeParticleSeed {
  id: string
  glyph: CrystalGlobeParticleGlyph
  motion: CrystalGlobeParticleMotion
  /** 相对球心的起始坐标 */
  x: number
  y: number
  /** 字形尺寸（viewBox 单位，约等于直径） */
  size: number
  opacity: number
  /** 动画相位 0~1（用于错开延迟：`delay = -phase * duration`） */
  phase: number
  /** 单次循环时长（毫秒，空闲态） */
  durationMs: number
  /** 主方向位移距离（fall 向下 / rise 向上，viewBox 单位） */
  travel: number
  /** 横向摆动幅度（viewBox 单位，可为负） */
  sway: number
  /** 字形旋转角度（度） */
  rotate: number
}

export interface CrystalGlobeParticleInstance {
  seed: CrystalGlobeParticleSeed
  /** 以 (0,0) 为字形中心的已解析图元 */
  shapes: CrystalGlobeShape[]
}
