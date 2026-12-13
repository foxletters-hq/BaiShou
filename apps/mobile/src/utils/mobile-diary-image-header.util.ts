import type { DetectedImageFormat } from './mobile-image-format.util'

export interface DiaryImageHeaderInspection {
  format: DetectedImageFormat
  width?: number
  height?: number
  /** PNG colorType 4/6 或含 tRNS，或 WebP VP8X/VP8L 含 Alpha 通道 */
  hasAlpha?: boolean
  /** GIF 或动图 WebP（VP8X animation flag 0x02） */
  isAnimated?: boolean
}

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset]! << 8) | bytes[offset + 1]!) >>> 0
}

function readUint16LE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset]! | (bytes[offset + 1]! << 8)) >>> 0
}

function readUint24LE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset]! | (bytes[offset + 1]! << 8) | (bytes[offset + 2]! << 16)) >>> 0
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset]! << 24) |
      (bytes[offset + 1]! << 16) |
      (bytes[offset + 2]! << 8) |
      bytes[offset + 3]!) >>>
    0
  )
}

function readInt32LE(bytes: Uint8Array, offset: number): number {
  return (
    bytes[offset]! |
    (bytes[offset + 1]! << 8) |
    (bytes[offset + 2]! << 16) |
    (bytes[offset + 3]! << 24)
  )
}

function matchAscii(bytes: Uint8Array, offset: number, text: string): boolean {
  if (offset + text.length > bytes.length) return false
  for (let i = 0; i < text.length; i += 1) {
    if (bytes[offset + i] !== text.charCodeAt(i)) return false
  }
  return true
}

function inspectPngHeader(bytes: Uint8Array): DiaryImageHeaderInspection {
  const result: DiaryImageHeaderInspection = { format: 'png', isAnimated: false }
  if (bytes.length < 26 || !matchAscii(bytes, 12, 'IHDR')) {
    return result
  }

  const width = readUint32BE(bytes, 16)
  const height = readUint32BE(bytes, 20)
  if (width > 0 && height > 0) {
    result.width = width
    result.height = height
  }

  const colorType = bytes[25]!
  if (colorType === 4 || colorType === 6) {
    result.hasAlpha = true
    return result
  }

  // 扫描已读取头部的 PNG chunk（上限在 IDAT 之前），识别索引色/灰阶/RGB 中的 tRNS 透明块
  let offset = 8
  let reachedIdat = false
  while (offset + 8 <= bytes.length) {
    const chunkLen = readUint32BE(bytes, offset)
    if (matchAscii(bytes, offset + 4, 'tRNS')) {
      result.hasAlpha = true
      return result
    }
    if (matchAscii(bytes, offset + 4, 'IDAT') || matchAscii(bytes, offset + 4, 'IEND')) {
      reachedIdat = true
      break
    }
    const nextOffset = offset + 12 + chunkLen
    if (nextOffset <= offset || nextOffset > bytes.length) break
    offset = nextOffset
  }

  if (reachedIdat || colorType === 0 || colorType === 2) {
    result.hasAlpha = false
  }

  return result
}

function inspectWebpHeader(bytes: Uint8Array): DiaryImageHeaderInspection {
  const result: DiaryImageHeaderInspection = { format: 'webp' }
  if (bytes.length < 16) return result

  if (matchAscii(bytes, 12, 'VP8X') && bytes.length >= 30) {
    const flags = bytes[20]!
    result.isAnimated = (flags & 0x02) !== 0
    result.hasAlpha = (flags & 0x10) !== 0
    const width = 1 + readUint24LE(bytes, 24)
    const height = 1 + readUint24LE(bytes, 27)
    if (width > 0 && height > 0) {
      result.width = width
      result.height = height
    }
    return result
  }

  if (matchAscii(bytes, 12, 'VP8L') && bytes.length >= 25 && bytes[20] === 0x2f) {
    const b1 = bytes[21]!
    const b2 = bytes[22]!
    const b3 = bytes[23]!
    const b4 = bytes[24]!
    const width = 1 + (b1 | ((b2 & 0x3f) << 8))
    const height = 1 + ((b2 >> 6) | (b3 << 2) | ((b4 & 0x0f) << 10))
    result.isAnimated = false
    result.hasAlpha = (b4 & 0x10) !== 0
    if (width > 0 && height > 0) {
      result.width = width
      result.height = height
    }
    return result
  }

  if (
    matchAscii(bytes, 12, 'VP8 ') &&
    bytes.length >= 30 &&
    bytes[23] === 0x9d &&
    bytes[24] === 0x01 &&
    bytes[25] === 0x2a
  ) {
    const width = readUint16LE(bytes, 26) & 0x3fff
    const height = readUint16LE(bytes, 28) & 0x3fff
    result.isAnimated = false
    result.hasAlpha = false
    if (width > 0 && height > 0) {
      result.width = width
      result.height = height
    }
    return result
  }

  return result
}

function isJpegSofMarker(marker: number): boolean {
  return marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
}

function inspectJpegHeader(bytes: Uint8Array): DiaryImageHeaderInspection {
  const result: DiaryImageHeaderInspection = {
    format: 'jpeg',
    hasAlpha: false,
    isAnimated: false
  }
  let offset = 2
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) break
    while (offset < bytes.length && bytes[offset] === 0xff) {
      offset += 1
    }
    if (offset >= bytes.length) break
    const marker = bytes[offset]!
    offset += 1
    if (marker === 0xd8 || marker === 0xd9 || marker === 0xda) break
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
    if (offset + 2 > bytes.length) break
    const segLen = readUint16BE(bytes, offset)
    if (segLen < 2) break
    if (isJpegSofMarker(marker) && offset + 7 <= bytes.length) {
      const height = readUint16BE(bytes, offset + 3)
      const width = readUint16BE(bytes, offset + 5)
      if (width > 0 && height > 0) {
        result.width = width
        result.height = height
      }
      break
    }
    offset += segLen
  }
  return result
}

function inspectSvgPrefix(bytes: Uint8Array): DiaryImageHeaderInspection | null {
  let start = 0
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    start = 3
  }
  const limit = Math.min(bytes.length, start + 256)
  let text = ''
  for (let i = start; i < limit; i += 1) {
    const code = bytes[i]!
    if (code === 0) return null
    text += String.fromCharCode(code)
  }
  const trimmed = text.trimStart().toLowerCase()
  if (
    trimmed.startsWith('<svg') ||
    ((trimmed.startsWith('<?xml') || trimmed.startsWith('<!--')) && trimmed.includes('<svg'))
  ) {
    return { format: 'svg', isAnimated: false }
  }
  return null
}

/**
 * 纯二进制头部探测：零解码识别 GIF / SVG / 动图 WebP / PNG(含 Alpha) / WebP / JPEG / BMP 的格式与像素尺寸。
 */
export function inspectDiaryImageHeader(
  bytes: Uint8Array | null | undefined
): DiaryImageHeaderInspection | null {
  if (!bytes || bytes.length < 2) return null

  // GIF87a / GIF89a
  if (bytes.length >= 6 && matchAscii(bytes, 0, 'GIF8')) {
    const result: DiaryImageHeaderInspection = { format: 'gif', isAnimated: true }
    if (bytes.length >= 10) {
      const width = readUint16LE(bytes, 6)
      const height = readUint16LE(bytes, 8)
      if (width > 0 && height > 0) {
        result.width = width
        result.height = height
      }
    }
    return result
  }

  // PNG
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return inspectPngHeader(bytes)
  }

  // WebP
  if (bytes.length >= 12 && matchAscii(bytes, 0, 'RIFF') && matchAscii(bytes, 8, 'WEBP')) {
    return inspectWebpHeader(bytes)
  }

  // JPEG
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return inspectJpegHeader(bytes)
  }

  // BMP
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
    const result: DiaryImageHeaderInspection = { format: 'bmp', hasAlpha: false, isAnimated: false }
    if (bytes.length >= 26) {
      const width = readInt32LE(bytes, 18)
      const height = Math.abs(readInt32LE(bytes, 22))
      if (width > 0 && height > 0) {
        result.width = width
        result.height = height
      }
    }
    return result
  }

  return inspectSvgPrefix(bytes)
}

/** 去除可选 data URI 前缀后精确估算 Base64 载荷解码字节数 */
export function estimateBase64ByteLength(base64Input: string): number {
  const stripped = base64Input.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '')
  if (!stripped) return 0
  let padding = 0
  if (stripped.endsWith('==')) padding = 2
  else if (stripped.endsWith('=')) padding = 1
  return Math.max(0, Math.floor((stripped.length * 3) / 4) - padding)
}
