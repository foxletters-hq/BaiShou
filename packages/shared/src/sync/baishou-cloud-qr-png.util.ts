import { bytesToBase64 } from './baishou-cloud-aes-gcm.util'
import { encodeQrMatrix } from './baishou-cloud-qr-svg.util'

export interface QrPngOptions {
  /** 静区留白（模块数，默认 4；微信/支付宝相册识别建议不少于 3-4） */
  margin?: number
  /** 每个 QR 模块放大像素边长（默认 8） */
  scale?: number
}

const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
const DEFLATE_BLOCK_MAX = 65535
const ADLER32_MOD = 65521

let crc32Table: Uint32Array | null = null

function getCrc32Table(): Uint32Array {
  if (crc32Table) return crc32Table
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  crc32Table = table
  return table
}

function crc32(typeBytes: Uint8Array, dataBytes: Uint8Array): number {
  const table = getCrc32Table()
  let crc = 0xffffffff
  for (let i = 0; i < typeBytes.length; i++) {
    crc = table[(crc ^ typeBytes[i]!) & 0xff]! ^ (crc >>> 8)
  }
  for (let i = 0; i < dataBytes.length; i++) {
    crc = table[(crc ^ dataBytes[i]!) & 0xff]! ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function adler32(data: Uint8Array): number {
  let a = 1
  let b = 0
  for (let i = 0; i < data.length; i++) {
    a = (a + data[i]!) % ADLER32_MOD
    b = (b + a) % ADLER32_MOD
  }
  return ((b << 16) | a) >>> 0
}

function writeU32BE(buf: Uint8Array, offset: number, value: number): void {
  buf[offset] = (value >>> 24) & 0xff
  buf[offset + 1] = (value >>> 16) & 0xff
  buf[offset + 2] = (value >>> 8) & 0xff
  buf[offset + 3] = value & 0xff
}

function makeChunk(type: string, data: Uint8Array): Uint8Array {
  const typeBytes = new Uint8Array([
    type.charCodeAt(0),
    type.charCodeAt(1),
    type.charCodeAt(2),
    type.charCodeAt(3)
  ])
  const chunk = new Uint8Array(12 + data.length)
  writeU32BE(chunk, 0, data.length)
  chunk.set(typeBytes, 4)
  chunk.set(data, 8)
  writeU32BE(chunk, 8 + data.length, crc32(typeBytes, data))
  return chunk
}

function wrapZlibStoredDeflate(raw: Uint8Array): Uint8Array {
  const blockCount = Math.max(1, Math.ceil(raw.length / DEFLATE_BLOCK_MAX))
  const totalLen = 2 + raw.length + blockCount * 5 + 4
  const out = new Uint8Array(totalLen)
  let pos = 0

  // Zlib header: CMF=0x78 (Deflate 32K), FLG=0x01 (FCHECK valid, no dict, fastest)
  out[pos++] = 0x78
  out[pos++] = 0x01

  let srcOffset = 0
  for (let b = 0; b < blockCount; b++) {
    const remaining = raw.length - srcOffset
    const blockLen = Math.min(remaining, DEFLATE_BLOCK_MAX)
    const isFinal = b === blockCount - 1
    out[pos++] = isFinal ? 0x01 : 0x00
    out[pos++] = blockLen & 0xff
    out[pos++] = (blockLen >>> 8) & 0xff
    const nlen = ~blockLen & 0xffff
    out[pos++] = nlen & 0xff
    out[pos++] = (nlen >>> 8) & 0xff
    if (blockLen > 0) {
      out.set(raw.subarray(srcOffset, srcOffset + blockLen), pos)
      pos += blockLen
      srcOffset += blockLen
    }
  }

  writeU32BE(out, pos, adler32(raw))
  return out
}

/**
 * 纯 JS 生成高对比度灰度 PNG 二维码字节序列（8-bit Grayscale）。
 * 不依赖 Canvas/Sharp/原生图片库，可在 React Native、Electron、Node 单测中通用。
 */
export function renderQrPngBytes(text: string, options?: QrPngOptions): Uint8Array {
  const qr = encodeQrMatrix(text)
  const margin = Math.max(1, Math.floor(options?.margin ?? 4))
  const scale = Math.max(1, Math.floor(options?.scale ?? 8))
  const modulesTotal = qr.size + margin * 2
  const width = modulesTotal * scale
  const height = width

  // 8-bit grayscale scanlines: 每行前置 1 byte filter=0
  const stride = 1 + width
  const raw = new Uint8Array(stride * height)
  raw.fill(255)

  for (let py = 0; py < height; py++) {
    const rowOffset = py * stride
    raw[rowOffset] = 0 // PNG filter type 0 (None)
    const mr = Math.floor(py / scale) - margin
    if (mr < 0 || mr >= qr.size) continue
    const rowModules = qr.modules[mr]!
    for (let mc = 0; mc < qr.size; mc++) {
      if (!rowModules[mc]) continue
      const startX = (mc + margin) * scale
      for (let dx = 0; dx < scale; dx++) {
        raw[rowOffset + 1 + startX + dx] = 0
      }
    }
  }

  const ihdrData = new Uint8Array(13)
  writeU32BE(ihdrData, 0, width)
  writeU32BE(ihdrData, 4, height)
  ihdrData[8] = 8 // bit depth
  ihdrData[9] = 0 // grayscale
  ihdrData[10] = 0 // compression method
  ihdrData[11] = 0 // filter method
  ihdrData[12] = 0 // interlace method

  const ihdr = makeChunk('IHDR', ihdrData)
  const idat = makeChunk('IDAT', wrapZlibStoredDeflate(raw))
  const iend = makeChunk('IEND', new Uint8Array(0))

  const png = new Uint8Array(PNG_SIGNATURE.length + ihdr.length + idat.length + iend.length)
  let offset = 0
  png.set(PNG_SIGNATURE, offset)
  offset += PNG_SIGNATURE.length
  png.set(ihdr, offset)
  offset += ihdr.length
  png.set(idat, offset)
  offset += idat.length
  png.set(iend, offset)
  return png
}

/** 生成 `data:image/png;base64,...` 格式的二维码 PNG Data URL，供移动端直接保存至系统相册 */
export function renderQrPngDataUrl(text: string, options?: QrPngOptions): string {
  return `data:image/png;base64,${bytesToBase64(renderQrPngBytes(text, options))}`
}
