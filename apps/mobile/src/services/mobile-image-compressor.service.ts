import { Image } from 'react-native'
import type { Action } from 'expo-image-manipulator'
import {
  isVisionImageDimensionWithinBounds,
  registerImageCompressor,
  type ImageCompressRequest,
  type ImageCompressResult
} from '@baishou/ai'
import { inspectImageHeader, logger, type InspectedImageFormat } from '@baishou/shared'
import { isLocalFsNativeAvailable, readFileChunkBase64 } from 'expo-baishou-server'
import { decodeBase64HeaderBytes } from '../utils/mobile-image-format.util'
import {
  externalCopyFileAsyncSafe,
  externalGetInfoAsyncSafe,
  externalReadB64AsyncSafe,
  isExternalStoragePath,
  localGetInfoAsyncSafe,
  normalizeExternalStoragePath,
  toFileUri
} from './android-external-fs'
import {
  cacheDirectory,
  deleteAsync,
  EncodingType,
  getInfoAsync,
  readAsStringAsync,
  readHeaderBytesSafe,
  writeAsStringAsync
} from './mobile-sandbox-fs'

const HEADER_PROBE_BYTES = 65_536
const LONG_IMAGE_ASPECT_RATIO = 2.5
const LONG_IMAGE_MULTIPLIER = 2.5

const COMPRESSION_LADDER = [
  { maxLong: 1536, longShort: 1080, compress: 0.8 },
  { maxLong: 1280, longShort: 960, compress: 0.68 },
  { maxLong: 1024, longShort: 800, compress: 0.55 },
  { maxLong: 768, longShort: 640, compress: 0.42 },
  { maxLong: 512, longShort: 480, compress: 0.3 }
] as const

type ManipulatorModule = typeof import('expo-image-manipulator')

let manipulatorModule: ManipulatorModule | null | undefined
let compressStageSeq = 0

async function loadManipulator(): Promise<ManipulatorModule | null> {
  if (manipulatorModule !== undefined) return manipulatorModule
  try {
    manipulatorModule = await import('expo-image-manipulator')
    return manipulatorModule
  } catch (e) {
    manipulatorModule = null
    logger.warn(
      '[MobileImageCompressor] expo-image-manipulator 未链接，图片自动压缩不可用。请执行 pnpm dev:mobile:clear 重编开发版 APK。',
      e as Error
    )
    return null
  }
}

function estimateBase64Chars(byteLength: number): number {
  return Math.ceil(byteLength / 3) * 4
}

function formatToVisionMime(format: InspectedImageFormat): string | null {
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

export function canPassthroughMobileVisionImage(input: {
  byteSize: number | undefined
  maxBase64Chars: number
  maxDimension: number
  headerBytes: Uint8Array | null | undefined
}): { mimeType: string; width?: number; height?: number } | null {
  const { byteSize, maxBase64Chars, maxDimension, headerBytes } = input
  if (typeof byteSize !== 'number' || byteSize <= 0) return null
  if (estimateBase64Chars(byteSize) > maxBase64Chars) return null
  const header = inspectImageHeader(headerBytes)
  if (!header) return null
  const mimeType = formatToVisionMime(header.format)
  if (!mimeType) return null
  if (header.format === 'gif' || header.isAnimated) {
    return { mimeType, width: header.width, height: header.height }
  }
  if (!header.width || !header.height) return null
  if (!isVisionImageDimensionWithinBounds(header.width, header.height, maxDimension)) {
    return null
  }
  return { mimeType, width: header.width, height: header.height }
}

/**
 * 方向与长图感知的视觉压缩缩放计算：
 * - 绝不放大原图（解决旧版固定 `{ resize: { width: 1536 } }` 将 1080×8000 手机长截图放大至 1536×11377 导致巨量内存分配的问题）；
 * - 长截图（长宽比 >= 2.5）按短边（如 1080px）与安全长边（如 3840px）等比约束，兼顾日记长图文字清晰度与低编码耗时；
 * - 常规横竖图按最长边等比缩放到 `maxLong`。
 */
export function resolveMobileVisionResizeActions(
  dimensions: { width: number; height: number } | null,
  maxLong: number,
  longShort = 1080
): Action[] {
  if (!dimensions || dimensions.width <= 0 || dimensions.height <= 0) {
    return []
  }
  const { width, height } = dimensions
  const longEdge = Math.max(width, height)
  const shortEdge = Math.min(width, height)
  const isLongImage = longEdge / shortEdge >= LONG_IMAGE_ASPECT_RATIO

  const scale = isLongImage
    ? Math.min(1, longShort / shortEdge, Math.round(maxLong * LONG_IMAGE_MULTIPLIER) / longEdge)
    : Math.min(1, maxLong / longEdge)

  if (scale >= 1) return []

  const targetWidth = Math.max(1, Math.round(width * scale))
  const targetHeight = Math.max(1, Math.round(height * scale))
  if (width >= height) {
    const inferredHeight = Math.floor((height * targetWidth) / width)
    return inferredHeight >= 1
      ? [{ resize: { width: targetWidth } }]
      : [{ resize: { width: targetWidth, height: targetHeight } }]
  }
  const inferredWidth = Math.floor((width * targetHeight) / height)
  return inferredWidth >= 1
    ? [{ resize: { height: targetHeight } }]
    : [{ resize: { width: targetWidth, height: targetHeight } }]
}

function toManipulatorUri(filePath?: string): string | null {
  if (!filePath?.trim()) return null
  if (
    filePath.startsWith('file://') ||
    filePath.startsWith('content://') ||
    filePath.startsWith('data:')
  ) {
    return filePath
  }
  return toFileUri(filePath)
}

async function probeLocalFileStatAndHeader(filePath: string): Promise<{
  byteSize?: number
  headerBytes: Uint8Array | null
}> {
  const trimmed = filePath.trim()
  if (!trimmed || trimmed.startsWith('content://') || trimmed.startsWith('data:')) {
    return { headerBytes: null }
  }
  const absPath = normalizeExternalStoragePath(trimmed)
  const fileUri = toFileUri(absPath)

  let byteSize: number | undefined
  try {
    if (isExternalStoragePath(absPath)) {
      const info = await externalGetInfoAsyncSafe(absPath)
      if (info.exists && !info.isDirectory && info.size > 0) byteSize = info.size
    } else if (isLocalFsNativeAvailable()) {
      const info = await localGetInfoAsyncSafe(absPath)
      if (info.exists && !info.isDirectory && info.size > 0) byteSize = info.size
    } else {
      const info = await getInfoAsync(fileUri)
      if (info.exists && !info.isDirectory && typeof info.size === 'number' && info.size > 0) {
        byteSize = info.size
      }
    }
  } catch {
    // ignore stat error
  }

  let headerBytes: Uint8Array | null = null
  try {
    if (isExternalStoragePath(absPath) || isLocalFsNativeAvailable()) {
      const headB64 = readFileChunkBase64(fileUri, 0, HEADER_PROBE_BYTES)
      if (headB64) {
        headerBytes = decodeBase64HeaderBytes(headB64, HEADER_PROBE_BYTES)
      }
    }
  } catch {
    // fallback below
  }
  if (!headerBytes || headerBytes.length === 0) {
    headerBytes = await readHeaderBytesSafe(fileUri, HEADER_PROBE_BYTES).catch(() => null)
  }

  return { byteSize, headerBytes }
}

async function readLocalFileBase64Direct(filePath: string): Promise<string | null> {
  const absPath = normalizeExternalStoragePath(filePath)
  try {
    if (isExternalStoragePath(absPath)) {
      return await externalReadB64AsyncSafe(absPath)
    }
    return await readAsStringAsync(toFileUri(absPath), { encoding: EncodingType.Base64 })
  } catch {
    return null
  }
}

function resolveImageDimensionsFromUri(
  uri: string
): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    Image.getSize(
      uri,
      (width, height) => resolve(width > 0 && height > 0 ? { width, height } : null),
      () => resolve(null)
    )
  })
}

function needsAsciiSandboxStage(uri: string): boolean {
  if (!cacheDirectory) return false
  if (uri.startsWith('content://')) return true
  const absPath = normalizeExternalStoragePath(uri)
  if (isExternalStoragePath(absPath)) return true
  return /[^\x20-\x7E]/.test(absPath)
}

async function stageUriToAsciiCache(sourceUri: string): Promise<string | null> {
  if (!cacheDirectory) return null
  const stageUri = `${cacheDirectory.replace(/\/$/, '')}/img_compress_stage_${Date.now()}_${++compressStageSeq}.jpg`
  try {
    await externalCopyFileAsyncSafe(sourceUri, stageUri)
    return stageUri
  } catch {
    await deleteAsync(stageUri, { idempotent: true }).catch(() => {})
    return null
  }
}

async function withTempSourceUri(
  request: ImageCompressRequest,
  run: (uri: string) => Promise<ImageCompressResult | null>
): Promise<ImageCompressResult | null> {
  const directUri = toManipulatorUri(request.filePath)
  if (directUri) {
    return run(directUri)
  }

  if (!request.base64 || !cacheDirectory) return null

  const tempUri = `${cacheDirectory.replace(/\/$/, '')}/img_compress_${Date.now()}_${++compressStageSeq}.jpg`
  try {
    await writeAsStringAsync(tempUri, request.base64, { encoding: EncodingType.Base64 })
    return await run(tempUri)
  } catch {
    return null
  } finally {
    await deleteAsync(tempUri, { idempotent: true }).catch(() => {})
  }
}

async function runSingleManipulate(
  manipulator: ManipulatorModule,
  uri: string,
  actions: Action[],
  compress: number
): Promise<{ base64?: string; width: number; height: number } | null> {
  const { manipulateAsync, SaveFormat } = manipulator
  const result = await manipulateAsync(uri, actions, {
    compress,
    format: SaveFormat.JPEG,
    base64: true
  })
  if (result?.uri) {
    await deleteAsync(result.uri, { idempotent: true }).catch(() => {})
  }
  if (!result?.base64) return null
  return { base64: result.base64, width: result.width, height: result.height }
}

async function tryCompressUri(
  initialUri: string,
  request: ImageCompressRequest,
  initialDimensions: { width: number; height: number } | null,
  manipulator: ManipulatorModule
): Promise<ImageCompressResult | null> {
  let workingUri = initialUri
  let stagedTempUri: string | null = null
  let knownDims = initialDimensions ?? (await resolveImageDimensionsFromUri(workingUri))

  const ensureStagedUriIfPossible = async (): Promise<boolean> => {
    if (stagedTempUri || !needsAsciiSandboxStage(workingUri)) return false
    const staged = await stageUriToAsciiCache(workingUri)
    if (!staged) return false
    stagedTempUri = staged
    workingUri = staged
    if (!knownDims) {
      knownDims = await resolveImageDimensionsFromUri(workingUri)
    }
    return true
  }

  try {
    for (const step of COMPRESSION_LADDER) {
      const effectiveMaxLong = Math.min(request.maxDimension, step.maxLong)
      let actions = resolveMobileVisionResizeActions(knownDims, effectiveMaxLong, step.longShort)
      try {
        let out = await runSingleManipulate(manipulator, workingUri, actions, step.compress)
        if (!out) continue
        if (!knownDims && out.width > 0 && out.height > 0) {
          knownDims = { width: out.width, height: out.height }
          const retryActions = resolveMobileVisionResizeActions(
            knownDims,
            effectiveMaxLong,
            step.longShort
          )
          if (retryActions.length > 0) {
            actions = retryActions
            out = await runSingleManipulate(manipulator, workingUri, actions, step.compress)
            if (!out) continue
          }
        }
        if (out.base64 && out.base64.length <= request.maxBase64Chars) {
          return { base64: out.base64, mimeType: 'image/jpeg' }
        }
      } catch {
        if (await ensureStagedUriIfPossible()) {
          try {
            const stagedActions = resolveMobileVisionResizeActions(
              knownDims,
              effectiveMaxLong,
              step.longShort
            )
            const out = await runSingleManipulate(
              manipulator,
              workingUri,
              stagedActions,
              step.compress
            )
            if (out?.base64 && out.base64.length <= request.maxBase64Chars) {
              return { base64: out.base64, mimeType: 'image/jpeg' }
            }
          } catch {
            // continue ladder
          }
        }
      }
    }

    try {
      const fallbackActions = resolveMobileVisionResizeActions(knownDims, 384, 384)
      const last = await runSingleManipulate(
        manipulator,
        workingUri,
        fallbackActions.length > 0 ? fallbackActions : [{ resize: { width: 384 } }],
        0.22
      )
      if (last?.base64) {
        return { base64: last.base64, mimeType: 'image/jpeg' }
      }
    } catch {
      // ignore
    }

    return null
  } finally {
    if (stagedTempUri) {
      await deleteAsync(stagedTempUri, { idempotent: true }).catch(() => {})
    }
  }
}

/** 向 @baishou/ai 注册移动端图片压缩（零解码头部直通 + 长图/方向感知低开销压缩） */
export function setupMobileImageCompressor(): void {
  registerImageCompressor({
    compress: async (request) => {
      let probedDimensions: { width: number; height: number } | null = null

      if (request.filePath?.trim()) {
        const { byteSize, headerBytes } = await probeLocalFileStatAndHeader(request.filePath)
        const header = inspectImageHeader(headerBytes)
        if (header?.width && header.height) {
          probedDimensions = { width: header.width, height: header.height }
        }
        const passthrough = canPassthroughMobileVisionImage({
          byteSize,
          maxBase64Chars: request.maxBase64Chars,
          maxDimension: request.maxDimension,
          headerBytes
        })
        if (passthrough) {
          const directBase64 = await readLocalFileBase64Direct(request.filePath)
          if (directBase64 && directBase64.length <= request.maxBase64Chars) {
            return { base64: directBase64, mimeType: passthrough.mimeType }
          }
        }
      } else if (request.base64) {
        const header = inspectImageHeader(
          decodeBase64HeaderBytes(request.base64, HEADER_PROBE_BYTES)
        )
        if (header?.width && header.height) {
          probedDimensions = { width: header.width, height: header.height }
        }
      }

      const manipulator = await loadManipulator()
      if (!manipulator) return null

      return withTempSourceUri(request, (uri) =>
        tryCompressUri(uri, request, probedDimensions, manipulator)
      )
    }
  })

  void loadManipulator()
}
