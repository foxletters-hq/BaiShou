export const DRAWER_WIDTH = 280
export const DRAWER_OPEN_MS = 220
export const DRAWER_CLOSE_MS = 180
export const DRAWER_SWIPE_MIN_SETTLE_MS = 72
export const DRAWER_SWIPE_OPEN_PROGRESS = 0.32
export const DRAWER_SWIPE_CLOSE_PROGRESS = 0.68
export const DRAWER_SWIPE_OPEN_TRANSLATION = 56
export const DRAWER_SWIPE_FLING_MIN_TRANSLATION = 32
export const DRAWER_SWIPE_OPEN_VELOCITY = 360
export const DRAWER_SWIPE_CLOSE_VELOCITY = -360
export const DRAWER_PREWARM_DELAY_MS = 350

export function clampDrawerProgress(progress: number): number {
  'worklet'
  if (progress <= 0) return 0
  if (progress >= 1) return 1
  return progress
}

export function resolveDrawerOpenFromSwipe(
  progress: number,
  translationX: number,
  velocityX: number
): boolean {
  'worklet'
  return (
    progress >= DRAWER_SWIPE_OPEN_PROGRESS ||
    translationX >= DRAWER_SWIPE_OPEN_TRANSLATION ||
    (translationX >= DRAWER_SWIPE_FLING_MIN_TRANSLATION && velocityX >= DRAWER_SWIPE_OPEN_VELOCITY)
  )
}

export function resolveDrawerCloseFromSwipe(
  progress: number,
  translationX: number,
  velocityX: number
): boolean {
  'worklet'
  return (
    progress <= DRAWER_SWIPE_CLOSE_PROGRESS ||
    (translationX <= -DRAWER_SWIPE_FLING_MIN_TRANSLATION &&
      velocityX <= DRAWER_SWIPE_CLOSE_VELOCITY)
  )
}

export function computeDrawerSettleDuration(
  currentProgress: number,
  targetProgress: 0 | 1,
  baseDurationMs: number
): number {
  'worklet'
  const distance = Math.abs(targetProgress - clampDrawerProgress(currentProgress))
  if (distance <= 0.001) return 0
  const scaled = Math.round(distance * baseDurationMs)
  if (scaled < DRAWER_SWIPE_MIN_SETTLE_MS) return DRAWER_SWIPE_MIN_SETTLE_MS
  if (scaled > baseDurationMs) return baseDurationMs
  return scaled
}
