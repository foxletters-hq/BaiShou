import React, { useRef } from 'react'
import { Animated, Platform, Pressable, StyleSheet, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { Plus } from 'lucide-react-native'
import { useNativeTheme } from '@baishou/ui/native'
import { sharedTokens } from '@baishou/ui/theme/tokens'

const FAB_SIZE = 58
const FAB_RADIUS = FAB_SIZE / 2
const FAB_PRESSED_SCALE = 0.93
const FAB_MARGIN_END = sharedTokens.spacing.lg
/** Tab 页内容区底部默认间距 */
const FAB_MARGIN_BOTTOM_DEFAULT = sharedTokens.spacing.lg
/** 当底部出现待整理状态栏时，自动向上抬升避让状态条（高度约 34px），避免重叠 */
const FAB_MARGIN_BOTTOM_WITH_STATUS = 52

export interface DiaryFabProps {
  onAddNew: () => void
  hasPendingStatus?: boolean
  bottomOffset?: number
}

export const DiaryFab: React.FC<DiaryFabProps> = ({
  onAddNew,
  hasPendingStatus = false,
  bottomOffset
}) => {
  const { t } = useTranslation()
  const { colors, isDark } = useNativeTheme()
  const pressScale = useRef(new Animated.Value(1)).current

  const handlePressIn = () => {
    Animated.spring(pressScale, {
      toValue: FAB_PRESSED_SCALE,
      speed: 40,
      bounciness: 4,
      useNativeDriver: true
    }).start()
  }

  const handlePressOut = () => {
    Animated.spring(pressScale, {
      toValue: 1,
      speed: 28,
      bounciness: 8,
      useNativeDriver: true
    }).start()
  }

  const fabShadowStyle = Platform.select({
    ios: {
      shadowColor: colors.primary,
      shadowOffset: { width: 0, height: 6 },
      shadowOpacity: isDark ? 0.42 : 0.34,
      shadowRadius: isDark ? 14 : 12
    },
    default: {
      elevation: 6,
      shadowColor: colors.primary
    }
  })

  const resolvedBottom =
    bottomOffset ?? (hasPendingStatus ? FAB_MARGIN_BOTTOM_WITH_STATUS : FAB_MARGIN_BOTTOM_DEFAULT)

  return (
    <View pointerEvents="box-none" style={[styles.wrap, { bottom: resolvedBottom }]}>
      <Animated.View style={{ transform: [{ scale: pressScale }] }}>
        <Pressable
          onPress={onAddNew}
          onPressIn={handlePressIn}
          onPressOut={handlePressOut}
          hitSlop={6}
          style={({ pressed }) => [
            styles.fab,
            {
              backgroundColor: colors.primary,
              borderColor: isDark ? colors.borderStrong : colors.bgGlassSurface,
              opacity: pressed ? 0.9 : 1
            },
            fabShadowStyle
          ]}
          accessibilityRole="button"
          accessibilityLabel={t('settings.write_diary_button')}
        >
          <Plus size={26} color={colors.textOnPrimary} strokeWidth={2.4} />
        </Pressable>
      </Animated.View>
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    right: FAB_MARGIN_END,
    alignItems: 'center'
  },
  fab: {
    width: FAB_SIZE,
    height: FAB_SIZE,
    borderRadius: FAB_RADIUS,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center'
  }
})
