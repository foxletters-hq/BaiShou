import { StyleSheet, type StyleProp, type TextStyle, type ViewStyle } from 'react-native'
import type { lightColors } from '../../theme'
import { mobileControlTokens, mobileTypography, sharedTokens } from '../../theme/tokens'

type ThemeColors = typeof lightColors

/** 多行文本域默认高度（对齐 HeroUI TextArea 的 h-32 = 128px） */
export const DEFAULT_TEXTAREA_HEIGHT = 128

/** 输入框统一无阴影（覆盖 HeroUI primary 默认的 ios:shadow-field / android:shadow-sm） */
export const NO_SHADOW_INPUT_STYLE: TextStyle = {
  shadowColor: 'transparent',
  shadowOffset: { width: 0, height: 0 },
  shadowOpacity: 0,
  shadowRadius: 0,
  elevation: 0,
  boxShadow: 'none'
}

/** 移动端 Input 默认场域外观（12px 圆角对齐卡片与设置项选择器 + 1px 描边），不依赖 Uniwind 是否生效 */
export function getHeroInputFieldStyle(
  colors: ThemeColors,
  options?: { multiline?: boolean; compact?: boolean; height?: number }
): TextStyle {
  const isSingleLine = !options?.multiline
  const singleLineHeight =
    options?.multiline || options?.compact
      ? undefined
      : (options?.height ?? mobileControlTokens.height)
  return {
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: colors.borderControl,
    borderRadius: sharedTokens.radius.md,
    borderCurve: 'continuous',
    fontSize: mobileTypography.body.fontSize,
    ...(singleLineHeight != null
      ? {
          height: singleLineHeight,
          minHeight: singleLineHeight,
          maxHeight: singleLineHeight
        }
      : null),
    width: options?.compact ? undefined : '100%',
    paddingHorizontal: mobileControlTokens.inputPaddingHorizontal,
    ...(isSingleLine
      ? {
          paddingVertical: 0,
          textAlignVertical: 'center' as const,
          includeFontPadding: false
        }
      : {
          paddingVertical: sharedTokens.spacing.smPlus
        }),
    color: colors.textPrimary,
    ...NO_SHADOW_INPUT_STYLE
  }
}

/**
 * 统一解析多行 textarea 高度，避免 HeroUI `h-32`（128px）与调用方 `minHeight`（如 160px）
 * 冲突导致 Android Fabric 下父容器只预留 128px 而输入框绘制更高、覆盖下方按钮。
 */
export function resolveTextAreaHeightStyle(style?: StyleProp<TextStyle>): TextStyle | undefined {
  const flat = StyleSheet.flatten(style)
  if (flat?.height != null || flat?.maxHeight != null) {
    return undefined
  }
  if (typeof flat?.minHeight === 'number') {
    return { height: flat.minHeight }
  }
  return { height: DEFAULT_TEXTAREA_HEIGHT }
}

export function isCompactInputStyle(style?: StyleProp<TextStyle>): boolean {
  const flat = StyleSheet.flatten(style)
  if (!flat) return false
  return flat.width != null || flat.maxWidth != null
}

export function getCompactTextFieldStyle(style?: StyleProp<TextStyle>): ViewStyle | undefined {
  const flat = StyleSheet.flatten(style)
  if (!flat?.width && !flat?.maxWidth) return undefined
  return {
    width: flat.width,
    maxWidth: flat.maxWidth,
    flexShrink: 0,
    alignSelf: 'flex-end'
  }
}
