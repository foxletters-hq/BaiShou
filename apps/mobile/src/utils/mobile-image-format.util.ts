export type DetectedImageFormat = 'png' | 'webp' | 'gif' | 'svg' | 'jpeg' | 'bmp' | null

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

export function decodeBase64HeaderBytes(base64Input: string, maxBytes = 16): Uint8Array {
  const stripped = base64Input.replace(/^data:[^;]+;base64,/i, '').replace(/[\s=]/g, '')
  const maxChars = Math.min(stripped.length, Math.ceil(maxBytes / 3) * 4 + 4)
  const out: number[] = []
  let buffer = 0
  let bits = 0

  for (let i = 0; i < maxChars && out.length < maxBytes; i += 1) {
    const idx = BASE64_ALPHABET.indexOf(stripped[i]!)
    if (idx < 0) continue
    buffer = (buffer << 6) | idx
    bits += 6
    if (bits >= 8) {
      bits -= 8
      out.push((buffer >> bits) & 0xff)
    }
  }

  return Uint8Array.from(out)
}

/**
 * 依据二进制文件头魔数精确识别 PNG / WebP / GIF / JPEG / BMP：
 * - PNG: `89 50 4E 47`
 * - GIF: `47 49 46 38` (`GIF8`)
 * - WebP: `52 49 46 46 .... 57 45 42 50` (`RIFF....WEBP`)
 */
export function detectImageFormatFromBytes(
  bytes: Uint8Array | null | undefined
): DetectedImageFormat {
  if (!bytes || bytes.length < 2) return null
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'png'
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38
  ) {
    return 'gif'
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'webp'
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpeg'
  }
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return 'bmp'
  }
  return null
}

export function detectImageFormatFromBase64(
  base64Input: string | null | undefined
): DetectedImageFormat {
  if (!base64Input) return null
  return detectImageFormatFromBytes(decodeBase64HeaderBytes(base64Input, 16))
}

export function detectImageFormatFromMime(
  mimeType: string | null | undefined
): DetectedImageFormat {
  if (!mimeType) return null
  const lower = mimeType.trim().toLowerCase()
  if (lower.includes('image/png') || lower === 'png') return 'png'
  if (lower.includes('image/webp') || lower === 'webp') return 'webp'
  if (lower.includes('image/gif') || lower === 'gif') return 'gif'
  if (lower.includes('image/svg') || lower === 'svg') return 'svg'
  if (lower.includes('image/bmp') || lower === 'bmp') return 'bmp'
  if (lower.includes('image/jpeg') || lower.includes('image/jpg') || lower === 'jpg') return 'jpeg'
  return null
}

export function detectImageFormatFromPath(
  pathOrUri: string | null | undefined
): DetectedImageFormat {
  if (!pathOrUri) return null
  const trimmed = pathOrUri.trim()
  if (trimmed.startsWith('data:image/')) {
    const match = trimmed.match(/^data:(image\/[^;,]+)/i)
    if (match?.[1]) {
      const fromDataMime = detectImageFormatFromMime(match[1])
      if (fromDataMime) return fromDataMime
    }
  }
  const clean = trimmed.split('#')[0]!.split('?')[0]!.toLowerCase()
  if (clean.endsWith('.png')) return 'png'
  if (clean.endsWith('.webp')) return 'webp'
  if (clean.endsWith('.gif')) return 'gif'
  if (clean.endsWith('.svg')) return 'svg'
  if (clean.endsWith('.bmp')) return 'bmp'
  if (clean.endsWith('.jpg') || clean.endsWith('.jpeg')) return 'jpeg'
  return null
}

export interface ImageFormatHints {
  headerBytes?: Uint8Array | null
  headerBase64?: string | null
  mimeType?: string | null
  fileName?: string | null
  uri?: string | null
}

export function detectImageFormat(hints: ImageFormatHints): DetectedImageFormat {
  return (
    detectImageFormatFromBytes(hints.headerBytes) ??
    detectImageFormatFromBase64(hints.headerBase64) ??
    detectImageFormatFromMime(hints.mimeType) ??
    detectImageFormatFromPath(hints.fileName) ??
    detectImageFormatFromPath(hints.uri)
  )
}

export function isAlphaPreservingRasterFormat(
  format: DetectedImageFormat
): format is 'png' | 'webp' {
  return format === 'png' || format === 'webp'
}

export function formatToExtension(format: DetectedImageFormat, fallback = 'jpg'): string {
  switch (format) {
    case 'png':
      return 'png'
    case 'webp':
      return 'webp'
    case 'gif':
      return 'gif'
    case 'svg':
      return 'svg'
    case 'bmp':
      return 'bmp'
    case 'jpeg':
      return 'jpg'
    default:
      return fallback
  }
}

export async function probeImageFormatFromUri(
  sourceUri: string,
  hints?: { mimeType?: string | null; fileName?: string | null }
): Promise<DetectedImageFormat> {
  const fromMetadata = detectImageFormat({
    mimeType: hints?.mimeType,
    fileName: hints?.fileName,
    uri: sourceUri
  })
  if (fromMetadata) return fromMetadata

  const [{ normalizeImportSourceUri }, { readHeaderBytesSafe }] = await Promise.all([
    import('../services/mobile-uri-import'),
    import('../services/mobile-sandbox-fs')
  ])
  const normalized = normalizeImportSourceUri(sourceUri)
  const headerBytes = await readHeaderBytesSafe(normalized, 16)
  return detectImageFormatFromBytes(headerBytes)
}
