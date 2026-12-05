import type { Action } from 'expo-image-manipulator'
import type { IFileSystem } from '@baishou/core-mobile'
import { Image } from 'react-native'
import { guessImageMimeType } from '@baishou/ui/native'
import { AVATAR_IMPORT_MAX_DIMENSION, CHAT_BACKGROUND_IMPORT_MAX_DIMENSION } from '@baishou/shared'

/** expo-image-manipulator JPEG 质量：0–1（仅移动端） */
const AVATAR_IMPORT_JPEG_QUALITY = 0.88
const BACKGROUND_IMPORT_JPEG_QUALITY = 0.88
import { toFileUri, normalizeExternalStoragePath } from '../services/android-external-fs'
import { ensureAppCacheNoMediaMarker } from '../services/android-nomedia.util'
import { normalizeImportSourceUri } from '../services/mobile-uri-import'
import {
  ATTACHMENT_EDITOR_MAX_BYTES,
  ATTACHMENT_PREVIEW_MAX_BYTES,
  ATTACHMENT_THUMB_MAX_BYTES,
  type AttachmentImagePurpose
} from './mobile-attachment-image-cache'
import {
  needsDataUriForImageDisplay,
  resolveDisplayFallbackUri
} from './mobile-attachment-display-path.util'
import {
  isAlphaPreservingRasterFormat,
  probeImageFormatFromUri,
  type DetectedImageFormat
} from './mobile-image-format.util'
import {
  DIARY_INSERT_JPEG_QUALITY,
  DIARY_INSERT_MAX_DIMENSION,
  DIARY_INSERT_SMALL_PASSTHROUGH_BYTES,
  prepareDiaryAttachmentImageForInsertWithDeps,
  type DiaryInsertImageAssetInput,
  type PreparedDiaryInsertImage
} from './mobile-diary-insert-image.util'

export {
  DIARY_INSERT_JPEG_QUALITY,
  DIARY_INSERT_MAX_DIMENSION,
  DIARY_INSERT_SMALL_PASSTHROUGH_BYTES,
  needsDataUriForImageDisplay,
  resolveDisplayFallbackUri,
  type DiaryInsertImageAssetInput,
  type PreparedDiaryInsertImage
}

const THUMB_RESIZE_WIDTH = 384
const PREVIEW_RESIZE_WIDTH = 2048
const EDITOR_RESIZE_WIDTH = 1280
const ANIMATED_OR_VECTOR_DIRECT_MAX_BYTES = 4 * 1024 * 1024
let externalStageSeq = 0

/**
 * Android 外部存储（含中文文件名或 Scoped Storage 路径）直接传给 expo-image-manipulator 可能失败；
 * 失败时流式复制到应用私有沙盒纯 ASCII 临时文件后再次缩放，并在结束后立即删除临时文件。
 */
async function withSandboxStagedImagePath<T>(
  fileSystem: IFileSystem,
  normalizedPath: string,
  fileName: string,
  run: (stagedPath: string) => Promise<T | null>
): Promise<T | null> {
  if (!needsDataUriForImageDisplay(normalizedPath)) return null
  let stagedPath: string | null = null
  try {
    const { getAppCacheDirectory } = await import('../services/mobile-app-paths')
    const extMatch = fileName.match(/\.[a-z0-9]{1,8}$/i)
    const ext = extMatch ? extMatch[0].toLowerCase() : '.jpg'
    const cacheDir = getAppCacheDirectory().replace(/\/?$/, '/')
    stagedPath = `${cacheDir}baishou_img_stage_${Date.now()}_${++externalStageSeq}${ext}`
    await fileSystem.copyFile(normalizedPath, stagedPath)
    return await run(stagedPath)
  } catch (e) {
    console.warn('[AttachmentImage] sandbox stage copy failed:', normalizedPath, e)
    return null
  } finally {
    if (stagedPath) {
      await fileSystem.unlink(stagedPath).catch(() => {})
    }
  }
}

type ManipulatorModule = typeof import('expo-image-manipulator')

let manipulatorModule: ManipulatorModule | null | undefined

async function loadManipulator(): Promise<ManipulatorModule | null> {
  if (manipulatorModule !== undefined) return manipulatorModule
  try {
    manipulatorModule = await import('expo-image-manipulator')
    return manipulatorModule
  } catch (e) {
    manipulatorModule = null
    console.warn(
      '[AttachmentImage] expo-image-manipulator unavailable; rebuild dev APK if thumbnails fail.',
      e
    )
    return null
  }
}

function buildMaxSideResizeActions(
  dimensions: { width: number; height: number } | null,
  maxSideLimit: number
): Action[] {
  if (!dimensions) {
    return [{ resize: { width: maxSideLimit } }]
  }
  const { width, height } = dimensions
  const maxSide = Math.max(width, height)
  if (maxSide <= maxSideLimit) return []
  return width >= height
    ? [{ resize: { width: maxSideLimit } }]
    : [{ resize: { height: maxSideLimit } }]
}

function resolveManipulatorSaveSpec(
  SaveFormat: ManipulatorModule['SaveFormat'],
  detectedFormat: DetectedImageFormat,
  jpegQuality: number
): {
  format: ManipulatorModule['SaveFormat'][keyof ManipulatorModule['SaveFormat']]
  compress: number
  mime: string
} {
  if (detectedFormat === 'png') {
    return { format: SaveFormat.PNG, compress: 1, mime: 'image/png' }
  }
  if (detectedFormat === 'webp') {
    const webpFormat = SaveFormat.WEBP ?? SaveFormat.PNG
    return {
      format: webpFormat,
      compress: SaveFormat.WEBP ? jpegQuality : 1,
      mime: SaveFormat.WEBP ? 'image/webp' : 'image/png'
    }
  }
  return { format: SaveFormat.JPEG, compress: jpegQuality, mime: 'image/jpeg' }
}

/**
 * 供 RN `<Image>` 消费（thumbnail / preview）：
 * 将外部存储或高分辨率大图缩放至应用沙盒 cache 目录并返回轻量 `file://` URI；
 * 对 PNG / WebP 保留 Alpha 透明通道，避免透明贴纸缩略图被压成黑底 JPEG。
 */
async function manipulateToCacheFileUri(
  filePath: string,
  maxSideLimit: number,
  compress: number,
  dimensions: { width: number; height: number } | null,
  detectedFormat: DetectedImageFormat = null
): Promise<string | null> {
  const manipulator = await loadManipulator()
  if (!manipulator) return null

  await ensureAppCacheNoMediaMarker()
  const { manipulateAsync, SaveFormat } = manipulator
  const uri = toFileUri(normalizeExternalStoragePath(filePath))
  const actions = buildMaxSideResizeActions(dimensions, maxSideLimit)
  const spec = resolveManipulatorSaveSpec(SaveFormat, detectedFormat, compress)

  try {
    const result = await manipulateAsync(uri, actions, {
      compress: spec.compress,
      format: spec.format
    })
    if (result.uri) {
      return result.uri
    }
  } catch (e) {
    console.warn('[AttachmentImage] cache file resize failed:', filePath, e)
  }
  return null
}

/**
 * 供 WebView `<img>` 或兜底消费（editor / fallback）：
 * PNG / WebP 输出保留透明通道的 PNG/WebP data URI，其余格式输出紧凑 JPEG data URI。
 */
async function manipulateToDataUri(
  filePath: string,
  maxSideLimit: number,
  compress: number,
  dimensions: { width: number; height: number } | null,
  detectedFormat: DetectedImageFormat = null
): Promise<string | null> {
  const manipulator = await loadManipulator()
  if (!manipulator) return null

  const { manipulateAsync, SaveFormat } = manipulator
  const uri = toFileUri(normalizeExternalStoragePath(filePath))
  const actions = buildMaxSideResizeActions(dimensions, maxSideLimit)
  const spec = resolveManipulatorSaveSpec(SaveFormat, detectedFormat, compress)

  try {
    const result = await manipulateAsync(uri, actions, {
      compress: spec.compress,
      format: spec.format,
      base64: true
    })
    if (result.base64) {
      return `data:${spec.mime};base64,${result.base64}`
    }
  } catch (e) {
    console.warn('[AttachmentImage] resize failed:', filePath, e)
  }
  return null
}

async function readSmallFileAsDataUri(
  fileSystem: IFileSystem,
  normalizedPath: string,
  fileName: string,
  maxBytes: number,
  knownSize?: number
): Promise<string | null> {
  let fileSize = knownSize
  if (fileSize === undefined) {
    const stat = await fileSystem.stat(normalizedPath).catch(() => null)
    if (!stat?.isFile) return null
    fileSize = stat.size ?? 0
  }
  if (fileSize <= 0 || fileSize > maxBytes) return null

  try {
    const b64 = await fileSystem.readFile(normalizedPath, 'base64')
    if (!b64) return null
    return `data:${guessImageMimeType(fileName)};base64,${b64}`
  } catch (e) {
    console.warn('[AttachmentImage] read failed:', normalizedPath, e)
    return null
  }
}

/**
 * 将附件图片解析为可展示的 URI：
 * - GIF / SVG 保留原始动图与矢量语义；
 * - thumbnail / preview 优先通过 expo-image-manipulator 按像素长边缩放至沙盒缓存并返回 `file://` URI；
 * - editor（WebView 内联）严格校验像素长边 <= 1280 且体积 <= 256KB 才直读，否则缩放后再转紧凑 data URI。
 */
export async function resolveAttachmentImageDataUri(
  fileSystem: IFileSystem,
  filePath: string,
  purpose: AttachmentImagePurpose
): Promise<string | null> {
  const normalizedPath = normalizeExternalStoragePath(filePath)
  const fileName = normalizedPath.split('/').pop() || 'image.jpg'
  const stat = await fileSystem.stat(normalizedPath).catch(() => null)
  if (!stat?.isFile) return null
  const fileSize = stat.size ?? 0

  const maxBytes =
    purpose === 'preview'
      ? ATTACHMENT_PREVIEW_MAX_BYTES
      : purpose === 'editor'
        ? ATTACHMENT_EDITOR_MAX_BYTES
        : ATTACHMENT_THUMB_MAX_BYTES
  const targetMaxSide =
    purpose === 'preview'
      ? PREVIEW_RESIZE_WIDTH
      : purpose === 'editor'
        ? EDITOR_RESIZE_WIDTH
        : THUMB_RESIZE_WIDTH
  const compress = purpose === 'preview' ? 0.85 : purpose === 'editor' ? 0.8 : 0.72

  const fileUri = toFileUri(normalizedPath)
  const detectedFormat = await probeImageFormatFromUri(fileUri, { fileName })
  if (detectedFormat === 'gif' || detectedFormat === 'svg') {
    return readSmallFileAsDataUri(
      fileSystem,
      normalizedPath,
      fileName,
      ANIMATED_OR_VECTOR_DIRECT_MAX_BYTES,
      fileSize
    )
  }

  const dimensions = await resolveImageDimensions(fileUri)
  const isPixelWithinTarget =
    dimensions !== null && Math.max(dimensions.width, dimensions.height) <= targetMaxSide
  const preserveFormat = isAlphaPreservingRasterFormat(detectedFormat) ? detectedFormat : null

  if (isPixelWithinTarget && fileSize <= maxBytes) {
    if (purpose !== 'editor') {
      const directSandboxUri = resolveDisplayFallbackUri(normalizedPath)
      if (directSandboxUri) return directSandboxUri
    }
    const direct = await readSmallFileAsDataUri(
      fileSystem,
      normalizedPath,
      fileName,
      maxBytes,
      fileSize
    )
    if (direct) return direct
  }

  const runResizeForPurpose = async (
    targetPath: string,
    dims: { width: number; height: number } | null
  ): Promise<string | null> => {
    if (purpose === 'editor') {
      return manipulateToDataUri(targetPath, targetMaxSide, compress, dims, preserveFormat)
    }
    if (purpose === 'thumbnail') {
      return (
        (await manipulateToDataUri(targetPath, targetMaxSide, compress, dims, preserveFormat)) ??
        (await manipulateToCacheFileUri(targetPath, targetMaxSide, compress, dims, preserveFormat))
      )
    }
    return (
      (await manipulateToCacheFileUri(targetPath, targetMaxSide, compress, dims, preserveFormat)) ??
      (await manipulateToDataUri(targetPath, targetMaxSide, compress, dims, preserveFormat))
    )
  }

  const directResized = await runResizeForPurpose(normalizedPath, dimensions)
  if (directResized) return directResized

  const stagedResized = await withSandboxStagedImagePath(
    fileSystem,
    normalizedPath,
    fileName,
    async (stagedPath) => {
      const stagedDims = dimensions ?? (await resolveImageDimensions(toFileUri(stagedPath)))
      return runResizeForPurpose(stagedPath, stagedDims)
    }
  )
  if (stagedResized) return stagedResized

  return readSmallFileAsDataUri(
    fileSystem,
    normalizedPath,
    fileName,
    ANIMATED_OR_VECTOR_DIRECT_MAX_BYTES,
    fileSize
  )
}

function resolveImageDimensions(uri: string): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    Image.getSize(
      uri,
      (width, height) => resolve({ width, height }),
      () => resolve(null)
    )
  })
}

function buildAvatarSquareCropActions(width: number, height: number): Action[] {
  const side = Math.min(width, height)
  if (side <= 0 || width === height) return []
  return [
    {
      crop: {
        originX: Math.floor((width - side) / 2),
        originY: Math.floor((height - side) / 2),
        width: side,
        height: side
      }
    }
  ]
}

/** 导入头像前：应用内居中裁剪 + 缩放，输出到沙盒 cache，避免系统裁剪写入相册 */
export async function compressImageForAvatarImport(
  sourceUri: string,
  _knownByteSize?: number
): Promise<string> {
  const normalizedSource = normalizeImportSourceUri(sourceUri)
  const manipulator = await loadManipulator()
  if (!manipulator) return normalizedSource

  await ensureAppCacheNoMediaMarker()

  const { manipulateAsync, SaveFormat } = manipulator
  const dimensions = await resolveImageDimensions(normalizedSource)
  const actions: Action[] = dimensions
    ? buildAvatarSquareCropActions(dimensions.width, dimensions.height)
    : []
  actions.push({ resize: { width: AVATAR_IMPORT_MAX_DIMENSION } })

  try {
    const result = await manipulateAsync(normalizedSource, actions, {
      compress: AVATAR_IMPORT_JPEG_QUALITY,
      format: SaveFormat.JPEG
    })
    return result.uri
  } catch (e) {
    console.warn('[AttachmentImage] avatar import prepare failed, using original:', e)
    return normalizedSource
  }
}

/** 导入聊天背景：保留用户裁剪比例，仅按最长边缩放，避免误用头像正方形裁剪 */
export async function compressImageForBackgroundImport(sourceUri: string): Promise<string> {
  const normalizedSource = normalizeImportSourceUri(sourceUri)
  const manipulator = await loadManipulator()
  if (!manipulator) return normalizedSource

  await ensureAppCacheNoMediaMarker()

  const { manipulateAsync, SaveFormat } = manipulator
  const dimensions = await resolveImageDimensions(normalizedSource)
  if (!dimensions) return normalizedSource

  const { width, height } = dimensions
  const maxSide = Math.max(width, height)
  const actions: Action[] = []

  if (maxSide > CHAT_BACKGROUND_IMPORT_MAX_DIMENSION) {
    if (width >= height) {
      actions.push({ resize: { width: CHAT_BACKGROUND_IMPORT_MAX_DIMENSION } })
    } else {
      actions.push({ resize: { height: CHAT_BACKGROUND_IMPORT_MAX_DIMENSION } })
    }
  }

  try {
    const result = await manipulateAsync(normalizedSource, actions, {
      compress: BACKGROUND_IMPORT_JPEG_QUALITY,
      format: SaveFormat.JPEG
    })
    return result.uri
  } catch (e) {
    console.warn('[AttachmentImage] background import prepare failed, using original:', e)
    return normalizedSource
  }
}

/** 表情包导入：最长边上限（512px，满足网格与气泡展示，避免全尺寸解码 OOM） */
export const EMOJI_IMPORT_MAX_DIMENSION = 512
const EMOJI_IMPORT_JPEG_QUALITY = 0.85

export interface EmojiImportCompressOptions {
  fileName?: string
  mimeType?: string
  detectedFormat?: DetectedImageFormat
}

/**
 * 导入表情包：
 * - GIF / SVG 始终直通保留原文件（不重编码）；
 * - PNG / WebP 绝不转为 JPEG：长边 <= 512px 直接跳过重编码保留原字节与动图/透明通道；长边 > 512px 使用 PNG/WebP 缩放保留 Alpha；
 * - 其余位图长边 > 512px 等比缩放后以 JPEG 压缩输出。
 */
export async function compressImageForEmojiImport(
  sourceUri: string,
  options?: EmojiImportCompressOptions
): Promise<string> {
  const normalizedSource = normalizeImportSourceUri(sourceUri)
  const format =
    options?.detectedFormat ??
    (await probeImageFormatFromUri(sourceUri, {
      fileName: options?.fileName,
      mimeType: options?.mimeType
    }))

  if (format === 'gif' || format === 'svg') {
    return normalizedSource
  }

  const manipulator = await loadManipulator()
  if (!manipulator) return normalizedSource

  const { manipulateAsync, SaveFormat } = manipulator
  const dimensions = await resolveImageDimensions(normalizedSource)
  if (!dimensions) return normalizedSource

  const actions = buildMaxSideResizeActions(dimensions, EMOJI_IMPORT_MAX_DIMENSION)
  const isAlphaFormat = isAlphaPreservingRasterFormat(format)

  // <= 512px 的 PNG / WebP / JPEG 直接保留原文件，不重编码以保留透明通道与无损画质
  if (actions.length === 0 && (isAlphaFormat || format === 'jpeg')) {
    return normalizedSource
  }

  await ensureAppCacheNoMediaMarker()
  const spec = resolveManipulatorSaveSpec(
    SaveFormat,
    isAlphaFormat ? format : null,
    EMOJI_IMPORT_JPEG_QUALITY
  )

  try {
    const result = await manipulateAsync(normalizedSource, actions, {
      compress: spec.compress,
      format: spec.format
    })
    return result.uri
  } catch (e) {
    console.warn('[AttachmentImage] emoji import prepare failed, using original:', e)
    return normalizedSource
  }
}

export async function prepareDiaryAttachmentImageForInsert(
  input: DiaryInsertImageAssetInput
): Promise<PreparedDiaryInsertImage> {
  return prepareDiaryAttachmentImageForInsertWithDeps(input, {
    loadManipulator,
    resolveImageDimensions
  })
}
