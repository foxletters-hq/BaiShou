import { beforeEach, describe, expect, it, vi } from 'vitest'

const manipulateAsyncMock = vi.fn()

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  Image: {
    getSize: vi.fn(
      (uri: string, success: (w: number, h: number) => void, failure?: (err: unknown) => void) => {
        if (uri.includes('BaiShou_Root')) {
          failure?.(new Error('external storage unreadable'))
          return
        }
        success(2400, 1800)
      }
    )
  }
}))

vi.mock('expo-image-manipulator', () => ({
  manipulateAsync: (...args: unknown[]) => manipulateAsyncMock(...args),
  SaveFormat: {
    JPEG: 'jpeg',
    PNG: 'png',
    WEBP: 'webp'
  }
}))

vi.mock('../../services/mobile-app-paths', () => ({
  getAppCacheDirectory: () => '/data/user/0/com.baishou/cache/'
}))

vi.mock('../../services/android-nomedia.util', () => ({
  ensureAppCacheNoMediaMarker: vi.fn(async () => {})
}))

vi.mock('../../services/mobile-uri-import', () => ({
  normalizeImportSourceUri: (u: string) => u
}))

vi.mock('../../services/mobile-sandbox-fs', () => ({
  cacheDirectory: '/data/user/0/com.baishou/cache/',
  readHeaderBytesSafe: vi.fn(async () => null),
  deleteAsync: vi.fn(async () => {})
}))

vi.mock('../../services/android-external-fs', () => ({
  isExternalStoragePath: (p: string) => p.includes('BaiShou_Root') || p.startsWith('/storage/'),
  normalizeExternalStoragePath: (p: string) => {
    const stripped = p.replace(/^file:\/\//, '')
    return stripped
      .split('/')
      .map((seg) => {
        if (!seg) return ''
        try {
          return decodeURIComponent(seg)
        } catch {
          return seg
        }
      })
      .join('/')
  },
  toFileUri: (p: string) => (p.startsWith('file://') ? p : `file://${p}`),
  externalGetInfoSafe: vi.fn(() => ({ exists: false, isDirectory: false, size: 0 })),
  externalReadB64Safe: vi.fn(() => '')
}))

vi.mock('@baishou/ui/native', () => ({
  guessImageMimeType: (name: string) => (name.endsWith('.png') ? 'image/png' : 'image/jpeg')
}))

import type { IFileSystem, IStoragePathService } from '@baishou/core-mobile'
import {
  clearDiaryAttachmentAbsPathCache,
  isDiaryAttachmentSrc,
  normalizeDiaryAttachmentFileName,
  resolveDiaryAttachmentAbsPath
} from '../mobile-diary-attachment-resolver'
import { resolveAttachmentImageDataUri } from '../mobile-attachment-image-resolver'

describe('mobile diary synced attachment resolution & external sandbox staging', () => {
  beforeEach(() => {
    clearDiaryAttachmentAbsPathCache()
    manipulateAsyncMock.mockReset()
  })

  it('normalizes ./attachment/, width suffixes, and percent-encoded Chinese filenames safely', () => {
    expect(isDiaryAttachmentSrc('attachment/photo.jpg')).toBe(true)
    expect(isDiaryAttachmentSrc('./attachment/photo.jpg')).toBe(true)
    expect(isDiaryAttachmentSrc('https://example.com/a.jpg')).toBe(false)

    expect(
      normalizeDiaryAttachmentFileName(
        'attachment/%E5%BE%AE%E4%BF%A1%E5%9B%BE%E7%89%87_1760000000000.jpg'
      )
    ).toBe('微信图片_1760000000000.jpg')
    expect(normalizeDiaryAttachmentFileName('./attachment/sunset.png | 320')).toBe('sunset.png')
    expect(normalizeDiaryAttachmentFileName('attachment/../../etc/passwd')).toBe('')
  })

  it('resolves percent-encoded diary image in Journals attachment/ and falls back to Attachments session folder', async () => {
    const existingFiles = new Set<string>([
      '/storage/emulated/0/BaiShou_Root/Personal/Journals/2026/11/attachment/微信图片_1760000000000.jpg',
      '/storage/emulated/0/BaiShou_Root/Personal/Attachments/sess-01/chat_only_1760000000001.png'
    ])

    const pathService = {
      getDiaryAttachmentDirectory: vi.fn(
        async () => '/storage/emulated/0/BaiShou_Root/Personal/Journals/2026/11/attachment'
      ),
      getJournalsBaseDirectory: vi.fn(
        async () => '/storage/emulated/0/BaiShou_Root/Personal/Journals'
      ),
      getDiaryAttachmentDirectoryByYearMonth: vi.fn(
        async (ym: string) =>
          `/storage/emulated/0/BaiShou_Root/Personal/Journals/${ym.replace('-', '/')}/attachment`
      ),
      getAttachmentsBaseDirectory: vi.fn(
        async () => '/storage/emulated/0/BaiShou_Root/Personal/Attachments'
      )
    } as unknown as IStoragePathService

    const fileSystem = {
      exists: vi.fn(async (p: string) => existingFiles.has(p)),
      readdir: vi.fn(async (dir: string) => {
        if (dir.endsWith('/Attachments')) return ['sess-01']
        return []
      })
    } as unknown as IFileSystem

    const chineseResolved = await resolveDiaryAttachmentAbsPath(
      pathService,
      fileSystem,
      new Date(2026, 10, 19),
      'attachment/%E5%BE%AE%E4%BF%A1%E5%9B%BE%E7%89%87_1760000000000.jpg'
    )
    expect(chineseResolved).toBe(
      '/storage/emulated/0/BaiShou_Root/Personal/Journals/2026/11/attachment/微信图片_1760000000000.jpg'
    )

    const fallbackResolved = await resolveDiaryAttachmentAbsPath(
      pathService,
      fileSystem,
      new Date(2026, 10, 19),
      'attachment/chat_only_1760000000001.png'
    )
    expect(fallbackResolved).toBe(
      '/storage/emulated/0/BaiShou_Root/Personal/Attachments/sess-01/chat_only_1760000000001.png'
    )
  })

  it('stages external-storage large chat images into sandbox cache when direct manipulateAsync fails, then cleans up', async () => {
    const externalPath =
      '/storage/emulated/0/BaiShou_Root/Personal/Journals/2026/11/attachment/未压缩原图_1760000000000.jpg'
    const copiedPaths: Array<{ src: string; dest: string }> = []
    const unlinkedPaths: string[] = []

    manipulateAsyncMock.mockImplementation(async (uri: string) => {
      if (uri.includes('BaiShou_Root')) {
        throw new Error('Cannot open external storage URI directly')
      }
      return { uri: `${uri}.out.jpg`, base64: 'U1RBR0VEX09L' }
    })

    const fileSystem = {
      stat: vi.fn(async () => ({ isFile: true, size: 2_400_000 })),
      copyFile: vi.fn(async (src: string, dest: string) => {
        copiedPaths.push({ src, dest })
      }),
      unlink: vi.fn(async (p: string) => {
        unlinkedPaths.push(p)
      }),
      readFile: vi.fn(async () => 'UkFXX0ZBTExCQUNL')
    } as unknown as IFileSystem

    const editorUri = await resolveAttachmentImageDataUri(fileSystem, externalPath, 'editor')
    expect(editorUri).toBe('data:image/jpeg;base64,U1RBR0VEX09L')
    expect(copiedPaths).toHaveLength(1)
    expect(copiedPaths[0]!.src).toBe(externalPath)
    expect(copiedPaths[0]!.dest).toMatch(
      /^\/data\/user\/0\/com\.baishou\/cache\/baishou_img_stage_\d+_\d+\.jpg$/
    )
    expect(unlinkedPaths).toEqual([copiedPaths[0]!.dest])
  })

  it('falls back to reading uncompressed <=4MB external image as data URI in editor when manipulator fails completely', async () => {
    const externalPath =
      '/storage/emulated/0/BaiShou_Root/Personal/Journals/2026/11/attachment/big_chat_photo.jpg'
    manipulateAsyncMock.mockRejectedValue(new Error('manipulator failed'))

    const fileSystem = {
      stat: vi.fn(async () => ({ isFile: true, size: 2_000_000 })),
      copyFile: vi.fn(async () => {}),
      unlink: vi.fn(async () => {}),
      readFile: vi.fn(async () => 'RkFMTEJBQ0tfSlBH')
    } as unknown as IFileSystem

    const editorUri = await resolveAttachmentImageDataUri(fileSystem, externalPath, 'editor')
    expect(editorUri).toBe('data:image/jpeg;base64,RkFMTEJBQ0tfSlBH')
  })
})
