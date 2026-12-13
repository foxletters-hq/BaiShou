import { useCallback, useEffect, useState } from 'react'
import { AppState, type AppStateStatus } from 'react-native'
import {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
  type SharedValue
} from 'react-native-reanimated'
import type { CrystalGlobeParticles } from '@baishou/shared'
import {
  buildCrystalGlobeShakeKeyframes,
  computeCrystalGlobeBoostTarget,
  CRYSTAL_GLOBE_BACK_LAYER_SPEED,
  CRYSTAL_GLOBE_BOB_BACK_MS,
  CRYSTAL_GLOBE_BOB_FRONT_MS,
  CRYSTAL_GLOBE_IDLE_SPIN_MS,
  CRYSTAL_GLOBE_PARTICLE_BOOST_MS,
  CRYSTAL_GLOBE_PARTICLE_LIFT_RATIO,
  CRYSTAL_GLOBE_PARTICLE_LIFT_SETTLE_MS,
  CRYSTAL_GLOBE_PARTICLE_LIFT_UP_MS,
  CRYSTAL_GLOBE_STARDUST_SPIN_MS,
  CRYSTAL_GLOBE_TWINKLE_BACK_MS,
  CRYSTAL_GLOBE_TWINKLE_FRONT_MS,
  resolveCrystalGlobeIdleParticleMode,
  shouldRunCrystalGlobeIdleMotion,
  shouldRunCrystalGlobeShake,
  wrapCrystalGlobeAngle
} from './crystal-globe-motion.utils'

const TWO_PI = Math.PI * 2

export interface UseCrystalGlobeMotionOptions {
  /** 粒子种类，用于决定空闲漂移形态（飘雪/星尘慢旋、水泡浮沉、音符轻摇）。 */
  particles: CrystalGlobeParticles
  /** 旋转支点（底座中心）相对组件垂直中心的像素偏移量。 */
  pivotOffsetY: number
  /** 球体直径（像素），用于按比例换算粒子漂浮与扬起幅度。 */
  sphereDiameter: number
  /** 调用方显式暂停空闲动画（屏幕失焦、弹窗不可见、切到其他页签等）。 */
  paused?: boolean
}

function useAppActive(): boolean {
  const [active, setActive] = useState(() => (AppState.currentState ?? 'active') === 'active')
  useEffect(() => {
    if (typeof AppState.addEventListener !== 'function') return
    const sub = AppState.addEventListener('change', (next: AppStateStatus) => {
      setActive(next === 'active')
    })
    return () => sub.remove()
  }, [])
  return active
}

function cancelAll(values: readonly SharedValue<number>[]): void {
  for (const shared of values) {
    cancelAnimation(shared)
  }
}

/**
 * 水晶球动效调度（纯 Reanimated GPU 变换，不逐帧改 SVG 属性）：
 * - 空闲态按粒子类型以极低功耗在 UI 线程驱动前后两层粒子视差运动；
 * - 轻点触发一次约 900ms 的 ±5.5° 阻尼摆动，同时粒子加速旋涡旋转并轻扬后自然回落；
 * - 暂停 / 屏幕失焦 / 系统减弱动效 / App 切后台 / 卸载时立即 `cancelAnimation`，零后台常驻开销。
 */
export function useCrystalGlobeMotion({
  particles,
  pivotOffsetY,
  sphereDiameter,
  paused
}: UseCrystalGlobeMotionOptions) {
  const reduceMotion = useReducedMotion()
  const appActive = useAppActive()
  const gate = { paused, reduceMotion, appActive }
  const idleRunning = shouldRunCrystalGlobeIdleMotion(gate)
  const shakeAllowed = shouldRunCrystalGlobeShake(gate)
  const idleMode = resolveCrystalGlobeIdleParticleMode(particles)

  const idleSpin = useSharedValue(0)
  const backSpin = useSharedValue(0)
  const floatPhase = useSharedValue(0)
  const backFloatPhase = useSharedValue(0)
  const twinklePhase = useSharedValue(0)
  const backTwinklePhase = useSharedValue(0)
  const boost = useSharedValue(0)
  const backBoost = useSharedValue(0)
  const lift = useSharedValue(0)
  const sway = useSharedValue(0)

  useEffect(() => {
    const idleChannels = [
      idleSpin,
      backSpin,
      floatPhase,
      backFloatPhase,
      twinklePhase,
      backTwinklePhase
    ]

    if (!idleRunning) {
      cancelAll(idleChannels)
      return
    }

    const startAngleLoop = (target: SharedValue<number>, durationMs: number) => {
      const from = wrapCrystalGlobeAngle(target.value)
      target.value = from
      target.value = withRepeat(
        withTiming(from + 360, { duration: durationMs, easing: Easing.linear }),
        -1,
        false
      )
    }

    const startPhaseLoop = (target: SharedValue<number>, durationMs: number) => {
      const from = Number.isFinite(target.value) ? target.value % TWO_PI : 0
      target.value = from
      target.value = withRepeat(
        withTiming(from + TWO_PI, { duration: durationMs, easing: Easing.linear }),
        -1,
        false
      )
    }

    cancelAll(idleChannels)

    if (idleMode === 'swirl' || idleMode === 'twinkle_swirl') {
      const frontMs =
        idleMode === 'twinkle_swirl' ? CRYSTAL_GLOBE_STARDUST_SPIN_MS : CRYSTAL_GLOBE_IDLE_SPIN_MS
      startAngleLoop(idleSpin, frontMs)
      startAngleLoop(backSpin, Math.round(frontMs / CRYSTAL_GLOBE_BACK_LAYER_SPEED))
      floatPhase.value = 0
      backFloatPhase.value = 0
      if (idleMode === 'twinkle_swirl') {
        startPhaseLoop(twinklePhase, CRYSTAL_GLOBE_TWINKLE_FRONT_MS)
        startPhaseLoop(backTwinklePhase, CRYSTAL_GLOBE_TWINKLE_BACK_MS)
      } else {
        twinklePhase.value = 0
        backTwinklePhase.value = 0
      }
    } else {
      idleSpin.value = 0
      backSpin.value = 0
      twinklePhase.value = 0
      backTwinklePhase.value = 0
      startPhaseLoop(floatPhase, CRYSTAL_GLOBE_BOB_FRONT_MS)
      startPhaseLoop(backFloatPhase, CRYSTAL_GLOBE_BOB_BACK_MS)
    }

    return () => {
      cancelAll(idleChannels)
    }
  }, [
    idleRunning,
    idleMode,
    idleSpin,
    backSpin,
    floatPhase,
    backFloatPhase,
    twinklePhase,
    backTwinklePhase
  ])

  useEffect(() => {
    if (shakeAllowed) return
    cancelAll([sway, boost, backBoost, lift])
    sway.value = 0
    boost.value = 0
    backBoost.value = 0
    lift.value = 0
  }, [shakeAllowed, sway, boost, backBoost, lift])

  useEffect(
    () => () => {
      cancelAll([
        idleSpin,
        backSpin,
        floatPhase,
        backFloatPhase,
        twinklePhase,
        backTwinklePhase,
        sway,
        boost,
        backBoost,
        lift
      ])
    },
    [
      idleSpin,
      backSpin,
      floatPhase,
      backFloatPhase,
      twinklePhase,
      backTwinklePhase,
      sway,
      boost,
      backBoost,
      lift
    ]
  )

  const shake = useCallback((): boolean => {
    if (!shakeAllowed) return false

    cancelAnimation(sway)
    sway.value = withSequence(
      ...buildCrystalGlobeShakeKeyframes().map((frame) =>
        withTiming(frame.angle, { duration: frame.duration, easing: Easing.inOut(Easing.sin) })
      )
    )

    cancelAnimation(boost)
    cancelAnimation(backBoost)
    const frontTarget = computeCrystalGlobeBoostTarget(boost.value)
    boost.value = frontTarget.from
    boost.value = withTiming(frontTarget.to, {
      duration: CRYSTAL_GLOBE_PARTICLE_BOOST_MS,
      easing: Easing.out(Easing.cubic)
    })

    const backTarget = computeCrystalGlobeBoostTarget(backBoost.value)
    backBoost.value = backTarget.from
    backBoost.value = withTiming(backTarget.to, {
      duration: Math.round(CRYSTAL_GLOBE_PARTICLE_BOOST_MS * 1.08),
      easing: Easing.out(Easing.cubic)
    })

    cancelAnimation(lift)
    const liftPx = Math.max(0, sphereDiameter) * CRYSTAL_GLOBE_PARTICLE_LIFT_RATIO
    lift.value = withSequence(
      withTiming(-liftPx, {
        duration: CRYSTAL_GLOBE_PARTICLE_LIFT_UP_MS,
        easing: Easing.out(Easing.quad)
      }),
      withTiming(0, {
        duration: CRYSTAL_GLOBE_PARTICLE_LIFT_SETTLE_MS,
        easing: Easing.inOut(Easing.quad)
      })
    )
    return true
  }, [shakeAllowed, sway, boost, backBoost, lift, sphereDiameter])

  /** 绕底座支点摆动：下移支点偏移 → 旋转 → 复位。 */
  const assemblyStyle = useAnimatedStyle(
    () => ({
      transform: [
        { translateY: pivotOffsetY },
        { rotate: `${sway.value}deg` },
        { translateY: -pivotOffsetY }
      ]
    }),
    [pivotOffsetY]
  )

  const bobAmplitudePx = Math.max(0, sphereDiameter) * 0.024
  const swayAmplitudePx = Math.max(0, sphereDiameter) * 0.016
  const isFloatBob = idleMode === 'float_bob'
  const isNoteSway = idleMode === 'note_sway'
  const isTwinkle = idleMode === 'twinkle_swirl'

  const frontParticlesStyle = useAnimatedStyle(() => {
    const floatY = isFloatBob || isNoteSway ? Math.sin(floatPhase.value) * bobAmplitudePx : 0
    const floatX = isFloatBob || isNoteSway ? Math.cos(floatPhase.value) * swayAmplitudePx : 0
    const noteTilt = isNoteSway ? Math.sin(floatPhase.value) * 5 : 0
    const angle = wrapCrystalGlobeAngle(idleSpin.value + boost.value) + noteTilt
    const opacity = isTwinkle ? 0.85 + 0.15 * Math.sin(twinklePhase.value) : 1
    return {
      opacity,
      transform: [
        { translateX: floatX },
        { translateY: lift.value + floatY },
        { rotate: `${angle}deg` }
      ]
    }
  }, [bobAmplitudePx, swayAmplitudePx, isFloatBob, isNoteSway, isTwinkle])

  const backParticlesStyle = useAnimatedStyle(() => {
    const floatY =
      isFloatBob || isNoteSway ? -Math.sin(backFloatPhase.value) * bobAmplitudePx * 0.85 : 0
    const floatX =
      isFloatBob || isNoteSway ? -Math.cos(backFloatPhase.value) * swayAmplitudePx * 0.85 : 0
    const noteTilt = isNoteSway ? -Math.sin(backFloatPhase.value) * 4 : 0
    const angle = -wrapCrystalGlobeAngle(backSpin.value + backBoost.value) + noteTilt
    const opacity = isTwinkle ? 0.85 - 0.15 * Math.cos(backTwinklePhase.value) : 1
    return {
      opacity,
      transform: [
        { translateX: floatX },
        { translateY: lift.value * 0.65 + floatY },
        { rotate: `${angle}deg` }
      ]
    }
  }, [bobAmplitudePx, swayAmplitudePx, isFloatBob, isNoteSway, isTwinkle])

  return {
    shake,
    idleRunning,
    reduceMotion,
    assemblyStyle,
    frontParticlesStyle,
    backParticlesStyle
  }
}
