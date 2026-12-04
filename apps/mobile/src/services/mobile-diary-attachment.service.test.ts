import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockImportUriToPath =
  vi.fn<(fromUri: string, destPath: string, fs: unknown) => Promise<void>>()
const mockDeleteAsync = vi.fn<(uri: string, opts?: unknown) => Promise<void>>()
const mockWriteAsStringAsync =
  vi.fn<(uri: string, contents: string, opts?: unknown) => Promise<void>>()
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

vi.mock('expo-image-picker', () => ({
  requestMediaLibraryPermissionsAsync: vi.fn(),
  launchImageLibraryAsync: vi.fn()
}))

vi.mock('@baishou/ui/native', () => ({
  guessImageMimeType: (name: string) => (name.endsWith('.png') ? 'image/png' : 'image/jpeg')
}))

vi.mock('./android-external-fs', () => ({
  toFileUri: (p: string) => (p.startsWith('file://') ? p : `file://${p}`),
  normalizeExternalStoragePath: (p: string) => p.replace(/^file:\/\//, '')
}))

vi.mock('./mobile-uri-import', () => ({
  importUriToPath: (...args: [string, string, unknown]) => mockImportUriToPath(...args),
  normalizeImportSourceUri: (uri: string) => uri
}))

vi.mock('./mobile-sandbox-fs', () => ({
  deleteAsync: (...args: [string, unknown?]) => mockDeleteAsync(...args),
  writeAsStringAsync: (...args: [string, string, unknown?]) => mockWriteAsStringAsync(...args),
  getInfoAsync: (...args: [string]) => mockGetInfoAsync(...args),
  readHeaderBytesSafe: (...args: [string, number?]) => mockReadHeaderBytesSafe(...args),
  EncodingType: { UTF8: 'utf8', Base64: 'base64' },
  documentDirectory: 'file:///sandbox/docs/',
  cacheDirectory: 'file:///sandbox/cache/'
}))

vi.mock('./android-nomedia.util', () => ({
  ensureAppCacheNoMediaMarker: vi.fn().mockResolvedValue(undefined)
}))

vi.mock('expo-image-manipulator', () => ({
  manipulateAsync: (...args: unknown[]) => mockManipulateAsync(...args),
  SaveFormat: { JPEG: 'jpeg', PNG: 'png', WEBP: 'webp' }
}))

import type { IFileSystem, IStoragePathService } from '@baishou/core-mobile'
import { uploadDiaryAttachments, uploadPastedDiaryImages } from './mobile-diary-attachment.service'
import { DIARY_INSERT_MAX_DIMENSION } from '../utils/mobile-diary-insert-image.util'
import {
  resetMobileSettingsStoreForTesting,
  type MobileSettingsManagerLike
} from '../stores/settings.store'

function makeRgbPngHeader(width: number, height: number): Uint8Array {
  const buf = new Uint8Array(45)
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
  const view = new DataView(buf.buffer)
  view.setUint32(8, 13, false)
  buf.set([0x49, 0x48, 0x44, 0x52], 12)
  view.setUint32(16, width, false)
  view.setUint32(20, height, false)
  buf[24] = 8
  buf[25] = 2
  buf.set([0x49, 0x44, 0x41, 0x54], 37)
  return buf
}

describe('mobile-diary-attachment.service upload & compression pipeline', () => {
  const attachDir = '/storage/emulated/0/BaiShou_Root/Personal/Journals/2026/11/attachment'
  const journalsBase = '/storage/emulated/0/BaiShou_Root/Personal/Journals'

  const pathService = {
    getDiaryAttachmentDirectory: vi.fn().mockResolvedValue(attachDir),
    getJournalsBaseDirectory: vi.fn().mockResolvedValue(journalsBase)
  } as unknown as IStoragePathService

  const fileSystem = {
    exists: vi.fn().mockResolvedValue(true),
    stat: vi.fn().mockResolvedValue({ isFile: true, size: 500_000 })
  } as unknown as IFileSystem

  beforeEach(() => {
    vi.clearAllMocks()
    resetMobileSettingsStoreForTesting()
    mockImportUriToPath.mockResolvedValue(undefined)
    mockDeleteAsync.mockResolvedValue(undefined)
    mockWriteAsStringAsync.mockResolvedValue(undefined)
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

  it('resizes >2560px opaque photo to max 2560px at quality 0.88 when compressImagesOnInsert is enabled', async () => {
    mockReadHeaderBytesSafe.mockResolvedValueOnce(makeRgbPngHeader(4032, 3024))
    mockManipulateAsync.mockResolvedValue({
      uri: 'file:///sandbox/cache/resized_photo.jpg',
      width: DIARY_INSERT_MAX_DIMENSION,
      height: 1920
    })

    const settingsManager: MobileSettingsManagerLike = {
      get: vi.fn(async () => ({ compressImagesOnInsert: true }) as never),
      set: vi.fn(async () => {})
    }

    const results = await uploadDiaryAttachments(
      pathService,
      fileSystem,
      new Date('2026-11-11T10:00:00Z'),
      [
        {
          uri: 'file:///camera/IMG_4032.png',
          fileName: 'IMG_4032.png',
          mimeType: 'image/png',
          width: 4032,
          height: 3024,
          fileSize: 4_800_000
        }
      ],
      { settingsManager }
    )

    expect(mockManipulateAsync).toHaveBeenCalledWith(
      'file:///camera/IMG_4032.png',
      [{ resize: { width: 2560 } }],
      { compress: 0.88, format: 'jpeg' }
    )
    expect(mockImportUriToPath).toHaveBeenCalledTimes(1)
    expect(mockImportUriToPath).toHaveBeenCalledWith(
      'file:///sandbox/cache/resized_photo.jpg',
      expect.stringMatching(/IMG_4032_\d+\.jpg$/),
      fileSystem
    )
    expect(mockDeleteAsync).toHaveBeenCalledWith('file:///sandbox/cache/resized_photo.jpg', {
      idempotent: true
    })
    expect(results[0]?.success).toBe(true)
    expect(results[0]?.compressed).toBe(true)
    expect(results[0]?.fileName).toMatch(/\.jpg$/)
  })

  it('preserves full resolution of mobile long screenshot (1260x4600) while compressing at Q88', async () => {
    mockReadHeaderBytesSafe.mockResolvedValueOnce(makeRgbPngHeader(1260, 4600))
    mockManipulateAsync.mockResolvedValueOnce({
      uri: 'file:///sandbox/cache/long_shot_q88.jpg',
      width: 1260,
      height: 4600
    })

    const results = await uploadDiaryAttachments(
      pathService,
      fileSystem,
      new Date('2026-11-11T10:00:00Z'),
      [
        {
          uri: 'file:///shots/long_diary.png',
          fileName: 'long_diary.png',
          mimeType: 'image/png',
          width: 1260,
          height: 4600,
          fileSize: 2_400_000
        }
      ],
      { compressImagesOnInsert: true }
    )

    expect(mockManipulateAsync).toHaveBeenCalledWith('file:///shots/long_diary.png', [], {
      compress: 0.88,
      format: 'jpeg'
    })
    expect(results[0]?.success).toBe(true)
    expect(results[0]?.compressed).toBe(true)
    expect(results[0]?.fileName).toMatch(/\.jpg$/)
  })

  it('skips compression completely when compressImagesOnInsert is false in feature_settings', async () => {
    const settingsManager: MobileSettingsManagerLike = {
      get: vi.fn(
        async (key: string) =>
          (key === 'feature_settings' ? { compressImagesOnInsert: false } : null) as never
      ),
      set: vi.fn(async () => {})
    }

    const results = await uploadDiaryAttachments(
      pathService,
      fileSystem,
      new Date('2026-11-11T10:00:00Z'),
      [
        {
          uri: 'file:///camera/IMG_4032.png',
          fileName: 'IMG_4032.png',
          mimeType: 'image/png',
          width: 4032,
          height: 3024,
          fileSize: 4_800_000
        }
      ],
      { settingsManager }
    )

    expect(mockManipulateAsync).not.toHaveBeenCalled()
    expect(mockImportUriToPath).toHaveBeenCalledWith(
      'file:///camera/IMG_4032.png',
      expect.stringMatching(/IMG_4032_\d+\.png$/),
      fileSystem
    )
    expect(results[0]?.compressed).toBe(false)
    expect(results[0]?.fileName).toMatch(/\.png$/)
  })

  it('stages content:// URI into sandbox cache when direct manipulateAsync fails, and cleans up temp files', async () => {
    mockManipulateAsync.mockImplementation(async (uri: string) => {
      if (uri.startsWith('content://')) {
        throw new Error('Glide failed to read content URI')
      }
      return {
        uri: 'file:///sandbox/cache/staged_compressed.jpg',
        width: 2560,
        height: 1920
      }
    })
    mockGetInfoAsync.mockImplementation(async (uri: string) => {
      if (uri.includes('diary_compress_stage_')) {
        return { exists: true, isDirectory: false, size: 2_800_000 }
      }
      return { exists: true, isDirectory: false, size: 210_000 }
    })
    mockReadHeaderBytesSafe.mockImplementation(async (uri: string) => {
      if (uri.includes('diary_compress_stage_')) {
        return makeRgbPngHeader(3200, 2400)
      }
      return null
    })

    const results = await uploadDiaryAttachments(
      pathService,
      fileSystem,
      new Date('2026-11-11T10:00:00Z'),
      [
        {
          uri: 'content://media/picker/0/100001',
          fileName: 'picked_photo.PNG?v=1',
          mimeType: 'image/png',
          fileSize: 0
        }
      ],
      { compressImagesOnInsert: true }
    )

    expect(results[0]?.success).toBe(true)
    expect(results[0]?.compressed).toBe(true)
    expect(results[0]?.fileName).toMatch(/^picked_photo_\d+\.jpg$/)
    expect(mockDeleteAsync).toHaveBeenCalledWith(
      expect.stringMatching(/^file:\/\/\/sandbox\/cache\/diary_compress_stage_.*\.png$/),
      { idempotent: true }
    )
    expect(mockDeleteAsync).toHaveBeenCalledWith('file:///sandbox/cache/staged_compressed.jpg', {
      idempotent: true
    })
  })

  it('degrades gracefully to uploading original image when manipulator throws', async () => {
    mockManipulateAsync.mockRejectedValue(new Error('native decode error'))

    const results = await uploadDiaryAttachments(
      pathService,
      fileSystem,
      new Date('2026-11-11T10:00:00Z'),
      [
        {
          uri: 'file:///sandbox/cache/corrupt_photo.jpg',
          fileName: 'corrupt_photo.jpg',
          mimeType: 'image/jpeg',
          width: 3000,
          height: 2000,
          fileSize: 2_000_000
        }
      ],
      { compressImagesOnInsert: true }
    )

    expect(results[0]?.success).toBe(true)
    expect(results[0]?.compressed).toBe(false)
    expect(mockImportUriToPath).toHaveBeenCalledWith(
      'file:///sandbox/cache/corrupt_photo.jpg',
      expect.stringMatching(/corrupt_photo_\d+\.jpg$/),
      fileSystem
    )
  })

  it('compresses pasted base64 images via unified upload pipeline and avoids multi-image filename collisions', async () => {
    const bigPngBase64 = `data:image/png;base64,${'A'.repeat(800_000)}`
    mockReadHeaderBytesSafe.mockResolvedValue(makeRgbPngHeader(3200, 2400))
    mockManipulateAsync.mockResolvedValue({
      uri: 'file:///sandbox/cache/pasted_compressed.jpg',
      width: 2560,
      height: 1920
    })
    mockGetInfoAsync.mockResolvedValue({ exists: true, isDirectory: false, size: 180_000 })

    const results = await uploadPastedDiaryImages(
      pathService,
      fileSystem,
      new Date('2026-11-11T10:00:00Z'),
      [
        { dataBase64: bigPngBase64, mimeType: 'image/png', fileName: 'pasted.png' },
        { dataBase64: bigPngBase64, mimeType: 'image/png', fileName: 'pasted.png' }
      ],
      { compressImagesOnInsert: true }
    )

    expect(results).toHaveLength(2)
    expect(results[0]?.success).toBe(true)
    expect(results[0]?.compressed).toBe(true)
    expect(results[1]?.success).toBe(true)
    expect(results[1]?.compressed).toBe(true)
    expect(results[0]?.fileName).not.toBe(results[1]?.fileName)
    expect(results[0]?.fileName).toMatch(/^pasted_\d+_0\.jpg$/)
    expect(results[1]?.fileName).toMatch(/^pasted_\d+_1\.jpg$/)
    expect(mockWriteAsStringAsync).toHaveBeenCalledWith(
      expect.stringMatching(/^file:\/\/\/sandbox\/cache\/paste_\d+_0\.png$/),
      'A'.repeat(800_000),
      { encoding: 'base64' }
    )
  })

  it('derives consistent extension and MIME for pasted images when mimeType is empty', async () => {
    const gifBase64 = Buffer.from([
      0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x20, 0x03, 0x58, 0x02, 0x00, 0x00
    ]).toString('base64')
    const gifResults = await uploadPastedDiaryImages(
      pathService,
      fileSystem,
      new Date('2026-11-11T10:00:00Z'),
      [{ dataBase64: gifBase64, mimeType: '' }],
      { compressImagesOnInsert: true }
    )
    expect(mockWriteAsStringAsync).toHaveBeenCalledWith(
      expect.stringMatching(/^file:\/\/\/sandbox\/cache\/paste_\d+_0\.gif$/),
      gifBase64,
      { encoding: 'base64' }
    )
    expect(mockManipulateAsync).not.toHaveBeenCalled()
    expect(gifResults[0]?.success).toBe(true)
    expect(gifResults[0]?.compressed).toBe(false)
    expect(gifResults[0]?.fileName).toMatch(/^pasted_\d+\.gif$/)

    vi.clearAllMocks()
    const unknownBase64 = Buffer.from([0x01, 0x02, 0x03, 0x04, 0x05, 0x06]).toString('base64')
    const fallbackResults = await uploadPastedDiaryImages(
      pathService,
      fileSystem,
      new Date('2026-11-11T10:00:00Z'),
      [{ dataBase64: unknownBase64, mimeType: '' }],
      { compressImagesOnInsert: false }
    )
    expect(mockWriteAsStringAsync).toHaveBeenCalledWith(
      expect.stringMatching(/^file:\/\/\/sandbox\/cache\/paste_\d+_0\.png$/),
      unknownBase64,
      { encoding: 'base64' }
    )
    expect(fallbackResults[0]?.success).toBe(true)
    expect(fallbackResults[0]?.fileName).toMatch(/^pasted_\d+\.png$/)
  })
})
