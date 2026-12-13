import React, { useCallback, useMemo } from 'react'
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import {
  cancelAnimation,
  Easing,
  runOnJS,
  useSharedValue,
  withTiming,
  type SharedValue
} from 'react-native-reanimated'
import * as Haptics from 'expo-haptics'
import {
  clampDrawerProgress,
  computeDrawerSettleDuration,
  DRAWER_CLOSE_MS,
  DRAWER_OPEN_MS,
  DRAWER_SWIPE_FLING_MIN_TRANSLATION,
  DRAWER_SWIPE_OPEN_TRANSLATION,
  DRAWER_SWIPE_OPEN_VELOCITY,
  DRAWER_WIDTH,
  resolveDrawerOpenFromSwipe
} from './agent-drawer.motion'

const DRAWER_OPEN_EASE = Easing.out(Easing.cubic)
const DRAWER_CLOSE_EASE = Easing.out(Easing.cubic)

interface AgentDrawerSwipeZoneProps {
  enabled: boolean
  drawerProgressSv?: SharedValue<number>
  drawerTargetSv?: SharedValue<number>
  onDragStart?: () => void
  onOpen: () => void
  style?: StyleProp<ViewStyle>
  children: React.ReactNode
}

export const AgentDrawerSwipeZone: React.FC<AgentDrawerSwipeZoneProps> = React.memo(
  function AgentDrawerSwipeZone({
    enabled,
    drawerProgressSv,
    drawerTargetSv,
    onDragStart,
    onOpen,
    style,
    children
  }) {
    const dragStartProgressSv = useSharedValue(0)
    const isDraggingSv = useSharedValue(0)
    const hasDragStartHandler = Boolean(onDragStart)

    const handleDragStart = useCallback(() => {
      onDragStart?.()
    }, [onDragStart])

    const handleOpen = useCallback(() => {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
      onOpen()
    }, [onOpen])

    const panGesture = useMemo(
      () =>
        Gesture.Pan()
          .enabled(enabled)
          .activeOffsetX(20)
          .failOffsetX(-12)
          .failOffsetY([-28, 28])
          .onStart(() => {
            if (!drawerProgressSv || !drawerTargetSv) return
            if (drawerTargetSv.value === 1) return
            cancelAnimation(drawerProgressSv)
            dragStartProgressSv.value = drawerProgressSv.value
            isDraggingSv.value = 1
            if (hasDragStartHandler) {
              runOnJS(handleDragStart)()
            }
          })
          .onUpdate((event) => {
            if (!drawerProgressSv || isDraggingSv.value !== 1) return
            drawerProgressSv.value = clampDrawerProgress(
              dragStartProgressSv.value + event.translationX / DRAWER_WIDTH
            )
          })
          .onEnd((event) => {
            if (!drawerProgressSv || !drawerTargetSv) {
              const shouldOpen =
                event.translationX >= DRAWER_SWIPE_OPEN_TRANSLATION ||
                (event.translationX >= DRAWER_SWIPE_FLING_MIN_TRANSLATION &&
                  event.velocityX >= DRAWER_SWIPE_OPEN_VELOCITY)
              if (shouldOpen) {
                runOnJS(handleOpen)()
              }
              return
            }
            if (isDraggingSv.value !== 1) return
            isDraggingSv.value = 0
            const progress = drawerProgressSv.value
            const shouldOpen = resolveDrawerOpenFromSwipe(
              progress,
              event.translationX,
              event.velocityX
            )
            if (shouldOpen) {
              drawerTargetSv.value = 1
              const duration = computeDrawerSettleDuration(progress, 1, DRAWER_OPEN_MS)
              drawerProgressSv.value =
                duration > 0 ? withTiming(1, { duration, easing: DRAWER_OPEN_EASE }) : 1
              runOnJS(handleOpen)()
              return
            }
            drawerTargetSv.value = 0
            const duration = computeDrawerSettleDuration(progress, 0, DRAWER_CLOSE_MS)
            drawerProgressSv.value =
              duration > 0 ? withTiming(0, { duration, easing: DRAWER_CLOSE_EASE }) : 0
          })
          .onFinalize(() => {
            if (!drawerProgressSv || !drawerTargetSv || isDraggingSv.value !== 1) return
            isDraggingSv.value = 0
            const target: 0 | 1 = drawerTargetSv.value === 1 ? 1 : 0
            const duration = computeDrawerSettleDuration(
              drawerProgressSv.value,
              target,
              target === 1 ? DRAWER_OPEN_MS : DRAWER_CLOSE_MS
            )
            drawerProgressSv.value =
              duration > 0
                ? withTiming(target, {
                    duration,
                    easing: target === 1 ? DRAWER_OPEN_EASE : DRAWER_CLOSE_EASE
                  })
                : target
          }),
      [
        enabled,
        drawerProgressSv,
        drawerTargetSv,
        dragStartProgressSv,
        isDraggingSv,
        hasDragStartHandler,
        handleDragStart,
        handleOpen
      ]
    )

    return (
      <GestureDetector gesture={panGesture}>
        <View style={[styles.container, style]}>{children}</View>
      </GestureDetector>
    )
  }
)

const styles = StyleSheet.create({
  container: {
    flex: 1
  }
})
