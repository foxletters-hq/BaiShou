import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import type { SyncProgressEvent } from '@baishou/shared'

const mockSettingsGet = vi.fn()

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn() },
  shell: { showItemInFolder: vi.fn(), openPath: vi.fn() },
  nativeImage: { createFromBuffer: vi.fn(), createFromPath: vi.fn() }
}))

vi.mock('@baishou/database-desktop', () => ({
  SessionRepository: class {},
  connectionManager: { getDb: vi.fn() }
}))

vi.mock('../settings.ipc', () => ({
  settingsManager: {
    get: (...args: unknown[]) => mockSettingsGet(...args),
    set: vi.fn()
  }
}))

vi.mock('../vault.ipc', () => ({
  pathService: {},
  resolveActiveVaultId: () => 'personal'
}))

vi.mock('../baishou-cloud.ipc', () => ({
  registerBaiShouCloudIPC: vi.fn()
}))

vi.mock('../incremental-sync-service.factory', () => ({
  createSyncService: vi.fn(),
  ensureSyncServicesInitialized: vi.fn(),
  getDefaultSyncConfig: vi.fn(),
  getOrchestrator: vi.fn(),
  getSyncService: vi.fn(),
  peekSyncService: vi.fn(),
  resetSyncService: vi.fn()
}))

vi.mock('../incremental-sync-plan.ipc', () => ({
  afterIncrementalSync: vi.fn(),
  flushPendingAgentSessionsBeforeSync: vi.fn(),
  reconcileAgentAvatarsBeforeScan: vi.fn(),
  registerIncrementalSyncPlanIPC: vi.fn()
}))

vi.mock('../../services/baishou-cloud-session.store', () => ({
  baishouCloudSessionStore: {}
}))

import {
  compressDiaryImageBuffer,
  DIARY_IMAGE_JPEG_QUALITY,
  DIARY_IMAGE_MAX_LONG_EDGE,
  DIARY_IMAGE_SMALL_PASSTHROUGH_BYTES,
  isCompressibleDiaryImageExt,
  readCompressImagesOnInsertSetting,
  type DecodedDiaryImageLike
} from '../attachment.ipc'
import { createThrottledSyncProgressPublisher } from '../incremental-sync.ipc'

function makeFakeImage(opts: {
  width: number
  height: number
  hasAlpha?: boolean
  jpegBytes?: number
  pngBytes?: number
  onResize?: (dims: { width: number; height: number; quality?: string }) => void
  onToJPEG?: (quality: number) => void
}): DecodedDiaryImageLike {
  const bitmap = Buffer.alloc(16, 255)
  if (opts.hasAlpha) {
    bitmap[3] = 128
  }
  const self: DecodedDiaryImageLike = {
    isEmpty: () => false,
    getSize: () => ({ width: opts.width, height: opts.height }),
    resize: (dims) => {
      opts.onResize?.(dims)
      return makeFakeImage({
        ...opts,
        width: dims.width,
        height: dims.height
      })
    },
    toBitmap: () => bitmap,
    toJPEG: (quality) => {
      opts.onToJPEG?.(quality)
      return Buffer.alloc(opts.jpegBytes ?? 380 * 1024, 0xaa)
    },
    toPNG: () => Buffer.alloc(opts.pngBytes ?? 420 * 1024, 0xbb)
  }
  return self
}

describe('diary attachment auto-resize & compression', () => {
  beforeEach(() => {
    mockSettingsGet.mockReset()
  })

  it('strictly skips .gif, .svg, and non-image extensions', () => {
    expect(isCompressibleDiaryImageExt('.gif')).toBe(false)
    expect(isCompressibleDiaryImageExt('.GIF', 'image/gif')).toBe(false)
    expect(isCompressibleDiaryImageExt('.svg')).toBe(false)
    expect(isCompressibleDiaryImageExt('.png', 'image/svg+xml')).toBe(false)
    expect(isCompressibleDiaryImageExt('.mp4')).toBe(false)
    expect(isCompressibleDiaryImageExt('.pdf')).toBe(false)

    expect(isCompressibleDiaryImageExt('.png')).toBe(true)
    expect(isCompressibleDiaryImageExt('.jpg')).toBe(true)
    expect(isCompressibleDiaryImageExt('.jpeg')).toBe(true)
    expect(isCompressibleDiaryImageExt('.webp')).toBe(true)
    expect(isCompressibleDiaryImageExt('.bmp')).toBe(true)
  })

  it('preserves GIF and SVG bytes untouched without invoking image decoder', () => {
    const gifBuf = Buffer.from('GIF89a-animated-bytes')
    const decodeSpy = vi.fn()
    const gifRes = compressDiaryImageBuffer({
      buffer: gifBuf,
      ext: '.gif',
      mimeType: 'image/gif',
      compressEnabled: true,
      decodeImage: decodeSpy
    })
    expect(gifRes.compressed).toBe(false)
    expect(gifRes.buffer).toBe(gifBuf)
    expect(gifRes.ext).toBe('.gif')
    expect(decodeSpy).not.toHaveBeenCalled()

    const svgBuf = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')
    const svgRes = compressDiaryImageBuffer({
      buffer: svgBuf,
      ext: '.svg',
      mimeType: 'image/svg+xml',
      compressEnabled: true,
      decodeImage: decodeSpy
    })
    expect(svgRes.compressed).toBe(false)
    expect(svgRes.buffer).toBe(svgBuf)
    expect(svgRes.ext).toBe('.svg')
    expect(decodeSpy).not.toHaveBeenCalled()
  })

  it('bypasses compression completely when compressEnabled is false', () => {
    const orig = Buffer.alloc(2 * 1024 * 1024, 0x11)
    const decodeSpy = vi.fn()
    const res = compressDiaryImageBuffer({
      buffer: orig,
      ext: '.png',
      compressEnabled: false,
      decodeImage: decodeSpy
    })
    expect(res.compressed).toBe(false)
    expect(res.buffer).toBe(orig)
    expect(res.ext).toBe('.png')
    expect(decodeSpy).not.toHaveBeenCalled()
  })

  it('aligns desktop compression constants with @baishou/shared (2560px / Q88 / 512KB)', () => {
    expect(DIARY_IMAGE_MAX_LONG_EDGE).toBe(2560)
    expect(DIARY_IMAGE_JPEG_QUALITY).toBe(88)
    expect(DIARY_IMAGE_SMALL_PASSTHROUGH_BYTES).toBe(512 * 1024)
  })

  it('resizes >2560px opaque PNG proportionally and encodes to .jpg at Q88', () => {
    const orig = Buffer.alloc(4 * 1024 * 1024, 0x22)
    let resizedDims: { width: number; height: number; quality?: string } | null = null
    let usedQuality: number | null = null

    const res = compressDiaryImageBuffer({
      buffer: orig,
      ext: '.png',
      compressEnabled: true,
      decodeImage: () =>
        makeFakeImage({
          width: 4000,
          height: 3000,
          hasAlpha: false,
          jpegBytes: 390 * 1024,
          onResize: (d) => {
            resizedDims = d
          },
          onToJPEG: (q) => {
            usedQuality = q
          }
        })
    })

    expect(resizedDims).toEqual({
      width: DIARY_IMAGE_MAX_LONG_EDGE,
      height: 1920,
      quality: 'best'
    })
    expect(usedQuality).toBe(88)
    expect(res.compressed).toBe(true)
    expect(res.ext).toBe('.jpg')
    expect(res.buffer.byteLength).toBe(390 * 1024)
  })

  it('protects long screenshots (1260x4600), caps wide long images to 1440 short edge, and caps extreme images to 8192', () => {
    const longOrig = Buffer.alloc(2 * 1024 * 1024, 0x23)
    const longResizeSpy = vi.fn()
    const longRes = compressDiaryImageBuffer({
      buffer: longOrig,
      ext: '.png',
      compressEnabled: true,
      decodeImage: () =>
        makeFakeImage({
          width: 1260,
          height: 4600,
          hasAlpha: false,
          jpegBytes: 420 * 1024,
          onResize: longResizeSpy
        })
    })
    expect(longResizeSpy).not.toHaveBeenCalled()
    expect(longRes.compressed).toBe(true)
    expect(longRes.ext).toBe('.jpg')

    const smallLongOrig = Buffer.alloc(480 * 1024, 0x24)
    const smallLongRes = compressDiaryImageBuffer({
      buffer: smallLongOrig,
      ext: '.png',
      compressEnabled: true,
      decodeImage: () =>
        makeFakeImage({
          width: 1260,
          height: 4600,
          hasAlpha: false,
          jpegBytes: 200 * 1024
        })
    })
    expect(smallLongRes.compressed).toBe(false)
    expect(smallLongRes.buffer).toBe(smallLongOrig)

    let wideLongDims: { width: number; height: number; quality?: string } | null = null
    const wideLongRes = compressDiaryImageBuffer({
      buffer: Buffer.alloc(3 * 1024 * 1024, 0x25),
      ext: '.png',
      compressEnabled: true,
      decodeImage: () =>
        makeFakeImage({
          width: 2000,
          height: 5200,
          hasAlpha: false,
          jpegBytes: 500 * 1024,
          onResize: (d) => {
            wideLongDims = d
          }
        })
    })
    expect(wideLongDims).toEqual({ width: 1440, height: 3744, quality: 'best' })
    expect(wideLongRes.compressed).toBe(true)

    let extremeDims: { width: number; height: number; quality?: string } | null = null
    const extremeRes = compressDiaryImageBuffer({
      buffer: Buffer.alloc(4 * 1024 * 1024, 0x26),
      ext: '.png',
      compressEnabled: true,
      decodeImage: () =>
        makeFakeImage({
          width: 1000,
          height: 12000,
          hasAlpha: false,
          jpegBytes: 600 * 1024,
          onResize: (d) => {
            extremeDims = d
          }
        })
    })
    expect(extremeDims).toEqual({ width: 683, height: 8192, quality: 'best' })
    expect(extremeRes.compressed).toBe(true)
  })

  it('preserves PNG container and alpha channel when transparent pixels exist', () => {
    const orig = Buffer.alloc(3 * 1024 * 1024, 0x33)
    let resizedDims: { width: number; height: number; quality?: string } | null = null
    const res = compressDiaryImageBuffer({
      buffer: orig,
      ext: '.png',
      compressEnabled: true,
      decodeImage: () =>
        makeFakeImage({
          width: 3200,
          height: 3200,
          hasAlpha: true,
          pngBytes: 600 * 1024,
          onResize: (d) => {
            resizedDims = d
          }
        })
    })

    expect(resizedDims).toEqual({ width: 2560, height: 2560, quality: 'best' })
    expect(res.compressed).toBe(true)
    expect(res.ext).toBe('.png')
    expect(res.buffer.byteLength).toBe(600 * 1024)
  })

  it('keeps original bytes when <=512KB without resize, output is not smaller, or unresized lossy saves <15%', () => {
    const smallOrig = Buffer.alloc(512 * 1024, 0x44)
    const smallRes = compressDiaryImageBuffer({
      buffer: smallOrig,
      ext: '.jpg',
      compressEnabled: true,
      decodeImage: () => makeFakeImage({ width: 2560, height: 1440, jpegBytes: 200 * 1024 })
    })
    expect(smallRes.compressed).toBe(false)
    expect(smallRes.buffer).toBe(smallOrig)
    expect(smallRes.ext).toBe('.jpg')

    const compactOrig = Buffer.alloc(600 * 1024, 0x55)
    const largerOutRes = compressDiaryImageBuffer({
      buffer: compactOrig,
      ext: '.png',
      compressEnabled: true,
      decodeImage: () => makeFakeImage({ width: 3200, height: 1800, jpegBytes: 650 * 1024 })
    })
    expect(largerOutRes.compressed).toBe(false)
    expect(largerOutRes.buffer).toBe(compactOrig)
    expect(largerOutRes.ext).toBe('.png')

    const lossyOrig = Buffer.alloc(800 * 1024, 0x66)
    const barelySmallerLossy = compressDiaryImageBuffer({
      buffer: lossyOrig,
      ext: '.jpg',
      compressEnabled: true,
      decodeImage: () => makeFakeImage({ width: 2000, height: 1500, jpegBytes: 720 * 1024 })
    })
    expect(barelySmallerLossy.compressed).toBe(false)
    expect(barelySmallerLossy.buffer).toBe(lossyOrig)
  })

  it('reads feature_settings.compressImagesOnInsert with default true', async () => {
    mockSettingsGet.mockResolvedValueOnce(null)
    expect(await readCompressImagesOnInsertSetting()).toBe(true)

    mockSettingsGet.mockResolvedValueOnce({ compressImagesOnInsert: false })
    expect(await readCompressImagesOnInsertSetting()).toBe(false)

    mockSettingsGet.mockResolvedValueOnce({ compressImagesOnInsert: true })
    expect(await readCompressImagesOnInsertSetting()).toBe(true)
  })
})

describe('createThrottledSyncProgressPublisher', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('throttles rapid progress ticks to ~85ms while immediately emitting phase transitions and completion', () => {
    const emitted: SyncProgressEvent[] = []
    const pub = createThrottledSyncProgressPublisher((ev) => emitted.push(ev), 85)

    pub.publish({ phase: 'syncing', current: 1, total: 100 })
    pub.publish({ phase: 'syncing', current: 2, total: 100 })
    pub.publish({ phase: 'syncing', current: 3, total: 100 })

    expect(emitted).toHaveLength(1)
    expect(emitted[0]?.current).toBe(1)

    vi.advanceTimersByTime(90)
    expect(emitted).toHaveLength(2)
    expect(emitted[1]?.current).toBe(3)

    // Phase change emits immediately without waiting for timer
    pub.publish({ phase: 'finalizing', current: 4, total: 100 })
    expect(emitted).toHaveLength(3)
    expect(emitted[2]?.phase).toBe('finalizing')

    // Terminal tick (current >= total) emits immediately
    pub.publish({ phase: 'finalizing', current: 5, total: 100 })
    pub.publish({ phase: 'finalizing', current: 100, total: 100 })
    expect(emitted).toHaveLength(4)
    expect(emitted[3]?.current).toBe(100)
  })
})
