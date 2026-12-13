import { describe, expect, it, vi } from 'vitest'

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  Image: {
    getSize: vi.fn((_uri: string, ok: (w: number, h: number) => void) => ok(1080, 2400))
  }
}))

vi.mock('expo-baishou-server', () => ({
  isLocalFsNativeAvailable: () => false,
  isExternalStorageNativeAvailable: () => false,
  readFileChunkBase64: vi.fn(() => '')
}))

vi.mock('../mobile-sandbox-fs', () => ({
  cacheDirectory: 'file:///data/user/0/com.baishou/cache/',
  documentDirectory: 'file:///data/user/0/com.baishou/files/',
  EncodingType: { UTF8: 'utf8', Base64: 'base64' },
  getInfoAsync: vi.fn(async () => ({ exists: false, isDirectory: false })),
  readAsStringAsync: vi.fn(async () => ''),
  writeAsStringAsync: vi.fn(async () => undefined),
  deleteAsync: vi.fn(async () => undefined),
  readHeaderBytesSafe: vi.fn(async () => null)
}))

import {
  canPassthroughMobileVisionImage,
  resolveMobileVisionResizeActions
} from '../mobile-image-compressor.service'

function makePngHeader(width: number, height: number): Uint8Array {
  const buf = new Uint8Array(33)
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
  const view = new DataView(buf.buffer)
  view.setUint32(8, 13, false)
  buf.set([0x49, 0x48, 0x44, 0x52], 12) // IHDR
  view.setUint32(16, width, false)
  view.setUint32(20, height, false)
  buf[24] = 8
  buf[25] = 2 // RGB
  return buf
}

describe('mobile-image-compressor.service', () => {
  it('never upscales 1080x8000 diary long screenshots to 1536 width and constrains long edge safely', () => {
    const actions = resolveMobileVisionResizeActions({ width: 1080, height: 8000 }, 1536, 1080)
    expect(actions).toHaveLength(1)
    const resize = (actions[0] as { resize: { width?: number; height?: number } }).resize
    // 1080x8000 with maxLong*2.5 = 3840 scales height to 3840 (~518x3840), never upscaling width to 1536!
    expect(resize.height).toBe(3840)
    expect(resize.width).toBeUndefined()
  })

  it('keeps already-compact 1080x3200 diary long screenshot without unnecessary resize', () => {
    const actions = resolveMobileVisionResizeActions({ width: 1080, height: 3200 }, 1536, 1080)
    expect(actions).toEqual([])
  })

  it('downscales 2560x1920 landscape and 1920x2560 portrait photos proportionally to 1536 max edge', () => {
    expect(resolveMobileVisionResizeActions({ width: 2560, height: 1920 }, 1536, 1080)).toEqual([
      { resize: { width: 1536 } }
    ])
    expect(resolveMobileVisionResizeActions({ width: 1920, height: 2560 }, 1536, 1080)).toEqual([
      { resize: { height: 1536 } }
    ])
  })

  it('zero-decode passthroughs <=1536px images and readable <=1080x4096 long screenshots within byte limit, but rejects 2560x1920', () => {
    expect(
      canPassthroughMobileVisionImage({
        byteSize: 320_000,
        maxBase64Chars: 2_000_000,
        maxDimension: 1536,
        headerBytes: makePngHeader(1280, 960)
      })
    ).toEqual({ mimeType: 'image/png', width: 1280, height: 960 })

    expect(
      canPassthroughMobileVisionImage({
        byteSize: 480_000,
        maxBase64Chars: 2_000_000,
        maxDimension: 1536,
        headerBytes: makePngHeader(1080, 3600)
      })
    ).toEqual({ mimeType: 'image/png', width: 1080, height: 3600 })

    expect(
      canPassthroughMobileVisionImage({
        byteSize: 900_000,
        maxBase64Chars: 2_000_000,
        maxDimension: 1536,
        headerBytes: makePngHeader(2560, 1920)
      })
    ).toBeNull()
  })
})
