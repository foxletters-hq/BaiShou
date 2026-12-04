import {
  clearCachedKeepsakes,
  DEFAULT_KEEPSAKES_TICKETS_PAGE_SIZE,
  formatKeepsakeExLibrisLine,
  formatKeepsakeFirstMetDotDate,
  formatKeepsakeTicketPlanSummary,
  getCachedKeepsakes,
  isKeepsakePaymentOrderTicket,
  normalizeBaiShouCloudTitleStylePreset,
  normalizeKeepsakesPagination,
  normalizeKeepsakesQuery,
  patchCachedKeepsakes,
  resolveCloudUserTitleDescription,
  resolveCloudUserTitleLabel,
  resolveCloudUserTitlePreset,
  resolveKeepsakeSeasonName,
  setCachedKeepsakes,
  type BaiShouCloudTitleStylePreset
} from '@baishou/shared'

export {
  clearCachedKeepsakes,
  DEFAULT_KEEPSAKES_TICKETS_PAGE_SIZE,
  formatKeepsakeExLibrisLine,
  formatKeepsakeFirstMetDotDate,
  formatKeepsakeTicketPlanSummary,
  getCachedKeepsakes,
  isKeepsakePaymentOrderTicket,
  normalizeKeepsakesPagination,
  normalizeKeepsakesQuery,
  patchCachedKeepsakes,
  resolveCloudUserTitleDescription,
  resolveCloudUserTitleLabel,
  resolveCloudUserTitlePreset,
  resolveKeepsakeSeasonName,
  setCachedKeepsakes
}

export interface KeepsakeLeatherTheme {
  accentColor: string
  titleAccentColor: string
  parchmentBg: string
  borderColor: string
  innerFrameColor: string
  cornerColor: string
  softBadgeBg: string
  gradientStops: readonly [KeepsakeGradientStop, KeepsakeGradientStop, KeepsakeGradientStop]
}

const LIGHT_LEATHER_THEME: KeepsakeLeatherTheme = {
  accentColor: '#8B5E3C',
  titleAccentColor: '#7C5333',
  parchmentBg: '#FAF6F0',
  borderColor: '#E6D8C8',
  innerFrameColor: 'rgba(139, 94, 60, 0.22)',
  cornerColor: '#8B5E3C',
  softBadgeBg: 'rgba(139, 94, 60, 0.09)',
  gradientStops: [
    { offset: '0%', color: '#FDFBF7', opacity: 1 },
    { offset: '56%', color: '#FAF6F0', opacity: 1 },
    { offset: '100%', color: '#F3ECE1', opacity: 1 }
  ]
}

const DARK_LEATHER_THEME: KeepsakeLeatherTheme = {
  accentColor: '#D4A373',
  titleAccentColor: '#E2BC93',
  parchmentBg: 'rgba(212, 163, 115, 0.09)',
  borderColor: 'rgba(212, 163, 115, 0.34)',
  innerFrameColor: 'rgba(212, 163, 115, 0.22)',
  cornerColor: '#C89B6E',
  softBadgeBg: 'rgba(212, 163, 115, 0.14)',
  gradientStops: [
    { offset: '0%', color: '#D4A373', opacity: 0.14 },
    { offset: '56%', color: '#8B5E3C', opacity: 0.09 },
    { offset: '100%', color: '#1C1F26', opacity: 0.94 }
  ]
}

export function resolveKeepsakeLeatherTheme(isDark: boolean): KeepsakeLeatherTheme {
  return isDark ? DARK_LEATHER_THEME : LIGHT_LEATHER_THEME
}

export interface KeepsakeGradientStop {
  offset: string
  color: string
  opacity: number
}

export interface KeepsakeSeasonPalette {
  preset: BaiShouCloudTitleStylePreset
  badgeBg: string
  surfaceTint: string
  borderColor: string
  textColor: string
  iconColor: string
  stampColor: string
  pedestalBg: string
  pedestalBorder: string
  gradientStops: readonly [KeepsakeGradientStop, KeepsakeGradientStop, KeepsakeGradientStop]
  sheenColor: string
  sheenWideOpacity: number
  sheenThinOpacity: number
  innerHighlightOpacity: number
  slashPatternColor: string
  slashPatternOpacity: number
}

const LIGHT_SEASON_PALETTES: Record<BaiShouCloudTitleStylePreset, KeepsakeSeasonPalette> = {
  pure: {
    preset: 'pure',
    badgeBg: '#F4F6FB',
    surfaceTint: 'rgba(226, 232, 240, 0.42)',
    borderColor: 'rgba(148, 163, 184, 0.44)',
    textColor: '#334155',
    iconColor: '#64748B',
    stampColor: 'rgba(100, 116, 139, 0.56)',
    pedestalBg: '#F3F5FA',
    pedestalBorder: 'rgba(148, 163, 184, 0.28)',
    gradientStops: [
      { offset: '0%', color: '#FFFFFF', opacity: 1 },
      { offset: '52%', color: '#F3F6FB', opacity: 1 },
      { offset: '100%', color: '#E5ECF6', opacity: 1 }
    ],
    sheenColor: '#FFFFFF',
    sheenWideOpacity: 0.9,
    sheenThinOpacity: 0.72,
    innerHighlightOpacity: 0.95,
    slashPatternColor: '#94A3B8',
    slashPatternOpacity: 0.11
  },
  sakura: {
    preset: 'sakura',
    badgeBg: '#FFEAF1',
    surfaceTint: 'rgba(244, 143, 177, 0.10)',
    borderColor: 'rgba(224, 114, 154, 0.40)',
    textColor: '#9D2F56',
    iconColor: '#D45683',
    stampColor: 'rgba(186, 62, 108, 0.52)',
    pedestalBg: 'rgba(253, 236, 243, 0.65)',
    pedestalBorder: 'rgba(224, 114, 154, 0.26)',
    gradientStops: [
      { offset: '0%', color: '#FFF8FA', opacity: 1 },
      { offset: '52%', color: '#FFE8F0', opacity: 1 },
      { offset: '100%', color: '#FBD5E5', opacity: 1 }
    ],
    sheenColor: '#FFFFFF',
    sheenWideOpacity: 0.68,
    sheenThinOpacity: 0.5,
    innerHighlightOpacity: 0.88,
    slashPatternColor: '#DB6690',
    slashPatternOpacity: 0.1
  },
  breeze: {
    preset: 'breeze',
    badgeBg: '#E2F7EF',
    surfaceTint: 'rgba(16, 185, 129, 0.085)',
    borderColor: 'rgba(24, 168, 132, 0.38)',
    textColor: '#0D654E',
    iconColor: '#169373',
    stampColor: 'rgba(15, 118, 92, 0.52)',
    pedestalBg: 'rgba(226, 247, 239, 0.62)',
    pedestalBorder: 'rgba(24, 168, 132, 0.24)',
    gradientStops: [
      { offset: '0%', color: '#F4FBF8', opacity: 1 },
      { offset: '52%', color: '#E0F7EE', opacity: 1 },
      { offset: '100%', color: '#C7EFE0', opacity: 1 }
    ],
    sheenColor: '#FFFFFF',
    sheenWideOpacity: 0.68,
    sheenThinOpacity: 0.5,
    innerHighlightOpacity: 0.88,
    slashPatternColor: '#10A37F',
    slashPatternOpacity: 0.09
  },
  amber: {
    preset: 'amber',
    badgeBg: '#FEF2CC',
    surfaceTint: 'rgba(245, 158, 11, 0.09)',
    borderColor: 'rgba(217, 130, 18, 0.38)',
    textColor: '#8A480B',
    iconColor: '#C97316',
    stampColor: 'rgba(168, 92, 16, 0.52)',
    pedestalBg: 'rgba(254, 244, 214, 0.65)',
    pedestalBorder: 'rgba(217, 130, 18, 0.24)',
    gradientStops: [
      { offset: '0%', color: '#FFFDF6', opacity: 1 },
      { offset: '52%', color: '#FEF1C9', opacity: 1 },
      { offset: '100%', color: '#FDE29B', opacity: 1 }
    ],
    sheenColor: '#FFFFFF',
    sheenWideOpacity: 0.72,
    sheenThinOpacity: 0.54,
    innerHighlightOpacity: 0.9,
    slashPatternColor: '#D97706',
    slashPatternOpacity: 0.09
  },
  serene: {
    preset: 'serene',
    badgeBg: '#E4F1FE',
    surfaceTint: 'rgba(91, 168, 245, 0.09)',
    borderColor: 'rgba(68, 144, 222, 0.38)',
    textColor: '#1B558C',
    iconColor: '#3982CA',
    stampColor: 'rgba(34, 102, 170, 0.52)',
    pedestalBg: 'rgba(230, 243, 254, 0.65)',
    pedestalBorder: 'rgba(68, 144, 222, 0.24)',
    gradientStops: [
      { offset: '0%', color: '#F7FBFF', opacity: 1 },
      { offset: '52%', color: '#E3F1FE', opacity: 1 },
      { offset: '100%', color: '#CCE4FC', opacity: 1 }
    ],
    sheenColor: '#FFFFFF',
    sheenWideOpacity: 0.72,
    sheenThinOpacity: 0.54,
    innerHighlightOpacity: 0.9,
    slashPatternColor: '#3A88D5',
    slashPatternOpacity: 0.09
  }
}

const DARK_SEASON_PALETTES: Record<BaiShouCloudTitleStylePreset, KeepsakeSeasonPalette> = {
  pure: {
    preset: 'pure',
    badgeBg: 'rgba(226, 232, 240, 0.16)',
    surfaceTint: 'rgba(226, 232, 240, 0.09)',
    borderColor: 'rgba(226, 232, 240, 0.40)',
    textColor: '#F8FAFC',
    iconColor: '#E2E8F0',
    stampColor: 'rgba(226, 232, 240, 0.50)',
    pedestalBg: 'rgba(248, 250, 252, 0.05)',
    pedestalBorder: 'rgba(226, 232, 240, 0.22)',
    gradientStops: [
      { offset: '0%', color: '#F8FAFC', opacity: 0.23 },
      { offset: '52%', color: '#CBD5E1', opacity: 0.15 },
      { offset: '100%', color: '#93C5FD', opacity: 0.18 }
    ],
    sheenColor: '#FFFFFF',
    sheenWideOpacity: 0.18,
    sheenThinOpacity: 0.12,
    innerHighlightOpacity: 0.28,
    slashPatternColor: '#E2E8F0',
    slashPatternOpacity: 0.08
  },
  sakura: {
    preset: 'sakura',
    badgeBg: 'rgba(244, 143, 177, 0.18)',
    surfaceTint: 'rgba(244, 143, 177, 0.11)',
    borderColor: 'rgba(249, 168, 212, 0.38)',
    textColor: '#FCE7F3',
    iconColor: '#F9A8D4',
    stampColor: 'rgba(249, 168, 212, 0.52)',
    pedestalBg: 'rgba(244, 143, 177, 0.07)',
    pedestalBorder: 'rgba(249, 168, 212, 0.22)',
    gradientStops: [
      { offset: '0%', color: '#FBCFE8', opacity: 0.22 },
      { offset: '52%', color: '#F472B6', opacity: 0.15 },
      { offset: '100%', color: '#EC4899', opacity: 0.2 }
    ],
    sheenColor: '#FFFFFF',
    sheenWideOpacity: 0.15,
    sheenThinOpacity: 0.1,
    innerHighlightOpacity: 0.22,
    slashPatternColor: '#F9A8D4',
    slashPatternOpacity: 0.08
  },
  breeze: {
    preset: 'breeze',
    badgeBg: 'rgba(52, 211, 153, 0.17)',
    surfaceTint: 'rgba(52, 211, 153, 0.10)',
    borderColor: 'rgba(110, 231, 183, 0.36)',
    textColor: '#D1FAE5',
    iconColor: '#6EE7B7',
    stampColor: 'rgba(110, 231, 183, 0.50)',
    pedestalBg: 'rgba(52, 211, 153, 0.07)',
    pedestalBorder: 'rgba(110, 231, 183, 0.22)',
    gradientStops: [
      { offset: '0%', color: '#A7F3D0', opacity: 0.2 },
      { offset: '52%', color: '#34D399', opacity: 0.14 },
      { offset: '100%', color: '#14B8A6', opacity: 0.19 }
    ],
    sheenColor: '#FFFFFF',
    sheenWideOpacity: 0.15,
    sheenThinOpacity: 0.1,
    innerHighlightOpacity: 0.22,
    slashPatternColor: '#6EE7B7',
    slashPatternOpacity: 0.08
  },
  amber: {
    preset: 'amber',
    badgeBg: 'rgba(245, 158, 11, 0.18)',
    surfaceTint: 'rgba(245, 158, 11, 0.11)',
    borderColor: 'rgba(251, 191, 36, 0.38)',
    textColor: '#FEF3C7',
    iconColor: '#FCD34D',
    stampColor: 'rgba(251, 191, 36, 0.52)',
    pedestalBg: 'rgba(245, 158, 11, 0.07)',
    pedestalBorder: 'rgba(251, 191, 36, 0.22)',
    gradientStops: [
      { offset: '0%', color: '#FDE68A', opacity: 0.21 },
      { offset: '52%', color: '#F59E0B', opacity: 0.14 },
      { offset: '100%', color: '#D97706', opacity: 0.19 }
    ],
    sheenColor: '#FFFFFF',
    sheenWideOpacity: 0.15,
    sheenThinOpacity: 0.1,
    innerHighlightOpacity: 0.22,
    slashPatternColor: '#FCD34D',
    slashPatternOpacity: 0.08
  },
  serene: {
    preset: 'serene',
    badgeBg: 'rgba(96, 165, 250, 0.18)',
    surfaceTint: 'rgba(96, 165, 250, 0.11)',
    borderColor: 'rgba(147, 197, 253, 0.38)',
    textColor: '#E0F2FE',
    iconColor: '#7DD3FC',
    stampColor: 'rgba(147, 197, 253, 0.52)',
    pedestalBg: 'rgba(96, 165, 250, 0.07)',
    pedestalBorder: 'rgba(147, 197, 253, 0.22)',
    gradientStops: [
      { offset: '0%', color: '#BAE6FD', opacity: 0.21 },
      { offset: '52%', color: '#60A5FA', opacity: 0.14 },
      { offset: '100%', color: '#38BDF8', opacity: 0.19 }
    ],
    sheenColor: '#FFFFFF',
    sheenWideOpacity: 0.15,
    sheenThinOpacity: 0.1,
    innerHighlightOpacity: 0.22,
    slashPatternColor: '#7DD3FC',
    slashPatternOpacity: 0.08
  }
}

export function resolveKeepsakeSeasonPalette(
  rawPreset: unknown,
  isDark: boolean
): KeepsakeSeasonPalette {
  const preset = normalizeBaiShouCloudTitleStylePreset(rawPreset)
  return isDark ? DARK_SEASON_PALETTES[preset] : LIGHT_SEASON_PALETTES[preset]
}
