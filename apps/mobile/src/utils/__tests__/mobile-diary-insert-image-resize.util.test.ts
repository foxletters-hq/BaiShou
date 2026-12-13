import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockDeleteAsync = vi.fn<(uri: string, opts?: unknown) => Promise<void>>()
const mockGetInfoAsync =
  vi.fn<(uri: string) => Promise<{ exists: boolean; isDirectory: boolean; size?: number }>>()
const mockReadHeaderBytesSafe =
  vi.fn<(uri: string, byteLength?: number) => Promise<Uint8Array | null>>()
const mockManipulateAsync = vi.fn()
const mockImageGetSize = vi.fn()

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  Image: {
    getSize: (...args: unknown[]) => mockImageGetSize(...args)
  }
}))

vi.mock('@baishou/ui/native', () => ({
  guessImageMimeType: (name: string) => (name.endsWith('.png') ? 'image/png' : 'image/jpeg')
}))

vi.mock('../../services/android-external-fs', () => ({
  toFileUri: (p: string) => (p.startsWith('file://') ? p : `file://${p}`),
  normalizeExternalStoragePath: (p: string) => p.replace(/^file:\/\//, '')
}))

vi.mock('../../services/mobile-uri-import', () => ({
  normalizeImportSourceUri: (uri: string) => uri
}))

vi.mock('../../services/mobile-sandbox-fs', () => ({
  deleteAsync: (...args: [string, unknown?]) => mockDeleteAsync(...args),
  getInfoAsync: (...args: [string]) => mockGetInfoAsync(...args),
  readHeaderBytesSafe: (...args: [string, number?]) => mockReadHeaderBytesSafe(...args),
  documentDirectory: 'file:///sandbox/docs/',
  cacheDirectory: 'file:///sandbox/cache/'
}))

vi.mock('../../services/android-nomedia.util', () => ({
  ensureAppCacheNoMediaMarker: vi.fn().mockResolvedValue(undefined)
}))

vi.mock('expo-image-manipulator', () => ({
  manipulateAsync: (...args: unknown[]) => mockManipulateAsync(...args),
  SaveFormat: { JPEG: 'jpeg', PNG: 'png', WEBP: 'webp' }
}))

import { prepareDiaryAttachmentImageForInsert } from '../mobile-attachment-image-resolver'
import {
  DIARY_INSERT_JPEG_QUALITY,
  DIARY_INSERT_MAX_DIMENSION,
  DIARY_INSERT_SMALL_PASSTHROUGH_BYTES
} from '../mobile-diary-insert-image.util'

function makePngHeader(
  width: number,
  height: number,
  colorType: number,
  withIdat = true
): Uint8Array {
  const buf = new Uint8Array(withIdat ? 45 : 33)
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
  const view = new DataView(buf.buffer)
  view.setUint32(8, 13, false)
  buf.set([0x49, 0x48, 0x44, 0x52], 12)
  view.setUint32(16, width, false)
  view.setUint32(20, height, false)
  buf[24] = 8
  buf[25] = colorType
  if (withIdat) {
    buf.set([0x49, 0x44, 0x41, 0x54], 37)
  }
  return buf
}

describe('mobile-diary-insert-image.util resize & long-image protection', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockDeleteAsync.mockResolvedValue(undefined)
    mockGetInfoAsync.mockResolvedValue({ exists: true, isDirectory: false, size: 180_000 })
    mockReadHeaderBytesSafe.mockResolvedValue(null)
    mockImageGetSize.mockImplementation(
      (
        _uri: string,
        _success: (w: number, h: number) => void,
        failure?: (err: unknown) => void
      ) => {
        failure?.(new Error('dimensions unavailable'))
      }
    )
  })

  it('aligns mobile compression constants with @baishou/shared (2560px / Q88 / 512KB)', () => {
    expect(DIARY_INSERT_MAX_DIMENSION).toBe(2560)
    expect(DIARY_INSERT_JPEG_QUALITY).toBe(0.88)
    expect(DIARY_INSERT_SMALL_PASSTHROUGH_BYTES).toBe(512 * 1024)
  })

  it('resizes >2560px portrait photo by height instead of width at quality 0.88', async () => {
    mockManipulateAsync.mockResolvedValue({
      uri: 'file:///sandbox/cache/portrait_resized.jpg',
      width: 1920,
      height: 2560
    })

    const prepared = await prepareDiaryAttachmentImageForInsert({
      uri: 'file:///camera/portrait.jpg',
      ext: '.jpg',
      mimeType: 'image/jpeg',
      width: 3024,
      height: 4032,
      fileSize: 3_600_000
    })

    expect(mockManipulateAsync).toHaveBeenCalledWith(
      'file:///camera/portrait.jpg',
      [{ resize: { height: 2560 } }],
      { compress: 0.88, format: 'jpeg' }
    )
    expect(prepared.compressed).toBe(true)
    expect(prepared.ext).toBe('.jpg')
  })

  it('protects mobile long screenshots (1260x4600), caps wide long images to 1440 short edge, and caps extreme images to 8192', async () => {
    // 1) 1260x4600 <= 512KB：无需缩放且为小图，直接原图直通
    const smallLongRes = await prepareDiaryAttachmentImageForInsert({
      uri: 'file:///shots/small_long.png',
      ext: '.png',
      mimeType: 'image/png',
      width: 1260,
      height: 4600,
      fileSize: 480 * 1024
    })
    expect(smallLongRes).toEqual({ uri: 'file:///shots/small_long.png', ext: '.png' })
    expect(mockManipulateAsync).not.toHaveBeenCalled()

    // 2) 1260x4600 > 512KB：保持 1260x4600 原分辨率不缩窄，仅质量压缩
    mockReadHeaderBytesSafe.mockResolvedValueOnce(makePngHeader(1260, 4600, 2))
    mockManipulateAsync.mockResolvedValueOnce({
      uri: 'file:///sandbox/cache/long_q88.jpg',
      width: 1260,
      height: 4600
    })
    mockGetInfoAsync.mockResolvedValueOnce({ exists: true, isDirectory: false, size: 420_000 })
    const bigLongRes = await prepareDiaryAttachmentImageForInsert({
      uri: 'file:///shots/big_long.png',
      ext: '.png',
      mimeType: 'image/png',
      width: 1260,
      height: 4600,
      fileSize: 2_400_000
    })
    expect(mockManipulateAsync).toHaveBeenCalledWith('file:///shots/big_long.png', [], {
      compress: 0.88,
      format: 'jpeg'
    })
    expect(bigLongRes.compressed).toBe(true)

    // 3) 2000x5200 超宽竖向长图：按短边缩至 1440
    mockManipulateAsync.mockResolvedValueOnce({
      uri: 'file:///sandbox/cache/wide_long_portrait.jpg',
      width: 1440,
      height: 3744
    })
    mockGetInfoAsync.mockResolvedValueOnce({ exists: true, isDirectory: false, size: 450_000 })
    const wideLongPortrait = await prepareDiaryAttachmentImageForInsert({
      uri: 'file:///shots/wide_long.jpg',
      ext: '.jpg',
      mimeType: 'image/jpeg',
      width: 2000,
      height: 5200,
      fileSize: 3_000_000
    })
    expect(mockManipulateAsync).toHaveBeenLastCalledWith(
      'file:///shots/wide_long.jpg',
      [{ resize: { width: 1440 } }],
      { compress: 0.88, format: 'jpeg' }
    )
    expect(wideLongPortrait.compressed).toBe(true)

    // 4) 5200x2000 超宽横向长图：按短边缩至 height=1440
    mockManipulateAsync.mockResolvedValueOnce({
      uri: 'file:///sandbox/cache/wide_long_landscape.jpg',
      width: 3744,
      height: 1440
    })
    mockGetInfoAsync.mockResolvedValueOnce({ exists: true, isDirectory: false, size: 450_000 })
    await prepareDiaryAttachmentImageForInsert({
      uri: 'file:///shots/wide_pano.jpg',
      ext: '.jpg',
      mimeType: 'image/jpeg',
      width: 5200,
      height: 2000,
      fileSize: 3_000_000
    })
    expect(mockManipulateAsync).toHaveBeenLastCalledWith(
      'file:///shots/wide_pano.jpg',
      [{ resize: { height: 1440 } }],
      { compress: 0.88, format: 'jpeg' }
    )

    // 5) 1000x12000 超极端长图：触发 8192 防 OOM 长边上限
    mockManipulateAsync.mockResolvedValueOnce({
      uri: 'file:///sandbox/cache/extreme_long.jpg',
      width: 683,
      height: 8192
    })
    mockGetInfoAsync.mockResolvedValueOnce({ exists: true, isDirectory: false, size: 500_000 })
    await prepareDiaryAttachmentImageForInsert({
      uri: 'file:///shots/extreme_long.jpg',
      ext: '.jpg',
      mimeType: 'image/jpeg',
      width: 1000,
      height: 12000,
      fileSize: 4_000_000
    })
    expect(mockManipulateAsync).toHaveBeenLastCalledWith(
      'file:///shots/extreme_long.jpg',
      [{ resize: { height: 8192 } }],
      { compress: 0.88, format: 'jpeg' }
    )
  })

  it('never upscales unknown-dimension small images, skips pass 2 for protected long screenshots, and runs shared second-pass resize when pass 1 reveals oversized pixels', async () => {
    mockManipulateAsync.mockResolvedValueOnce({
      uri: 'file:///sandbox/cache/small_unknown_dims.webp',
      width: 800,
      height: 600
    })
    mockGetInfoAsync.mockResolvedValueOnce({ exists: true, isDirectory: false, size: 150_000 })

    const smallUnknown = await prepareDiaryAttachmentImageForInsert({
      uri: 'file:///paste/unknown_small.png',
      ext: '.png',
      mimeType: 'image/png',
      fileSize: 600_000
    })
    expect(mockManipulateAsync).toHaveBeenCalledTimes(1)
    expect(mockManipulateAsync).toHaveBeenCalledWith('file:///paste/unknown_small.png', [], {
      compress: 0.88,
      format: 'webp'
    })
    expect(smallUnknown.compressed).toBe(true)
    expect(smallUnknown.ext).toBe('.webp')

    // 未知尺寸常规大图：首轮暴露 4032x3024 -> 二次补缩放到 width=2560
    mockManipulateAsync.mockReset()
    mockManipulateAsync
      .mockResolvedValueOnce({
        uri: 'file:///sandbox/cache/pass1_full.jpg',
        width: 4032,
        height: 3024
      })
      .mockResolvedValueOnce({
        uri: 'file:///sandbox/cache/pass2_2560.jpg',
        width: 2560,
        height: 1920
      })
    mockGetInfoAsync.mockResolvedValueOnce({ exists: true, isDirectory: false, size: 220_000 })

    const largeUnknown = await prepareDiaryAttachmentImageForInsert({
      uri: 'file:///paste/unknown_large.jpg',
      ext: '.jpg',
      mimeType: 'image/jpeg',
      fileSize: 4_000_000
    })
    expect(mockManipulateAsync).toHaveBeenNthCalledWith(1, 'file:///paste/unknown_large.jpg', [], {
      compress: 0.88,
      format: 'jpeg'
    })
    expect(mockManipulateAsync).toHaveBeenNthCalledWith(
      2,
      'file:///paste/unknown_large.jpg',
      [{ resize: { width: 2560 } }],
      { compress: 0.88, format: 'jpeg' }
    )
    expect(mockDeleteAsync).toHaveBeenCalledWith('file:///sandbox/cache/pass1_full.jpg', {
      idempotent: true
    })
    expect(largeUnknown.uri).toBe('file:///sandbox/cache/pass2_2560.jpg')
    expect(largeUnknown.compressed).toBe(true)

    // 未知尺寸手机长截图（1260x4600）：首轮解码暴露长图，受短边 1440px 保护不触发二次缩放
    mockManipulateAsync.mockReset()
    mockManipulateAsync.mockResolvedValueOnce({
      uri: 'file:///sandbox/cache/pass1_long_protected.jpg',
      width: 1260,
      height: 4600
    })
    mockGetInfoAsync.mockResolvedValueOnce({ exists: true, isDirectory: false, size: 350_000 })

    const longProtectedUnknown = await prepareDiaryAttachmentImageForInsert({
      uri: 'file:///paste/unknown_long_1260.jpg',
      ext: '.jpg',
      mimeType: 'image/jpeg',
      fileSize: 2_000_000
    })
    expect(mockManipulateAsync).toHaveBeenCalledTimes(1)
    expect(longProtectedUnknown.uri).toBe('file:///sandbox/cache/pass1_long_protected.jpg')
    expect(longProtectedUnknown.compressed).toBe(true)

    // 未知尺寸超宽长截图（2000x5200）：二次补缩放按短边缩至 1440
    mockManipulateAsync.mockReset()
    mockManipulateAsync
      .mockResolvedValueOnce({
        uri: 'file:///sandbox/cache/pass1_wide_long.jpg',
        width: 2000,
        height: 5200
      })
      .mockResolvedValueOnce({
        uri: 'file:///sandbox/cache/pass2_wide_long_1440.jpg',
        width: 1440,
        height: 3744
      })
    mockGetInfoAsync.mockResolvedValueOnce({ exists: true, isDirectory: false, size: 410_000 })

    const wideLongUnknown = await prepareDiaryAttachmentImageForInsert({
      uri: 'file:///paste/unknown_wide_long.jpg',
      ext: '.jpg',
      mimeType: 'image/jpeg',
      fileSize: 3_000_000
    })
    expect(mockManipulateAsync).toHaveBeenNthCalledWith(
      2,
      'file:///paste/unknown_wide_long.jpg',
      [{ resize: { width: 1440 } }],
      { compress: 0.88, format: 'jpeg' }
    )
    expect(wideLongUnknown.uri).toBe('file:///sandbox/cache/pass2_wide_long_1440.jpg')

    // 未知尺寸极端超长图（1000x12000）：二次补缩放触及 8192 防 OOM 上限
    mockManipulateAsync.mockReset()
    mockManipulateAsync
      .mockResolvedValueOnce({
        uri: 'file:///sandbox/cache/pass1_extreme_long.jpg',
        width: 1000,
        height: 12000
      })
      .mockResolvedValueOnce({
        uri: 'file:///sandbox/cache/pass2_extreme_8192.jpg',
        width: 683,
        height: 8192
      })
    mockGetInfoAsync.mockResolvedValueOnce({ exists: true, isDirectory: false, size: 520_000 })

    const extremeLongUnknown = await prepareDiaryAttachmentImageForInsert({
      uri: 'file:///paste/unknown_extreme_long.jpg',
      ext: '.jpg',
      mimeType: 'image/jpeg',
      fileSize: 4_000_000
    })
    expect(mockManipulateAsync).toHaveBeenNthCalledWith(
      2,
      'file:///paste/unknown_extreme_long.jpg',
      [{ resize: { height: 8192 } }],
      { compress: 0.88, format: 'jpeg' }
    )
    expect(extremeLongUnknown.uri).toBe('file:///sandbox/cache/pass2_extreme_8192.jpg')
  })
})
