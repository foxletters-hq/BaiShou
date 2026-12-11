export const DIARY_SYNC_CLOUD_BUTTON_SIZE = 36
export const DIARY_SYNC_WAVE_PERIOD = DIARY_SYNC_CLOUD_BUTTON_SIZE
export const DIARY_SYNC_WAVE_STRIP_WIDTH = DIARY_SYNC_WAVE_PERIOD * 2
export const DIARY_SYNC_WAVE_CREST_HEIGHT = 6
export const DIARY_SYNC_WAVE_BODY_HEIGHT =
  DIARY_SYNC_CLOUD_BUTTON_SIZE + DIARY_SYNC_WAVE_CREST_HEIGHT + 2
export const DIARY_SYNC_INITIAL_WAVE_RATIO = 0.12

/** 两段完整 36px 周期无缝衔接的正弦波浪闭合路径 */
export const DIARY_SYNC_WAVE_PATH_D = `M 0 3 Q 9 0.4, 18 3 T 36 3 T 54 3 T 72 3 L 72 ${DIARY_SYNC_WAVE_BODY_HEIGHT} L 0 ${DIARY_SYNC_WAVE_BODY_HEIGHT} Z`

/**
 * 计算移动端官方云顶栏按钮在同步进行中的单调水位比例（范围 `[0.12, 0.99]`）：
 * - 未收到进度事件前保持柔和起步水位 `12%`，避免前几百毫秒无视觉反馈；
 * - 收到进度百分比后单调递增不回跳，保留 `[99% -> 100%]` 给同步完成瞬间的冲顶填满动画。
 */
export function resolveOfficialCloudMobileWaveRatio(
  previousHighWater: number,
  progressPercent?: number | null
): number {
  const safePrev = Number.isFinite(previousHighWater) ? Math.max(0, previousHighWater) : 0
  const incomingRatio =
    typeof progressPercent === 'number' && Number.isFinite(progressPercent) && progressPercent > 0
      ? Math.min(0.99, Math.max(DIARY_SYNC_INITIAL_WAVE_RATIO, progressPercent / 100))
      : DIARY_SYNC_INITIAL_WAVE_RATIO
  return Math.min(0.99, Math.max(safePrev, incomingRatio))
}
