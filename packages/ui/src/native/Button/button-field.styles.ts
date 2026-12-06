import { StyleSheet, type StyleProp, type TextStyle, type ViewStyle } from 'react-native'
import type { ButtonVariant } from 'heroui-native'
import type { lightColors } from '../../theme'
import { mobileControlTokens, mobileTypography, sharedTokens } from '../../theme/tokens'

type ThemeColors = typeof lightColors

/**
 * 移动端按钮三档尺寸：
 * - compact（sm，默认）：32，卡片次要操作、列表行内操作、无输入框的确认弹窗
 * - default（md）：40，与单行 Input 等高等圆角；凡区域内有输入框一律使用
 * - large（lg）：48，独占一行的大按钮
 * 同一表单 / 同一弹窗底栏 / 同一行内只使用一档。
 */
export type NativeButtonSizeTier = 'compact' | 'default' | 'large'

export function resolveButtonSizeTier(size?: string): NativeButtonSizeTier {
  if (size === 'md') return 'default'
  if (size === 'lg') return 'large'
  return 'compact'
}

export function isCompactButtonSize(size?: string): boolean {
  return resolveButtonSizeTier(size) === 'compact'
}

function getSizeTierStyle(tier: NativeButtonSizeTier): ViewStyle {
  switch (tier) {
    case 'default':
      return {
        height: mobileControlTokens.height,
        minHeight: mobileControlTokens.height,
        paddingHorizontal: sharedTokens.spacing.mdSnug,
        paddingVertical: 0,
        borderRadius: sharedTokens.radius.md,
        gap: 6,
        flexShrink: 0
      }
    case 'large':
      return {
        minHeight: mobileControlTokens.largeHeight,
        paddingHorizontal: 16,
        borderRadius: 24,
        gap: 8
      }
    default:
      return {
        minHeight: mobileControlTokens.compactHeight,
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 8,
        gap: 6,
        alignSelf: 'flex-start',
        flexShrink: 0
      }
  }
}

function flattenViewStyle(style: unknown): ViewStyle | undefined {
  if (!style || typeof style === 'boolean' || typeof style === 'string') return undefined
  if (typeof StyleSheet?.flatten === 'function') {
    const flattened = StyleSheet.flatten(style as StyleProp<ViewStyle>)
    return flattened && typeof flattened === 'object' ? flattened : undefined
  }
  const merged: ViewStyle = {}
  const visit = (item: unknown): void => {
    if (!item || typeof item !== 'object') return
    if (Array.isArray(item)) {
      for (const child of item) visit(child)
      return
    }
    Object.assign(merged, item)
  }
  visit(style)
  return merged
}

/**
 * 当调用方显式为 Button 传入弹性或撑满宽度样式（flex > 0、flexGrow > 0 或 width: '100%'）时，
 * 剥离兜底样式里与之冲突的 `flexShrink: 0` 与 `alignSelf: 'flex-start'`，
 * 避免在 Yoga（React Native Fabric）中出现等宽双按钮收缩锁死或宽度失衡。
 */
export function resolveHeroButtonRootStyleWithOverride(
  rootFallback: ViewStyle,
  overrideStyle?: unknown
): ViewStyle {
  const flat = flattenViewStyle(overrideStyle)
  if (!flat) return rootFallback
  const isFlexible =
    (typeof flat.flex === 'number' && flat.flex > 0) ||
    (typeof flat.flexGrow === 'number' && flat.flexGrow > 0) ||
    flat.width === '100%'
  if (!isFlexible) return rootFallback

  const next: ViewStyle = { ...rootFallback }
  if (flat.flexShrink === undefined) {
    delete next.flexShrink
  }
  if (flat.alignSelf === undefined) {
    delete next.alignSelf
  }
  return next
}

/** HeroUI Button 默认外观兜底，不依赖 Uniwind 是否生效 */
export function getHeroButtonRootStyle(
  colors: ThemeColors,
  variant: ButtonVariant,
  size?: string,
  brand = false
): ViewStyle {
  const base: ViewStyle = {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderCurve: 'continuous',
    ...getSizeTierStyle(resolveButtonSizeTier(size))
  }

  if (brand) {
    return {
      ...base,
      backgroundColor: colors.primary,
      borderWidth: 1,
      borderColor: colors.primary
    }
  }

  const surfaceOutline: ViewStyle = {
    ...base,
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: colors.borderControl
  }

  switch (variant) {
    case 'primary':
    case 'outline':
      return surfaceOutline
    case 'secondary':
    case 'tertiary':
      return { ...base, backgroundColor: colors.bgSurfaceHighest }
    case 'ghost':
      return { ...base, backgroundColor: 'transparent' }
    case 'danger':
      return { ...base, backgroundColor: colors.error }
    case 'danger-soft':
      return { ...base, backgroundColor: colors.errorContainer }
    default:
      return surfaceOutline
  }
}

export function getHeroButtonLabelStyle(
  colors: ThemeColors,
  variant: ButtonVariant,
  labelClassName?: string,
  fontFamily?: string,
  size?: string,
  brand = false
): TextStyle {
  const large = resolveButtonSizeTier(size) === 'large'
  const base: TextStyle = {
    fontSize: large ? mobileTypography.body.fontSize : mobileTypography.secondary.fontSize,
    fontWeight: brand || large ? '600' : '500',
    ...(fontFamily ? { fontFamily } : {})
  }

  if (brand) {
    return { ...base, color: colors.textOnPrimary }
  }

  if (labelClassName?.includes('text-danger')) {
    return { ...base, color: colors.error }
  }

  switch (variant) {
    case 'primary':
    case 'outline':
      return { ...base, color: colors.textPrimary }
    case 'danger':
      return { ...base, color: colors.onError ?? colors.textOnPrimary }
    case 'danger-soft':
      return { ...base, color: colors.onErrorContainer ?? colors.error }
    case 'ghost':
    case 'tertiary':
      return { ...base, color: colors.textPrimary }
    case 'secondary':
      return { ...base, color: colors.textPrimary }
    default:
      return { ...base, color: colors.textPrimary }
  }
}
