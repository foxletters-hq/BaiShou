import React, { useEffect, useMemo, useRef, useState } from 'react'
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'
import Animated, {
  cancelAnimation,
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue
} from 'react-native-reanimated'
import {
  getChatOverBackgroundMetaTextStyle,
  type ChatOverBackgroundTone
} from '../../shared/chat-over-background-meta.style'
import { mobileTypography, sharedTokens } from '../../theme/tokens'
import { useNativeTheme } from '../theme'

const SHIMMER_CYCLE_MS = 1500
const SHIMMER_BAND_RADIUS = 0.36
const SHIMMER_BEAM_START = -0.22
const SHIMMER_BEAM_SPAN = 1.44
const DEFAULT_FADE_IN_MS = 100
const DEFAULT_FADE_OUT_MS = 130

export function computeShimmerLoadingIntensity(charPos: number, progress: number): number {
  'worklet'
  const beamCenter = SHIMMER_BEAM_START + progress * SHIMMER_BEAM_SPAN
  const dist = Math.abs(charPos - beamCenter)
  if (dist >= SHIMMER_BAND_RADIUS) return 0
  return 0.5 * (1 + Math.cos((dist / SHIMMER_BAND_RADIUS) * Math.PI))
}

export interface ShimmerLoadingPalette {
  baseColor: string
  highlightColor: string
  baseOpacity: number
  highlightOpacity: number
}

export function resolveShimmerLoadingPalette(params: {
  isDark: boolean
  hasChatBackground?: boolean
  metaTone?: ChatOverBackgroundTone | null
  colors: {
    textPrimary: string
    textSecondary: string
    textTertiary: string
    textOnPrimary: string
    bgSurfaceHighest: string
  }
}): ShimmerLoadingPalette {
  const { isDark, hasChatBackground = false, metaTone, colors } = params
  if (hasChatBackground) {
    const resolvedTone: ChatOverBackgroundTone = metaTone || 'dark'
    const metaColor = getChatOverBackgroundMetaTextStyle(resolvedTone)?.color
    if (resolvedTone === 'light') {
      return {
        baseColor: typeof metaColor === 'string' ? metaColor : colors.textPrimary,
        highlightColor: colors.textOnPrimary,
        baseOpacity: 0.65,
        highlightOpacity: 0.92
      }
    }
    const overDarkColor = typeof metaColor === 'string' ? metaColor : colors.textOnPrimary
    return {
      baseColor: overDarkColor,
      highlightColor: overDarkColor,
      baseOpacity: 0.46,
      highlightOpacity: 1
    }
  }

  if (isDark) {
    return {
      baseColor: colors.textTertiary,
      highlightColor: colors.textPrimary,
      baseOpacity: 0.68,
      highlightOpacity: 1
    }
  }

  return {
    baseColor: colors.textSecondary,
    highlightColor: colors.bgSurfaceHighest,
    baseOpacity: 0.74,
    highlightOpacity: 1
  }
}

interface ShimmerCharProps {
  char: string
  index: number
  total: number
  progress: SharedValue<number>
  palette: ShimmerLoadingPalette
}

/**
 * 单色流光字符（深色聊天背景等 baseColor === highlightColor 场景）：
 * 仅驱动 opacity，避免 Android Fabric 对 Animated.Text.color 每帧触发 ShadowTree::commit 与 ReactTextView.setText。
 */
const ShimmerSingleChar = React.memo(function ShimmerSingleChar({
  char,
  index,
  total,
  progress,
  palette
}: ShimmerCharProps) {
  const charPos = total > 1 ? index / (total - 1) : 0.5
  const { baseColor, baseOpacity, highlightOpacity } = palette

  const animatedOpacityStyle = useAnimatedStyle(() => {
    const intensity = computeShimmerLoadingIntensity(charPos, progress.value)
    return {
      opacity: baseOpacity + (highlightOpacity - baseOpacity) * intensity
    }
  }, [baseOpacity, highlightOpacity, charPos])

  return (
    <Animated.Text
      accessible={false}
      importantForAccessibility="no"
      style={[styles.char, { color: baseColor }, animatedOpacityStyle]}
    >
      {char}
    </Animated.Text>
  )
})

/**
 * 双色流光字符：
 * 将底色与高光色拆成两层静态 color 的 Animated.Text，通过纯 GPU opacity 交叉淡化实现同款流光，
 * 彻底规避 Reanimated/Fabric 动画化 Text color 引发的每帧全树 Yoga 布局与文本重建。
 */
const ShimmerDualChar = React.memo(function ShimmerDualChar({
  char,
  index,
  total,
  progress,
  palette
}: ShimmerCharProps) {
  const charPos = total > 1 ? index / (total - 1) : 0.5
  const { baseColor, highlightColor, baseOpacity, highlightOpacity } = palette

  const baseAnimatedStyle = useAnimatedStyle(() => {
    const intensity = computeShimmerLoadingIntensity(charPos, progress.value)
    return {
      opacity: baseOpacity * (1 - intensity)
    }
  }, [baseOpacity, charPos])

  const highlightAnimatedStyle = useAnimatedStyle(() => {
    const intensity = computeShimmerLoadingIntensity(charPos, progress.value)
    return {
      opacity: highlightOpacity * intensity
    }
  }, [highlightOpacity, charPos])

  return (
    <View
      style={styles.charSlot}
      accessible={false}
      importantForAccessibility="no-hide-descendants"
    >
      <Animated.Text
        accessible={false}
        importantForAccessibility="no"
        style={[styles.char, { color: baseColor }, baseAnimatedStyle]}
      >
        {char}
      </Animated.Text>
      <Animated.Text
        accessible={false}
        importantForAccessibility="no"
        style={[styles.char, styles.charOverlay, { color: highlightColor }, highlightAnimatedStyle]}
      >
        {char}
      </Animated.Text>
    </View>
  )
})

export interface ShimmerLoadingTextProps {
  /** 是否可见，默认 true */
  visible?: boolean
  /** 居中展示的单行提示文案 */
  label: string
  /** 布局模式：'overlay' 绝对定位铺满父容器；'inline' 占满 flex 容器居中 */
  mode?: 'overlay' | 'inline'
  /** 底部视觉偏移（如聊天输入栏或编辑器工具栏高度），让文字位于内容区正中 */
  bottomOffset?: number
  /** 是否叠在自定义聊天背景图上 */
  hasChatBackground?: boolean
  /** 自定义背景图亮度反色提示 */
  metaTone?: ChatOverBackgroundTone | null
  /** 淡入时长（ms），默认 100；传 0 首帧即完全显示 */
  fadeInMs?: number
  /** 淡出时长（ms），默认 130 */
  fadeOutMs?: number
  /** 额外容器样式（如背景遮罩色） */
  style?: StyleProp<ViewStyle>
  testID?: string
}

/**
 * 居中单行流光加载提示：
 * 使用 Reanimated UI 线程逐字符 Hann 窗连续高光扫过，适配深浅主题与自定义背景图。
 */
export const ShimmerLoadingText = React.memo(function ShimmerLoadingText({
  visible = true,
  label,
  mode = 'overlay',
  bottomOffset = 0,
  hasChatBackground = false,
  metaTone,
  fadeInMs = DEFAULT_FADE_IN_MS,
  fadeOutMs = DEFAULT_FADE_OUT_MS,
  style,
  testID
}: ShimmerLoadingTextProps) {
  const { colors, isDark } = useNativeTheme()
  const [rendered, setRendered] = useState(visible)
  const renderedRef = useRef(visible)
  const containerOpacity = useSharedValue(visible && fadeInMs <= 0 ? 1 : 0)
  const shimmerProgress = useSharedValue(0)

  const chars = useMemo(() => Array.from(label), [label])
  const palette = useMemo(
    () =>
      resolveShimmerLoadingPalette({
        isDark,
        hasChatBackground,
        metaTone,
        colors
      }),
    [isDark, hasChatBackground, metaTone, colors]
  )

  useEffect(() => {
    if (visible) {
      if (!renderedRef.current) {
        renderedRef.current = true
        setRendered(true)
      }
      cancelAnimation(containerOpacity)
      if (fadeInMs <= 0) {
        containerOpacity.value = 1
      } else {
        containerOpacity.value = withTiming(1, {
          duration: fadeInMs,
          easing: Easing.out(Easing.quad)
        })
      }
      cancelAnimation(shimmerProgress)
      shimmerProgress.value = 0
      shimmerProgress.value = withRepeat(
        withTiming(1, {
          duration: SHIMMER_CYCLE_MS,
          easing: Easing.linear
        }),
        -1,
        false
      )
      return undefined
    }

    if (!renderedRef.current) return undefined

    let settled = false
    const finishHide = () => {
      if (settled) return
      settled = true
      renderedRef.current = false
      cancelAnimation(shimmerProgress)
      setRendered(false)
    }

    cancelAnimation(containerOpacity)
    if (fadeOutMs <= 0) {
      containerOpacity.value = 0
      finishHide()
      return undefined
    }

    containerOpacity.value = withTiming(
      0,
      {
        duration: fadeOutMs,
        easing: Easing.out(Easing.quad)
      },
      (finished) => {
        if (finished) runOnJS(finishHide)()
      }
    )

    const safetyTimer = setTimeout(finishHide, fadeOutMs + 60)
    return () => {
      settled = true
      clearTimeout(safetyTimer)
    }
  }, [visible, fadeInMs, fadeOutMs, containerOpacity, shimmerProgress])

  useEffect(() => {
    return () => {
      cancelAnimation(containerOpacity)
      cancelAnimation(shimmerProgress)
    }
  }, [containerOpacity, shimmerProgress])

  const containerAnimatedStyle = useAnimatedStyle(() => ({
    opacity: containerOpacity.value
  }))

  if (!rendered) return null

  const CharComponent =
    palette.baseColor === palette.highlightColor ? ShimmerSingleChar : ShimmerDualChar

  return (
    <Animated.View
      testID={testID}
      pointerEvents="none"
      accessible
      accessibilityRole="text"
      accessibilityLabel={label}
      style={[
        mode === 'overlay' ? styles.overlay : styles.inline,
        bottomOffset > 0 ? { paddingBottom: bottomOffset } : null,
        style,
        containerAnimatedStyle
      ]}
    >
      <View style={styles.row}>
        {chars.map((char, index) => (
          <CharComponent
            key={`${index}:${char}`}
            char={char}
            index={index}
            total={chars.length}
            progress={shimmerProgress}
            palette={palette}
          />
        ))}
      </View>
    </Animated.View>
  )
})

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: sharedTokens.spacing.lg
  },
  inline: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: sharedTokens.spacing.lg
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'nowrap'
  },
  charSlot: {
    position: 'relative'
  },
  charOverlay: {
    ...StyleSheet.absoluteFillObject
  },
  char: {
    fontSize: mobileTypography.body.fontSize,
    lineHeight: mobileTypography.body.lineHeight,
    fontWeight: '500',
    letterSpacing: 0.4,
    includeFontPadding: false
  }
})
