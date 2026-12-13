import {
  DEFAULT_CRYSTAL_GLOBE_BACKGROUND_COLOR,
  DEFAULT_CRYSTAL_GLOBE_FOREGROUND_COLOR,
  normalizeKeepsakeHexColor
} from '@baishou/shared'

/**
 * 插画固有色：与主题无关的「物体本色」（木纹、象牙琴键、胡萝卜、奶茶等）。
 * 页面层的表面 / 文字颜色仍只走主题语义变量；这里只服务于水晶球内部插画。
 */
export const CRYSTAL_GLOBE_INTRINSIC_COLORS = {
  ink: '#2B2233',
  carrot: '#F28C38',
  carrotDark: '#C9631C',
  twig: '#6B4A2F',
  blush: '#F9A8B8',
  snowWhite: '#FFFFFF',
  snowShade: '#D6E2F0',
  woodLight: '#D39A62',
  wood: '#A0643A',
  woodDark: '#6E4224',
  gold: '#E9C46A',
  goldLight: '#FFF1BF',
  goldDark: '#B8892E',
  ivory: '#FAF6EC',
  ivoryShade: '#E4DCCB',
  pianoBlack: '#1E1B24',
  pianoBlackLight: '#4A4458',
  spruce: '#EDC07F',
  spruceDark: '#C88E4E',
  synthBody: '#24303A',
  synthBodyLight: '#3A4A57',
  metal: '#C3CCD6',
  metalDark: '#6B7682',
  milkTea: '#D9A877',
  milkTeaDark: '#B07A4C',
  cream: '#F6E7D2',
  coconut: '#FFFDF5',
  pine: '#2F6B4F',
  pineLight: '#4C8F6D',
  pineDark: '#1D4534',
  trunk: '#7A5233',
  rock: '#5E5869',
  rockLight: '#8C849A',
  rockDark: '#363140',
  shadow: '#000000',
  white: '#FFFFFF'
} as const

export type CrystalGlobeIntrinsicColor = keyof typeof CRYSTAL_GLOBE_INTRINSIC_COLORS

/** 由 foreground / background 派生的颜色角色 */
export interface CrystalGlobeDerivedColors {
  fg: string
  fgLight: string
  fgSoft: string
  fgDark: string
  fgDeep: string
  bg: string
  bgLight: string
  bgDeep: string
  bgGlow: string
  floorSnow: string
  floorSnowShade: string
  crystalLight: string
  crystal: string
  crystalDark: string
  baseLight: string
  baseMid: string
  baseDark: string
  plaqueLight: string
  plaqueDark: string
  plaqueText: string
  bubbleWater: string
}

export type CrystalGlobeDerivedRole = keyof CrystalGlobeDerivedColors
export type CrystalGlobeColorRole = CrystalGlobeDerivedRole | CrystalGlobeIntrinsicColor

export interface CrystalGlobePalette extends CrystalGlobeDerivedColors {
  /** `true` 表示前景色偏亮（用于铭牌文字对比判断） */
  isForegroundLight: boolean
}

interface Rgb {
  r: number
  g: number
  b: number
}

function hexToRgb(hex: string): Rgb {
  const clean = hex.replace('#', '')
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16)
  }
}

function channelToHex(value: number): string {
  const clamped = Math.max(0, Math.min(255, Math.round(value)))
  return clamped.toString(16).padStart(2, '0').toUpperCase()
}

function rgbToHex({ r, g, b }: Rgb): string {
  return `#${channelToHex(r)}${channelToHex(g)}${channelToHex(b)}`
}

/** 在两色之间线性混合：`t = 0` 返回 `a`，`t = 1` 返回 `b`；非法输入按黑色处理 */
export function mixCrystalGlobeColor(a: string, b: string, t: number): string {
  const ca = hexToRgb(normalizeKeepsakeHexColor(a) ?? '#000000')
  const cb = hexToRgb(normalizeKeepsakeHexColor(b) ?? '#000000')
  const k = Math.max(0, Math.min(1, t))
  return rgbToHex({
    r: ca.r + (cb.r - ca.r) * k,
    g: ca.g + (cb.g - ca.g) * k,
    b: ca.b + (cb.b - ca.b) * k
  })
}

/** WCAG 相对亮度（0~1） */
export function getCrystalGlobeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(normalizeKeepsakeHexColor(hex) ?? '#000000')
  const lin = (c: number) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

const WHITE = '#FFFFFF'
const BLACK = '#000000'

/** 由前景色 / 后景色派生水晶球完整调色板（纯函数，非法输入回退契约默认色） */
export function deriveCrystalGlobePalette(
  foregroundColor: string,
  backgroundColor: string
): CrystalGlobePalette {
  const fg = normalizeKeepsakeHexColor(foregroundColor) ?? DEFAULT_CRYSTAL_GLOBE_FOREGROUND_COLOR
  const bg = normalizeKeepsakeHexColor(backgroundColor) ?? DEFAULT_CRYSTAL_GLOBE_BACKGROUND_COLOR
  const fgLight = mixCrystalGlobeColor(fg, WHITE, 0.45)
  const plaqueLight = mixCrystalGlobeColor(fg, WHITE, 0.62)
  const plaqueDark = mixCrystalGlobeColor(fg, BLACK, 0.12)
  const plaqueLum =
    (getCrystalGlobeLuminance(plaqueLight) + getCrystalGlobeLuminance(plaqueDark)) / 2
  return {
    fg,
    fgLight,
    fgSoft: mixCrystalGlobeColor(fg, WHITE, 0.78),
    fgDark: mixCrystalGlobeColor(fg, BLACK, 0.32),
    fgDeep: mixCrystalGlobeColor(fg, BLACK, 0.62),
    bg,
    bgLight: mixCrystalGlobeColor(bg, fg, 0.3),
    bgDeep: mixCrystalGlobeColor(bg, BLACK, 0.45),
    bgGlow: mixCrystalGlobeColor(mixCrystalGlobeColor(bg, fg, 0.55), WHITE, 0.12),
    floorSnow: mixCrystalGlobeColor(WHITE, fg, 0.06),
    floorSnowShade: mixCrystalGlobeColor(mixCrystalGlobeColor(WHITE, bg, 0.22), fg, 0.12),
    crystalLight: mixCrystalGlobeColor(fg, WHITE, 0.55),
    crystal: fg,
    crystalDark: mixCrystalGlobeColor(fg, bg, 0.55),
    baseLight: mixCrystalGlobeColor(mixCrystalGlobeColor(bg, fg, 0.22), WHITE, 0.08),
    baseMid: mixCrystalGlobeColor(bg, BLACK, 0.28),
    baseDark: mixCrystalGlobeColor(bg, BLACK, 0.58),
    plaqueLight,
    plaqueDark,
    plaqueText:
      plaqueLum > 0.36
        ? mixCrystalGlobeColor(fg, BLACK, 0.72)
        : mixCrystalGlobeColor(fg, WHITE, 0.9),
    bubbleWater: mixCrystalGlobeColor(fgLight, WHITE, 0.35),
    isForegroundLight: getCrystalGlobeLuminance(fg) > 0.45
  }
}

/** 解析颜色角色为具体 `#RRGGBB`；未知角色回退前景色 */
export function resolveCrystalGlobeColorRole(role: string, palette: CrystalGlobePalette): string {
  if (Object.prototype.hasOwnProperty.call(CRYSTAL_GLOBE_INTRINSIC_COLORS, role)) {
    return CRYSTAL_GLOBE_INTRINSIC_COLORS[role as CrystalGlobeIntrinsicColor]
  }
  if (Object.prototype.hasOwnProperty.call(palette, role)) {
    const derived = palette[role as CrystalGlobeDerivedRole]
    if (typeof derived === 'string') return derived
  }
  return palette.fg
}
