import { useEffect, useMemo, type MutableRefObject } from 'react'
import { InteractionManager, Keyboard } from 'react-native'
import { Gesture } from 'react-native-gesture-handler'
import {
  cancelAnimation,
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue
} from 'react-native-reanimated'
import {
  clampDrawerProgress,
  computeDrawerSettleDuration,
  DRAWER_CLOSE_MS,
  DRAWER_OPEN_MS,
  DRAWER_PREWARM_DELAY_MS,
  DRAWER_WIDTH,
  resolveDrawerCloseFromSwipe
} from './agent-drawer.motion'

const DRAWER_OPEN_EASE = Easing.out(Easing.cubic)
const DRAWER_CLOSE_EASE = Easing.out(Easing.cubic)

export function dismissDrawerKeyboardIfVisible() {
  if (Keyboard.isVisible?.()) {
    Keyboard.dismiss()
  }
}

export function useAgentDrawerMotion(params: {
  visible: boolean
  warmed: boolean
  setWarmed: (warmed: boolean) => void
  hostActive: boolean
  drawerProgressSv?: SharedValue<number>
  drawerTargetSv?: SharedValue<number>
  closePendingRef: MutableRefObject<boolean>
  finishClose: () => void
  onClose: () => void
}) {
  const {
    visible,
    warmed,
    setWarmed,
    hostActive,
    drawerProgressSv,
    drawerTargetSv,
    closePendingRef,
    finishClose,
    onClose
  } = params

  const internalProgressSv = useSharedValue(0)
  const internalTargetSv = useSharedValue(0)
  const progressSv = drawerProgressSv ?? internalProgressSv
  const targetSv = drawerTargetSv ?? internalTargetSv
  const closeStartProgressSv = useSharedValue(1)
  const closeDraggingSv = useSharedValue(0)

  const overlayVisibilityStyle = useAnimatedStyle(() => ({
    opacity: progressSv.value > 0.001 ? 1 : 0
  }))

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: progressSv.value
  }))

  const drawerSlideStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: (progressSv.value - 1) * DRAWER_WIDTH }]
  }))

  // 伙伴页首帧交互稳定后在空闲期预热一次抽屉与会话列表，后续滑动/点按零冷挂载掉帧
  useEffect(() => {
    if (warmed || !hostActive) return
    let timer: ReturnType<typeof setTimeout> | null = null
    const task = InteractionManager.runAfterInteractions(() => {
      timer = setTimeout(() => {
        setWarmed(true)
      }, DRAWER_PREWARM_DELAY_MS)
    })
    return () => {
      task.cancel()
      if (timer) clearTimeout(timer)
    }
  }, [warmed, hostActive, setWarmed])

  useEffect(() => {
    if (!hostActive) {
      cancelAnimation(progressSv)
      targetSv.value = 0
      progressSv.value = 0
    }
  }, [hostActive, progressSv, targetSv])

  useEffect(() => {
    if (!warmed) return

    if (visible) {
      if (targetSv.value !== 1) {
        targetSv.value = 1
        cancelAnimation(progressSv)
        const duration = computeDrawerSettleDuration(progressSv.value, 1, DRAWER_OPEN_MS)
        progressSv.value = duration > 0 ? withTiming(1, { duration, easing: DRAWER_OPEN_EASE }) : 1
      }
      return
    }

    dismissDrawerKeyboardIfVisible()

    if (!closePendingRef.current && progressSv.value <= 0.001) {
      targetSv.value = 0
      return
    }

    let settled = false
    const completeClose = () => {
      if (settled) return
      settled = true
      finishClose()
    }

    if (targetSv.value !== 0) {
      targetSv.value = 0
      cancelAnimation(progressSv)
      const duration = computeDrawerSettleDuration(progressSv.value, 0, DRAWER_CLOSE_MS)
      if (duration > 0) {
        progressSv.value = withTiming(0, { duration, easing: DRAWER_CLOSE_EASE }, (finished) => {
          if (finished) runOnJS(completeClose)()
        })
      } else {
        progressSv.value = 0
        completeClose()
        return
      }
    }

    const fallbackTimer = setTimeout(completeClose, DRAWER_CLOSE_MS + 60)
    return () => {
      settled = true
      clearTimeout(fallbackTimer)
    }
  }, [visible, warmed, progressSv, targetSv, closePendingRef, finishClose])

  const closePanGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(visible && hostActive)
        .activeOffsetX(-20)
        .failOffsetX(12)
        .failOffsetY([-28, 28])
        .onStart(() => {
          cancelAnimation(progressSv)
          closeStartProgressSv.value = progressSv.value
          closeDraggingSv.value = 1
          runOnJS(dismissDrawerKeyboardIfVisible)()
        })
        .onUpdate((event) => {
          if (closeDraggingSv.value !== 1) return
          progressSv.value = clampDrawerProgress(
            closeStartProgressSv.value + event.translationX / DRAWER_WIDTH
          )
        })
        .onEnd((event) => {
          if (closeDraggingSv.value !== 1) return
          closeDraggingSv.value = 0
          const progress = progressSv.value
          const shouldClose = resolveDrawerCloseFromSwipe(
            progress,
            event.translationX,
            event.velocityX
          )
          if (shouldClose) {
            targetSv.value = 0
            const duration = computeDrawerSettleDuration(progress, 0, DRAWER_CLOSE_MS)
            if (duration > 0) {
              progressSv.value = withTiming(
                0,
                { duration, easing: DRAWER_CLOSE_EASE },
                (finished) => {
                  if (finished) runOnJS(finishClose)()
                }
              )
            } else {
              progressSv.value = 0
              runOnJS(finishClose)()
            }
            runOnJS(onClose)()
            return
          }
          targetSv.value = 1
          const duration = computeDrawerSettleDuration(progress, 1, DRAWER_OPEN_MS)
          progressSv.value =
            duration > 0 ? withTiming(1, { duration, easing: DRAWER_OPEN_EASE }) : 1
        })
        .onFinalize(() => {
          if (closeDraggingSv.value !== 1) return
          closeDraggingSv.value = 0
          const target: 0 | 1 = targetSv.value === 1 ? 1 : 0
          const duration = computeDrawerSettleDuration(
            progressSv.value,
            target,
            target === 1 ? DRAWER_OPEN_MS : DRAWER_CLOSE_MS
          )
          progressSv.value =
            duration > 0
              ? withTiming(target, {
                  duration,
                  easing: target === 1 ? DRAWER_OPEN_EASE : DRAWER_CLOSE_EASE
                })
              : target
        }),
    [
      visible,
      hostActive,
      progressSv,
      targetSv,
      closeStartProgressSv,
      closeDraggingSv,
      finishClose,
      onClose
    ]
  )

  return {
    overlayVisibilityStyle,
    backdropStyle,
    drawerSlideStyle,
    closePanGesture
  }
}
