import React, { useId } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { Check, Plus } from 'lucide-react-native'
import Svg, { Circle, Defs, LinearGradient, Stop } from 'react-native-svg'
import { useNativeTheme } from '../theme'
import { sharedTokens } from '../../theme/tokens'
import { THEME_COLOR_DOT_SIZE } from './appearance-settings.styles'

/** 与桌面 custom-color-picker 一致：45° 炫彩渐变 + 几何居中图标 */
const GRADIENT_STOPS = [
  { offset: '0%', color: '#FF6B6B' },
  { offset: '38%', color: '#FFD93D' },
  { offset: '68%', color: '#4D96FF' },
  { offset: '100%', color: '#C77DFF' }
] as const

interface CustomThemeColorDotProps {
  isCustom: boolean
  seedColor: string
  active: boolean
  onPress: () => void
  accessibilityLabel?: string
}

export const CustomThemeColorDot: React.FC<CustomThemeColorDotProps> = ({
  isCustom,
  seedColor,
  active,
  onPress,
  accessibilityLabel
}) => {
  const { colors } = useNativeTheme()
  const gradientId = useId().replace(/:/g, '')

  return (
    <Pressable
      onPress={onPress}
      style={[
        styles.wrap,
        { borderColor: active ? colors.textPrimary : colors.borderStrong },
        active && styles.wrapActive
      ]}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected: active }}
    >
      {isCustom ? (
        <View style={[styles.solid, { backgroundColor: seedColor }]} />
      ) : (
        <Svg width={THEME_COLOR_DOT_SIZE} height={THEME_COLOR_DOT_SIZE} style={styles.svg}>
          <Defs>
            <LinearGradient id={gradientId} x1="0" y1="1" x2="1" y2="0">
              {GRADIENT_STOPS.map((stop) => (
                <Stop key={stop.offset} offset={stop.offset} stopColor={stop.color} />
              ))}
            </LinearGradient>
          </Defs>
          <Circle
            cx={THEME_COLOR_DOT_SIZE / 2}
            cy={THEME_COLOR_DOT_SIZE / 2}
            r={THEME_COLOR_DOT_SIZE / 2 - 1}
            fill={`url(#${gradientId})`}
          />
        </Svg>
      )}
      <View style={styles.iconWrap} pointerEvents="none">
        {isCustom ? (
          <Check size={15} strokeWidth={2.4} color={colors.textOnPrimary} />
        ) : (
          <Plus size={16} strokeWidth={2.4} color={colors.textOnPrimary} />
        )}
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  wrap: {
    width: THEME_COLOR_DOT_SIZE,
    height: THEME_COLOR_DOT_SIZE,
    borderRadius: sharedTokens.radius.full,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderStyle: 'dashed',
    overflow: 'hidden'
  },
  wrapActive: {
    borderWidth: 2,
    borderStyle: 'solid'
  },
  svg: {
    ...StyleSheet.absoluteFillObject
  },
  solid: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: sharedTokens.radius.full
  },
  iconWrap: {
    width: 16,
    height: 16,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1
  }
})
