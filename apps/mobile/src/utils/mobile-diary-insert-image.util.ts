import type { Action } from 'expo-image-manipulator'
import type { IFileSystem } from '@baishou/core-mobile'
import {
  DIARY_IMAGE_COMPRESS_JPEG_QUALITY,
  DIARY_IMAGE_COMPRESS_LONG_MAX_EDGE,
  DIARY_IMAGE_COMPRESS_LONG_SHORT_EDGE,
  DIARY_IMAGE_COMPRESS_LOSSY_REENCODE_MAX_RATIO,
  DIARY_IMAGE_COMPRESS_MAX_LONG_EDGE,
  DIARY_IMAGE_COMPRESS_SMALL_PASSTHROUGH_BYTES,
  logger,
  resolveDiaryImageCompressTargetSize
} from '@baishou/shared'
import { normalizeExternalStoragePath } from '../services/android-external-fs'
import { ensureAppCacheNoMediaMarker } from '../services/android-nomedia.util'
import {
  cacheDirectory,
  deleteAsync,
  getInfoAsync,
  readHeaderBytesSafe
} from '../services/mobile-sandbox-fs'
import { normalizeImportSourceUri } from '../services/mobile-uri-import'
import { detectImageFormat, type DetectedImageFormat } from './mobile-image-format.util'
import {
  inspectDiaryImageHeader,
  type DiaryImageHeaderInspection
} from './mobile-diary-image-header.util'

export const DIARY_INSERT_MAX_DIMENSION = DIARY_IMAGE_COMPRESS_MAX_LONG_EDGE
export const DIARY_INSERT_JPEG_QUALITY = DIARY_IMAGE_COMPRESS_JPEG_QUALITY / 100
export const DIARY_INSERT_SMALL_PASSTHROUGH_BYTES = DIARY_IMAGE_COMPRESS_SMALL_PASSTHROUGH_BYTES
export const DIARY_INSERT_LOSSY_REENCODE_MAX_RATIO = DIARY_IMAGE_COMPRESS_LOSSY_REENCODE_MAX_RATIO

const HEADER_PROBE_BYTES = 1024

type ManipulatorModule = typeof import('expo-image-manipulator')

export interface DiaryInsertImageAssetInput {
  uri: string
  ext: string
  mimeType?: string
  width?: number
  height?: number
  fileSize?: number
  fileSystem?: Pick<IFileSystem, 'stat'>
  stageSourceToSandbox?: (uri: string, ext: string) => Promise<string | null>
}

export interface PreparedDiaryInsertImage {
  uri: string
  ext: string
  compressed?: boolean
  cleanupTempUri?: string
}

export interface PrepareDiaryInsertImageDeps {
  loadManipulator: () => Promise<ManipulatorModule | null>
  resolveImageDimensions: (uri: string) => Promise<{ width: number; height: number } | null>
  readHeaderBytes?: (uri: string, byteLength?: number) => Promise<Uint8Array | null>
  resolveByteSize?: (uri: string) => Promise<number | undefined>
}

function normalizeDiaryImageExt(ext: string): string {
  const cleaned = (ext || '').trim().split('#')[0]!.split('?')[0]!.toLowerCase()
  if (!cleaned) return '.jpg'
  return cleaned.startsWith('.') ? cleaned : `.${cleaned}`
}

async function defaultReadHeaderBytes(uri: string, byteLength: number): Promise<Uint8Array | null> {
  if (typeof readHeaderBytesSafe !== 'function') return null
  try {
    return await readHeaderBytesSafe(uri, byteLength)
  } catch {
    return null
  }
}

async function resolveUriByteSize(
  uri: string,
  options: {
    fileSystem?: Pick<IFileSystem, 'stat'>
    customResolver?: (uri: string) => Promise<number | undefined>
    allowZero?: boolean
  }
): Promise<number | undefined> {
  const isAccepted = (size: unknown): size is number =>
    typeof size === 'number' && Number.isFinite(size) && (options.allowZero ? size >= 0 : size > 0)

  if (options.customResolver) {
    try {
      const size = await options.customResolver(uri)
      if (isAccepted(size)) return size
    } catch {
      // fall through
    }
  }

  if (uri.startsWith('file://')) {
    try {
      const info = await getInfoAsync(uri)
      if (info.exists && isAccepted(info.size)) {
        return info.size
      }
    } catch {
      // fall through
    }
  }

  if (
    options.fileSystem &&
    !uri.startsWith('content://') &&
    !uri.startsWith('ph://') &&
    !uri.startsWith('data:')
  ) {
    try {
      const stat = await options.fileSystem.stat(normalizeExternalStoragePath(uri))
      if (stat?.isFile && isAccepted(stat.size)) {
        return stat.size
      }
    } catch {
      // ignore
    }
  }

  return undefined
}

function buildSafeDiaryResizeActions(
  dimensions: { width: number; height: number } | null
): Action[] {
  // 未知尺寸绝不盲目放大，仅做质量压缩并由压缩后体积校验兜底
  if (!dimensions || dimensions.width <= 0 || dimensions.height <= 0) {
    return []
  }
  const { width, height } = dimensions
  const target = resolveDiaryImageCompressTargetSize(width, height)
  if (!target.needsResize) {
    return []
  }

  const longEdge = Math.max(width, height)
  const shortEdge = Math.min(width, height)
  // 长图受短边 1440px 约束时按短边缩放；常规图或触及长边 8192px 上限时按长边缩放，避免舍入超限
  const constrainShortEdge =
    target.isLongImage &&
    DIARY_IMAGE_COMPRESS_LONG_SHORT_EDGE / shortEdge < DIARY_IMAGE_COMPRESS_LONG_MAX_EDGE / longEdge

  const useWidth = constrainShortEdge ? width <= height : width >= height
  if (useWidth) {
    const scaledHeight = Math.floor((height * target.width) / width)
    return scaledHeight >= 1
      ? [{ resize: { width: target.width } }]
      : [{ resize: { width: target.width, height: target.height } }]
  }
  const scaledWidth = Math.floor((width * target.height) / height)
  return scaledWidth >= 1
    ? [{ resize: { height: target.height } }]
    : [{ resize: { width: target.width, height: target.height } }]
}

function resolveDiaryInsertSaveSpec(
  SaveFormat: ManipulatorModule['SaveFormat'],
  effectiveFmt: DetectedImageFormat,
  headerInfo: DiaryImageHeaderInspection | null
): {
  format: ManipulatorModule['SaveFormat'][keyof ManipulatorModule['SaveFormat']]
  compress: number
  ext: string
} {
  // 明确含透明通道，或 PNG/WebP 无法证实无透明通道（如未扫描至 IDAT 的索引色 PNG、或头部未可读的 PNG/WebP）时，
  // 均保守保留透明通道（优先支持 Alpha 的有损 WebP 88%，否则降级 PNG），仅证实 hasAlpha === false 才转 JPEG
  const shouldPreserveAlpha =
    headerInfo?.hasAlpha === true ||
    ((effectiveFmt === 'png' || effectiveFmt === 'webp') && headerInfo?.hasAlpha !== false)

  if (shouldPreserveAlpha) {
    if (SaveFormat.WEBP) {
      return { format: SaveFormat.WEBP, compress: DIARY_INSERT_JPEG_QUALITY, ext: '.webp' }
    }
    return { format: SaveFormat.PNG, compress: 1, ext: '.png' }
  }

  if (effectiveFmt === 'webp' && SaveFormat.WEBP) {
    return { format: SaveFormat.WEBP, compress: DIARY_INSERT_JPEG_QUALITY, ext: '.webp' }
  }

  return { format: SaveFormat.JPEG, compress: DIARY_INSERT_JPEG_QUALITY, ext: '.jpg' }
}

function isAlreadyPureAsciiCacheFile(uri: string): boolean {
  if (!uri.startsWith('file://') || !cacheDirectory) return false
  const cacheBase = cacheDirectory.replace(/\/$/, '')
  if (!uri.startsWith(`${cacheBase}/`)) return false
  const rel = uri.slice(cacheBase.length + 1)
  return /^[a-zA-Z0-9._/-]+$/.test(rel)
}

function isAlreadyLossyPhotoFormat(
  effectiveFmt: DetectedImageFormat,
  normalizedExt: string
): boolean {
  return (
    effectiveFmt === 'jpeg' ||
    effectiveFmt === 'webp' ||
    normalizedExt === '.jpg' ||
    normalizedExt === '.jpeg' ||
    normalizedExt === '.webp'
  )
}

function isNonCompressibleFormat(
  format: DetectedImageFormat,
  headerInfo: DiaryImageHeaderInspection | null
): boolean {
  return (
    format === 'gif' ||
    format === 'svg' ||
    headerInfo?.format === 'gif' ||
    headerInfo?.format === 'svg' ||
    headerInfo?.isAnimated === true
  )
}

function resolveKnownDimensions(
  width: number | undefined,
  height: number | undefined
): { width: number; height: number } | null {
  if (typeof width === 'number' && width > 0 && typeof height === 'number' && height > 0) {
    return { width, height }
  }
  return null
}

export async function prepareDiaryAttachmentImageForInsertWithDeps(
  input: DiaryInsertImageAssetInput,
  deps: PrepareDiaryInsertImageDeps
): Promise<PreparedDiaryInsertImage> {
  const normalizedExt = normalizeDiaryImageExt(input.ext)
  const metaFmt = detectImageFormat({
    fileName: normalizedExt,
    mimeType: input.mimeType,
    uri: input.uri
  })
  if (metaFmt === 'gif' || metaFmt === 'svg') {
    return { uri: input.uri, ext: normalizedExt }
  }

  const normalizedSource = normalizeImportSourceUri(input.uri)
  const readHeader = deps.readHeaderBytes ?? defaultReadHeaderBytes
  let stagedSourceUri: string | null = null

  const ensureStagedSource = async (): Promise<string | null> => {
    if (stagedSourceUri) return stagedSourceUri
    if (!input.stageSourceToSandbox || isAlreadyPureAsciiCacheFile(normalizedSource)) {
      return null
    }
    try {
      stagedSourceUri = await input.stageSourceToSandbox(input.uri, normalizedExt)
      return stagedSourceUri
    } catch (stageErr) {
      logger.warn(
        '[DiaryImageCompress] failed to stage source into sandbox cache',
        stageErr instanceof Error ? stageErr : undefined
      )
      return null
    }
  }

  try {
    let workingSourceUri = normalizedSource
    let headerInfo = inspectDiaryImageHeader(
      await readHeader(normalizedSource, HEADER_PROBE_BYTES).catch(() => null)
    )
    let effectiveFmt: DetectedImageFormat = headerInfo?.format ?? metaFmt

    if (isNonCompressibleFormat(effectiveFmt, headerInfo)) {
      return { uri: input.uri, ext: normalizedExt }
    }

    let dimensions =
      resolveKnownDimensions(input.width, input.height) ??
      resolveKnownDimensions(headerInfo?.width, headerInfo?.height) ??
      (await deps.resolveImageDimensions(normalizedSource).catch(() => null))

    let origByteSize =
      typeof input.fileSize === 'number' && input.fileSize > 0
        ? input.fileSize
        : await resolveUriByteSize(normalizedSource, {
            fileSystem: input.fileSystem,
            customResolver: deps.resolveByteSize
          })

    // 若前置探测缺失关键依据（如 content:// 不可读头或拿不到原体积），先暂存至沙盒纯 ASCII 临时文件，
    // 确保动图 WebP / 伪装 GIF 拦截、透明通道识别、≤512KB 小图直通与体积回退保护全部生效
    if (headerInfo === null || origByteSize === undefined) {
      const preStaged = await ensureStagedSource()
      if (preStaged) {
        workingSourceUri = preStaged
        if (!headerInfo) {
          headerInfo = inspectDiaryImageHeader(
            await readHeader(preStaged, HEADER_PROBE_BYTES).catch(() => null)
          )
          effectiveFmt = headerInfo?.format ?? metaFmt
          if (isNonCompressibleFormat(effectiveFmt, headerInfo)) {
            return { uri: input.uri, ext: normalizedExt }
          }
        }
        if (!dimensions) {
          dimensions =
            resolveKnownDimensions(headerInfo?.width, headerInfo?.height) ??
            (await deps.resolveImageDimensions(preStaged).catch(() => null))
        }
        if (origByteSize === undefined) {
          origByteSize = await resolveUriByteSize(preStaged, {
            fileSystem: input.fileSystem,
            customResolver: deps.resolveByteSize
          })
        }
      }
    }

    const targetSize = dimensions
      ? resolveDiaryImageCompressTargetSize(dimensions.width, dimensions.height)
      : null
    const needsResize = targetSize?.needsResize === true

    if (
      !needsResize &&
      origByteSize !== undefined &&
      origByteSize > 0 &&
      origByteSize <= DIARY_INSERT_SMALL_PASSTHROUGH_BYTES
    ) {
      return { uri: input.uri, ext: normalizedExt }
    }

    const manipulator = await deps.loadManipulator()
    if (!manipulator) {
      return { uri: input.uri, ext: normalizedExt }
    }

    await ensureAppCacheNoMediaMarker()
    const { manipulateAsync, SaveFormat } = manipulator

    const runCompressionPass = async (sourceUri: string) => {
      const actions = buildSafeDiaryResizeActions(dimensions)
      const spec = resolveDiaryInsertSaveSpec(SaveFormat, effectiveFmt, headerInfo)
      let result = await manipulateAsync(sourceUri, actions, {
        compress: spec.compress,
        format: spec.format
      })
      let didResize = actions.length > 0

      // 当压缩前未能获知尺寸（actions 为空），但解码产物暴露出需按共享规则缩放的真实像素时，从原图补做一次等比缩放
      if (
        !didResize &&
        result?.uri &&
        typeof result.width === 'number' &&
        result.width > 0 &&
        typeof result.height === 'number' &&
        result.height > 0
      ) {
        const resizeActions = buildSafeDiaryResizeActions({
          width: result.width,
          height: result.height
        })
        if (resizeActions.length > 0) {
          const firstPassUri = result.uri
          try {
            const resized = await manipulateAsync(sourceUri, resizeActions, {
              compress: spec.compress,
              format: spec.format
            })
            if (resized?.uri) {
              if (resized.uri !== firstPassUri) {
                await deleteAsync(firstPassUri, { idempotent: true }).catch(() => {})
              }
              result = resized
              didResize = true
            }
          } catch (resizeErr) {
            logger.warn(
              '[DiaryImageCompress] second-pass resize failed, keeping quality-compressed output',
              resizeErr instanceof Error ? resizeErr : undefined
            )
          }
        }
      }

      return { result, spec, didResize }
    }

    let output: Awaited<ReturnType<typeof runCompressionPass>> | null = null

    try {
      output = await runCompressionPass(workingSourceUri)
    } catch (directErr) {
      // 若尚未暂存过（如外部存储中文路径直调失败），补做一次沙盒纯 ASCII 暂存重试
      const fallbackStaged = stagedSourceUri ? null : await ensureStagedSource()
      if (fallbackStaged) {
        try {
          output = await runCompressionPass(fallbackStaged)
        } catch (stagedErr) {
          logger.warn(
            '[DiaryImageCompress] staged compress failed, falling back to original',
            stagedErr instanceof Error ? stagedErr : undefined
          )
          return { uri: input.uri, ext: normalizedExt }
        }
      } else {
        logger.warn(
          '[DiaryImageCompress] compress failed, falling back to original',
          directErr instanceof Error ? directErr : undefined
        )
        return { uri: input.uri, ext: normalizedExt }
      }
    }

    if (!output?.result?.uri) {
      return { uri: input.uri, ext: normalizedExt }
    }

    const compressedUri = output.result.uri
    const compressedSize = await resolveUriByteSize(compressedUri, {
      fileSystem: input.fileSystem,
      customResolver: deps.resolveByteSize,
      allowZero: true
    })

    if (compressedSize === 0) {
      await deleteAsync(compressedUri, { idempotent: true }).catch(() => {})
      return { uri: input.uri, ext: normalizedExt }
    }

    if (origByteSize !== undefined && origByteSize > 0 && compressedSize !== undefined) {
      if (compressedSize >= origByteSize) {
        await deleteAsync(compressedUri, { idempotent: true }).catch(() => {})
        return { uri: input.uri, ext: normalizedExt }
      }
      const finalDidResize = needsResize || output.didResize
      if (
        !finalDidResize &&
        isAlreadyLossyPhotoFormat(effectiveFmt, normalizedExt) &&
        compressedSize > origByteSize * DIARY_INSERT_LOSSY_REENCODE_MAX_RATIO
      ) {
        await deleteAsync(compressedUri, { idempotent: true }).catch(() => {})
        return { uri: input.uri, ext: normalizedExt }
      }
    }

    return {
      uri: compressedUri,
      ext: output.spec.ext,
      compressed: true,
      cleanupTempUri: compressedUri
    }
  } finally {
    if (stagedSourceUri) {
      await deleteAsync(stagedSourceUri, { idempotent: true }).catch(() => {})
    }
  }
}
