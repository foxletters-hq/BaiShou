import { useCallback, useEffect, useRef, type MutableRefObject } from 'react'
import Animated, {
  runOnJS,
  scrollTo,
  useFrameCallback,
  useSharedValue,
  type AnimatedRef
} from 'react-native-reanimated'
import { stepSmoothScrollFrame } from './agent-chat-smooth-scroll.util'

interface UseAgentSmoothScrollFollowParams {
  animatedScrollRef?: AnimatedRef<Animated.ScrollView>
  lastScrollOffsetRef: MutableRefObject<number>
  lastProgrammaticScrollAtRef: MutableRefObject<number>
  suppressInterruptRef: MutableRefObject<number>
}

/**
 * 原生 UI 线程自主平滑滚动控制器：
 * 在 Reanimated useFrameCallback 中以 60/90/120Hz 原生刷新率推进临界阻尼弹簧并同步调用 scrollTo，
 * 完全不依赖 JS 线程帧调度，也不被 token 到达抖动或单行换行打断。
 */
export function useAgentSmoothScrollFollow({
  animatedScrollRef,
  lastScrollOffsetRef,
  lastProgrammaticScrollAtRef,
  suppressInterruptRef
}: UseAgentSmoothScrollFollowParams) {
  const activeSv = useSharedValue(0)
  const currentYSv = useSharedValue(0)
  const targetYSv = useSharedValue(0)
  const velocitySv = useSharedValue(0)
  const runTokenSv = useSharedValue(0)

  const runTokenRef = useRef(0)
  const needsReseedRef = useRef(true)
  const isMountedRef = useRef(false)
  const isActiveRef = useRef(false)
  const frameCallbackRef = useRef<{ setActive: (active: boolean) => void } | null>(null)

  const handleSettledOnJs = useCallback(
    (finalY: number, settledToken: number) => {
      if (settledToken !== runTokenRef.current) return
      isActiveRef.current = false
      lastScrollOffsetRef.current = finalY
      if (isMountedRef.current) {
        frameCallbackRef.current?.setActive(false)
      }
    },
    [lastScrollOffsetRef]
  )

  const handleFrame = useCallback(
    (frameInfo: { timeSincePreviousFrame: number | null }) => {
      'worklet'
      if (activeSv.value !== 1) return

      const dtSec =
        frameInfo.timeSincePreviousFrame != null && frameInfo.timeSincePreviousFrame > 0
          ? frameInfo.timeSincePreviousFrame / 1000
          : 1 / 60

      const step = stepSmoothScrollFrame({
        currentY: currentYSv.value,
        targetY: targetYSv.value,
        velocity: velocitySv.value,
        dtSec
      })

      currentYSv.value = step.nextY
      velocitySv.value = step.nextVelocity

      if (animatedScrollRef) {
        scrollTo(animatedScrollRef, 0, step.nextY, false)
      }

      if (step.settled) {
        activeSv.value = 0
        runOnJS(handleSettledOnJs)(step.nextY, runTokenSv.value)
      }
    },
    [activeSv, animatedScrollRef, currentYSv, handleSettledOnJs, runTokenSv, targetYSv, velocitySv]
  )

  const frameCallback = useFrameCallback(handleFrame, false)

  frameCallbackRef.current = frameCallback

  const stopSmoothFollow = useCallback(
    (reseedPosition = true) => {
      runTokenRef.current += 1
      runTokenSv.value = runTokenRef.current
      isActiveRef.current = false
      activeSv.value = 0
      velocitySv.value = 0
      if (reseedPosition) {
        needsReseedRef.current = true
      }
      frameCallback.setActive(false)
    },
    [activeSv, frameCallback, runTokenSv, velocitySv]
  )

  const isSmoothFollowActive = useCallback(() => isActiveRef.current, [])

  const updateSmoothFollowTarget = useCallback(
    (targetY: number, currentOffsetY: number): boolean => {
      if (!animatedScrollRef) return false
      const clampedTarget = Math.max(0, targetY)
      const clampedOffset = Math.max(0, currentOffsetY)

      runTokenRef.current += 1
      runTokenSv.value = runTokenRef.current
      lastProgrammaticScrollAtRef.current = Date.now()
      suppressInterruptRef.current = Math.max(suppressInterruptRef.current, 2)

      const wasActive = activeSv.value === 1
      if (!wasActive) {
        const shouldReseed =
          needsReseedRef.current || Math.abs(clampedOffset - currentYSv.value) > 8
        if (shouldReseed) {
          currentYSv.value = clampedOffset
          velocitySv.value = 0
          needsReseedRef.current = false
        }

        if (Math.abs(clampedTarget - currentYSv.value) <= 0.45 && Math.abs(velocitySv.value) <= 4) {
          isActiveRef.current = false
          return true
        }
      }

      isActiveRef.current = true
      targetYSv.value = clampedTarget
      activeSv.value = 1
      frameCallback.setActive(true)
      return true
    },
    [
      activeSv,
      animatedScrollRef,
      currentYSv,
      frameCallback,
      lastProgrammaticScrollAtRef,
      runTokenSv,
      suppressInterruptRef,
      targetYSv,
      velocitySv
    ]
  )

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
      isActiveRef.current = false
      activeSv.value = 0
      velocitySv.value = 0
      frameCallback.setActive(false)
    }
  }, [activeSv, frameCallback, velocitySv])

  return {
    updateSmoothFollowTarget,
    stopSmoothFollow,
    isSmoothFollowActive
  }
}
