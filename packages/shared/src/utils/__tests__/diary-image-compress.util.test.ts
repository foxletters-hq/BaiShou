import { describe, expect, it } from 'vitest'
import {
  DIARY_IMAGE_COMPRESS_JPEG_QUALITY,
  DIARY_IMAGE_COMPRESS_LONG_ASPECT_RATIO,
  DIARY_IMAGE_COMPRESS_LONG_MAX_EDGE,
  DIARY_IMAGE_COMPRESS_LONG_SHORT_EDGE,
  DIARY_IMAGE_COMPRESS_LOSSY_REENCODE_MAX_RATIO,
  DIARY_IMAGE_COMPRESS_MAX_LONG_EDGE,
  DIARY_IMAGE_COMPRESS_SMALL_PASSTHROUGH_BYTES,
  resolveDiaryImageCompressTargetSize
} from '../../index'

describe('diary-image-compress shared constants & target size resolver', () => {
  it('exports the agreed single-source-of-truth compression constants', () => {
    expect(DIARY_IMAGE_COMPRESS_MAX_LONG_EDGE).toBe(2560)
    expect(DIARY_IMAGE_COMPRESS_LONG_ASPECT_RATIO).toBe(2.5)
    expect(DIARY_IMAGE_COMPRESS_LONG_SHORT_EDGE).toBe(1440)
    expect(DIARY_IMAGE_COMPRESS_LONG_MAX_EDGE).toBe(8192)
    expect(DIARY_IMAGE_COMPRESS_JPEG_QUALITY).toBe(88)
    expect(DIARY_IMAGE_COMPRESS_SMALL_PASSTHROUGH_BYTES).toBe(512 * 1024)
    expect(DIARY_IMAGE_COMPRESS_LOSSY_REENCODE_MAX_RATIO).toBe(0.85)
  })

  it('returns zeroed no-resize result for invalid or non-finite dimensions', () => {
    const expected = { width: 0, height: 0, needsResize: false, isLongImage: false }
    expect(resolveDiaryImageCompressTargetSize(0, 1000)).toEqual(expected)
    expect(resolveDiaryImageCompressTargetSize(1000, 0)).toEqual(expected)
    expect(resolveDiaryImageCompressTargetSize(-100, 800)).toEqual(expected)
    expect(resolveDiaryImageCompressTargetSize(800, -1)).toEqual(expected)
    expect(resolveDiaryImageCompressTargetSize(Number.NaN, 800)).toEqual(expected)
    expect(resolveDiaryImageCompressTargetSize(Number.POSITIVE_INFINITY, 800)).toEqual(expected)
    expect(resolveDiaryImageCompressTargetSize(800, Number.NEGATIVE_INFINITY)).toEqual(expected)
  })

  it('handles regular landscape, portrait, and exact 2560px boundary', () => {
    expect(resolveDiaryImageCompressTargetSize(2560, 1440)).toEqual({
      width: 2560,
      height: 1440,
      needsResize: false,
      isLongImage: false
    })
    expect(resolveDiaryImageCompressTargetSize(1440, 2560)).toEqual({
      width: 1440,
      height: 2560,
      needsResize: false,
      isLongImage: false
    })
    expect(resolveDiaryImageCompressTargetSize(2560, 2560)).toEqual({
      width: 2560,
      height: 2560,
      needsResize: false,
      isLongImage: false
    })

    expect(resolveDiaryImageCompressTargetSize(2561, 1440)).toEqual({
      width: 2560,
      height: 1439,
      needsResize: true,
      isLongImage: false
    })
    expect(resolveDiaryImageCompressTargetSize(4000, 3000)).toEqual({
      width: 2560,
      height: 1920,
      needsResize: true,
      isLongImage: false
    })
    expect(resolveDiaryImageCompressTargetSize(3024, 4032)).toEqual({
      width: 1920,
      height: 2560,
      needsResize: true,
      isLongImage: false
    })
  })

  it('distinguishes the 2.49 vs 2.50 aspect ratio boundary accurately', () => {
    // 2988 / 1200 = 2.49 < 2.5 -> 常规图，按长边 2560 缩放
    expect(resolveDiaryImageCompressTargetSize(2988, 1200)).toEqual({
      width: 2560,
      height: 1028,
      needsResize: true,
      isLongImage: false
    })
    // 2490 / 1000 = 2.49 < 2.5 -> 常规图，未超 2560 不缩放
    expect(resolveDiaryImageCompressTargetSize(2490, 1000)).toEqual({
      width: 2490,
      height: 1000,
      needsResize: false,
      isLongImage: false
    })
    // 3000 / 1200 = 2.50 >= 2.5 -> 长图，短边 1200 <= 1440 且长边 3000 <= 8192，不缩放
    expect(resolveDiaryImageCompressTargetSize(3000, 1200)).toEqual({
      width: 3000,
      height: 1200,
      needsResize: false,
      isLongImage: true
    })
    expect(resolveDiaryImageCompressTargetSize(1200, 3000)).toEqual({
      width: 1200,
      height: 3000,
      needsResize: false,
      isLongImage: true
    })
  })

  it('protects mobile long screenshots (1260x4600) from shrinking width', () => {
    expect(resolveDiaryImageCompressTargetSize(1260, 4600)).toEqual({
      width: 1260,
      height: 4600,
      needsResize: false,
      isLongImage: true
    })
    // 短边刚好 1440 且长边刚好 8192 不缩放
    expect(resolveDiaryImageCompressTargetSize(1440, 8192)).toEqual({
      width: 1440,
      height: 8192,
      needsResize: false,
      isLongImage: true
    })
  })

  it('caps wide long screenshots (2000x5200) by short edge 1440px in both orientations', () => {
    expect(resolveDiaryImageCompressTargetSize(2000, 5200)).toEqual({
      width: 1440,
      height: 3744,
      needsResize: true,
      isLongImage: true
    })
    expect(resolveDiaryImageCompressTargetSize(5200, 2000)).toEqual({
      width: 3744,
      height: 1440,
      needsResize: true,
      isLongImage: true
    })
  })

  it('enforces the 8192px anti-OOM long edge cap on extreme long images (1000x12000)', () => {
    expect(resolveDiaryImageCompressTargetSize(1000, 12000)).toEqual({
      width: 683,
      height: 8192,
      needsResize: true,
      isLongImage: true
    })
    expect(resolveDiaryImageCompressTargetSize(12000, 1000)).toEqual({
      width: 8192,
      height: 683,
      needsResize: true,
      isLongImage: true
    })
    // 同时超短边 1440 与长边 8192 时取更严格的缩放比例
    expect(resolveDiaryImageCompressTargetSize(2400, 12000)).toEqual({
      width: 1440,
      height: 7200,
      needsResize: true,
      isLongImage: true
    })
    // 极窄超长图最小保留 1px
    expect(resolveDiaryImageCompressTargetSize(1, 20000)).toEqual({
      width: 1,
      height: 8192,
      needsResize: true,
      isLongImage: true
    })
  })
})
