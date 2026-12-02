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
  DIARY_INSERT_SMALL_PASSTHROUGH_BYTES,
  prepareDiaryAttachmentImageForInsertWithDeps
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

function makeAnimatedWebpHeader(width: number, height: number): Uint8Array {
  const buf = new Uint8Array(30)
  buf.set([0x52, 0x49, 0x46, 0x46, 0x20, 0, 0, 0, 0x57, 0x45, 0x42, 0x50], 0)
  buf.set([0x56, 0x50, 0x38, 0x58, 0x0a, 0, 0, 0, 0x12], 12)
  const w = width - 1
  const h = height - 1
  buf.set([w & 0xff, (w >>> 8) & 0xff, (w >>> 16) & 0xff], 24)
  buf.set([h & 0xff, (h >>> 8) & 0xff, (h >>> 16) & 0xff], 27)
  return buf
}

describe('mobile-diary-insert-image.util compression policies', () => {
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

  it('strictly skips GIF, renamed GIF by magic header, SVG, animated WebP, and <=512KB small images', async () => {
    const gifRes = await prepareDiaryAttachmentImageForInsert({
      uri: 'file:///memes/anim.gif',
      ext: '.gif',
      mimeType: 'image/gif',
      width: 2400,
      height: 1800,
      fileSize: 3_000_000
    })
    expect(gifRes).toEqual({ uri: 'file:///memes/anim.gif', ext: '.gif' })

    const svgRes = await prepareDiaryAttachmentImageForInsert({
      uri: 'file:///diagrams/arch.svg',
      ext: '.svg',
      mimeType: 'image/svg+xml'
    })
    expect(svgRes).toEqual({ uri: 'file:///diagrams/arch.svg', ext: '.svg' })

    const smallRes = await prepareDiaryAttachmentImageForInsert({
      uri: 'file:///photos/small.jpg',
      ext: '.jpg',
      mimeType: 'image/jpeg',
      width: 2560,
      height: 1440,
      fileSize: DIARY_INSERT_SMALL_PASSTHROUGH_BYTES
    })
    expect(smallRes).toEqual({ uri: 'file:///photos/small.jpg', ext: '.jpg' })

    mockReadHeaderBytesSafe.mockResolvedValueOnce(
      Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x20, 0x03, 0x58, 0x02])
    )
    const disguisedGif = await prepareDiaryAttachmentImageForInsert({
      uri: 'file:///memes/renamed_gif.jpg',
      ext: '.jpg',
      mimeType: 'image/jpeg',
      width: 2400,
      height: 1800,
      fileSize: 2_000_000
    })
    expect(disguisedGif).toEqual({ uri: 'file:///memes/renamed_gif.jpg', ext: '.jpg' })

    mockReadHeaderBytesSafe.mockResolvedValueOnce(makeAnimatedWebpHeader(1600, 1200))
    const animWebp = await prepareDiaryAttachmentImageForInsert({
      uri: 'file:///memes/sticker.webp',
      ext: '.webp',
      mimeType: 'image/webp',
      width: 1600,
      height: 1200,
      fileSize: 1_500_000
    })
    expect(animWebp).toEqual({ uri: 'file:///memes/sticker.webp', ext: '.webp' })
    expect(mockManipulateAsync).not.toHaveBeenCalled()
  })

  it('compresses images above 512KB threshold without resizing when within 2560px (aligned with desktop 512KB threshold)', async () => {
    mockReadHeaderBytesSafe.mockResolvedValueOnce(makePngHeader(1600, 1200, 2))
    mockManipulateAsync.mockResolvedValueOnce({
      uri: 'file:///sandbox/cache/mid_size.jpg',
      width: 1600,
      height: 1200
    })
    mockGetInfoAsync.mockResolvedValueOnce({ exists: true, isDirectory: false, size: 180_000 })

    const res = await prepareDiaryAttachmentImageForInsert({
      uri: 'file:///shots/mid.png',
      ext: '.png',
      mimeType: 'image/png',
      width: 1600,
      height: 1200,
      fileSize: 600 * 1024
    })

    expect(mockManipulateAsync).toHaveBeenCalledWith('file:///shots/mid.png', [], {
      compress: 0.88,
      format: 'jpeg'
    })
    expect(res.compressed).toBe(true)
    expect(res.ext).toBe('.jpg')
  })

  it('preserves alpha channel on RGBA PNG via WebP 88% (or PNG fallback) instead of black-background JPEG', async () => {
    mockReadHeaderBytesSafe.mockResolvedValueOnce(makePngHeader(3200, 2400, 6))
    mockManipulateAsync.mockResolvedValueOnce({
      uri: 'file:///sandbox/cache/alpha_out.webp',
      width: 2560,
      height: 1920
    })
    mockGetInfoAsync.mockResolvedValueOnce({ exists: true, isDirectory: false, size: 240_000 })

    const res = await prepareDiaryAttachmentImageForInsert({
      uri: 'file:///shots/transparent.png',
      ext: '.png',
      mimeType: 'image/png',
      width: 3200,
      height: 2400,
      fileSize: 3_200_000
    })

    expect(mockManipulateAsync).toHaveBeenCalledWith(
      'file:///shots/transparent.png',
      [{ resize: { width: 2560 } }],
      { compress: 0.88, format: 'webp' }
    )
    expect(res.compressed).toBe(true)
    expect(res.ext).toBe('.webp')

    const pngFallbackRes = await prepareDiaryAttachmentImageForInsertWithDeps(
      {
        uri: 'file:///shots/transparent2.png',
        ext: '.png',
        mimeType: 'image/png',
        width: 3200,
        height: 2400,
        fileSize: 3_200_000
      },
      {
        loadManipulator: async () =>
          ({
            manipulateAsync: vi.fn().mockResolvedValue({
              uri: 'file:///sandbox/cache/alpha_out.png',
              width: 2560,
              height: 1920
            }),
            SaveFormat: { JPEG: 'jpeg', PNG: 'png' }
          }) as unknown as typeof import('expo-image-manipulator'),
        resolveImageDimensions: async () => null,
        readHeaderBytes: async () => makePngHeader(3200, 2400, 6),
        resolveByteSize: async (uri) => (uri.includes('alpha_out.png') ? 800_000 : 3_200_000)
      }
    )
    expect(pngFallbackRes.compressed).toBe(true)
    expect(pngFallbackRes.ext).toBe('.png')

    // 索引色 PNG 未扫描至 IDAT（hasAlpha === undefined）与头部不可读 PNG（headerInfo === null）均保守保留透明通道
    mockReadHeaderBytesSafe.mockResolvedValueOnce(makePngHeader(3200, 2400, 3, false))
    mockManipulateAsync.mockResolvedValueOnce({
      uri: 'file:///sandbox/cache/indexed_uncertain.webp',
      width: 2560,
      height: 1920
    })
    mockGetInfoAsync.mockResolvedValueOnce({ exists: true, isDirectory: false, size: 190_000 })
    const indexedUncertain = await prepareDiaryAttachmentImageForInsert({
      uri: 'file:///shots/indexed_png8.png',
      ext: '.png',
      mimeType: 'image/png',
      width: 3200,
      height: 2400,
      fileSize: 900_000
    })
    expect(mockManipulateAsync).toHaveBeenLastCalledWith(
      'file:///shots/indexed_png8.png',
      [{ resize: { width: 2560 } }],
      { compress: 0.88, format: 'webp' }
    )
    expect(indexedUncertain.ext).toBe('.webp')

    mockReadHeaderBytesSafe.mockResolvedValueOnce(null)
    mockManipulateAsync.mockResolvedValueOnce({
      uri: 'file:///sandbox/cache/unprobed_png.webp',
      width: 2560,
      height: 1920
    })
    mockGetInfoAsync.mockResolvedValueOnce({ exists: true, isDirectory: false, size: 210_000 })
    const unprobedPng = await prepareDiaryAttachmentImageForInsert({
      uri: 'file:///shots/unprobed.png',
      ext: '.png',
      mimeType: 'image/png',
      width: 3200,
      height: 2400,
      fileSize: 2_000_000
    })
    expect(mockManipulateAsync).toHaveBeenLastCalledWith(
      'file:///shots/unprobed.png',
      [{ resize: { width: 2560 } }],
      { compress: 0.88, format: 'webp' }
    )
    expect(unprobedPng.ext).toBe('.webp')
  })

  it('falls back to original and cleans temp file when output is larger (even after resize) or 0 bytes', async () => {
    mockManipulateAsync.mockResolvedValueOnce({
      uri: 'file:///sandbox/cache/larger_after_resize.jpg',
      width: 2560,
      height: 1440
    })
    mockGetInfoAsync.mockResolvedValueOnce({ exists: true, isDirectory: false, size: 700 * 1024 })

    const resizedLarger = await prepareDiaryAttachmentImageForInsert({
      uri: 'file:///photos/compact_3k.png',
      ext: '.png',
      mimeType: 'image/png',
      width: 3200,
      height: 1800,
      fileSize: 600 * 1024
    })

    expect(resizedLarger).toEqual({ uri: 'file:///photos/compact_3k.png', ext: '.png' })
    expect(mockDeleteAsync).toHaveBeenCalledWith('file:///sandbox/cache/larger_after_resize.jpg', {
      idempotent: true
    })

    mockManipulateAsync.mockResolvedValueOnce({
      uri: 'file:///sandbox/cache/empty_out.jpg',
      width: 2560,
      height: 1440
    })
    mockGetInfoAsync.mockResolvedValueOnce({ exists: true, isDirectory: false, size: 0 })

    const emptyOut = await prepareDiaryAttachmentImageForInsert({
      uri: 'file:///photos/source.jpg',
      ext: '.jpg',
      mimeType: 'image/jpeg',
      width: 3200,
      height: 1800,
      fileSize: 1_200_000
    })
    expect(emptyOut).toEqual({ uri: 'file:///photos/source.jpg', ext: '.jpg' })
    expect(mockDeleteAsync).toHaveBeenCalledWith('file:///sandbox/cache/empty_out.jpg', {
      idempotent: true
    })
  })

  it('skips re-encoding unresized lossy JPEG/WebP when savings are under 15% (85% desktop parity guard)', async () => {
    mockManipulateAsync.mockResolvedValueOnce({
      uri: 'file:///sandbox/cache/barely_smaller.jpg',
      width: 1600,
      height: 1200
    })
    mockGetInfoAsync.mockResolvedValueOnce({ exists: true, isDirectory: false, size: 550_000 })

    const kept = await prepareDiaryAttachmentImageForInsert({
      uri: 'file:///photos/already_compressed.jpg',
      ext: '.jpg',
      mimeType: 'image/jpeg',
      width: 1600,
      height: 1200,
      fileSize: 600_000
    })
    expect(kept).toEqual({ uri: 'file:///photos/already_compressed.jpg', ext: '.jpg' })
    expect(mockDeleteAsync).toHaveBeenCalledWith('file:///sandbox/cache/barely_smaller.jpg', {
      idempotent: true
    })

    mockManipulateAsync.mockResolvedValueOnce({
      uri: 'file:///sandbox/cache/much_smaller.jpg',
      width: 1600,
      height: 1200
    })
    mockGetInfoAsync.mockResolvedValueOnce({ exists: true, isDirectory: false, size: 320_000 })

    const accepted = await prepareDiaryAttachmentImageForInsert({
      uri: 'file:///photos/high_bitrate.jpg',
      ext: '.jpg',
      mimeType: 'image/jpeg',
      width: 1600,
      height: 1200,
      fileSize: 1_000_000
    })
    expect(accepted.compressed).toBe(true)
    expect(accepted.uri).toBe('file:///sandbox/cache/much_smaller.jpg')
  })

  it('pre-stages content:// URIs before manipulateAsync to guard animated WebP, disguised GIF, small files, and size rollback', async () => {
    const stagedUri = 'file:///sandbox/cache/diary_compress_stage_test.bin'
    const stageSourceToSandbox = vi.fn().mockResolvedValue(stagedUri)
    mockManipulateAsync.mockResolvedValue({
      uri: 'file:///sandbox/cache/should_not_keep.jpg',
      width: 1200,
      height: 900
    })

    // 1) content:// 动图 WebP：即便 manipulateAsync 可直调成功，也在前置暂存阶段被拦下
    mockReadHeaderBytesSafe.mockImplementation(async (uri) =>
      uri === stagedUri ? makeAnimatedWebpHeader(1200, 900) : null
    )
    const animRes = await prepareDiaryAttachmentImageForInsert({
      uri: 'content://media/picker/0/anim_webp',
      ext: '.webp',
      mimeType: 'image/webp',
      stageSourceToSandbox
    })
    expect(animRes).toEqual({ uri: 'content://media/picker/0/anim_webp', ext: '.webp' })
    expect(mockManipulateAsync).not.toHaveBeenCalled()
    expect(mockDeleteAsync).toHaveBeenCalledWith(stagedUri, { idempotent: true })

    // 2) content:// 伪装后缀 GIF：被前置魔数拦截
    vi.clearAllMocks()
    stageSourceToSandbox.mockResolvedValue(stagedUri)
    mockReadHeaderBytesSafe.mockImplementation(async (uri) =>
      uri === stagedUri
        ? Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x20, 0x03, 0x58, 0x02])
        : null
    )
    const gifRes = await prepareDiaryAttachmentImageForInsert({
      uri: 'content://media/picker/0/fake_jpg',
      ext: '.jpg',
      mimeType: 'image/jpeg',
      stageSourceToSandbox
    })
    expect(gifRes).toEqual({ uri: 'content://media/picker/0/fake_jpg', ext: '.jpg' })
    expect(mockManipulateAsync).not.toHaveBeenCalled()
    expect(mockDeleteAsync).toHaveBeenCalledWith(stagedUri, { idempotent: true })

    // 3) content:// <=512KB 小图：经前置暂存获知真实体积后直接跳过压缩
    vi.clearAllMocks()
    stageSourceToSandbox.mockResolvedValue(stagedUri)
    mockReadHeaderBytesSafe.mockImplementation(async (uri) =>
      uri === stagedUri ? makePngHeader(1200, 900, 2) : null
    )
    mockGetInfoAsync.mockResolvedValue({ exists: true, isDirectory: false, size: 420_000 })
    const smallRes = await prepareDiaryAttachmentImageForInsert({
      uri: 'content://media/picker/0/small_png',
      ext: '.png',
      mimeType: 'image/png',
      stageSourceToSandbox
    })
    expect(smallRes).toEqual({ uri: 'content://media/picker/0/small_png', ext: '.png' })
    expect(mockManipulateAsync).not.toHaveBeenCalled()
    expect(mockDeleteAsync).toHaveBeenCalledWith(stagedUri, { idempotent: true })

    // 4) content:// 压缩后体积变大：用前置暂存测得的原图体积准确回退并清理两个临时文件
    vi.clearAllMocks()
    stageSourceToSandbox.mockResolvedValue(stagedUri)
    mockReadHeaderBytesSafe.mockImplementation(async (uri) =>
      uri === stagedUri ? makePngHeader(3200, 2400, 2) : null
    )
    mockManipulateAsync.mockResolvedValue({
      uri: 'file:///sandbox/cache/bloated_out.jpg',
      width: 2560,
      height: 1920
    })
    mockGetInfoAsync.mockImplementation(async (uri) =>
      uri === stagedUri
        ? { exists: true, isDirectory: false, size: 600_000 }
        : { exists: true, isDirectory: false, size: 720_000 }
    )
    const largerRes = await prepareDiaryAttachmentImageForInsert({
      uri: 'content://media/picker/0/compact_png',
      ext: '.png',
      mimeType: 'image/png',
      stageSourceToSandbox
    })
    expect(largerRes).toEqual({ uri: 'content://media/picker/0/compact_png', ext: '.png' })
    expect(mockDeleteAsync).toHaveBeenCalledWith('file:///sandbox/cache/bloated_out.jpg', {
      idempotent: true
    })
    expect(mockDeleteAsync).toHaveBeenCalledWith(stagedUri, { idempotent: true })
  })

  it('degrades gracefully when manipulator module is unavailable', async () => {
    const unavailableRes = await prepareDiaryAttachmentImageForInsertWithDeps(
      {
        uri: 'file:///camera/big.jpg',
        ext: '.jpg',
        width: 4000,
        height: 3000,
        fileSize: 4_000_000
      },
      {
        loadManipulator: async () => null,
        resolveImageDimensions: async () => null
      }
    )
    expect(unavailableRes).toEqual({ uri: 'file:///camera/big.jpg', ext: '.jpg' })
  })
})
