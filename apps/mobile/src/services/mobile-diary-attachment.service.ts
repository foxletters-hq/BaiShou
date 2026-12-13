import * as ImagePicker from 'expo-image-picker'
import type { IFileSystem, IStoragePathService } from '@baishou/core-mobile'
import { DEFAULT_COMPRESS_IMAGES_ON_INSERT, logger } from '@baishou/shared'
import { getMobileCompressImagesOnInsert, type MobileSettingsManagerLike } from '../stores'
import { cacheDirectory, deleteAsync, EncodingType, writeAsStringAsync } from './mobile-sandbox-fs'
import { importUriToPath } from './mobile-uri-import'
import { normalizeExternalStoragePath } from './android-external-fs'
import { prepareDiaryAttachmentImageForInsert } from '../utils/mobile-attachment-image-resolver'
import {
  decodeBase64HeaderBytes,
  type DetectedImageFormat
} from '../utils/mobile-image-format.util'
import {
  estimateBase64ByteLength,
  inspectDiaryImageHeader
} from '../utils/mobile-diary-image-header.util'

export interface DiaryAttachmentUploadResult {
  success: boolean
  fileName?: string
  filePath?: string
  relativePath?: string
  compressed?: boolean
  error?: string
}

const SUPPORTED_DIARY_IMAGE_EXTS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.bmp',
  '.avif',
  '.heic',
  '.heif',
  '.svg'
])

let compressStageSeq = 0

function normalizePath(p: string): string {
  return p.replace(/\\/g, '/')
}

function toJournalsRelative(journalsBase: string, absolutePath: string): string {
  const base = normalizePath(journalsBase).replace(/\/$/, '')
  const full = normalizePath(absolutePath)
  if (full.startsWith(`${base}/`)) return full.slice(base.length + 1)
  return full
}

function extFromMime(mimeType?: string): string {
  const m = (mimeType || '').toLowerCase()
  if (m.includes('png')) return '.png'
  if (m.includes('gif')) return '.gif'
  if (m.includes('webp')) return '.webp'
  if (m.includes('bmp')) return '.bmp'
  if (m.includes('avif')) return '.avif'
  if (m.includes('heic')) return '.heic'
  if (m.includes('heif')) return '.heif'
  if (m.includes('svg')) return '.svg'
  return '.jpg'
}

function resolveDiaryAssetFileMeta(asset: DiaryPickerAssetLike): {
  baseName: string
  origExt: string
} {
  const rawLeaf = (asset.fileName?.trim() || asset.uri.split('/').pop() || 'image.jpg')
    .split('#')[0]!
    .split('?')[0]!
  let decodedLeaf = rawLeaf
  try {
    decodedLeaf = decodeURIComponent(rawLeaf)
  } catch {
    // 保留原始名称
  }

  const dotIdx = decodedLeaf.lastIndexOf('.')
  const candidateExt = dotIdx > 0 ? decodedLeaf.slice(dotIdx).toLowerCase() : ''
  const hasSupportedExt = SUPPORTED_DIARY_IMAGE_EXTS.has(candidateExt)
  const origExt = hasSupportedExt ? candidateExt : extFromMime(asset.mimeType ?? undefined)
  const rawBaseName = hasSupportedExt ? decodedLeaf.slice(0, dotIdx) : decodedLeaf
  const baseName = rawBaseName.replace(/[\s()[\]|\\<>#?%&:/"*]+/g, '_') || 'image'

  return { baseName, origExt }
}

/** 与桌面 attachment-uploader.utils 一致的 Markdown 插入格式（日记仅支持图片附件） */
export function getDiaryInsertMarkdown(fileName: string): string {
  if (/\.(png|jpe?g|gif|webp|bmp|avif|heic|heif|svg)$/i.test(fileName)) {
    return `![${fileName}](attachment/${fileName})`
  }
  return `![${fileName}](attachment/${fileName})`
}

export async function pickDiaryImagesFromLibrary(): Promise<ImagePicker.ImagePickerAsset[] | null> {
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync()
  if (!perm.granted) return null

  // quality: 1 让 Android expo-image-picker 走 RawImageExporter，保留原图/动图/透明通道，交由下方统一压缩策略按开关处理
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsMultipleSelection: true,
    quality: 1
  })

  if (result.canceled || !result.assets.length) return null
  return result.assets
}

export interface UploadDiaryAttachmentsOptions {
  settingsManager?: MobileSettingsManagerLike | null
  compressImagesOnInsert?: boolean
}

export type DiaryPickerAssetLike = Pick<
  ImagePicker.ImagePickerAsset,
  'uri' | 'fileName' | 'mimeType'
> & {
  width?: number
  height?: number
  fileSize?: number
}

/**
 * 上传日记图片到 Journals/{year}/{month}/attachment/（对齐桌面 diary:upload-attachments）。
 * 当设置中开启 compressImagesOnInsert（默认 true）时，按共享策略自动缩放压缩大图（常规长边 2560px、长图短边 1440px 保护、Q88、512KB 内小图直通）。
 */
export async function uploadDiaryAttachments(
  pathService: IStoragePathService,
  fileSystem: IFileSystem,
  date: Date,
  assets: DiaryPickerAssetLike[],
  options?: UploadDiaryAttachmentsOptions
): Promise<DiaryAttachmentUploadResult[]> {
  const attachDir = await pathService.getDiaryAttachmentDirectory(date)
  const journalsBase = await pathService.getJournalsBaseDirectory()
  const shouldCompress =
    options?.compressImagesOnInsert ??
    (await getMobileCompressImagesOnInsert(options?.settingsManager)) ??
    DEFAULT_COMPRESS_IMAGES_ON_INSERT

  const stageSourceToSandbox = async (sourceUri: string, ext: string): Promise<string | null> => {
    if (!cacheDirectory) return null
    const safeExt = SUPPORTED_DIARY_IMAGE_EXTS.has(ext.toLowerCase()) ? ext.toLowerCase() : '.jpg'
    const stageName = `diary_compress_stage_${Date.now()}_${++compressStageSeq}${safeExt}`
    const stageUri = `${cacheDirectory.replace(/\/$/, '')}/${stageName}`
    const stagePath = normalizeExternalStoragePath(stageUri)
    await importUriToPath(sourceUri, stagePath, fileSystem)
    return stageUri
  }

  return Promise.all(
    assets.map(async (asset, index) => {
      let cleanupTempUri: string | undefined
      try {
        const uri = asset.uri
        const { baseName, origExt } = resolveDiaryAssetFileMeta(asset)

        let importSourceUri = uri
        let finalExt = origExt
        let compressed = false

        if (shouldCompress) {
          const prepared = await prepareDiaryAttachmentImageForInsert({
            uri,
            ext: origExt,
            mimeType: asset.mimeType ?? undefined,
            width: asset.width,
            height: asset.height,
            fileSize: asset.fileSize,
            fileSystem,
            stageSourceToSandbox
          })
          importSourceUri = prepared.uri
          finalExt = prepared.ext
          compressed = Boolean(prepared.compressed)
          cleanupTempUri = prepared.cleanupTempUri
        }

        const uniqueSuffix = assets.length > 1 ? `${Date.now()}_${index}` : `${Date.now()}`
        const newFileName = `${baseName}_${uniqueSuffix}${finalExt}`
        const dest = `${attachDir}/${newFileName}`

        await importUriToPath(importSourceUri, dest, fileSystem)

        const normalizedDest = normalizeExternalStoragePath(dest)
        const normalizedAttachDir = normalizeExternalStoragePath(attachDir).replace(/\/$/, '')
        if (!normalizedDest.startsWith(`${normalizedAttachDir}/`)) {
          throw new Error(`附件未写入 attachment 目录: ${normalizedDest}`)
        }
        if (!(await fileSystem.exists(normalizedDest))) {
          throw new Error(`附件写入后不存在: ${normalizedDest}`)
        }

        return {
          success: true,
          fileName: newFileName,
          filePath: dest,
          relativePath: toJournalsRelative(journalsBase, dest),
          compressed
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        logger.warn('[DiaryAttachment] upload failed', e instanceof Error ? e : undefined)
        return { success: false, error: msg }
      } finally {
        if (cleanupTempUri) {
          await deleteAsync(cleanupTempUri, { idempotent: true }).catch(() => {})
        }
      }
    })
  )
}

export interface PastedDiaryImageInput {
  dataBase64: string
  mimeType: string
  fileName?: string
}

function mimeAndExtFromDetectedFormat(
  format: DetectedImageFormat
): { mime: string; ext: string } | null {
  switch (format) {
    case 'png':
      return { mime: 'image/png', ext: '.png' }
    case 'jpeg':
      return { mime: 'image/jpeg', ext: '.jpg' }
    case 'gif':
      return { mime: 'image/gif', ext: '.gif' }
    case 'webp':
      return { mime: 'image/webp', ext: '.webp' }
    case 'bmp':
      return { mime: 'image/bmp', ext: '.bmp' }
    case 'svg':
      return { mime: 'image/svg+xml', ext: '.svg' }
    default:
      return null
  }
}

function mimeFromSupportedExt(ext: string): string {
  switch (ext) {
    case '.png':
      return 'image/png'
    case '.gif':
      return 'image/gif'
    case '.webp':
      return 'image/webp'
    case '.bmp':
      return 'image/bmp'
    case '.avif':
      return 'image/avif'
    case '.heic':
      return 'image/heic'
    case '.heif':
      return 'image/heif'
    case '.svg':
      return 'image/svg+xml'
    default:
      return 'image/jpeg'
  }
}

function resolvePastedImageType(
  cleanBase64: string,
  rawMime: string,
  fileName?: string
): { mime: string; ext: string } {
  const headerInfo = inspectDiaryImageHeader(decodeBase64HeaderBytes(cleanBase64, 64))
  const fromHeader = mimeAndExtFromDetectedFormat(headerInfo?.format ?? null)
  if (fromHeader) return fromHeader

  if (rawMime.startsWith('image/')) {
    return { mime: rawMime, ext: extFromMime(rawMime) }
  }

  const trimmedName = (fileName || '').trim().split('#')[0]!.split('?')[0]!
  const dotIdx = trimmedName.lastIndexOf('.')
  const nameExt = dotIdx > 0 ? trimmedName.slice(dotIdx).toLowerCase() : ''
  if (SUPPORTED_DIARY_IMAGE_EXTS.has(nameExt)) {
    return { mime: mimeFromSupportedExt(nameExt), ext: nameExt }
  }

  return { mime: 'image/png', ext: '.png' }
}

/**
 * 将剪贴板粘贴的 base64 图片写入临时沙盒后走统一的日记图片上传流程（压缩 + attachment 目录落盘）。
 */
export async function uploadPastedDiaryImages(
  pathService: IStoragePathService,
  fileSystem: IFileSystem,
  date: Date,
  images: PastedDiaryImageInput[],
  options?: UploadDiaryAttachmentsOptions
): Promise<DiaryAttachmentUploadResult[]> {
  const tempUris: string[] = []
  try {
    const assets: DiaryPickerAssetLike[] = []
    for (let idx = 0; idx < images.length; idx += 1) {
      const item = images[idx]
      if (!item?.dataBase64) continue
      const cleanBase64 = item.dataBase64.replace(/^data:[^;]+;base64,/i, '').trim()
      if (!cleanBase64) continue
      const rawMime = (item.mimeType || '').trim().toLowerCase()
      if (rawMime && !rawMime.startsWith('image/')) continue
      const { mime: effectiveMime, ext } = resolvePastedImageType(
        cleanBase64,
        rawMime,
        item.fileName
      )
      const tempName = `paste_${Date.now()}_${idx}${ext}`
      const tempUri = `${cacheDirectory.replace(/\/$/, '')}/${tempName}`
      await writeAsStringAsync(tempUri, cleanBase64, { encoding: EncodingType.Base64 })
      tempUris.push(tempUri)
      const safeOriginal = item.fileName?.trim()
      const origDotIdx = safeOriginal ? safeOriginal.lastIndexOf('.') : -1
      const origExt =
        safeOriginal && origDotIdx > 0 ? safeOriginal.slice(origDotIdx).toLowerCase() : ''
      const fileName =
        safeOriginal && SUPPORTED_DIARY_IMAGE_EXTS.has(origExt)
          ? `${safeOriginal.slice(0, origDotIdx)}${ext}`
          : safeOriginal
            ? `${safeOriginal}${ext}`
            : `pasted${ext}`
      const fileSize = estimateBase64ByteLength(cleanBase64)
      assets.push({
        uri: tempUri,
        fileName,
        mimeType: effectiveMime,
        ...(fileSize > 0 ? { fileSize } : {})
      })
    }
    if (assets.length === 0) return []
    return await uploadDiaryAttachments(pathService, fileSystem, date, assets, options)
  } finally {
    await Promise.all(tempUris.map((uri) => deleteAsync(uri, { idempotent: true }).catch(() => {})))
  }
}
