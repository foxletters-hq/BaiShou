import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearImageCompressor } from '../image-compressor.registry'
import { normalizeImageForModel } from '../normalize-image-for-model'

function makeMinimalPngHeaderBytes(width: number, height: number): Buffer {
  const buf = Buffer.alloc(33)
  // PNG signature
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0)
  // IHDR length = 13, type = IHDR
  buf.writeUInt32BE(13, 8)
  buf.write('IHDR', 12, 'ascii')
  buf.writeUInt32BE(width, 16)
  buf.writeUInt32BE(height, 20)
  buf[24] = 8 // bit depth
  buf[25] = 2 // color type = RGB (opaque)
  return buf
}

afterEach(() => {
  clearImageCompressor()
  vi.unstubAllGlobals()
  vi.resetModules()
})

describe('normalizeImageForModel', () => {
  it('should keep small inline png as bare base64', async () => {
    const result = await normalizeImageForModel({
      data: 'data:image/png;base64,ZmFrZQ==',
      mimeType: 'image/png',
      fileName: 'page.png'
    })

    expect(result).toEqual({ base64: 'ZmFrZQ==', mimeType: 'image/png' })
  })

  it('should passthrough already-sized local png in Electron without calling nativeImage decode', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-img-norm-'))
    const filePath = path.join(tempDir, 'small-shot.png')
    const pngBytes = makeMinimalPngHeaderBytes(1200, 900)
    await fs.writeFile(filePath, pngBytes)

    const createFromPathSpy = vi.fn()
    const createFromBufferSpy = vi.fn()
    vi.stubGlobal('process', {
      ...process,
      versions: { ...process.versions, electron: '38.0.0' }
    })
    vi.doMock('electron', () => ({
      nativeImage: {
        createFromBuffer: createFromBufferSpy,
        createFromPath: createFromPathSpy
      }
    }))

    try {
      const { normalizeImageForModel: load } = await import('../normalize-image-for-model')
      const result = await load({
        filePath,
        mimeType: 'image/png',
        fileName: 'small-shot.png'
      })

      expect(result).toEqual({
        base64: pngBytes.toString('base64'),
        mimeType: 'image/png'
      })
      expect(createFromPathSpy).not.toHaveBeenCalled()
      expect(createFromBufferSpy).not.toHaveBeenCalled()
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true })
    }
  })

  it('should jpeg-compress an in-memory page when electron can read the buffer', async () => {
    const jpeg = Buffer.from('jpeg-bytes')
    vi.stubGlobal('process', {
      ...process,
      versions: { ...process.versions, electron: '38.0.0' }
    })
    vi.doMock('electron', () => ({
      nativeImage: {
        createFromBuffer: () => ({
          isEmpty: () => false,
          getSize: () => ({ width: 2000, height: 2800 }),
          resize: () => ({
            isEmpty: () => false,
            getSize: () => ({ width: 1097, height: 1536 }),
            resize: () => {
              throw new Error('already resized')
            },
            toJPEG: () => jpeg
          }),
          toJPEG: () => jpeg
        }),
        createFromPath: () => {
          throw new Error('path not used')
        }
      }
    }))

    const { normalizeImageForModel: load } = await import('../normalize-image-for-model')
    const result = await load({
      data: Buffer.from('png-bytes').toString('base64'),
      mimeType: 'image/png',
      fileName: 'page.png'
    })

    expect(result).toEqual({
      base64: jpeg.toString('base64'),
      mimeType: 'image/jpeg'
    })
  })
})
