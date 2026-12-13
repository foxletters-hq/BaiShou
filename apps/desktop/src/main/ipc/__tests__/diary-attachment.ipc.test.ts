import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn() },
  shell: { openPath: vi.fn() }
}))

vi.mock('../attachment.ipc', () => ({
  compressDiaryImageBuffer: vi.fn(({ buffer, ext }) => ({ buffer, ext })),
  isCompressibleDiaryImageExt: vi.fn(() => false),
  readCompressImagesOnInsertSetting: vi.fn(async () => false)
}))

vi.mock('../vault.ipc', () => ({
  pathService: {
    getDiaryAttachmentDirectory: vi.fn(async () => '/tmp/Journals/2026/11/attachment'),
    getJournalsBaseDirectory: vi.fn(async () => '/tmp/Journals')
  }
}))

import {
  getExtensionFromMimeType,
  parseDiaryAttachmentDate,
  resolveSupportedDiaryImageExt,
  sanitizeDiaryAttachmentBaseName
} from '../diary-attachment.ipc'

describe('diary-attachment.ipc image-only MIME & extension guard', () => {
  it('maps supported image MIME types accurately', () => {
    expect(getExtensionFromMimeType('image/png')).toBe('.png')
    expect(getExtensionFromMimeType('image/jpeg')).toBe('.jpg')
    expect(getExtensionFromMimeType('image/webp')).toBe('.webp')
    expect(getExtensionFromMimeType('image/gif')).toBe('.gif')
    expect(getExtensionFromMimeType('image/bmp')).toBe('.bmp')
    expect(getExtensionFromMimeType('image/avif')).toBe('.avif')
    expect(getExtensionFromMimeType('image/svg+xml; charset=utf-8')).toBe('.svg')
  })

  it('never falls back non-image or unknown MIME types to .png', () => {
    expect(getExtensionFromMimeType('video/mp4')).toBeNull()
    expect(getExtensionFromMimeType('video/quicktime')).toBeNull()
    expect(getExtensionFromMimeType('application/pdf')).toBeNull()
    expect(getExtensionFromMimeType('audio/mp3')).toBeNull()
    expect(getExtensionFromMimeType('')).toBeNull()
    expect(getExtensionFromMimeType(undefined)).toBeNull()
  })

  it('rejects pasted or dropped video/non-image files while accepting valid images', () => {
    expect(
      resolveSupportedDiaryImageExt({
        fileName: 'clip.mp4',
        mimeType: 'video/mp4',
        data: 'AAAA'
      })
    ).toBeNull()

    expect(
      resolveSupportedDiaryImageExt({
        fileName: 'movie.mov',
        mimeType: 'video/quicktime',
        filePath: '/Users/demo/movie.mov'
      })
    ).toBeNull()

    expect(
      resolveSupportedDiaryImageExt({
        fileName: 'doc.pdf',
        mimeType: 'application/pdf',
        data: 'JVBERi0='
      })
    ).toBeNull()

    expect(
      resolveSupportedDiaryImageExt({
        fileName: 'shot.webp',
        mimeType: 'image/webp',
        data: 'UklGRg=='
      })
    ).toBe('.webp')

    expect(
      resolveSupportedDiaryImageExt({
        fileName: 'clipboard.bin',
        mimeType: 'application/octet-stream',
        data: 'data:image/png;base64,iVBORw0KGgo='
      })
    ).toBe('.png')
  })

  it('parses YYYY-MM-DD and ISO prefixes in local calendar timezone without month shift', () => {
    const firstOfMonth = parseDiaryAttachmentDate('2026-11-01')
    expect(firstOfMonth.getFullYear()).toBe(2026)
    expect(firstOfMonth.getMonth()).toBe(10)
    expect(firstOfMonth.getDate()).toBe(1)

    const withTime = parseDiaryAttachmentDate('2026-01-01T00:00:00.000Z')
    expect(withTime.getFullYear()).toBe(2026)
    expect(withTime.getMonth()).toBe(0)
    expect(withTime.getDate()).toBe(1)
  })

  it('sanitizes URL and Markdown unsafe characters in attachment base names', () => {
    expect(sanitizeDiaryAttachmentBaseName('photo #1?v=2&a=100% (copy)')).toBe(
      'photo_1_v=2_a=100_copy_'
    )
    expect(sanitizeDiaryAttachmentBaseName('   ')).toBe('_')
    expect(sanitizeDiaryAttachmentBaseName('')).toBe('image')
  })
})
