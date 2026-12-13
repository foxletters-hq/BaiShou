import * as fs from 'fs/promises'
import * as os from 'os'
import * as path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockSettingsGet = vi.fn()
const mockCreateFromBuffer = vi.fn()

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn() },
  dialog: { showOpenDialog: vi.fn() },
  BrowserWindow: { fromWebContents: vi.fn() },
  shell: { showItemInFolder: vi.fn(), openPath: vi.fn() },
  nativeImage: {
    createFromBuffer: (...args: unknown[]) => mockCreateFromBuffer(...args),
    createFromPath: vi.fn()
  }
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

vi.mock('../agent-helpers', () => ({
  getAgentManagers: vi.fn(),
  getActiveProvider: vi.fn()
}))

import { persistDesktopAgentAttachments } from '../agent-attachment.ipc'
import type { DecodedDiaryImageLike } from '../attachment.ipc'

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
  return {
    isEmpty: () => false,
    getSize: () => ({ width: opts.width, height: opts.height }),
    resize: (dims) => {
      opts.onResize?.(dims)
      return makeFakeImage({ ...opts, width: dims.width, height: dims.height })
    },
    toBitmap: () => bitmap,
    toJPEG: (q) => {
      opts.onToJPEG?.(q)
      return Buffer.alloc(opts.jpegBytes ?? 320 * 1024, 0xdd)
    },
    toPNG: () => Buffer.alloc(opts.pngBytes ?? 420 * 1024, 0xee)
  }
}

describe('desktop agent chat attachment persistence & image compression', () => {
  let tmpDir = ''
  let sourceDir = ''
  let sessionAttachDir = ''

  beforeEach(async () => {
    vi.clearAllMocks()
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-agent-att-'))
    sourceDir = path.join(tmpDir, 'src')
    sessionAttachDir = path.join(tmpDir, 'Attachments', 'sess_1')
    await fs.mkdir(sourceDir, { recursive: true })
  })

  afterEach(async () => {
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true })
    }
  })

  it('compresses >2560px opaque PNG filePath to .jpg at Q88 and updates url/filePath/fileName/mimeType', async () => {
    mockSettingsGet.mockResolvedValue({ compressImagesOnInsert: true })
    let resizedDims: { width: number; height: number; quality?: string } | null = null
    let usedQuality: number | null = null
    mockCreateFromBuffer.mockImplementation(() =>
      makeFakeImage({
        width: 4000,
        height: 3000,
        hasAlpha: false,
        jpegBytes: 360 * 1024,
        onResize: (d) => {
          resizedDims = d
        },
        onToJPEG: (q) => {
          usedQuality = q
        }
      })
    )

    const srcFile = path.join(sourceDir, 'photo.png')
    await fs.writeFile(srcFile, Buffer.alloc(3 * 1024 * 1024, 0x11))

    const [saved] = await persistDesktopAgentAttachments({
      attachments: [
        {
          filePath: srcFile,
          fileName: 'photo.png',
          name: 'photo.png',
          mimeType: 'image/png'
        }
      ],
      sessionAttachDir,
      activeModelId: 'gpt-4o',
      activeProviderType: 'openai'
    })

    expect(resizedDims).toEqual({ width: 2560, height: 1920, quality: 'best' })
    expect(usedQuality).toBe(88)
    expect(saved.filePath).toMatch(/photo_\d+\.jpg$/)
    expect(saved.url).toMatch(/^file:\/\/\/.*photo_\d+\.jpg$/)
    expect(saved.fileName).toBe('photo.jpg')
    expect(saved.name).toBe('photo.jpg')
    expect(saved.mimeType).toBe('image/jpeg')
    expect(saved.isImage).toBe(true)
    const stat = await fs.stat(saved.filePath)
    expect(stat.size).toBe(360 * 1024)
  })

  it('protects mobile long screenshots (1260x4600) in chat without downscaling width', async () => {
    mockSettingsGet.mockResolvedValue({ compressImagesOnInsert: true })
    const resizeSpy = vi.fn()
    mockCreateFromBuffer.mockImplementation(() =>
      makeFakeImage({
        width: 1260,
        height: 4600,
        hasAlpha: false,
        jpegBytes: 420 * 1024,
        onResize: resizeSpy
      })
    )

    const longBuf = Buffer.alloc(2 * 1024 * 1024, 0x22)
    const [saved] = await persistDesktopAgentAttachments({
      attachments: [
        {
          fileName: 'long_shot.png',
          name: 'long_shot.png',
          mimeType: 'image/png',
          data: `data:image/png;base64,${longBuf.toString('base64')}`
        }
      ],
      sessionAttachDir,
      activeModelId: 'gpt-4o',
      activeProviderType: 'openai'
    })

    expect(resizeSpy).not.toHaveBeenCalled()
    expect(saved.filePath).toMatch(/long_shot_\d+\.jpg$/)
    expect(saved.fileName).toBe('long_shot.jpg')
    expect(saved.mimeType).toBe('image/jpeg')
    expect(saved.data).toBeUndefined()
    const stat = await fs.stat(saved.filePath)
    expect(stat.size).toBe(420 * 1024)
  })

  it('keeps original image untouched when compressImagesOnInsert is false', async () => {
    mockSettingsGet.mockResolvedValue({ compressImagesOnInsert: false })
    const origBuf = Buffer.alloc(2 * 1024 * 1024, 0x33)
    const srcFile = path.join(sourceDir, 'raw_shot.png')
    await fs.writeFile(srcFile, origBuf)

    const [savedFile, savedPaste] = await persistDesktopAgentAttachments({
      attachments: [
        {
          filePath: srcFile,
          fileName: 'raw_shot.png',
          mimeType: 'image/png'
        },
        {
          fileName: 'paste_raw.png',
          mimeType: 'image/png',
          data: `data:image/png;base64,${Buffer.alloc(700 * 1024, 0x44).toString('base64')}`
        }
      ],
      sessionAttachDir,
      activeModelId: 'gpt-4o',
      activeProviderType: 'openai'
    })

    expect(mockCreateFromBuffer).not.toHaveBeenCalled()
    expect(savedFile.filePath).toMatch(/raw_shot_\d+_0\.png$/)
    expect(savedFile.fileName).toBe('raw_shot.png')
    expect(savedFile.mimeType).toBe('image/png')
    expect((await fs.stat(savedFile.filePath)).size).toBe(origBuf.byteLength)

    expect(savedPaste.filePath).toMatch(/paste_raw_\d+_1\.png$/)
    expect(savedPaste.mimeType).toBe('image/png')
    expect((await fs.stat(savedPaste.filePath)).size).toBe(700 * 1024)
  })

  it('does not affect non-image attachments or GIF/SVG files', async () => {
    mockSettingsGet.mockResolvedValue({ compressImagesOnInsert: true })
    const txtFile = path.join(sourceDir, 'notes.txt')
    const gifFile = path.join(sourceDir, 'anim.gif')
    await fs.writeFile(txtFile, 'hello chat document', 'utf8')
    await fs.writeFile(gifFile, Buffer.from('GIF89a-demo-payload'))

    const [savedTxt, savedGif] = await persistDesktopAgentAttachments({
      attachments: [
        { filePath: txtFile, fileName: 'notes.txt', mimeType: 'text/plain' },
        { filePath: gifFile, fileName: 'anim.gif', mimeType: 'image/gif' }
      ],
      sessionAttachDir,
      activeModelId: 'gpt-4o',
      activeProviderType: 'openai'
    })

    expect(mockCreateFromBuffer).not.toHaveBeenCalled()
    expect(savedTxt.isText).toBe(true)
    expect(savedTxt.isImage).toBe(false)
    expect(savedTxt.textContent).toBe('hello chat document')

    expect(savedGif.isImage).toBe(true)
    expect(savedGif.filePath).toMatch(/anim_\d+_1\.gif$/)
    expect(savedGif.mimeType).toBe('image/gif')
  })
})
