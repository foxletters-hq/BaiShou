import React, { useId } from 'react'
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native'
import Svg, { Defs, LinearGradient, Polygon, Rect, Stop } from 'react-native-svg'
import { useTranslation } from 'react-i18next'
import { type BaiShouCloudTitleStylePreset, type BaiShouCloudUserTitleDto } from '@baishou/shared'
import { useNativeTheme } from '../theme'
import { mobileTypography, sharedTokens } from '../../theme/tokens'
import {
  resolveCloudUserTitleLabel,
  resolveCloudUserTitlePreset,
  resolveKeepsakeSeasonPalette
} from '../../shared/keepsake-season-palette'

export interface NativeCloudUserTitleBadgeProps {
  title?: Pick<BaiShouCloudUserTitleDto, 'label' | 'stylePreset' | 'i18nKey'> | null
  label?: string | null
  i18nKey?: string | null
  stylePreset?: BaiShouCloudTitleStylePreset | string | null
  size?: 'sm' | 'md'
  style?: StyleProp<ViewStyle>
  testID?: string
}

export const CloudUserTitleBadge: React.FC<NativeCloudUserTitleBadgeProps> = ({
  title,
  label,
  i18nKey,
  stylePreset,
  size = 'sm',
  style,
  testID = 'cloud-user-title-badge'
}) => {
  const { t } = useTranslation()
  const { isDark } = useNativeTheme()
  const rawId = useId()
  const gradId = `titleRibbon_${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`

  const effectiveI18nKey = title?.i18nKey ?? i18nKey
  const resolvedLabel = resolveCloudUserTitleLabel(
    {
      label: title?.label ?? label,
      i18nKey: effectiveI18nKey
    },
    t
  )
  if (!resolvedLabel) return null

  const preset = resolveCloudUserTitlePreset({
    stylePreset: title?.stylePreset ?? stylePreset,
    i18nKey: effectiveI18nKey
  })
  const palette = resolveKeepsakeSeasonPalette(preset, isDark)
  const [stop0, stop1, stop2] = palette.gradientStops

  return (
    <View
      testID={testID}
      accessibilityRole="text"
      accessibilityLabel={resolvedLabel}
      style={[
        styles.badge,
        size === 'md' ? styles.badgeMd : null,
        {
          backgroundColor: palette.badgeBg,
          borderColor: palette.borderColor
        },
        style
      ]}
    >
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <Svg width="100%" height="100%" viewBox="0 0 160 32" preserveAspectRatio="none">
          <Defs>
            <LinearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
              <Stop offset={stop0.offset} stopColor={stop0.color} stopOpacity={stop0.opacity} />
              <Stop offset={stop1.offset} stopColor={stop1.color} stopOpacity={stop1.opacity} />
              <Stop offset={stop2.offset} stopColor={stop2.color} stopOpacity={stop2.opacity} />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="160" height="32" fill={`url(#${gradId})`} />
          <Polygon
            points="56,0 78,0 60,32 38,32"
            fill={palette.sheenColor}
            fillOpacity={palette.sheenWideOpacity}
          />
          <Polygon
            points="85,0 93,0 75,32 67,32"
            fill={palette.sheenColor}
            fillOpacity={palette.sheenThinOpacity}
          />
          <Rect
            x="0"
            y="0"
            width="160"
            height="1.2"
            fill="#FFFFFF"
            fillOpacity={palette.innerHighlightOpacity}
          />
        </Svg>
      </View>

      <View
        style={[
          styles.gem,
          size === 'md' ? styles.gemMd : null,
          { backgroundColor: palette.iconColor }
        ]}
      />
      <Text
        style={[styles.label, size === 'md' ? styles.labelMd : null, { color: palette.textColor }]}
        numberOfLines={1}
      >
        {resolvedLabel}
      </Text>
    </View>
  )
}

const styles = StyleSheet.create({
  badge: {
    position: 'relative',
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus,
    paddingHorizontal: sharedTokens.spacing.smPlus,
    paddingVertical: sharedTokens.spacing.xxs,
    borderRadius: sharedTokens.radius.full,
    borderWidth: 1,
    maxWidth: 208,
    flexShrink: 0,
    overflow: 'hidden'
  },
  badgeMd: {
    paddingHorizontal: sharedTokens.spacing.mdTight,
    paddingVertical: sharedTokens.spacing.xs
  },
  gem: {
    width: 4.5,
    height: 4.5,
    borderRadius: 1,
    transform: [{ rotate: '45deg' }],
    opacity: 0.88,
    flexShrink: 0
  },
  gemMd: {
    width: 5,
    height: 5
  },
  label: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '500',
    letterSpacing: 0.2,
    flexShrink: 1
  },
  labelMd: {
    fontWeight: '600'
  }
})
