import React, { useCallback, useEffect, useMemo, useRef } from 'react'
import { Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react-native'
import type { LucideProps } from 'lucide-react-native'
import { useToast } from 'heroui-native'
import type { ToastComponentProps } from 'heroui-native'
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming
} from 'react-native-reanimated'
import { useNativeTheme } from '../theme'
import { DEFAULT_STROKE_WIDTH } from '../../shared/icons/icon-sizes'
import { mobileTypography, sharedTokens } from '../../theme/tokens'
import {
  ToastContext,
  type ToastContextType,
  type ToastShowOptions,
  type ToastType
} from './toast-context'

export type { ToastShowOptions, ToastType } from './toast-context'
export { useNativeToast } from './toast-context'

const STATUS_TOAST_ID_PREFIX = 'baishou-status-toast'
const TOAST_ENTER_MS = 300
const TOAST_DISMISS_ANIM_MS = 200
/** hide('all') 后须等旧实例卸载缓冲再 show，避免连续弹出时的视图切换竞态 */
const TOAST_EXIT_MS = 220

const ICON_BY_TYPE: Record<ToastType, React.ComponentType<LucideProps>> = {
  success: CircleCheck,
  error: CircleAlert,
  info: Info,
  warning: TriangleAlert
}

function durationForType(type: ToastType): number {
  if (type === 'error') return 5000
  if (type === 'success') return 3000
  return 2000
}

type BaishouHeroToastProps = ToastComponentProps & {
  message: string
  type: ToastType
  onDismiss?: () => void
}

const BaishouHeroToast: React.FC<BaishouHeroToastProps> = ({
  id,
  message,
  type,
  hide,
  onDismiss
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
      hide(id)
    }, TOAST_DISMISS_ANIM_MS)
  }, [hide, id, onDismiss, opacity, translateX])

  const toastMaxWidth = Math.min(width * 0.7, 360) // 限制最大宽度为 70% 屏幕宽度
  const topPosition = 12 // 直接设定为原版经典偏移值，配合 InsetsContainer 的 safeArea paddingTop 实现完美高度
  const iconColorByType: Record<ToastType, string> = {
    success: colors.success,
    error: colors.error,
    info: colors.primary,
    warning: colors.warning
  }

  return (
    <View
      collapsable={false}
      style={[
        styles.toastRow,
        {
          width: width, // 宽度等于屏幕物理宽度，绕过第三方没有宽度的 bug 父容器
          top: topPosition
        }
      ]}
      pointerEvents="box-none"
    >
      <Animated.View
        collapsable={false}
        style={[{ maxWidth: toastMaxWidth }, animatedToastStyle]} // 仅设置最大宽度约束，实现自适应宽度
      >
        <Pressable
          onPress={handlePressToast}
          style={[
            styles.toast,
            {
              backgroundColor: colors.bgSurface,
              borderColor: colors.borderMuted
            }
          ]}
        >
          {(() => {
            const Icon = ICON_BY_TYPE[type]
            return (
              <Icon size={18} color={iconColorByType[type]} strokeWidth={DEFAULT_STROKE_WIDTH} />
            )
          })()}
          <Text style={[styles.message, { color: colors.textPrimary }]}>{message}</Text>
        </Pressable>
      </Animated.View>
    </View>
  )
}

/**
 * 桥接 HeroUI Native Toast，保留项目现有 `useNativeToast` 调用 API。
 */
export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { toast, isToastVisible } = useToast()
  // 使用 ref 持有最新 toast/isToastVisible 引用：hide('all') 后延迟 show 时，
  // heroui-native 的 toast.show 会闭合旧 render 的 toasts 数组，使用旧闭包与固定 id 会静默丢弃第二条 Toast。
  const toastRef = useRef(toast)
  const isToastVisibleRef = useRef(isToastVisible)
  const pendingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const syncShownPendingRef = useRef(false)
  const toastSeqRef = useRef(0)

  toastRef.current = toast
  isToastVisibleRef.current = isToastVisible

  useEffect(() => {
    if (isToastVisible) {
      syncShownPendingRef.current = false
    }
  }, [isToastVisible])

  useEffect(() => {
    return () => {
      if (pendingTimerRef.current) {
        clearTimeout(pendingTimerRef.current)
        pendingTimerRef.current = null
      }
    }
  }, [])

  const presentToast = useCallback(
    (message: string, type: ToastType = 'info', options?: ToastShowOptions) => {
      const duration = options?.duration ?? durationForType(type)
      const onDismiss = options?.onDismiss
      const hadPendingTimer = pendingTimerRef.current !== null
      if (pendingTimerRef.current) {
        clearTimeout(pendingTimerRef.current)
        pendingTimerRef.current = null
      }

      const showNext = () => {
        pendingTimerRef.current = null
        syncShownPendingRef.current = true
        const id = `${STATUS_TOAST_ID_PREFIX}-${++toastSeqRef.current}`
        toastRef.current.show({
          id,
          duration,
          component: (props) => (
            <BaishouHeroToast {...props} message={message} type={type} onDismiss={onDismiss} />
          )
        })
      }

      if (hadPendingTimer || isToastVisibleRef.current || syncShownPendingRef.current) {
        syncShownPendingRef.current = false
        toastRef.current.hide('all')
        pendingTimerRef.current = setTimeout(showNext, TOAST_EXIT_MS)
        return
      }

      showNext()
    },
    []
  )

  const ctx = useMemo<ToastContextType>(
    () => ({
      showToast: presentToast,
      showSuccess: (message, options) => presentToast(message, 'success', options),
      showError: (message, options) => presentToast(message, 'error', options),
      showInfo: (message, options) => presentToast(message, 'info', options),
      showWarning: (message, options) => presentToast(message, 'warning', options)
    }),
    [presentToast]
  )

  return <ToastContext.Provider value={ctx}>{children}</ToastContext.Provider>
}

const styles = StyleSheet.create({
  toastRow: {
    position: 'absolute',
    left: 0,
    flexDirection: 'row',
    justifyContent: 'flex-end',
    paddingRight: sharedTokens.spacing.md // 还原原版靠右 16px 边距
  },
  toast: {
    borderCurve: 'continuous',
    borderRadius: sharedTokens.radius.md, // 还原原版圆角
    borderWidth: 1,
    paddingHorizontal: sharedTokens.spacing.md, // 还原原版内边距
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
  message: {
    flexShrink: 1,
    fontSize: mobileTypography.secondary.fontSize,
    lineHeight: 20,
    fontWeight: '500'
  }
})
