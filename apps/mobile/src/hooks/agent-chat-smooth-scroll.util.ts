export interface SmoothScrollStepInput {
  currentY: number
  targetY: number
  velocity: number
  dtSec: number
}

export interface SmoothScrollStepResult {
  nextY: number
  nextVelocity: number
  settled: boolean
}

export const SMOOTH_SCROLL_SETTLE_PX = 0.45
export const SMOOTH_SCROLL_SETTLE_VELOCITY = 4.0

/**
 * 精确解析解临界阻尼二阶弹簧（ζ = 1），用于驱动移动端流式输出的自主平滑滚动：
 * - 位置与速度均为 C1 连续，消除换行瞬间 `+4.8px` 硬踢与行间停顿（锯齿感）
 * - 贴近底部（单行 ~24px）采用温和的 5.4 rad/s 像提词器一样持续滑行
 * - 大幅增高（代码块/长段落 > 36px）平滑提高角频率至最高 11 rad/s，防止新字落出可视区
 * - 任意 dt 下数学保证零过冲、零震荡
 */
export function stepSmoothScrollFrame(input: SmoothScrollStepInput): SmoothScrollStepResult {
  'worklet'
  const clampedTarget = input.targetY > 0 ? input.targetY : 0
  const clampedCurrent = input.currentY > 0 ? input.currentY : 0
  const velocity = input.velocity
  const diff = clampedTarget - clampedCurrent
  const absDiff = Math.abs(diff)

  if (absDiff <= SMOOTH_SCROLL_SETTLE_PX && Math.abs(velocity) <= SMOOTH_SCROLL_SETTLE_VELOCITY) {
    return {
      nextY: clampedTarget,
      nextVelocity: 0,
      settled: true
    }
  }

  const dt = Math.max(0.004, Math.min(0.033, input.dtSec))
  const baseOmega = diff >= 0 ? 5.4 : 8.5
  const boost = absDiff > 36 ? Math.min(5.6, (absDiff - 36) * 0.04) : 0
  const omega = baseOmega + boost

  const x0 = clampedCurrent - clampedTarget
  const exp = Math.exp(-omega * dt)
  const c2 = velocity + omega * x0
  const nextX = (x0 + c2 * dt) * exp
  const nextVelocity = (velocity - omega * c2 * dt) * exp
  const nextY = Math.max(0, clampedTarget + nextX)

  const remaining = Math.abs(clampedTarget - nextY)
  if (
    remaining <= SMOOTH_SCROLL_SETTLE_PX &&
    Math.abs(nextVelocity) <= SMOOTH_SCROLL_SETTLE_VELOCITY
  ) {
    return {
      nextY: clampedTarget,
      nextVelocity: 0,
      settled: true
    }
  }

  return {
    nextY,
    nextVelocity,
    settled: false
  }
}
