import {
  createDefaultKeepsakeVisualConfig,
  normalizeKeepsakeVisualConfig,
  type CrystalGlobeCenterpiece,
  type CrystalGlobeParticles,
  type KeepsakeVisualConfig
} from '@baishou/shared'
import type {
  CrystalGlobeGradient,
  CrystalGlobePaintRef,
  CrystalGlobeParticleInstance,
  CrystalGlobeRawGradient,
  CrystalGlobeRawShape,
  CrystalGlobeShape
} from './crystal-globe.types'
import {
  deriveCrystalGlobePalette,
  resolveCrystalGlobeColorRole,
  type CrystalGlobePalette
} from './crystal-globe-palette'
import { CRYSTAL_GLOBE_GRADIENTS, type CrystalGlobeGradientName } from './crystal-globe-gradients'
import {
  CRYSTAL_GLOBE_BACKDROP_SHAPES,
  CRYSTAL_GLOBE_BASE_SHAPES,
  CRYSTAL_GLOBE_CRYSTAL_FLOOR_SHAPES,
  CRYSTAL_GLOBE_GLASS_SHAPES,
  CRYSTAL_GLOBE_PLAQUE_LAYOUT,
  CRYSTAL_GLOBE_PLAQUE_ORNAMENT_SHAPES,
  CRYSTAL_GLOBE_SHAKE,
  CRYSTAL_GLOBE_SLOTS,
  CRYSTAL_GLOBE_SNOW_FLOOR_SHAPES,
  CRYSTAL_GLOBE_SPHERE,
  CRYSTAL_GLOBE_VIEWBOX,
  CRYSTAL_GLOBE_VIEWBOX_STRING,
  type CrystalGlobeFloorStyle
} from './crystal-globe-structure'
import {
  AMETHYST_GEODE_SHAPES,
  COCONUT_MILK_TEA_SHAPES,
  SNOWMAN_SHAPES,
  STARLIGHT_TREE_SHAPES
} from './crystal-globe-centerpieces-winter'
import {
  ACOUSTIC_GUITAR_SHAPES,
  GRAND_PIANO_SHAPES,
  MUSIC_BOX_SHAPES
} from './crystal-globe-centerpieces-strings'
import {
  RHYTHM_CABINET_SHAPES,
  SYNTHESIZER_MIC_SHAPES,
  VIOLIN_SHAPES
} from './crystal-globe-centerpieces-stage'
import {
  buildCrystalGlobeParticleGlyph,
  getCrystalGlobeParticleSeeds
} from './crystal-globe-particles'

/** 全部 10 种球内主景物（及伴生点缀）的原始矢量图元表 */
export const CRYSTAL_GLOBE_CENTERPIECE_SHAPES: Readonly<
  Record<CrystalGlobeCenterpiece, readonly CrystalGlobeRawShape[]>
> = {
  snowman: SNOWMAN_SHAPES,
  amethyst_geode: AMETHYST_GEODE_SHAPES,
  music_box: MUSIC_BOX_SHAPES,
  grand_piano: GRAND_PIANO_SHAPES,
  acoustic_guitar: ACOUSTIC_GUITAR_SHAPES,
  violin: VIOLIN_SHAPES,
  synthesizer_mic: SYNTHESIZER_MIC_SHAPES,
  rhythm_cabinet: RHYTHM_CABINET_SHAPES,
  coconut_milk_tea: COCONUT_MILK_TEA_SHAPES,
  starlight_tree: STARLIGHT_TREE_SHAPES
}

export interface BuildCrystalGlobeSceneOptions {
  /** 渐变与裁剪 id 前缀，避免同屏多个水晶球 id 冲突；默认 `'cg'` */
  idPrefix?: string
}

export interface CrystalGlobeSceneLayers {
  /** 第 1 层：球体深层 backgroundColor 径向渐变（球形裁剪内） */
  backdrop: CrystalGlobeShape[]
  /** 第 2 层：球底积雪或晶石台座（球形裁剪内） */
  floor: CrystalGlobeShape[]
  /** 第 3 层：伴生点缀（左右缩小 0.55）+ 主景物（居中）（球形裁剪内） */
  scenery: CrystalGlobeShape[]
  /** 第 4 层：粒子实例（`seed.x/y` 相对球心，`shapes` 以 (0,0) 为中心） */
  particles: CrystalGlobeParticleInstance[]
  /** 第 5 层：玻璃球冠弧形高光带 + foregroundColor 边缘内发光折射环 */
  glass: CrystalGlobeShape[]
  /** 第 6 层：弧形底座 + 铭牌框（无铭牌短字时含居中装饰星芒） */
  base: CrystalGlobeShape[]
}

export interface CrystalGlobeScene {
  config: KeepsakeVisualConfig
  palette: CrystalGlobePalette
  idPrefix: string
  sphereClipId: string
  viewBox: typeof CRYSTAL_GLOBE_VIEWBOX
  viewBoxString: string
  sphere: typeof CRYSTAL_GLOBE_SPHERE
  floorStyle: CrystalGlobeFloorStyle
  plaqueLayout: typeof CRYSTAL_GLOBE_PLAQUE_LAYOUT
  plaqueText: string | null
  shake: typeof CRYSTAL_GLOBE_SHAKE
  /** 整个场景实际引用到的渐变定义（带 `idPrefix`） */
  gradients: CrystalGlobeGradient[]
  /** 仅粒子层引用到的渐变定义（移动端拆独立粒子 Svg 时可直接放入其 Defs） */
  particleGradients: CrystalGlobeGradient[]
  layers: CrystalGlobeSceneLayers
}

const GRADIENT_ORDER = Object.keys(CRYSTAL_GLOBE_GRADIENTS) as CrystalGlobeGradientName[]

/** 清理渐变 id 前缀，仅保留安全字符 */
export function sanitizeCrystalGlobeIdPrefix(raw?: string): string {
  const clean = (raw ?? '').replace(/[^a-zA-Z0-9_-]/g, '')
  return clean || 'cg'
}

/** 飘雪粒子配球底积雪，其余粒子配晶石台座 */
export function resolveCrystalGlobeFloorStyle(
  particles: CrystalGlobeParticles
): CrystalGlobeFloorStyle {
  return particles === 'snow' ? 'snow' : 'crystal'
}

function resolvePaintRef(
  paint: CrystalGlobePaintRef | undefined,
  palette: CrystalGlobePalette,
  prefix: string,
  usedGradients: Set<CrystalGlobeGradientName>
): string | undefined {
  if (paint === undefined) return undefined
  if (paint === 'none') return 'none'
  if (paint.startsWith('@')) {
    return resolveCrystalGlobeColorRole(paint.slice(1), palette)
  }
  if (paint.startsWith('$')) {
    const name = paint.slice(1) as CrystalGlobeGradientName
    if (Object.prototype.hasOwnProperty.call(CRYSTAL_GLOBE_GRADIENTS, name)) {
      usedGradients.add(name)
      return `url(#${prefix}-${name})`
    }
    return palette.fg
  }
  return paint
}

function resolveShape(
  shape: CrystalGlobeRawShape,
  palette: CrystalGlobePalette,
  prefix: string,
  usedGradients: Set<CrystalGlobeGradientName>
): CrystalGlobeShape {
  const fill = resolvePaintRef(shape.fill, palette, prefix, usedGradients)
  const stroke = resolvePaintRef(shape.stroke, palette, prefix, usedGradients)
  if (shape.kind === 'group') {
    return {
      ...shape,
      ...(fill !== undefined ? { fill } : {}),
      ...(stroke !== undefined ? { stroke } : {}),
      children: shape.children.map((child) => resolveShape(child, palette, prefix, usedGradients))
    }
  }
  return {
    ...shape,
    ...(fill !== undefined ? { fill } : {}),
    ...(stroke !== undefined ? { stroke } : {})
  }
}

function resolveShapes(
  shapes: readonly CrystalGlobeRawShape[],
  palette: CrystalGlobePalette,
  prefix: string,
  usedGradients: Set<CrystalGlobeGradientName>
): CrystalGlobeShape[] {
  return shapes.map((shape) => resolveShape(shape, palette, prefix, usedGradients))
}

/** 将渐变定义解析为带实例化 id 与具体色值的纯数据数组 */
export function resolveCrystalGlobeGradients(
  palette: CrystalGlobePalette,
  idPrefix = 'cg',
  onlyNames?: ReadonlySet<CrystalGlobeGradientName>
): CrystalGlobeGradient[] {
  const prefix = sanitizeCrystalGlobeIdPrefix(idPrefix)
  const names = onlyNames ? GRADIENT_ORDER.filter((name) => onlyNames.has(name)) : GRADIENT_ORDER
  return names.map((name) => {
    const raw: CrystalGlobeRawGradient = CRYSTAL_GLOBE_GRADIENTS[name]
    const stops = raw.stops.map((stop) => ({
      offset: stop.offset,
      color: resolveCrystalGlobeColorRole(stop.color.slice(1), palette),
      ...(stop.opacity !== undefined ? { opacity: stop.opacity } : {})
    }))
    if (raw.type === 'linear') {
      return {
        id: `${prefix}-${name}`,
        type: 'linear',
        x1: raw.x1,
        y1: raw.y1,
        x2: raw.x2,
        y2: raw.y2,
        stops
      }
    }
    return {
      id: `${prefix}-${name}`,
      type: 'radial',
      cx: raw.cx,
      cy: raw.cy,
      r: raw.r,
      ...(raw.fx !== undefined ? { fx: raw.fx } : {}),
      ...(raw.fy !== undefined ? { fy: raw.fy } : {}),
      stops
    }
  })
}

function buildSceneryRawShapes(config: KeepsakeVisualConfig): CrystalGlobeRawShape[] {
  const result: CrystalGlobeRawShape[] = []
  const accentSlots = [CRYSTAL_GLOBE_SLOTS.accentLeft, CRYSTAL_GLOBE_SLOTS.accentRight] as const
  config.innerContent.accents.slice(0, 2).forEach((accent, index) => {
    const slot = accentSlots[index]!
    result.push({
      kind: 'group',
      transform: `translate(${slot.x} ${slot.y}) scale(${slot.scale})`,
      children: [...CRYSTAL_GLOBE_CENTERPIECE_SHAPES[accent]]
    })
  })
  const mainSlot = CRYSTAL_GLOBE_SLOTS.centerpiece
  result.push({
    kind: 'group',
    transform: `translate(${mainSlot.x} ${mainSlot.y})`,
    children: [...CRYSTAL_GLOBE_CENTERPIECE_SHAPES[config.innerContent.centerpiece]]
  })
  return result
}

/**
 * 构建完整的水晶球渲染场景（纯函数、平台无关）：
 * - 输入可为任意 `KeepsakeVisualConfig` 或未归一化原始对象，非法时自动回退契约默认值；
 * - 桌面 DOM SVG 与移动端 react-native-svg 共用同一套分层图元、渐变与粒子种子。
 */
export function buildCrystalGlobeScene(
  rawConfig: KeepsakeVisualConfig | unknown,
  options?: BuildCrystalGlobeSceneOptions
): CrystalGlobeScene {
  const config = normalizeKeepsakeVisualConfig(rawConfig) ?? createDefaultKeepsakeVisualConfig()
  const prefix = sanitizeCrystalGlobeIdPrefix(options?.idPrefix)
  const palette = deriveCrystalGlobePalette(config.foregroundColor, config.backgroundColor)
  const floorStyle = resolveCrystalGlobeFloorStyle(config.innerContent.particles)

  const usedGradients = new Set<CrystalGlobeGradientName>()
  const particleUsedGradients = new Set<CrystalGlobeGradientName>()

  const backdrop = resolveShapes(CRYSTAL_GLOBE_BACKDROP_SHAPES, palette, prefix, usedGradients)
  const floor = resolveShapes(
    floorStyle === 'snow' ? CRYSTAL_GLOBE_SNOW_FLOOR_SHAPES : CRYSTAL_GLOBE_CRYSTAL_FLOOR_SHAPES,
    palette,
    prefix,
    usedGradients
  )
  const scenery = resolveShapes(buildSceneryRawShapes(config), palette, prefix, usedGradients)

  const particleSeeds = getCrystalGlobeParticleSeeds(config.innerContent.particles)
  const particles: CrystalGlobeParticleInstance[] = particleSeeds.map((seed) => {
    const rawGlyph = buildCrystalGlobeParticleGlyph(seed, config.innerContent.particles)
    return {
      seed,
      shapes: resolveShapes(rawGlyph, palette, prefix, particleUsedGradients)
    }
  })
  for (const name of particleUsedGradients) {
    usedGradients.add(name)
  }

  const glass = resolveShapes(CRYSTAL_GLOBE_GLASS_SHAPES, palette, prefix, usedGradients)
  const baseRaw = config.innerContent.plaqueText
    ? CRYSTAL_GLOBE_BASE_SHAPES
    : [...CRYSTAL_GLOBE_BASE_SHAPES, ...CRYSTAL_GLOBE_PLAQUE_ORNAMENT_SHAPES]
  const base = resolveShapes(baseRaw, palette, prefix, usedGradients)

  return {
    config,
    palette,
    idPrefix: prefix,
    sphereClipId: `${prefix}-sphere-clip`,
    viewBox: CRYSTAL_GLOBE_VIEWBOX,
    viewBoxString: CRYSTAL_GLOBE_VIEWBOX_STRING,
    sphere: CRYSTAL_GLOBE_SPHERE,
    floorStyle,
    plaqueLayout: CRYSTAL_GLOBE_PLAQUE_LAYOUT,
    plaqueText: config.innerContent.plaqueText,
    shake: CRYSTAL_GLOBE_SHAKE,
    gradients: resolveCrystalGlobeGradients(palette, prefix, usedGradients),
    particleGradients: resolveCrystalGlobeGradients(palette, prefix, particleUsedGradients),
    layers: {
      backdrop,
      floor,
      scenery,
      particles,
      glass,
      base
    }
  }
}
