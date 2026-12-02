import { describe, expect, it } from 'vitest'
import {
  estimateBase64ByteLength,
  inspectDiaryImageHeader
} from '../mobile-diary-image-header.util'

function buildPngBytes(opts: {
  width: number
  height: number
  colorType: number
  withTrns?: boolean
  withIdat?: boolean
}): Uint8Array {
  const chunks: number[] = [
    // PNG signature
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    // IHDR length = 13
    0x00,
    0x00,
    0x00,
    0x0d,
    // IHDR type
    0x49,
    0x48,
    0x44,
    0x52,
    // width (4B BE)
    (opts.width >>> 24) & 0xff,
    (opts.width >>> 16) & 0xff,
    (opts.width >>> 8) & 0xff,
    opts.width & 0xff,
    // height (4B BE)
    (opts.height >>> 24) & 0xff,
    (opts.height >>> 16) & 0xff,
    (opts.height >>> 8) & 0xff,
    opts.height & 0xff,
    // bitDepth=8, colorType, compression=0, filter=0, interlace=0
    8,
    opts.colorType,
    0,
    0,
    0,
    // dummy CRC
    0,
    0,
    0,
    0
  ]

  if (opts.withTrns) {
    chunks.push(
      0x00,
      0x00,
      0x00,
      0x02,
      0x74,
      0x52,
      0x4e,
      0x53, // tRNS
      0x00,
      0xff,
      0,
      0,
      0,
      0
    )
  }

  if (opts.withIdat) {
    chunks.push(
      0x00,
      0x00,
      0x00,
      0x00,
      0x49,
      0x44,
      0x41,
      0x54, // IDAT
      0,
      0,
      0,
      0
    )
  }

  return Uint8Array.from(chunks)
}

function buildWebpVp8xBytes(opts: {
  width: number
  height: number
  alpha?: boolean
  animated?: boolean
}): Uint8Array {
  const w = opts.width - 1
  const h = opts.height - 1
  const flags = (opts.alpha ? 0x10 : 0) | (opts.animated ? 0x02 : 0)
  return Uint8Array.from([
    0x52,
    0x49,
    0x46,
    0x46, // RIFF
    0x20,
    0x00,
    0x00,
    0x00,
    0x57,
    0x45,
    0x42,
    0x50, // WEBP
    0x56,
    0x50,
    0x38,
    0x58, // VP8X
    0x0a,
    0x00,
    0x00,
    0x00,
    flags,
    0x00,
    0x00,
    0x00,
    w & 0xff,
    (w >>> 8) & 0xff,
    (w >>> 16) & 0xff,
    h & 0xff,
    (h >>> 8) & 0xff,
    (h >>> 16) & 0xff
  ])
}

describe('mobile-diary-image-header.util', () => {
  it('inspects PNG dimensions and alpha channels across RGB, RGBA, GrayAlpha, and indexed tRNS', () => {
    const rgbPng = buildPngBytes({ width: 2560, height: 1440, colorType: 2, withIdat: true })
    expect(inspectDiaryImageHeader(rgbPng)).toEqual({
      format: 'png',
      width: 2560,
      height: 1440,
      hasAlpha: false,
      isAnimated: false
    })

    const rgbaPng = buildPngBytes({ width: 1080, height: 2400, colorType: 6 })
    expect(inspectDiaryImageHeader(rgbaPng)).toEqual({
      format: 'png',
      width: 1080,
      height: 2400,
      hasAlpha: true,
      isAnimated: false
    })

    const grayAlphaPng = buildPngBytes({ width: 800, height: 600, colorType: 4 })
    expect(inspectDiaryImageHeader(grayAlphaPng)?.hasAlpha).toBe(true)

    const indexedWithTrns = buildPngBytes({
      width: 640,
      height: 480,
      colorType: 3,
      withTrns: true,
      withIdat: true
    })
    expect(inspectDiaryImageHeader(indexedWithTrns)?.hasAlpha).toBe(true)

    const indexedOpaque = buildPngBytes({
      width: 640,
      height: 480,
      colorType: 3,
      withIdat: true
    })
    expect(inspectDiaryImageHeader(indexedOpaque)?.hasAlpha).toBe(false)
  })

  it('detects animated WebP, alpha WebP, lossless VP8L, and lossy VP8 dimensions', () => {
    const animWebp = buildWebpVp8xBytes({
      width: 1200,
      height: 900,
      alpha: true,
      animated: true
    })
    expect(inspectDiaryImageHeader(animWebp)).toEqual({
      format: 'webp',
      width: 1200,
      height: 900,
      hasAlpha: true,
      isAnimated: true
    })

    const staticAlphaWebp = buildWebpVp8xBytes({
      width: 2048,
      height: 1536,
      alpha: true,
      animated: false
    })
    expect(inspectDiaryImageHeader(staticAlphaWebp)).toEqual({
      format: 'webp',
      width: 2048,
      height: 1536,
      hasAlpha: true,
      isAnimated: false
    })

    // VP8L: width=800 (799=0x31f), height=600 (599=0x257), alpha=1
    const wMinus1 = 799
    const hMinus1 = 599
    const b1 = wMinus1 & 0xff
    const b2 = ((wMinus1 >>> 8) & 0x3f) | ((hMinus1 & 0x03) << 6)
    const b3 = (hMinus1 >>> 2) & 0xff
    const b4 = ((hMinus1 >>> 10) & 0x0f) | 0x10
    const vp8l = Uint8Array.from([
      0x52,
      0x49,
      0x46,
      0x46,
      0x1c,
      0x00,
      0x00,
      0x00,
      0x57,
      0x45,
      0x42,
      0x50,
      0x56,
      0x50,
      0x38,
      0x4c,
      0x08,
      0x00,
      0x00,
      0x00,
      0x2f,
      b1,
      b2,
      b3,
      b4
    ])
    expect(inspectDiaryImageHeader(vp8l)).toEqual({
      format: 'webp',
      width: 800,
      height: 600,
      hasAlpha: true,
      isAnimated: false
    })

    // VP8 lossy: 1920x1080
    const vp8 = Uint8Array.from([
      0x52,
      0x49,
      0x46,
      0x46,
      0x20,
      0x00,
      0x00,
      0x00,
      0x57,
      0x45,
      0x42,
      0x50,
      0x56,
      0x50,
      0x38,
      0x20,
      0x10,
      0x00,
      0x00,
      0x00,
      0x00,
      0x00,
      0x00,
      0x9d,
      0x01,
      0x2a,
      1920 & 0xff,
      (1920 >>> 8) & 0x3f,
      1080 & 0xff,
      (1080 >>> 8) & 0x3f
    ])
    expect(inspectDiaryImageHeader(vp8)).toEqual({
      format: 'webp',
      width: 1920,
      height: 1080,
      hasAlpha: false,
      isAnimated: false
    })
  })

  it('detects GIF, JPEG SOF0, BMP (including top-down negative height), and SVG prefixes', () => {
    const gif = Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x40, 0x01, 0xf0, 0x00])
    expect(inspectDiaryImageHeader(gif)).toEqual({
      format: 'gif',
      width: 320,
      height: 240,
      isAnimated: true
    })

    const jpeg = Uint8Array.from([
      0xff,
      0xd8,
      0xff,
      0xe0,
      0x00,
      0x04,
      0x00,
      0x00,
      0xff,
      0xc0,
      0x00,
      0x0b,
      0x08,
      0x0b,
      0xd0, // height = 3024
      0x0f,
      0xc0, // width = 4032
      0x03,
      0x01,
      0x22,
      0x00
    ])
    expect(inspectDiaryImageHeader(jpeg)).toEqual({
      format: 'jpeg',
      width: 4032,
      height: 3024,
      hasAlpha: false,
      isAnimated: false
    })

    const bmp = new Uint8Array(26)
    bmp[0] = 0x42
    bmp[1] = 0x4d
    const bmpView = new DataView(bmp.buffer)
    bmpView.setInt32(18, 1600, true)
    bmpView.setInt32(22, -900, true)
    expect(inspectDiaryImageHeader(bmp)).toEqual({
      format: 'bmp',
      width: 1600,
      height: 900,
      hasAlpha: false,
      isAnimated: false
    })

    const svgBytes = new TextEncoder().encode(
      '\uFEFF<?xml version="1.0"?><svg viewBox="0 0 10 10"/>'
    )
    expect(inspectDiaryImageHeader(svgBytes)).toEqual({
      format: 'svg',
      isAnimated: false
    })
  })

  it('returns null safely for empty or unrecognized binary headers', () => {
    expect(inspectDiaryImageHeader(null)).toBeNull()
    expect(inspectDiaryImageHeader(new Uint8Array([]))).toBeNull()
    expect(inspectDiaryImageHeader(new Uint8Array([0x00, 0x01, 0x02, 0x03]))).toBeNull()
  })

  it('estimates base64 byte lengths accurately with padding and data URI prefix', () => {
    expect(estimateBase64ByteLength('')).toBe(0)
    expect(estimateBase64ByteLength('AAAA')).toBe(3)
    expect(estimateBase64ByteLength('AAA=')).toBe(2)
    expect(estimateBase64ByteLength('AA==')).toBe(1)
    expect(estimateBase64ByteLength('data:image/png;base64,AAAA\nBB==')).toBe(4)
  })
})
