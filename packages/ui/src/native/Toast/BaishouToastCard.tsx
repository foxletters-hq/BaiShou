import React, { useCallback, useEffect, useRef } from 'react'
import { Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react-native'
import type { LucideProps } from 'lucide-react-native'
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming
} from 'react-native-reanimated'
import { useNativeTheme } from '../theme'
import { DEFAULT_STROKE_WIDTH } from '../../shared/icons/icon-sizes'
import { mobileTypography, sharedTokens } from '../../theme/tokens'
import type { ToastType } from './toast-context'

export const TOAST_ENTER_MS = 300
export const TOAST_DISMISS_ANIM_MS = 200

const ICON_BY_TYPE: Record<ToastType, React.ComponentType<LucideProps>> = {
  success: CircleCheck,
  error: CircleAlert,
  info: Info,
  warning: TriangleAlert
}

export interface BaishouToastCardProps {
  id: string
  message: string
  type: ToastType
  onHide: (id: string) => void
  onDismiss?: () => void
  topOffset?: number
  /** 在原生 Modal 窗口顶层渲染时提升 Android elevation，避免被卡片内部带海拔控件遮挡 */
  elevated?: boolean
  testID?: string
}

export const BaishouToastCard: React.FC<BaishouToastCardProps> = ({
  id,
  message,
  type,
  onHide,
  onDismiss,
  topOffset = 12,
  elevated = false,
  testID
}) => {
  const { colors } = useNativeTheme()
  const { width } = useWindowDimensions()
  const opacity = useSharedValue(0)
  const translateX = useSharedValue(360)
  const dismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    opacity.value = withTiming(1, {
      duration: TOAST_ENTER_MS,
      easing: Easing.out(Easing.cubic)
    })
    translateX.value = withTiming(0, {
      duration: TOAST_ENTER_MS,
      easing: Easing.out(Easing.cubic)
    })
    return () => {
      if (dismissTimerRef.current) {
        clearTimeout(dismissTimerRef.current)
        dismissTimerRef.current = null
      }
    }
  }, [opacity, translateX])

  const animatedToastStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateX: translateX.value }]
  }))

  const handlePressToast = useCallback(() => {
    if (dismissTimerRef.current) return
    onDismiss?.()
    opacity.value = withTiming(0, {
      duration: TOAST_DISMISS_ANIM_MS,
      easing: Easing.in(Easing.cubic)
    })
    translateX.value = withTiming(360, {
      duration: TOAST_DISMISS_ANIM_MS,
      easing: Easing.in(Easing.cubic)
    })
    dismissTimerRef.current = setTimeout(() => {
      dismissTimerRef.current = null
      onHide(id)
    }, TOAST_DISMISS_ANIM_MS)
  }, [id, onDismiss, onHide, opacity, translateX])

  const toastMaxWidth = Math.min(width * 0.78, 360)
  const iconColorByType: Record<ToastType, string> = {
    success: colors.success,
    error: colors.error,
    info: colors.primary,
    warning: colors.warning
  }
  const Icon = ICON_BY_TYPE[type]

  return (
    <View
      collapsable={false}
      style={[
        styles.toastRow,
        {
          width,
          top: topOffset
        }
      ]}
      pointerEvents="box-none"
    >
      <Animated.View collapsable={false} style={[{ maxWidth: toastMaxWidth }, animatedToastStyle]}>
        <Pressable
          testID={testID}
          accessibilityRole="alert"
          onPress={handlePressToast}
          style={[
            styles.toast,
            elevated && Platform.OS === 'android' ? styles.androidElevated : null,
            {
              backgroundColor: colors.bgSurface,
              borderColor: colors.borderMuted
            }
          ]}
        >
          <Icon size={18} color={iconColorByType[type]} strokeWidth={DEFAULT_STROKE_WIDTH} />
          <Text style={[styles.message, { color: colors.textPrimary }]}>{message}</Text>
        </Pressable>
      </Animated.View>
    </View>
  )
}

const styles = StyleSheet.create({
  toastRow: {
    position: 'absolute',
    left: 0,
    flexDirection: 'row',
    justifyContent: 'flex-end',
    paddingRight: sharedTokens.spacing.md
  },
  toast: {
    borderCurve: 'continuous',
    borderRadius: sharedTokens.radius.md,
    borderWidth: 1,
    paddingHorizontal: sharedTokens.spacing.md,
    paddingVertical: sharedTokens.spacing.mdTight,
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.sm,
    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.15,
        shadowRadius: 16
      },
      default: {}
    })
  },
  androidElevated: {
    elevation: 12
  },
  message: {
    flexShrink: 1,
    fontSize: mobileTypography.secondary.fontSize,
    lineHeight: 20,
    fontWeight: '500'
  }
})
