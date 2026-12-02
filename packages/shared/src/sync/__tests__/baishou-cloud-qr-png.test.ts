import { inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { encodeQrMatrix } from '../baishou-cloud-qr-svg.util'
import { renderQrPngBytes, renderQrPngDataUrl } from '../baishou-cloud-qr-png.util'

function readU32BE(buf: Uint8Array, offset: number): number {
  return (
    ((buf[offset]! << 24) |
      (buf[offset + 1]! << 16) |
      (buf[offset + 2]! << 8) |
      buf[offset + 3]!) >>>
    0
  )
}

function readChunkType(buf: Uint8Array, offset: number): string {
  return String.fromCharCode(buf[offset]!, buf[offset + 1]!, buf[offset + 2]!, buf[offset + 3]!)
}

describe('baishou-cloud-qr-png.util', () => {
  it('produces valid decodable grayscale PNG bytes matching QR modules', () => {
    const wechatPayUrl = 'weixin://wxpay/bizpayurl?pr=bs20261118demo'
    const qr = encodeQrMatrix(wechatPayUrl)
    const margin = 4
    const scale = 8
    const expectedSide = (qr.size + margin * 2) * scale

    const png = renderQrPngBytes(wechatPayUrl, { margin, scale })
    // PNG magic header
    expect(Array.from(png.subarray(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10])

    let pos = 8
    let width = 0
    let height = 0
    const idatChunks: Uint8Array[] = []
    const chunkTypes: string[] = []
    while (pos < png.length) {
      const length = readU32BE(png, pos)
      const type = readChunkType(png, pos + 4)
      chunkTypes.push(type)
      const data = png.subarray(pos + 8, pos + 8 + length)
      if (type === 'IHDR') {
        width = readU32BE(data, 0)
        height = readU32BE(data, 4)
      } else if (type === 'IDAT') {
        idatChunks.push(data)
      }
      pos += 12 + length
    }

    expect(chunkTypes).toEqual(['IHDR', 'IDAT', 'IEND'])
    expect(width).toBe(expectedSide)
    expect(height).toBe(expectedSide)

    // 校验 zlib 压缩流（跨 65535 字节多 DEFLATE 块）可通过标准 Node inflateSync 解码并还原黑白模块
    const raw = inflateSync(Buffer.concat(idatChunks))
    const stride = 1 + width
    expect(raw.length).toBe(stride * height)
    // 左上静区像素应为纯白 (255)，左上 Finder 角落模块应为纯黑 (0)
    expect(raw[0]).toBe(0)
    expect(raw[1]).toBe(255)
    const finderPixelOffset = margin * scale * stride + 1 + margin * scale
    expect(raw[finderPixelOffset]).toBe(0)
  })

  it('produces base64 data:image/png URL for mobile gallery saving', () => {
    const dataUrl = renderQrPngDataUrl('weixin://wxpay/bizpayurl?pr=demo01')
    expect(dataUrl.startsWith('data:image/png;base64,')).toBe(true)
    const decoded = Buffer.from(dataUrl.replace('data:image/png;base64,', ''), 'base64')
    expect(Array.from(decoded.subarray(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
  })
})
