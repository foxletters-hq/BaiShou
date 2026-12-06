import { inspectImageHeader, type InspectedImageFormat } from '@baishou/shared'
import { resolveAttachmentFilePath } from './resolve-attachment-path'
import {
  canReadLocalPath,
  readLocalFileAsBase64,
  readLocalFileAsBase64Async,
  readLocalFileBufferAsync
} from './read-local-file'
import { getImageCompressor } from './image-compressor.registry'
import type { AttachmentLike } from '../agent/attachment-content.builder'

/** 限制尺寸与 base64 体积，避免 API 413 */
export const MAX_IMAGE_DIMENSION = 1536
/** base64 字符数上限（约 1.5MB 二进制 JPEG） */
export const MAX_IMAGE_BASE64_CHARS = 2_000_000
const JPEG_QUALITIES = [82, 75, 65, 55, 45, 35] as const
/** 有界内存缓存：避免视觉长对话每轮从磁盘重复读取并压缩历史图片；桌面端适当放宽容量避免多图长会话频繁淘汰重解码 */
const MOBILE_NORMALIZED_IMAGE_CACHE_MAX_ENTRIES = 6
const MOBILE_NORMALIZED_IMAGE_CACHE_MAX_TOTAL_CHARS = 6_000_000
const DESKTOP_NORMALIZED_IMAGE_CACHE_MAX_ENTRIES = 24
const DESKTOP_NORMALIZED_IMAGE_CACHE_MAX_TOTAL_CHARS = 16_000_000

function getNormalizedImageCacheLimits(): { maxEntries: number; maxTotalChars: number } {
  if (isElectronRuntime()) {
    return {
      maxEntries: DESKTOP_NORMALIZED_IMAGE_CACHE_MAX_ENTRIES,
      maxTotalChars: DESKTOP_NORMALIZED_IMAGE_CACHE_MAX_TOTAL_CHARS
    }
  }
  return {
    maxEntries: MOBILE_NORMALIZED_IMAGE_CACHE_MAX_ENTRIES,
    maxTotalChars: MOBILE_NORMALIZED_IMAGE_CACHE_MAX_TOTAL_CHARS
  }
}

interface CachedNormalizedImageEntry {
  payload: NormalizedImagePayload
  compressorRef: ReturnType<typeof getImageCompressor>
}

const normalizedImageByPathCache = new Map<string, CachedNormalizedImageEntry>()
let normalizedImageCacheTotalChars = 0

function getCachedNormalizedImage(cacheKey: string): NormalizedImagePayload | null {
  const entry = normalizedImageByPathCache.get(cacheKey)
  if (!entry) return null
  if (entry.compressorRef !== getImageCompressor()) {
    normalizedImageByPathCache.delete(cacheKey)
    normalizedImageCacheTotalChars = Math.max(
      0,
      normalizedImageCacheTotalChars - entry.payload.base64.length
    )
    return null
  }
  // LRU 刷新至队尾
  normalizedImageByPathCache.delete(cacheKey)
  normalizedImageByPathCache.set(cacheKey, entry)
  return entry.payload
}

function setCachedNormalizedImage(cacheKey: string, payload: NormalizedImagePayload): void {
  const { maxEntries, maxTotalChars } = getNormalizedImageCacheLimits()
  const payloadChars = payload.base64.length
  if (payloadChars > maxTotalChars) return

  const prev = normalizedImageByPathCache.get(cacheKey)
  if (prev) {
    normalizedImageByPathCache.delete(cacheKey)
    normalizedImageCacheTotalChars = Math.max(
      0,
      normalizedImageCacheTotalChars - prev.payload.base64.length
    )
  }

  while (
    normalizedImageByPathCache.size >= maxEntries ||
    (normalizedImageByPathCache.size > 0 &&
      normalizedImageCacheTotalChars + payloadChars > maxTotalChars)
  ) {
    const oldestKey = normalizedImageByPathCache.keys().next().value as string | undefined
    if (!oldestKey) break
    const oldest = normalizedImageByPathCache.get(oldestKey)
    normalizedImageByPathCache.delete(oldestKey)
    if (oldest) {
      normalizedImageCacheTotalChars = Math.max(
        0,
        normalizedImageCacheTotalChars - oldest.payload.base64.length
      )
    }
  }

  normalizedImageByPathCache.set(cacheKey, {
    payload,
    compressorRef: getImageCompressor()
  })
  normalizedImageCacheTotalChars += payloadChars
}

export type NormalizedImagePayload = {
  base64: string
  mimeType: string
}

function resolveImageMimeType(att: AttachmentLike, filePath: string): string {
  if (att.mimeType?.startsWith('image/')) return att.mimeType
  const name = String(att.name || att.fileName || filePath)
  const ext = name.split('.').pop()?.toLowerCase()
  switch (ext) {
    case 'png':
      return 'image/png'
    case 'gif':
      return 'image/gif'
    case 'webp':
      return 'image/webp'
    default:
      return 'image/jpeg'
  }
}

function parseDataUrl(data: string): { base64: string; mimeType?: string } {
  if (!data.startsWith('data:')) return { base64: data }
  const match = data.match(/^data:([^;]+);base64,(.+)$/s)
  if (match?.[1] && match[2]) return { mimeType: match[1], base64: match[2] }
  return { base64: data.replace(/^data:[^;]*;base64,/, '') }
}

function isElectronRuntime(): boolean {
  return typeof process !== 'undefined' && Boolean(process.versions?.electron)
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof setImmediate === 'function') {
      setImmediate(resolve)
    } else {
      setTimeout(resolve, 0)
    }
  })
}

function estimateBase64CharsFromBytes(byteLength: number): number {
  return Math.ceil(byteLength / 3) * 4
}

function inspectedFormatToVisionMimeType(format: InspectedImageFormat): string | null {
  switch (format) {
    case 'jpeg':
      return 'image/jpeg'
    case 'png':
      return 'image/png'
    case 'webp':
      return 'image/webp'
    case 'gif':
      return 'image/gif'
    default:
      return null
  }
}

/**
 * 零解码直通判定：图片本身已是常见视觉格式且像素尺寸与体积均在模型上限内时，
 * 直接透传原字节，彻底免去 Electron 主线程同步 nativeImage 解码 / 缩放 / 重编码阻塞。
 */
function canPassthroughImageBuffer(bytes: Uint8Array): string | null {
  if (bytes.byteLength === 0) return null
  if (estimateBase64CharsFromBytes(bytes.byteLength) > MAX_IMAGE_BASE64_CHARS) return null
  const header = inspectImageHeader(bytes)
  if (!header?.width || !header.height) return null
  if (header.width > MAX_IMAGE_DIMENSION || header.height > MAX_IMAGE_DIMENSION) return null
  return inspectedFormatToVisionMimeType(header.format)
}

type ElectronNativeImage = {
  isEmpty: () => boolean
  getSize: () => { width: number; height: number }
  resize: (opts: {
    width: number
    height: number
    quality?: 'good' | 'better' | 'best'
  }) => ElectronNativeImage
  toJPEG: (quality: number) => Buffer
}

function jpegFromNativeImage(image: ElectronNativeImage): NormalizedImagePayload | null {
  if (image.isEmpty()) return null

  const { width, height } = image.getSize()
  const scale = Math.min(1, MAX_IMAGE_DIMENSION / width, MAX_IMAGE_DIMENSION / height)
  const working =
    scale < 1
      ? image.resize({
          width: Math.max(1, Math.round(width * scale)),
          height: Math.max(1, Math.round(height * scale)),
          quality: 'good'
        })
      : image

  for (const quality of JPEG_QUALITIES) {
    const buf = working.toJPEG(quality)
    if (estimateBase64CharsFromBytes(buf.byteLength) <= MAX_IMAGE_BASE64_CHARS) {
      return { base64: buf.toString('base64'), mimeType: 'image/jpeg' }
    }
  }

  const buf = working.toJPEG(30)
  return { base64: buf.toString('base64'), mimeType: 'image/jpeg' }
}

async function loadElectronNativeImage(): Promise<{
  createFromPath: (filePath: string) => ElectronNativeImage
  createFromBuffer: (buffer: Buffer) => ElectronNativeImage
} | null> {
  if (!isElectronRuntime()) return null
  try {
    const { nativeImage } = await import('electron')
    return nativeImage
  } catch {
    return null
  }
}

async function resizeWithElectron(filePath: string): Promise<NormalizedImagePayload | null> {
  const nativeImage = await loadElectronNativeImage()
  if (!nativeImage) return null
  try {
    const fileBuf = await readLocalFileBufferAsync(filePath)
    if (fileBuf && Buffer.isBuffer(fileBuf)) {
      const passthroughMime = canPassthroughImageBuffer(fileBuf)
      if (passthroughMime) {
        return { base64: fileBuf.toString('base64'), mimeType: passthroughMime }
      }
      await yieldToEventLoop()
      const result = jpegFromNativeImage(nativeImage.createFromBuffer(fileBuf))
      await yieldToEventLoop()
      return result
    }
    await yieldToEventLoop()
    const result = jpegFromNativeImage(nativeImage.createFromPath(filePath))
    await yieldToEventLoop()
    return result
  } catch {
    return null
  }
}

async function resizeWithElectronFromBase64(
  base64: string
): Promise<NormalizedImagePayload | null> {
  const nativeImage = await loadElectronNativeImage()
  if (!nativeImage) return null
  try {
    const buf = Buffer.from(base64, 'base64')
    const passthroughMime = canPassthroughImageBuffer(buf)
    if (passthroughMime && base64.length <= MAX_IMAGE_BASE64_CHARS) {
      return { base64, mimeType: passthroughMime }
    }
    await yieldToEventLoop()
    const result = jpegFromNativeImage(nativeImage.createFromBuffer(buf))
    await yieldToEventLoop()
    return result
  } catch {
    return null
  }
}

async function compressWithHost(request: {
  base64?: string
  mimeType: string
  filePath?: string
}): Promise<NormalizedImagePayload | null> {
  const compressor = getImageCompressor()
  if (!compressor) return null

  return compressor.compress({
    filePath: request.filePath,
    base64: request.base64,
    mimeType: request.mimeType,
    maxDimension: MAX_IMAGE_DIMENSION,
    maxBase64Chars: MAX_IMAGE_BASE64_CHARS
  })
}

function assertWithinSizeLimit(base64: string, label: string): void {
  if (base64.length > MAX_IMAGE_BASE64_CHARS) {
    throw new Error(
      `${label}过大（约 ${Math.round(base64.length / 1024)}KB），请换用更小的图片或支持视觉的模型`
    )
  }
}

async function finalizeImagePayload(
  base64: string,
  mimeType: string,
  filePath?: string
): Promise<NormalizedImagePayload> {
  if (base64.length <= MAX_IMAGE_BASE64_CHARS) {
    return { base64, mimeType }
  }

  const compressed = await compressWithHost({ base64, mimeType, filePath })
  if (compressed && compressed.base64.length <= MAX_IMAGE_BASE64_CHARS) {
    return compressed
  }

  if (compressed?.base64) {
    assertWithinSizeLimit(compressed.base64, '图片')
    return compressed
  }

  assertWithinSizeLimit(base64, '图片')
  return { base64, mimeType }
}

/**
 * 将本地/内联图片规范化为可发给模型的 ImagePart 载荷（压缩后裸 base64）。
 */
export async function normalizeImageForModel(
  att: AttachmentLike
): Promise<NormalizedImagePayload | null> {
  const filePath = resolveAttachmentFilePath(att)
  if (canReadLocalPath(filePath)) {
    const resolvedMime = resolveImageMimeType(att, filePath)
    const cacheKey = `${filePath}::${resolvedMime}`
    const cached = getCachedNormalizedImage(cacheKey)
    if (cached) return cached

    const resized = await resizeWithElectron(filePath)
    if (resized) {
      setCachedNormalizedImage(cacheKey, resized)
      return resized
    }

    let base64 = await readLocalFileAsBase64Async(filePath)
    if (!base64) {
      base64 = readLocalFileAsBase64(filePath)
    }
    if (!base64) return null
    const finalized = await finalizeImagePayload(base64, resolvedMime, filePath)
    setCachedNormalizedImage(cacheKey, finalized)
    return finalized
  }

  if (att.data) {
    const { base64, mimeType } = parseDataUrl(att.data)
    if (!base64) return null
    const resized = await resizeWithElectronFromBase64(base64)
    if (resized) return resized
    return finalizeImagePayload(base64, mimeType || att.mimeType || 'image/jpeg')
  }

  if (att.url?.startsWith('data:')) {
    const { base64, mimeType } = parseDataUrl(att.url)
    if (!base64) return null
    return finalizeImagePayload(base64, mimeType || att.mimeType || 'image/jpeg')
  }

  return null
}
