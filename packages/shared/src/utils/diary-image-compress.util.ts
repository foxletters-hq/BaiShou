/** 日记粘贴/插入图片自动缩放压缩：常规图片长边像素上限 */
export const DIARY_IMAGE_COMPRESS_MAX_LONG_EDGE = 2560

/** 日记粘贴/插入图片自动缩放压缩：判定长图的最小长宽比（longEdge / shortEdge >= 2.5） */
export const DIARY_IMAGE_COMPRESS_LONG_ASPECT_RATIO = 2.5

/** 日记粘贴/插入图片自动缩放压缩：长图短边像素上限（避免手机/网页超长文字截图缩窄糊字） */
export const DIARY_IMAGE_COMPRESS_LONG_SHORT_EDGE = 1440

/** 日记粘贴/插入图片自动缩放压缩：极端超长图长边安全上限（防 OOM） */
export const DIARY_IMAGE_COMPRESS_LONG_MAX_EDGE = 8192

/** 日记粘贴/插入图片自动缩放压缩：JPEG / 有损编码质量（0–100，移动端除以 100 即 0.88） */
export const DIARY_IMAGE_COMPRESS_JPEG_QUALITY = 88

/** 日记粘贴/插入图片自动缩放压缩：无需缩放的小图原图直通字节上限（≤ 512 KB） */
export const DIARY_IMAGE_COMPRESS_SMALL_PASSTHROUGH_BYTES = 512 * 1024

/** 日记粘贴/插入图片自动缩放压缩：未缩放的已有损格式重编码止损比例（压完 > 原体积 × 0.85 则保留原图） */
export const DIARY_IMAGE_COMPRESS_LOSSY_REENCODE_MAX_RATIO = 0.85

export interface DiaryImageCompressTargetSize {
  width: number
  height: number
  needsResize: boolean
  isLongImage: boolean
}

/**
 * 双端统一的日记图片缩放目标尺寸计算（单一事实源）：
 * - 非法尺寸（<= 0 或非有限数）返回 `{ width: 0, height: 0, needsResize: false, isLongImage: false }`；
 * - 常规图（`longEdge / shortEdge < 2.5`）：长边 `<= 2560` 不缩放，否则等比缩放至长边 `2560`；
 * - 长图（`longEdge / shortEdge >= 2.5`）：同时满足短边 `<= 1440` 且长边 `<= 8192`，
 *   取 `scale = Math.min(1, 1440 / shortEdge, 8192 / longEdge)` 等比缩放（至少 1px）。
 */
export function resolveDiaryImageCompressTargetSize(
  width: number,
  height: number
): DiaryImageCompressTargetSize {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { width: 0, height: 0, needsResize: false, isLongImage: false }
  }

  const longEdge = Math.max(width, height)
  const shortEdge = Math.min(width, height)
  const isLongImage = longEdge / shortEdge >= DIARY_IMAGE_COMPRESS_LONG_ASPECT_RATIO

  if (!isLongImage) {
    if (longEdge <= DIARY_IMAGE_COMPRESS_MAX_LONG_EDGE) {
      return { width, height, needsResize: false, isLongImage: false }
    }
    const scale = DIARY_IMAGE_COMPRESS_MAX_LONG_EDGE / longEdge
    return {
      width: Math.max(1, Math.round(width * scale)),
      height: Math.max(1, Math.round(height * scale)),
      needsResize: true,
      isLongImage: false
    }
  }

  const scale = Math.min(
    1,
    DIARY_IMAGE_COMPRESS_LONG_SHORT_EDGE / shortEdge,
    DIARY_IMAGE_COMPRESS_LONG_MAX_EDGE / longEdge
  )
  if (scale >= 1) {
    return { width, height, needsResize: false, isLongImage: true }
  }

  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    needsResize: true,
    isLongImage: true
  }
}
