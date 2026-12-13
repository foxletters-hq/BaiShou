import React, { useCallback, useEffect, useRef } from 'react'
import { LayoutChangeEvent, StyleSheet, View } from 'react-native'
import Animated, {
  cancelAnimation,
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming
} from 'react-native-reanimated'

export type CollapsibleHeightAnimation = 'spring' | 'ease'

/** 与 SettingsExpansionTile / web collapse 一致的缓动曲线 */
export const COLLAPSIBLE_EASE = Easing.bezier(0.4, 0, 0.2, 1)

/**
 * 展开稳定态使用的纯数值 maxHeight 上限。
 * 保持动画属性始终为数值（不向 Reanimated 4 返回 'auto'，也不切换 position: absolute/relative），
 * 避免 Fabric + Reanimated 4 settledProps 回写或页面失活重载时把高度冲回 0 引发折起与三次闪烁。
 */
export const COLLAPSIBLE_UNBOUNDED_MAX_HEIGHT = 100000

/** spring（damping 22 / stiffness 180 / mass 0.8）实际收敛约 750ms，兜底定时须晚于收敛时间 */
const SPRING_SETTLE_FALLBACK_MS = 900

const SPRING_CONFIG = {
  damping: 22,
  stiffness: 180,
  mass: 0.8,
  overshootClamping: true
} as const

export interface CollapsibleHeightProps {
  expanded: boolean
  children: React.ReactNode
  /** spring：弹性分组；ease：设置页折叠 / 聊天气泡附属块 / MCP 等（对齐 desktop 0.3s ease） */
  animation?: CollapsibleHeightAnimation
  durationMs?: number
}

/**
 * 展开/收起高度动画。
 * - 内容容器始终处于正常文档流（width: '100%', flexShrink: 0），绝不在 absolute/relative 间切换；
 * - 外层仅在 UI 线程以纯数值动画 `maxHeight`（0 ↔ 实测高度 ↔ UNBOUNDED），动画期间与收敛态零 React setState；
 * - 展开完成后在 UI 线程同步切到 UNBOUNDED，使内层嵌套折叠项能原生 60/120fps 自然撑开。
 */
export const CollapsibleHeight: React.FC<CollapsibleHeightProps> = ({
  expanded,
  children,
  animation = 'spring',
  durationMs = 300
}) => {
  const instantMode = durationMs <= 0
  const animatedMaxHeight = useSharedValue(expanded ? COLLAPSIBLE_UNBOUNDED_MAX_HEIGHT : 0)
  const latestMeasuredHeightRef = useRef(0)
  const prevExpandedRef = useRef(expanded)
  const isInitialMountRef = useRef(true)
  const isSettledExpandedRef = useRef(expanded)
  const pendingExpandRef = useRef(false)
  const expandGenRef = useRef(0)
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearSettleTimer = useCallback(() => {
    if (settleTimerRef.current) {
      clearTimeout(settleTimerRef.current)
      settleTimerRef.current = null
    }
  }, [])

  const markExpandSettled = useCallback(
    (gen: number) => {
      if (gen !== expandGenRef.current || !prevExpandedRef.current) {
        return
      }
      clearSettleTimer()
      pendingExpandRef.current = false
      isSettledExpandedRef.current = true
    },
    [clearSettleTimer]
  )

  const startExpandAnimation = useCallback(
    (targetHeight: number) => {
      clearSettleTimer()
      pendingExpandRef.current = false
      isSettledExpandedRef.current = false

      const currentGen = ++expandGenRef.current
      cancelAnimation(animatedMaxHeight)

      const onComplete = (finished?: boolean) => {
        'worklet'
        if (finished) {
          animatedMaxHeight.value = COLLAPSIBLE_UNBOUNDED_MAX_HEIGHT
          runOnJS(markExpandSettled)(currentGen)
        }
      }

      if (animation === 'ease') {
        animatedMaxHeight.value = withTiming(
          targetHeight,
          {
            duration: durationMs,
            easing: COLLAPSIBLE_EASE
          },
          onComplete
        )
      } else {
        animatedMaxHeight.value = withSpring(targetHeight, SPRING_CONFIG, onComplete)
      }

      // 仅在降级/测试环境丢失 UI 线程 onComplete 时兜底释放上限，延迟须晚于真实动画结束
      const fallbackMs =
        animation === 'ease'
          ? durationMs + 80
          : Math.max(durationMs + 80, SPRING_SETTLE_FALLBACK_MS)
      settleTimerRef.current = setTimeout(() => {
        if (currentGen !== expandGenRef.current || !prevExpandedRef.current) return
        animatedMaxHeight.value = COLLAPSIBLE_UNBOUNDED_MAX_HEIGHT
        markExpandSettled(currentGen)
      }, fallbackMs)
    },
    [animatedMaxHeight, animation, clearSettleTimer, durationMs, markExpandSettled]
  )

  const onContentLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const nextHeight = Math.ceil(event.nativeEvent.layout.height)
      if (nextHeight <= 0) return
      if (Math.abs(nextHeight - latestMeasuredHeightRef.current) <= 1) return

      latestMeasuredHeightRef.current = nextHeight

      if (instantMode) {
        animatedMaxHeight.value = prevExpandedRef.current ? COLLAPSIBLE_UNBOUNDED_MAX_HEIGHT : 0
        isSettledExpandedRef.current = prevExpandedRef.current
        pendingExpandRef.current = false
        return
      }

      // 仅当此前因 keepMounted=false 尚未测得高度而挂起展开时，补发唯一一次展开动画
      if (prevExpandedRef.current && pendingExpandRef.current) {
        startExpandAnimation(nextHeight)
      }
    },
    [animatedMaxHeight, instantMode, startExpandAnimation]
  )

  useEffect(() => {
    if (instantMode) {
      clearSettleTimer()
      cancelAnimation(animatedMaxHeight)
      expandGenRef.current += 1
      pendingExpandRef.current = false
      isSettledExpandedRef.current = expanded
      animatedMaxHeight.value = expanded ? COLLAPSIBLE_UNBOUNDED_MAX_HEIGHT : 0
      prevExpandedRef.current = expanded
      isInitialMountRef.current = false
      return
    }

    if (isInitialMountRef.current) {
      isInitialMountRef.current = false
      prevExpandedRef.current = expanded
      isSettledExpandedRef.current = expanded
      pendingExpandRef.current = false
      animatedMaxHeight.value = expanded ? COLLAPSIBLE_UNBOUNDED_MAX_HEIGHT : 0
      return
    }

    if (prevExpandedRef.current === expanded) {
      return
    }
    prevExpandedRef.current = expanded

    if (!expanded) {
      clearSettleTimer()
      expandGenRef.current += 1
      pendingExpandRef.current = false
      cancelAnimation(animatedMaxHeight)

      const measured = latestMeasuredHeightRef.current
      if (measured > 0 && (isSettledExpandedRef.current || animatedMaxHeight.value > measured)) {
        animatedMaxHeight.value = measured
      }
      isSettledExpandedRef.current = false

      if (animation === 'ease') {
        animatedMaxHeight.value = withTiming(0, {
          duration: durationMs,
          easing: COLLAPSIBLE_EASE
        })
      } else {
        animatedMaxHeight.value = withSpring(0, SPRING_CONFIG)
      }
      return
    }

    // expanded: false -> true
    const measured = latestMeasuredHeightRef.current
    if (measured > 0) {
      startExpandAnimation(measured)
      return
    }

    // 尚未测得内容高度（如 keepMounted={false} 首次挂载子内容），等待 onContentLayout 触发
    pendingExpandRef.current = true
    const currentGen = ++expandGenRef.current
    clearSettleTimer()
    const fallbackMs =
      animation === 'ease' ? durationMs + 80 : Math.max(durationMs + 80, SPRING_SETTLE_FALLBACK_MS)
    settleTimerRef.current = setTimeout(() => {
      if (currentGen !== expandGenRef.current || !prevExpandedRef.current) return
      if (!pendingExpandRef.current) return
      animatedMaxHeight.value = COLLAPSIBLE_UNBOUNDED_MAX_HEIGHT
      markExpandSettled(currentGen)
    }, fallbackMs)
  }, [
    animatedMaxHeight,
    animation,
    clearSettleTimer,
    durationMs,
    expanded,
    instantMode,
    markExpandSettled,
    startExpandAnimation
  ])

  useEffect(() => {
    return () => {
      clearSettleTimer()
      cancelAnimation(animatedMaxHeight)
    }
  }, [animatedMaxHeight, clearSettleTimer])

  const clipStyle = useAnimatedStyle(() => ({
    maxHeight: animatedMaxHeight.value
  }))

  return (
    <Animated.View
      style={[styles.clip, clipStyle]}
      collapsable={false}
      pointerEvents={expanded ? 'auto' : 'none'}
      accessibilityElementsHidden={!expanded}
      importantForAccessibility={expanded ? 'auto' : 'no-hide-descendants'}
    >
      <View
        onLayout={onContentLayout}
        pointerEvents={expanded ? 'auto' : 'none'}
        style={styles.content}
        collapsable={false}
      >
        {children}
      </View>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  clip: {
    // 使用 overflow: 'scroll'（而非 'hidden'）：
    // - Android ReactViewGroup 与 iOS BaseViewProps 均按 overflow !== 'visible' 做完全一致的视觉裁剪；
    // - 在 Yoga 列布局中，overflow: 'hidden' 叠加 maxHeight: 0 会把正常流子容器压成 0 导致首次展开前测不到真实高度、卡顿 380ms 后突然弹开；
    // - overflow: 'scroll' 会保留子容器的真实自然高度测量，使首次展开与异步数据加载后的高度切换都能从第 1 帧平滑动画。
    overflow: 'scroll',
    width: '100%'
  },
  content: {
    width: '100%',
    flexShrink: 0
  }
})
