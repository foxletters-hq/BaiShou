import i18n from 'i18next'
import { Platform } from 'react-native'
import type {
  EmojiAttachmentFileItem,
  EmojiImportResult,
  IFileSystem,
  IStoragePathService
} from '@baishou/core-mobile'
import { basename, joinPath } from '@baishou/core-mobile'
import { importUriToPath, inferImageExtension } from './mobile-uri-import'
import { toFileUri } from './android-external-fs'
import { compressImageForEmojiImport } from '../utils/mobile-attachment-image-resolver'
import {
  detectImageFormatFromPath,
  formatToExtension,
  probeImageFormatFromUri
} from '../utils/mobile-image-format.util'

const SUPPORTED_STICKER_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp'])
const STICKER_REL_PREFIX = 'emojis/'
const DATA_IMAGE_HEADER = 'data:image/'
const BASE64_MARKER = ';base64,'

interface StickerStorageContext {
  pathService: IStoragePathService
  fileSystem: IFileSystem
}

export interface EmojiImporterLike {
  importEmoji: (
    absoluteSourcePath: string,
    originalFileName?: string,
    mimeType?: string
  ) => Promise<EmojiImportResult>
}

/**
 * 解析形如 `data:image/<subtype>;base64,<payload>` 的内联图片头信息并推断扩展名。
 */
function parseStickerDataUriExtension(dataUri: string): string | null {
  if (!dataUri.startsWith(DATA_IMAGE_HEADER)) return null
  const markerPos = dataUri.indexOf(BASE64_MARKER, DATA_IMAGE_HEADER.length)
  if (markerPos <= DATA_IMAGE_HEADER.length) return null
  const payload = dataUri.slice(markerPos + BASE64_MARKER.length)
  if (!payload) return null

  const rawSubtype = dataUri.slice(DATA_IMAGE_HEADER.length, markerPos).toLowerCase()
  if (rawSubtype === 'jpeg' || rawSubtype === 'jpg') return '.jpg'
  let cleanSubtype = ''
  for (let i = 0; i < rawSubtype.length; i += 1) {
    const code = rawSubtype.charCodeAt(i)
    const isDigit = code >= 48 && code <= 57
    const isLower = code >= 97 && code <= 122
    if (isDigit || isLower) {
      cleanSubtype += rawSubtype[i]
    }
  }
  return cleanSubtype ? `.${cleanSubtype}` : '.png'
}

/**
 * 判断字符串是否仅包含 ASCII 数字字符（例如系统相册选择器生成的数字编号）。
 */
function isPureNumericToken(text: string): boolean {
  if (text.length === 0) return false
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code < 48 || code > 57) return false
  }
  return true
}

/**
 * 清理文件名词干中的非法路径字符，并为无意义数字串回退至时间戳词干。
 */
function buildNormalizedStickerStem(rawUriOrName: string): {
  rawStem: string
  safeStem: string
} {
  const withoutQuery = rawUriOrName.split('?')[0] ?? rawUriOrName
  const leaf = basename(withoutQuery)
  const lastDot = leaf.lastIndexOf('.')
  const stripped = (lastDot > 0 ? leaf.slice(0, lastDot) : leaf).trim()

  const rawStem =
    !stripped || stripped === '.' || isPureNumericToken(stripped) ? `emoji_${Date.now()}` : stripped
  const safeStem = rawStem.replace(/[/\\?%*:|"<>]/g, '_')
  return { rawStem, safeStem }
}

/**
 * 将本地 URI、相册资产或 Base64 图片导入到知识库 `emojis/` 目录。
 */
export async function importMobileEmoji(
  deps: StickerStorageContext,
  absoluteSourcePath: string,
  options?: { originalFileName?: string; mimeType?: string }
): Promise<EmojiImportResult> {
  if (!absoluteSourcePath || absoluteSourcePath.trim().length === 0) {
    return {
      relativePath: '',
      originalName: '',
      error: i18n.t('agent.tools.emoji_source_empty', '贴纸源路径为空')
    }
  }

  if (absoluteSourcePath.startsWith(STICKER_REL_PREFIX)) {
    return {
      relativePath: absoluteSourcePath,
      originalName: '',
      error: null
    }
  }

  try {
    const stickerDir = await deps.pathService.getEmojisDirectory()

    const dataUriExt = parseStickerDataUriExtension(absoluteSourcePath)
    if (dataUriExt) {
      const stem = `emoji_${Date.now()}`
      const fileName = `${stem}${dataUriExt}`
      const destination = joinPath(stickerDir, fileName)
      await importUriToPath(absoluteSourcePath, destination, deps.fileSystem)
      return {
        relativePath: `${STICKER_REL_PREFIX}${fileName}`,
        originalName: stem,
        error: null
      }
    }

    // 先通过文件头魔数与 MIME 探测真实图像格式，确保透明通道格式不会被误判为有损格式
    const probedFormat = await probeImageFormatFromUri(absoluteSourcePath, {
      fileName: options?.originalFileName,
      mimeType: options?.mimeType
    })

    // 控制移动端贴纸最大边尺寸并保留 Alpha 通道，防止大图解码占用过多内存
    const preparedUri = await compressImageForEmojiImport(absoluteSourcePath, {
      fileName: options?.originalFileName,
      mimeType: options?.mimeType,
      detectedFormat: probedFormat
    })

    const readableUri =
      preparedUri.startsWith('file://') || preparedUri.startsWith('content://')
        ? preparedUri
        : toFileUri(preparedUri)

    const effectiveFormat =
      preparedUri !== absoluteSourcePath
        ? (detectImageFormatFromPath(preparedUri) ?? probedFormat)
        : probedFormat

    const extension = effectiveFormat
      ? formatToExtension(effectiveFormat)
      : inferImageExtension(options?.originalFileName || preparedUri || absoluteSourcePath)

    const { rawStem, safeStem } = buildNormalizedStickerStem(
      options?.originalFileName || absoluteSourcePath
    )

    let fileName = `${safeStem}.${extension}`
    let destinationPath = joinPath(stickerDir, fileName)
    if (await deps.fileSystem.exists(destinationPath)) {
      fileName = `${safeStem}_${Date.now().toString(36)}.${extension}`
      destinationPath = joinPath(stickerDir, fileName)
    }

    await importUriToPath(readableUri, destinationPath, deps.fileSystem)

    const displayOrigin = rawStem.startsWith('emoji_') ? rawStem.slice('emoji_'.length) : rawStem
    return {
      relativePath: `${STICKER_REL_PREFIX}${fileName}`,
      originalName: displayOrigin,
      error: null
    }
  } catch (err: unknown) {
    const detail = err instanceof Error ? err.message : String(err)
    return {
      relativePath: '',
      originalName: '',
      error: i18n.t('agent.tools.emoji_import_failed_detail', {
        message: detail,
        defaultValue: '表情贴图导入失败：{{message}}'
      })
    }
  }
}

/**
 * 将 `emojis/xxx` 相对路径解析为移动端可渲染的 `file://` URI。
 */
export async function resolveMobileEmojiPath(
  deps: StickerStorageContext,
  relativePath: string
): Promise<string> {
  if (!relativePath || !relativePath.startsWith(STICKER_REL_PREFIX)) {
    return relativePath
  }
  const stickerDir = await deps.pathService.getEmojisDirectory()
  const fullPath = joinPath(stickerDir, basename(relativePath))
  if (!(await deps.fileSystem.exists(fullPath))) {
    throw new Error('EMOJI_FILE_NOT_FOUND')
  }
  return toFileUri(fullPath)
}

/**
 * 枚举知识库 `emojis/` 目录下的全部贴图文件及其体积与修改时间。
 */
export async function listMobileEmojiAttachmentFiles(
  deps: StickerStorageContext
): Promise<EmojiAttachmentFileItem[]> {
  try {
    const stickerDir = await deps.pathService.getEmojisDirectory()
    if (!(await deps.fileSystem.exists(stickerDir))) return []

    const names = await deps.fileSystem.readdir(stickerDir)
    const items: EmojiAttachmentFileItem[] = []
    for (const fileName of names) {
      const dotIdx = fileName.lastIndexOf('.')
      if (dotIdx < 0) continue
      const lowerExt = fileName.slice(dotIdx).toLowerCase()
      if (!SUPPORTED_STICKER_EXTENSIONS.has(lowerExt)) continue

      const fullPath = joinPath(stickerDir, fileName)
      let sizeMB = 0
      let birthtime = ''
      try {
        const info = await deps.fileSystem.stat(fullPath)
        sizeMB = (info.size ?? 0) / (1024 * 1024)
        birthtime = info.mtimeMs ? new Date(info.mtimeMs).toISOString() : ''
      } catch {
        // 单个文件读取元信息失败时保留条目，体积与时间降级为空值
      }

      items.push({
        name: fileName,
        path: fullPath,
        relativePath: `${STICKER_REL_PREFIX}${fileName}`,
        sizeMB,
        birthtime
      })
    }
    return items
  } catch {
    return []
  }
}

/**
 * 返回知识库内所有已存贴纸的相对路径数组。
 */
export async function listMobileEmojis(deps: StickerStorageContext): Promise<string[]> {
  const items = await listMobileEmojiAttachmentFiles(deps)
  return items.map((entry) => entry.relativePath)
}

/**
 * 从知识库 `emojis/` 目录移除指定相对路径对应的贴纸文件。
 */
export async function deleteMobileEmoji(
  deps: StickerStorageContext,
  relativePath: string
): Promise<boolean> {
  if (!relativePath || !relativePath.startsWith(STICKER_REL_PREFIX)) {
    return false
  }
  try {
    const stickerDir = await deps.pathService.getEmojisDirectory()
    const fullPath = joinPath(stickerDir, basename(relativePath))
    if (!(await deps.fileSystem.exists(fullPath))) {
      return false
    }
    await deps.fileSystem.unlink(fullPath)
    return true
  } catch {
    return false
  }
}

/**
 * 拉起系统相册支持多选贴纸并逐项导入；保持 `quality: 1` 以避免 Android 重编码丢失透明通道。
 */
export async function pickAndImportMobileEmojis(
  manager: EmojiImporterLike
): Promise<EmojiImportResult[]> {
  const ImagePicker = await import('expo-image-picker')
  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync()
  if (!permission.granted) return []

  const selection = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsMultipleSelection: true,
    quality: 1
  })
  if (selection.canceled || !selection.assets || selection.assets.length === 0) {
    return []
  }

  const imported: EmojiImportResult[] = []
  for (const asset of selection.assets) {
    imported.push(
      await manager.importEmoji(asset.uri, asset.fileName ?? undefined, asset.mimeType ?? undefined)
    )
  }
  return imported
}

/**
 * 恢复 Android 因后台进程回收而挂起的系统相册选择结果并继续完成贴纸导入。
 */
export async function recoverPendingMobileEmojiPickerResult(
  manager: EmojiImporterLike
): Promise<EmojiImportResult[]> {
  if (Platform.OS !== 'android') return []
  try {
    const ImagePicker = await import('expo-image-picker')
    const pending = await ImagePicker.getPendingResultAsync()
    if (
      !pending ||
      !('assets' in pending) ||
      !pending.assets ||
      ('canceled' in pending && pending.canceled)
    ) {
      return []
    }

    const imported: EmojiImportResult[] = []
    for (const asset of pending.assets) {
      imported.push(
        await manager.importEmoji(
          asset.uri,
          asset.fileName ?? undefined,
          asset.mimeType ?? undefined
        )
      )
    }
    return imported
  } catch {
    return []
  }
}
