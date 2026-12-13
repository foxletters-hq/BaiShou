import { settingsTypography } from '../../theme/tokens'
import type { CrystalGlobeRawShape } from './crystal-globe.types'
import { buildCrystalShardShapes as shard } from './crystal-globe-shape-helpers'

/** 水晶球统一画布（viewBox 单位）。两端按比例缩放，不写死像素 */
export const CRYSTAL_GLOBE_VIEWBOX = { width: 240, height: 300 } as const
export const CRYSTAL_GLOBE_VIEWBOX_STRING = `0 0 ${CRYSTAL_GLOBE_VIEWBOX.width} ${CRYSTAL_GLOBE_VIEWBOX.height}`

/** 玻璃球体几何（viewBox 坐标） */
export const CRYSTAL_GLOBE_SPHERE = { cx: 120, cy: 122, r: 96 } as const

/** 主景与伴生摆件的摆放位置（主景物局部坐标原点 = 底部中心落地点） */
export const CRYSTAL_GLOBE_SLOTS = {
  centerpiece: { x: 120, y: 192, scale: 1 },
  accentLeft: { x: 74, y: 188, scale: 0.55 },
  accentRight: { x: 166, y: 188, scale: 0.55 }
} as const

/** 铭牌文字排版（viewBox 坐标；`y` 为文字垂直中心） */
export const CRYSTAL_GLOBE_PLAQUE_LAYOUT = {
  x: 120,
  y: 240,
  width: 96,
  height: 24,
  fontSize: settingsTypography.micro.fontSize,
  maxTextWidth: 86,
  letterSpacing: 0.6
} as const

/** 轻晃动效参数（两端一致）：球体阻尼摆动角度序列 + 粒子加速倍率 */
export const CRYSTAL_GLOBE_SHAKE = {
  durationMs: 900,
  /** 摆动关键帧角度（度），均匀分布在 durationMs 内 */
  swingKeyframesDeg: [0, -5.5, 4.4, -3, 1.8, -0.8, 0],
  /** 摇晃瞬间粒子速度倍率，随后在 settleMs 内回落到 1 */
  particleBoost: 3.2,
  settleMs: 1600,
  /** 旋转支点（viewBox 坐标）：底座中心 */
  pivot: { x: 120, y: 270 }
} as const

export type CrystalGlobeFloorStyle = 'snow' | 'crystal'

const { cx, cy, r } = CRYSTAL_GLOBE_SPHERE

/** 球体深层：后景色径向渐变 + 暗角 + 背光氛围（需按球体圆形裁剪） */
export const CRYSTAL_GLOBE_BACKDROP_SHAPES: CrystalGlobeRawShape[] = [
  { kind: 'circle', cx, cy, r, fill: '$globeSphere' },
  { kind: 'ellipse', cx: 120, cy: 150, rx: 74, ry: 52, fill: '$haloGlow', opacity: 0.55 },
  { kind: 'circle', cx, cy, r, fill: '$globeVignette' }
]

/** 球底积雪（飘雪粒子时使用） */
export const CRYSTAL_GLOBE_SNOW_FLOOR_SHAPES: CrystalGlobeRawShape[] = [
  {
    kind: 'path',
    d: 'M 18 194 C 48 178 86 182 120 186 C 154 181 190 175 224 190 L 224 232 L 18 232 Z',
    fill: '@floorSnowShade',
    opacity: 0.85
  },
  {
    kind: 'path',
    d: 'M 18 202 C 52 188 92 194 120 192 C 150 190 186 188 224 200 L 224 232 L 18 232 Z',
    fill: '$floorSnow'
  },
  {
    kind: 'path',
    d: 'M 46 194 C 76 188 100 193 120 192 C 142 191 160 189 184 191',
    fill: 'none',
    stroke: '@white',
    strokeWidth: 1.2,
    strokeLinecap: 'round',
    opacity: 0.7
  },
  { kind: 'circle', cx: 70, cy: 200, r: 0.9, fill: '@white', opacity: 0.9 },
  { kind: 'circle', cx: 98, cy: 206, r: 0.7, fill: '@white', opacity: 0.8 },
  { kind: 'circle', cx: 150, cy: 203, r: 0.9, fill: '@white', opacity: 0.9 },
  { kind: 'circle', cx: 168, cy: 209, r: 0.6, fill: '@white', opacity: 0.75 },
  { kind: 'ellipse', cx: 120, cy: 212, rx: 46, ry: 5, fill: '@floorSnowShade', opacity: 0.35 }
]

/** 球底晶石台座（水泡 / 音符 / 星尘粒子时使用） */
export const CRYSTAL_GLOBE_CRYSTAL_FLOOR_SHAPES: CrystalGlobeRawShape[] = [
  {
    kind: 'path',
    d: 'M 18 198 C 60 184 180 184 224 198 L 224 232 L 18 232 Z',
    fill: '$floorCrystal'
  },
  ...shard(46, 204, 10, 26, -4, 0.9),
  ...shard(57, 202, 8, 18, 3, 0.85),
  ...shard(36, 206, 7, 14, -3, 0.75),
  ...shard(194, 204, 10, 24, 4, 0.9),
  ...shard(183, 202, 8, 16, -3, 0.85),
  ...shard(204, 206, 7, 13, 3, 0.75),
  ...shard(92, 206, 6, 9, -2, 0.7),
  ...shard(150, 206, 6, 10, 2, 0.7),
  {
    kind: 'path',
    d: 'M 40 196 C 80 188 160 188 200 196',
    fill: 'none',
    stroke: '@crystalLight',
    strokeWidth: 1,
    strokeLinecap: 'round',
    opacity: 0.45
  },
  { kind: 'ellipse', cx: 120, cy: 210, rx: 50, ry: 5, fill: '@fgDeep', opacity: 0.35 }
]

/** 玻璃层：前景色内发光折射环 + 球冠弧形高光带（不裁剪，压在场景之上） */
export const CRYSTAL_GLOBE_GLASS_SHAPES: CrystalGlobeRawShape[] = [
  { kind: 'circle', cx, cy, r, fill: '$innerGlow' },
  {
    kind: 'path',
    d: 'M 42 120 C 40 80 68 44 110 36 C 80 52 60 82 58 120 C 57 127 43 127 42 120 Z',
    fill: '$highlightBand'
  },
  {
    kind: 'ellipse',
    cx: 80,
    cy: 64,
    rx: 9,
    ry: 4.6,
    fill: '@white',
    opacity: 0.72,
    transform: 'rotate(-38 80 64)'
  },
  { kind: 'circle', cx: 96, cy: 49, r: 2.2, fill: '@white', opacity: 0.85 },
  {
    kind: 'path',
    d: 'M 198 136 C 194 168 174 196 140 210',
    fill: 'none',
    stroke: '$highlightSoft',
    strokeWidth: 4,
    strokeLinecap: 'round',
    opacity: 0.8
  },
  {
    kind: 'circle',
    cx,
    cy,
    r: r - 0.6,
    fill: 'none',
    stroke: '@fgLight',
    strokeWidth: 1.3,
    opacity: 0.6
  },
  {
    kind: 'circle',
    cx,
    cy,
    r: r + 0.6,
    fill: 'none',
    stroke: '@white',
    strokeWidth: 0.8,
    opacity: 0.22
  }
]

/** 弧形底座 + 铭牌框（铭牌文字由渲染端按 `CRYSTAL_GLOBE_PLAQUE_LAYOUT` 绘制） */
export const CRYSTAL_GLOBE_BASE_SHAPES: CrystalGlobeRawShape[] = [
  { kind: 'ellipse', cx: 120, cy: 282, rx: 92, ry: 7, fill: '@shadow', opacity: 0.22 },
  {
    kind: 'path',
    d: 'M 56 212 L 184 212 C 196 236 204 254 206 264 C 206 271 200 276 192 276 L 48 276 C 40 276 34 271 34 264 C 36 254 44 236 56 212 Z',
    fill: '$baseBody'
  },
  {
    kind: 'path',
    d: 'M 35 262 L 205 262 L 206 266 C 206 272 200 276 192 276 L 48 276 C 40 276 34 272 34 266 Z',
    fill: '$baseTrim'
  },
  {
    kind: 'path',
    d: 'M 52 220 C 46 234 41 248 39 260',
    fill: 'none',
    stroke: '@white',
    strokeWidth: 2,
    strokeLinecap: 'round',
    opacity: 0.16
  },
  {
    kind: 'path',
    d: 'M 50 205 C 50 196 190 196 190 205 L 186 214 L 54 214 Z',
    fill: '$baseBody'
  },
  {
    kind: 'path',
    d: 'M 50 205 C 50 197 190 197 190 205',
    fill: 'none',
    stroke: '$baseTrim',
    strokeWidth: 2.2,
    strokeLinecap: 'round'
  },
  { kind: 'rect', x: 54, y: 213, width: 132, height: 2.6, rx: 1.3, fill: '$baseTrim' },
  {
    kind: 'rect',
    x: 72,
    y: 228,
    width: 96,
    height: 24,
    rx: 5,
    fill: '$plaque',
    stroke: '@fgDark',
    strokeWidth: 1
  },
  {
    kind: 'rect',
    x: 75,
    y: 231,
    width: 90,
    height: 18,
    rx: 3,
    fill: 'none',
    stroke: '@white',
    strokeWidth: 0.8,
    opacity: 0.45
  },
  { kind: 'circle', cx: 78.5, cy: 240, r: 1.5, fill: '@fgDark', opacity: 0.8 },
  { kind: 'circle', cx: 161.5, cy: 240, r: 1.5, fill: '@fgDark', opacity: 0.8 }
]

/** 铭牌为空时居中的小装饰星芒 */
export const CRYSTAL_GLOBE_PLAQUE_ORNAMENT_SHAPES: CrystalGlobeRawShape[] = [
  {
    kind: 'path',
    d: 'M 120 233.5 L 121.6 238.4 L 126.5 240 L 121.6 241.6 L 120 246.5 L 118.4 241.6 L 113.5 240 L 118.4 238.4 Z',
    fill: '@plaqueText',
    opacity: 0.7
  },
  { kind: 'circle', cx: 108, cy: 240, r: 1.1, fill: '@plaqueText', opacity: 0.5 },
  { kind: 'circle', cx: 132, cy: 240, r: 1.1, fill: '@plaqueText', opacity: 0.5 }
]
