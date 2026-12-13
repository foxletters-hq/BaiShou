import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  detectImageFormat,
  detectImageFormatFromBase64,
  detectImageFormatFromBytes,
  formatToExtension,
  isAlphaPreservingRasterFormat
} from '../mobile-image-format.util'

const here = dirname(fileURLToPath(import.meta.url))

describe('mobile-image-format.util', () => {
  it('detects PNG, WebP, GIF, and JPEG magic headers accurately', () => {
    const pngHeader = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
    const webpHeader = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0x24, 0x01, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50
    ])
    const gifHeader = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
    const jpegHeader = new Uint8Array([0xff, 0xd8, 0xff, 0xe0])

    expect(detectImageFormatFromBytes(pngHeader)).toBe('png')
    expect(detectImageFormatFromBytes(webpHeader)).toBe('webp')
    expect(detectImageFormatFromBytes(gifHeader)).toBe('gif')
    expect(detectImageFormatFromBytes(jpegHeader)).toBe('jpeg')
  })

  it('decodes base64 header prefix to detect transparent formats without extension', () => {
    const webpBase64 = Buffer.from([
      0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50
    ]).toString('base64')
    expect(detectImageFormatFromBase64(webpBase64)).toBe('webp')
  })

  it('resolves MIME types and filenames and marks png/webp as alpha-preserving raster formats', () => {
    expect(detectImageFormat({ mimeType: 'image/webp' })).toBe('webp')
    expect(detectImageFormat({ fileName: 'cat_sticker.PNG' })).toBe('png')
    expect(detectImageFormat({ uri: 'file:///tmp/dance.gif?v=1' })).toBe('gif')
    expect(isAlphaPreservingRasterFormat('png')).toBe(true)
    expect(isAlphaPreservingRasterFormat('webp')).toBe(true)
    expect(isAlphaPreservingRasterFormat('jpeg')).toBe(false)
    expect(formatToExtension('webp')).toBe('webp')
    expect(formatToExtension('gif')).toBe('gif')
  })

  it('preserves PNG/WebP/GIF alpha in resolver and picker without JPEG flattening', () => {
    const resolverSrc = readFileSync(join(here, '../mobile-attachment-image-resolver.ts'), 'utf8')
    const pickerSrc = readFileSync(
      join(here, '../../../../../packages/ui/src/native/InputBar/attachment-picker.util.ts'),
      'utf8'
    )
    expect(resolverSrc).toContain("format === 'gif' || format === 'svg'")
    expect(resolverSrc).toContain('actions.length === 0 && (isAlphaFormat')
    expect(resolverSrc).toContain('SaveFormat.WEBP')
    expect(resolverSrc).toContain('SaveFormat.PNG')
    expect(pickerSrc).toContain('quality: 1')
  })
})
