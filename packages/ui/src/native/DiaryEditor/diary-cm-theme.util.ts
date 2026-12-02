import type { DiaryCmTheme } from '../../shared/diary-codemirror/types'
import type { useNativeTheme } from '../theme'

export interface NativeDiaryCmTheme extends DiaryCmTheme {
  textTertiary?: string
  textOnPrimary?: string
  bgSecondary?: string
  bgSurfaceRaised?: string
  borderMuted?: string
  borderControl?: string
  borderStrong?: string
  error?: string
  selectionBg?: string
  selectionFg?: string
}

/** 将 RN 主题色映射为 WebView CM 可用的 CSS 变量源（P-1） */
export function buildDiaryCmThemeFromNative(
  isDark: boolean,
  colors: ReturnType<typeof useNativeTheme>['colors'],
  fontScale = 1,
  headingColors?: DiaryCmTheme['headingColors']
): NativeDiaryCmTheme {
  const rgb = colors.primaryRgb || '91, 168, 245'
  return {
    isDark,
    textPrimary: colors.textPrimary,
    textSecondary: colors.textSecondary,
    textTertiary: colors.textTertiary,
    textOnPrimary: colors.textOnPrimary,
    bgEditor: colors.bgSurface,
    bgSecondary: colors.bgSurfaceHigh,
    bgSurfaceRaised: colors.bgSurfaceRaised,
    borderColor: colors.borderSubtle,
    borderMuted: colors.borderMuted,
    borderControl: colors.borderControl,
    borderStrong: colors.borderStrong,
    primary: colors.primary,
    error: colors.error,
    selectionBg: isDark ? `rgba(${rgb}, 0.32)` : `rgba(${rgb}, 0.24)`,
    selectionFg: colors.textPrimary,
    tagColors: [colors.accentBlue, colors.accentGreen, colors.warning, colors.accentPurple],
    fontScale,
    ...(headingColors && Object.keys(headingColors).length > 0 ? { headingColors } : {})
  }
}
