import React, { useEffect } from 'react'
import { View, StyleSheet } from 'react-native'
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming
} from 'react-native-reanimated'
import { useNativeTheme } from '../theme'
import { sharedTokens } from '../../theme/tokens'

const WAVE_DURATION_MS = 900
const TWO_PI = Math.PI * 2
const PHASE_STEP = 0.9

/**
 * 对齐 desktop BouncingDotsIndicator：
 * 采用 Reanimated 单相位 UI 线程 worklet 驱动三点同步起伏，
 * 避免旧版 RN Animated.sequence 依赖 JS 线程 onComplete 回调导致发送大图或 SQLite 读写期间三点动画冻结。
 */
export function StreamingBubbleBouncingDots() {
  const { colors } = useNativeTheme()
  const phase = useSharedValue(0)

  useEffect(() => {
    phase.value = 0
    const linear = Easing?.linear ?? ((v: number) => v)
    const timed = withTiming(TWO_PI, { duration: WAVE_DURATION_MS, easing: linear })
    phase.value = typeof withRepeat === 'function' ? withRepeat(timed, -1, false) : timed
    return () => {
      if (typeof cancelAnimation === 'function') {
        cancelAnimation(phase)
      }
    }
  }, [phase])

  const dot0Style = useAnimatedStyle(() => {
    'worklet'
    const raw = Math.sin(phase.value)
    const lift = raw > 0 ? raw : 0
    return {
      opacity: 0.45 + 0.45 * lift,
      transform: [{ translateY: -6 * lift }]
    }
  })

  const dot1Style = useAnimatedStyle(() => {
    'worklet'
    const raw = Math.sin(phase.value - PHASE_STEP)
    const lift = raw > 0 ? raw : 0
    return {
      opacity: 0.45 + 0.45 * lift,
      transform: [{ translateY: -6 * lift }]
    }
  })

  const dot2Style = useAnimatedStyle(() => {
    'worklet'
    const raw = Math.sin(phase.value - PHASE_STEP * 2)
    const lift = raw > 0 ? raw : 0
    return {
      opacity: 0.45 + 0.45 * lift,
      transform: [{ translateY: -6 * lift }]
    }
  })

  const dotBase = { backgroundColor: colors.primary }

  return (
    <View style={styles.wrap}>
      <Animated.View style={[styles.dot, dotBase, dot0Style]} />
      <Animated.View style={[styles.dot, dotBase, dot1Style]} />
      <Animated.View style={[styles.dot, dotBase, dot2Style]} />
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 12,
    paddingVertical: sharedTokens.spacing.mdTight,
    paddingHorizontal: sharedTokens.spacing.xs,
    gap: sharedTokens.spacing.xsPlus
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: sharedTokens.radius.xs
  }
})
