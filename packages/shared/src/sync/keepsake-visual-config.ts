/**
 * 纪念册「信物」视觉模板配置（水晶球信物）。
 *
 * 云端 `user_titles.visual_config` 只为水晶球信物下发对象，经典信物与历史数据一律为 `null` / 缺省。
 * 客户端只按这里的参数渲染，不包含任何发放对象或专属文案。
 */

export type KeepsakeTemplateType = 'classic' | 'crystal_globe'

export type CrystalGlobeParticles = 'snow' | 'water_bubbles' | 'music_notes' | 'stardust'

export type CrystalGlobeCenterpiece =
  | 'snowman'
  | 'amethyst_geode'
  | 'music_box'
  | 'grand_piano'
  | 'acoustic_guitar'
  | 'violin'
  | 'synthesizer_mic'
  | 'rhythm_cabinet'
  | 'coconut_milk_tea'
  | 'starlight_tree'

export interface CrystalGlobeInnerContent {
  particles: CrystalGlobeParticles
  centerpiece: CrystalGlobeCenterpiece
  /** 0~2 个伴生小摆件，已去重且不等于 `centerpiece` */
  accents: CrystalGlobeCenterpiece[]
  /** 底座铭牌短字：trim 后 1~16 个 Unicode 码点；空串归一为 `null` */
  plaqueText: string | null
}

export interface KeepsakeVisualConfig {
  templateType: 'crystal_globe'
  /** 大写 6 位 Hex，如 `#C084FC` */
  foregroundColor: string
  /** 大写 6 位 Hex，如 `#2E1065` */
  backgroundColor: string
  innerContent: CrystalGlobeInnerContent
}

export const KEEPSAKE_TEMPLATE_TYPES: readonly KeepsakeTemplateType[] = [
  'classic',
  'crystal_globe'
] as const

export const CRYSTAL_GLOBE_PARTICLES: readonly CrystalGlobeParticles[] = [
  'snow',
  'water_bubbles',
  'music_notes',
  'stardust'
] as const

export const CRYSTAL_GLOBE_CENTERPIECES: readonly CrystalGlobeCenterpiece[] = [
  'snowman',
  'amethyst_geode',
  'music_box',
  'grand_piano',
  'acoustic_guitar',
  'violin',
  'synthesizer_mic',
  'rhythm_cabinet',
  'coconut_milk_tea',
  'starlight_tree'
] as const

export const CRYSTAL_GLOBE_MAX_ACCENTS = 2
export const CRYSTAL_GLOBE_PLAQUE_MAX_CODEPOINTS = 16

export const DEFAULT_CRYSTAL_GLOBE_FOREGROUND_COLOR = '#C084FC'
export const DEFAULT_CRYSTAL_GLOBE_BACKGROUND_COLOR = '#2E1065'
export const DEFAULT_CRYSTAL_GLOBE_PARTICLES: CrystalGlobeParticles = 'snow'
export const DEFAULT_CRYSTAL_GLOBE_CENTERPIECE: CrystalGlobeCenterpiece = 'snowman'

/** 生成一份全新的水晶球默认配置（每次返回新对象，可放心修改） */
export function createDefaultKeepsakeVisualConfig(): KeepsakeVisualConfig {
  return {
    templateType: 'crystal_globe',
    foregroundColor: DEFAULT_CRYSTAL_GLOBE_FOREGROUND_COLOR,
    backgroundColor: DEFAULT_CRYSTAL_GLOBE_BACKGROUND_COLOR,
    innerContent: {
      particles: DEFAULT_CRYSTAL_GLOBE_PARTICLES,
      centerpiece: DEFAULT_CRYSTAL_GLOBE_CENTERPIECE,
      accents: [],
      plaqueText: null
    }
  }
}

const HEX_COLOR_PATTERN = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i

/** 把 `#RGB` / `#RRGGBB`（大小写不限，允许首尾空白）归一为大写 `#RRGGBB`；非法输入返回 `null` */
export function normalizeKeepsakeHexColor(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const clean = raw.trim()
  const match = HEX_COLOR_PATTERN.exec(clean)
  if (!match) return null
  const body = match[1]!
  const full =
    body.length === 3
      ? body
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : body
  return `#${full.toUpperCase()}`
}

export function isCrystalGlobeParticles(raw: unknown): raw is CrystalGlobeParticles {
  return typeof raw === 'string' && (CRYSTAL_GLOBE_PARTICLES as readonly string[]).includes(raw)
}

export function isCrystalGlobeCenterpiece(raw: unknown): raw is CrystalGlobeCenterpiece {
  return typeof raw === 'string' && (CRYSTAL_GLOBE_CENTERPIECES as readonly string[]).includes(raw)
}

function isPlainRecord(raw: unknown): raw is Record<string, unknown> {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw)
}

/** 按 Unicode 码点截断铭牌短字；非字符串或空白返回 `null` */
export function normalizeCrystalGlobePlaqueText(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const clean = raw.trim()
  if (!clean) return null
  const codePoints = Array.from(clean)
  if (codePoints.length <= CRYSTAL_GLOBE_PLAQUE_MAX_CODEPOINTS) return clean
  const truncated = codePoints.slice(0, CRYSTAL_GLOBE_PLAQUE_MAX_CODEPOINTS).join('').trim()
  return truncated || null
}

/** 过滤未知景物、去重、剔除与主景相同者并截断到 2 个 */
export function normalizeCrystalGlobeAccents(
  raw: unknown,
  centerpiece: CrystalGlobeCenterpiece
): CrystalGlobeCenterpiece[] {
  if (!Array.isArray(raw)) return []
  const result: CrystalGlobeCenterpiece[] = []
  for (const item of raw) {
    if (result.length >= CRYSTAL_GLOBE_MAX_ACCENTS) break
    if (!isCrystalGlobeCenterpiece(item)) continue
    if (item === centerpiece || result.includes(item)) continue
    result.push(item)
  }
  return result
}

/**
 * 宽松解析云端下发的信物视觉配置，**永不抛错**：
 * - 非对象、`templateType !== 'crystal_globe'` → `null`（按经典信物渲染）；
 * - 非法颜色 → 默认色；未知粒子 / 景物（如未来版本新增枚举）→ 默认值；
 * - accents 过滤未知值、去重、剔除主景、截断到 2 个；plaqueText 非字符串 / 空 → `null`，超长截断到 16 码点。
 */
export function normalizeKeepsakeVisualConfig(raw: unknown): KeepsakeVisualConfig | null {
  try {
    if (!isPlainRecord(raw)) return null
    if (raw.templateType !== 'crystal_globe') return null
    const inner = isPlainRecord(raw.innerContent) ? raw.innerContent : {}
    const centerpiece = isCrystalGlobeCenterpiece(inner.centerpiece)
      ? inner.centerpiece
      : DEFAULT_CRYSTAL_GLOBE_CENTERPIECE
    return {
      templateType: 'crystal_globe',
      foregroundColor:
        normalizeKeepsakeHexColor(raw.foregroundColor) ?? DEFAULT_CRYSTAL_GLOBE_FOREGROUND_COLOR,
      backgroundColor:
        normalizeKeepsakeHexColor(raw.backgroundColor) ?? DEFAULT_CRYSTAL_GLOBE_BACKGROUND_COLOR,
      innerContent: {
        particles: isCrystalGlobeParticles(inner.particles)
          ? inner.particles
          : DEFAULT_CRYSTAL_GLOBE_PARTICLES,
        centerpiece,
        accents: normalizeCrystalGlobeAccents(inner.accents, centerpiece),
        plaqueText: normalizeCrystalGlobePlaqueText(inner.plaqueText)
      }
    }
  } catch {
    // 异常 getter / Proxy 等极端输入：按经典信物渲染，绝不让纪念册因模板字段崩溃
    return null
  }
}

/** 从称号 DTO（可能来自旧缓存、缺字段）解析水晶球配置；经典信物返回 `null` */
export function resolveUserTitleVisualConfig(
  title: { visualConfig?: unknown } | null | undefined
): KeepsakeVisualConfig | null {
  if (!title) return null
  return normalizeKeepsakeVisualConfig(title.visualConfig)
}

/** 深拷贝已归一化的视觉配置（缓存隔离用）；`null` / 缺省原样返回 */
export function cloneKeepsakeVisualConfig(
  config: KeepsakeVisualConfig | null | undefined
): KeepsakeVisualConfig | null | undefined {
  if (config === null || config === undefined) return config
  if (!isPlainRecord(config)) return null
  const inner = isPlainRecord(config.innerContent) ? config.innerContent : null
  return {
    ...config,
    innerContent: inner
      ? {
          ...config.innerContent,
          accents: Array.isArray(config.innerContent.accents)
            ? [...config.innerContent.accents]
            : []
        }
      : config.innerContent
  }
}
