import { beforeEach, describe, expect, it, vi } from 'vitest'
import { writeZipStore } from '@baishou/shared'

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

vi.mock('@baishou/ui/native', () => ({
  guessImageMimeType: (name: string) => (name.endsWith('.png') ? 'image/png' : 'image/jpeg')
}))

vi.mock('../android-external-fs', () => ({
  toFileUri: (p: string) => (p.startsWith('file://') ? p : `file://${p}`),
  normalizeExternalStoragePath: (p: string) => p.replace(/^file:\/\//, '')
}))

vi.mock('../mobile-uri-import', () => ({
  importUriToPath: (...args: [string, string, unknown]) => mockImportUriToPath(...args),
  normalizeImportSourceUri: (uri: string) => uri
}))

vi.mock('../mobile-sandbox-fs', () => ({
  deleteAsync: (...args: [string, unknown?]) => mockDeleteAsync(...args),
  writeAsStringAsync: (...args: [string, string, unknown?]) => mockWriteAsStringAsync(...args),
  getInfoAsync: (...args: [string]) => mockGetInfoAsync(...args),
  readHeaderBytesSafe: (...args: [string, number?]) => mockReadHeaderBytesSafe(...args),
  EncodingType: { UTF8: 'utf8', Base64: 'base64' },
  documentDirectory: 'file:///sandbox/docs/',
  cacheDirectory: 'file:///sandbox/cache/'
}))

vi.mock('../android-nomedia.util', () => ({
  ensureAppCacheNoMediaMarker: vi.fn().mockResolvedValue(undefined)
}))

vi.mock('expo-image-manipulator', () => ({
  manipulateAsync: (...args: unknown[]) => mockManipulateAsync(...args),
  SaveFormat: { JPEG: 'jpeg', PNG: 'png', WEBP: 'webp' }
}))

import { processAgentAttachments } from '../mobile-agent-attachment.util'
import {
  resetMobileSettingsStoreForTesting,
  type MobileSettingsManagerLike
} from '../../stores/settings.store'

const encoder = new TextEncoder()

function uint8ToBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64')
}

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

describe('processAgentAttachments', () => {
  const pathService = {
    getAttachmentsBaseDirectory: vi.fn().mockResolvedValue('/vault/Attachments')
  } as any

  beforeEach(() => {
    vi.clearAllMocks()
    resetMobileSettingsStoreForTesting()
    mockImportUriToPath.mockResolvedValue(undefined)
    mockDeleteAsync.mockResolvedValue(undefined)
    mockWriteAsStringAsync.mockResolvedValue(undefined)
    mockGetInfoAsync.mockResolvedValue({ exists: true, isDirectory: false, size: 220_000 })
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

  it('should read textContent for .py files on mobile without invoking image compression', async () => {
    const fileSystem = {
      mkdir: vi.fn().mockResolvedValue(undefined),
      stat: vi.fn().mockResolvedValue({ size: 64 }),
      readFile: vi.fn().mockResolvedValue('def hello():\n    return 42\n')
    } as any

    const result = await processAgentAttachments(
      pathService,
      fileSystem,
      'sess_1',
      [
        {
          fileName: 'script.py',
          filePath: 'content://com.android.providers.downloads.documents/document/1001'
        }
      ],
      'deepseek-chat',
      'deepseek'
    )

    expect(mockManipulateAsync).not.toHaveBeenCalled()
    expect(result).toHaveLength(1)
    expect(result?.[0]?.isText).toBe(true)
    expect(result?.[0]?.textContent).toContain('def hello():')
    expect(result?.[0]?.filePath).toMatch(/\/vault\/Attachments\/sess_1\/script_\d+\.py$/)
  })

  it('should extract Markdown textContent for .docx files on mobile', async () => {
    const docXml = `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>移动端 Word 附件测试</w:t></w:r></w:p></w:body></w:document>`
    const zip = writeZipStore([{ name: 'word/document.xml', data: encoder.encode(docXml) }])
    const b64 = uint8ToBase64(zip)

    const fileSystem = {
      mkdir: vi.fn().mockResolvedValue(undefined),
      stat: vi.fn().mockResolvedValue({ size: zip.byteLength }),
      readFile: vi.fn().mockResolvedValue(b64)
    } as any

    const result = await processAgentAttachments(
      pathService,
      fileSystem,
      'sess_1',
      [
        {
          fileName: 'report.docx',
          filePath: 'file:///cache/report.docx'
        }
      ],
      'deepseek-chat',
      'deepseek'
    )

    expect(mockManipulateAsync).not.toHaveBeenCalled()
    expect(result).toHaveLength(1)
    expect(result?.[0]?.isText).toBe(true)
    expect(result?.[0]?.textContent).toBe('移动端 Word 附件测试')
  })

  it('compresses >2560px opaque PNG chat image to .jpg at Q88, updates metadata, and cleans up temp file', async () => {
    mockReadHeaderBytesSafe.mockResolvedValueOnce(makeRgbPngHeader(4032, 3024))
    mockManipulateAsync.mockResolvedValueOnce({
      uri: 'file:///sandbox/cache/chat_resized.jpg',
      width: 2560,
      height: 1920
    })

    const fileSystem = {
      mkdir: vi.fn().mockResolvedValue(undefined),
      stat: vi.fn().mockResolvedValue({ isFile: true, size: 4_800_000 })
    } as any
    const settingsManager: MobileSettingsManagerLike = {
      get: vi.fn(async () => ({ compressImagesOnInsert: true }) as never),
      set: vi.fn(async () => {})
    }

    const result = await processAgentAttachments(
      pathService,
      fileSystem,
      'sess_1',
      [
        {
          fileName: 'camera.png',
          name: 'camera.png',
          filePath: 'file:///camera/camera.png',
          mimeType: 'image/png',
          width: 4032,
          height: 3024,
          fileSize: 4_800_000
        }
      ],
      'gpt-4o',
      'openai',
      { settingsManager }
    )

    expect(mockManipulateAsync).toHaveBeenCalledWith(
      'file:///camera/camera.png',
      [{ resize: { width: 2560 } }],
      { compress: 0.88, format: 'jpeg' }
    )
    expect(mockImportUriToPath).toHaveBeenCalledWith(
      'file:///sandbox/cache/chat_resized.jpg',
      expect.stringMatching(/\/vault\/Attachments\/sess_1\/camera_\d+\.jpg$/),
      fileSystem
    )
    expect(mockDeleteAsync).toHaveBeenCalledWith('file:///sandbox/cache/chat_resized.jpg', {
      idempotent: true
    })
    expect(result?.[0]?.filePath).toMatch(/\/vault\/Attachments\/sess_1\/camera_\d+\.jpg$/)
    expect(result?.[0]?.fileName).toBe('camera.jpg')
    expect(result?.[0]?.name).toBe('camera.jpg')
    expect(result?.[0]?.mimeType).toBe('image/jpeg')
    expect(result?.[0]?.isImage).toBe(true)
  })

  it('protects long screenshots (1260x4600) in mobile chat without shrinking width', async () => {
    mockReadHeaderBytesSafe.mockResolvedValueOnce(makeRgbPngHeader(1260, 4600))
    mockManipulateAsync.mockResolvedValueOnce({
      uri: 'file:///sandbox/cache/chat_long.jpg',
      width: 1260,
      height: 4600
    })

    const fileSystem = {
      mkdir: vi.fn().mockResolvedValue(undefined),
      stat: vi.fn().mockResolvedValue({ isFile: true, size: 2_400_000 })
    } as any

    const result = await processAgentAttachments(
      pathService,
      fileSystem,
      'sess_1',
      [
        {
          fileName: 'long_screen.png',
          filePath: 'file:///shots/long_screen.png',
          mimeType: 'image/png',
          width: 1260,
          height: 4600,
          fileSize: 2_400_000
        }
      ],
      'gpt-4o',
      'openai',
      { compressImagesOnInsert: true }
    )

    expect(mockManipulateAsync).toHaveBeenCalledWith('file:///shots/long_screen.png', [], {
      compress: 0.88,
      format: 'jpeg'
    })
    expect(result?.[0]?.filePath).toMatch(/long_screen_\d+\.jpg$/)
    expect(result?.[0]?.mimeType).toBe('image/jpeg')
  })

  it('compresses pasted base64 chat images when enabled and cleans both temp paste and output files', async () => {
    const bigBase64 = `data:image/png;base64,${'A'.repeat(800_000)}`
    mockReadHeaderBytesSafe.mockResolvedValueOnce(makeRgbPngHeader(3200, 2400))
    mockManipulateAsync.mockResolvedValueOnce({
      uri: 'file:///sandbox/cache/pasted_chat_q88.jpg',
      width: 2560,
      height: 1920
    })

    const fileSystem = {
      mkdir: vi.fn().mockResolvedValue(undefined),
      writeFile: vi.fn().mockResolvedValue(undefined)
    } as any

    const result = await processAgentAttachments(
      pathService,
      fileSystem,
      'sess_1',
      [{ data: bigBase64, mimeType: 'image/png' }],
      'gpt-4o',
      'openai',
      { compressImagesOnInsert: true }
    )

    expect(mockWriteAsStringAsync).toHaveBeenCalledWith(
      expect.stringMatching(/^file:\/\/\/sandbox\/cache\/agent_paste_.*\.png$/),
      'A'.repeat(800_000),
      { encoding: 'base64' }
    )
    expect(mockImportUriToPath).toHaveBeenCalledWith(
      'file:///sandbox/cache/pasted_chat_q88.jpg',
      expect.stringMatching(/\/vault\/Attachments\/sess_1\/pasted_\d+\.jpg$/),
      fileSystem
    )
    expect(mockDeleteAsync).toHaveBeenCalledWith('file:///sandbox/cache/pasted_chat_q88.jpg', {
      idempotent: true
    })
    expect(mockDeleteAsync).toHaveBeenCalledWith(
      expect.stringMatching(/^file:\/\/\/sandbox\/cache\/agent_paste_.*\.png$/),
      { idempotent: true }
    )
    expect(result?.[0]?.fileName).toMatch(/^pasted_\d+\.jpg$/)
    expect(result?.[0]?.mimeType).toBe('image/jpeg')
    expect(result?.[0]?.data).toBeUndefined()
  })

  it('preserves original chat images untouched when compressImagesOnInsert is false', async () => {
    const fileSystem = {
      mkdir: vi.fn().mockResolvedValue(undefined),
      writeFile: vi.fn().mockResolvedValue(undefined)
    } as any
    const settingsManager: MobileSettingsManagerLike = {
      get: vi.fn(
        async (key: string) =>
          (key === 'feature_settings' ? { compressImagesOnInsert: false } : null) as never
      ),
      set: vi.fn(async () => {})
    }

    const result = await processAgentAttachments(
      pathService,
      fileSystem,
      'sess_1',
      [
        {
          fileName: 'orig.png',
          filePath: 'file:///camera/orig.png',
          mimeType: 'image/png',
          width: 4032,
          height: 3024,
          fileSize: 4_800_000
        },
        {
          data: `data:image/png;base64,${'A'.repeat(800_000)}`,
          mimeType: 'image/png'
        }
      ],
      'gpt-4o',
      'openai',
      { settingsManager }
    )

    expect(mockManipulateAsync).not.toHaveBeenCalled()
    expect(mockImportUriToPath).toHaveBeenCalledWith(
      'file:///camera/orig.png',
      expect.stringMatching(/\/vault\/Attachments\/sess_1\/orig_\d+_0\.png$/),
      fileSystem
    )
    expect(fileSystem.writeFile).toHaveBeenCalledWith(
      expect.stringMatching(/\/vault\/Attachments\/sess_1\/pasted_\d+_1\.png$/),
      'A'.repeat(800_000),
      'base64'
    )
    expect(result?.[0]?.mimeType).toBe('image/png')
    expect(result?.[1]?.mimeType).toBe('image/png')
  })
})
