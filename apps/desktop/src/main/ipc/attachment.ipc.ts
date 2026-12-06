import { ipcMain, shell, nativeImage } from 'electron'
import { DesktopAttachmentManagerService } from '../services/desktop-attachment-manager.service'
import { SessionRepository, connectionManager } from '@baishou/database-desktop'
import path from 'node:path'
import { existsSync } from 'node:fs'
import * as fsPromises from 'node:fs/promises'
import {
  DEFAULT_COMPRESS_IMAGES_ON_INSERT,
  DEFAULT_TOOL_MANAGEMENT_CONFIG,
  DIARY_IMAGE_COMPRESS_JPEG_QUALITY,
  DIARY_IMAGE_COMPRESS_LOSSY_REENCODE_MAX_RATIO,
  DIARY_IMAGE_COMPRESS_MAX_LONG_EDGE,
  DIARY_IMAGE_COMPRESS_SMALL_PASSTHROUGH_BYTES,
  inspectImageHeader,
  mergeEmojiAttachmentCatalog,
  normalizeToolManagementConfig,
  removeEmojisByRelativePaths,
  resolveDiaryImageCompressTargetSize,
  type ImageHeaderInspection,
  type ToolManagementConfig
} from '@baishou/shared'
import { toLocalProtocolFileUrl } from '../local-protocol.util'
import { settingsManager } from './settings.ipc'
import {
  getAttachmentAllowedRoots,
  isPathUnderAllowedRoots,
  refreshDesktopAttachmentPathRemapper,
  resolveAttachmentInputPath
} from './attachment-path-cache'
import { pathService, resolveActiveVaultId } from './vault.ipc'

export const DIARY_IMAGE_MAX_LONG_EDGE = DIARY_IMAGE_COMPRESS_MAX_LONG_EDGE
export const DIARY_IMAGE_JPEG_QUALITY = DIARY_IMAGE_COMPRESS_JPEG_QUALITY
export const DIARY_IMAGE_SMALL_PASSTHROUGH_BYTES = DIARY_IMAGE_COMPRESS_SMALL_PASSTHROUGH_BYTES

const COMPRESSIBLE_DIARY_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.bmp', '.webp'])
const STREAMABLE_FULL_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'])

export interface DecodedDiaryImageLike {
  isEmpty(): boolean
  getSize(): { width: number; height: number }
  resize(options: {
    width: number
    height: number
    quality?: 'good' | 'better' | 'best'
  }): DecodedDiaryImageLike
  toBitmap(): Buffer
  toJPEG(quality: number): Buffer
  toPNG(): Buffer
}

export interface CompressDiaryImageInput {
  buffer: Buffer
  ext: string
  mimeType?: string
  compressEnabled?: boolean
  decodeImage?: (buffer: Buffer) => DecodedDiaryImageLike
}

export interface CompressDiaryImageResult {
  buffer: Buffer
  ext: string
  compressed: boolean
}

export function isCompressibleDiaryImageExt(ext: string, mimeType?: string): boolean {
  const lowerMime = (mimeType || '').trim().toLowerCase()
  if (lowerMime === 'image/gif' || lowerMime === 'image/svg+xml') {
    return false
  }
  const normalizedExt = ext.startsWith('.') ? ext.toLowerCase() : `.${ext.toLowerCase()}`
  if (normalizedExt === '.gif' || normalizedExt === '.svg') {
    return false
  }
  return COMPRESSIBLE_DIARY_IMAGE_EXTS.has(normalizedExt)
}

export function hasBitmapAlphaTransparency(bitmap: Buffer): boolean {
  for (let i = 3; i < bitmap.length; i += 4) {
    if (bitmap[i]! < 255) {
      return true
    }
  }
  return false
}

export const DESKTOP_THUMBNAIL_DEFAULT_MAX_SIZE = 480
export const DESKTOP_THUMBNAIL_JPEG_QUALITY = 88
const DESKTOP_THUMBNAIL_PASSTHROUGH_MAX_BYTES = 180 * 1024

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

export function encodeDesktopThumbnailDataUrl(
  resized: { toPNG(): Buffer; toJPEG(quality: number): Buffer; toBitmap?: () => Buffer },
  resolvedPath: string,
  headerHint?: Pick<ImageHeaderInspection, 'hasAlpha'> | null
): string {
  const ext = path.extname(resolvedPath).toLowerCase()
  if (ext === '.jpg' || ext === '.jpeg' || ext === '.bmp') {
    return `data:image/jpeg;base64,${resized.toJPEG(DESKTOP_THUMBNAIL_JPEG_QUALITY).toString('base64')}`
  }

  let hasAlpha = ext === '.gif'
  if (!hasAlpha && headerHint?.hasAlpha !== false) {
    if (typeof resized.toBitmap === 'function') {
      hasAlpha = hasBitmapAlphaTransparency(resized.toBitmap())
    } else if (ext === '.png' || ext === '.webp') {
      hasAlpha = true
    }
  }

  if (hasAlpha) {
    return `data:image/png;base64,${resized.toPNG().toString('base64')}`
  }
  return `data:image/jpeg;base64,${resized.toJPEG(DESKTOP_THUMBNAIL_JPEG_QUALITY).toString('base64')}`
}

export function compressDiaryImageBuffer(input: CompressDiaryImageInput): CompressDiaryImageResult {
  const rawExt = (input.ext || '.png').trim()
  const normalizedExt = rawExt.startsWith('.') ? rawExt.toLowerCase() : `.${rawExt.toLowerCase()}`
  const compressEnabled = input.compressEnabled ?? DEFAULT_COMPRESS_IMAGES_ON_INSERT

  if (
    !compressEnabled ||
    input.buffer.byteLength === 0 ||
    !isCompressibleDiaryImageExt(normalizedExt, input.mimeType)
  ) {
    return { buffer: input.buffer, ext: normalizedExt, compressed: false }
  }

  const header = !input.decodeImage ? inspectImageHeader(input.buffer) : null
  if (header?.isAnimated || header?.format === 'svg') {
    return { buffer: input.buffer, ext: normalizedExt, compressed: false }
  }
  if (
    header?.width &&
    header?.height &&
    input.buffer.byteLength <= DIARY_IMAGE_SMALL_PASSTHROUGH_BYTES
  ) {
    const preTarget = resolveDiaryImageCompressTargetSize(header.width, header.height)
    if (!preTarget.needsResize) {
      return { buffer: input.buffer, ext: normalizedExt, compressed: false }
    }
  }

  try {
    const decode =
      input.decodeImage ??
      ((buf: Buffer) => nativeImage.createFromBuffer(buf) as DecodedDiaryImageLike)
    const image = decode(input.buffer)
    if (image.isEmpty()) {
      return { buffer: input.buffer, ext: normalizedExt, compressed: false }
    }

    const { width, height } = image.getSize()
    const target = resolveDiaryImageCompressTargetSize(width, height)
    if (target.width <= 0 || target.height <= 0) {
      return { buffer: input.buffer, ext: normalizedExt, compressed: false }
    }

    const needsResize = target.needsResize

    if (!needsResize && input.buffer.byteLength <= DIARY_IMAGE_SMALL_PASSTHROUGH_BYTES) {
      return { buffer: input.buffer, ext: normalizedExt, compressed: false }
    }

    let workingImage: DecodedDiaryImageLike = image
    if (needsResize) {
      workingImage = image.resize({
        width: target.width,
        height: target.height,
        quality: 'best'
      })
    }

    const mayHaveAlpha =
      (normalizedExt === '.png' || normalizedExt === '.webp') && header?.hasAlpha !== false
    const hasAlpha = mayHaveAlpha && hasBitmapAlphaTransparency(workingImage.toBitmap())

    const encodedBuffer = hasAlpha
      ? workingImage.toPNG()
      : workingImage.toJPEG(DIARY_IMAGE_JPEG_QUALITY)
    const targetExt = hasAlpha ? '.png' : normalizedExt === '.jpeg' ? '.jpeg' : '.jpg'

    if (encodedBuffer.byteLength === 0 || encodedBuffer.byteLength >= input.buffer.byteLength) {
      return { buffer: input.buffer, ext: normalizedExt, compressed: false }
    }

    const isAlreadyLossyPhoto =
      normalizedExt === '.jpg' || normalizedExt === '.jpeg' || normalizedExt === '.webp'
    if (
      !needsResize &&
      isAlreadyLossyPhoto &&
      encodedBuffer.byteLength >
        input.buffer.byteLength * DIARY_IMAGE_COMPRESS_LOSSY_REENCODE_MAX_RATIO
    ) {
      return { buffer: input.buffer, ext: normalizedExt, compressed: false }
    }

    return {
      buffer: encodedBuffer,
      ext: targetExt,
      compressed: true
    }
  } catch {
    return { buffer: input.buffer, ext: normalizedExt, compressed: false }
  }
}

export async function readCompressImagesOnInsertSetting(): Promise<boolean> {
  try {
    const features = await settingsManager.get<Record<string, unknown>>('feature_settings')
    if (typeof features?.compressImagesOnInsert === 'boolean') {
      return features.compressImagesOnInsert
    }
  } catch {
    // fallback to default true
  }
  return DEFAULT_COMPRESS_IMAGES_ON_INSERT
}

export function registerAttachmentIPC() {
  const attachmentManager = new DesktopAttachmentManagerService(pathService)
  void refreshDesktopAttachmentPathRemapper(pathService)
  const thumbnailCache = new Map<string, string>()
  const inFlightThumbnails = new Map<string, Promise<string | null>>()
  const THUMBNAIL_CACHE_MAX = 300

  ipcMain.handle('attachment:listAll', async () => {
    const db = connectionManager.getDb()
    const sessionRepo = new SessionRepository(db)
    // 仅活跃仓会话，供标题映射（V1.7 对齐隔离）
    const activeVaultId = resolveActiveVaultId()
    const sessions = await sessionRepo.findAllSessions(5000, 0, undefined, undefined, activeVaultId)
    const sessionById = new Map(sessions.map((s) => [s.id, s]))
    const activeSessionIds = new Set<string>(sessionById.keys())

    const groups = await attachmentManager.listSessionGroups(activeSessionIds)

    // 将数据库中的会话标题匹配并写入对应的附件分组
    for (const group of groups) {
      const matched = sessionById.get(group.sessionId)
      if (matched) {
        group.sessionTitle = matched.title || undefined
      }
    }

    return groups
  })

  ipcMain.handle('attachment:deleteBatch', async (_, ids: string[]) => {
    await attachmentManager.deleteBatch(ids)
    return true
  })

  ipcMain.handle('attachment:openInFolder', async (_, absolutePath: string) => {
    try {
      const roots = await getAttachmentAllowedRoots(pathService)
      const resolvedPath = path.resolve(absolutePath)

      // 严格的安全限制：防止目录穿越攻击
      if (!isPathUnderAllowedRoots(resolvedPath, roots)) {
        throw new Error('Access denied: target path is outside allowed directories.')
      }

      shell.showItemInFolder(resolvedPath)
      return true
    } catch (e) {
      console.error('[AttachmentIPC] Error in openInFolder:', e)
      throw e
    }
  })

  ipcMain.handle('attachment:openFile', async (_, absolutePath: string) => {
    try {
      const roots = await getAttachmentAllowedRoots(pathService)
      const resolvedPath = path.resolve(absolutePath)

      if (!isPathUnderAllowedRoots(resolvedPath, roots)) {
        throw new Error('Access denied: target path is outside allowed directories.')
      }

      if (!existsSync(resolvedPath)) {
        throw new Error('File not found.')
      }

      const errorMessage = await shell.openPath(resolvedPath)
      if (errorMessage) {
        throw new Error(errorMessage)
      }
      return true
    } catch (e) {
      console.error('[AttachmentIPC] Error in openFile:', e)
      throw e
    }
  })

  ipcMain.handle('attachment:deleteFile', async (_, sessionId: string, fileName: string) => {
    await attachmentManager.deleteFile(sessionId, fileName)
    return true
  })

  ipcMain.handle('attachment:listDiaryAttachments', async () => {
    try {
      return await attachmentManager.listDiaryAttachments()
    } catch (e) {
      console.error('[AttachmentIPC] Error in listDiaryAttachments:', e)
      throw e
    }
  })

  ipcMain.handle('attachment:deleteDiaryAttachment', async (_, filePath: string) => {
    try {
      const journalsBase = await pathService.getJournalsBaseDirectory()
      const resolvedPath = path.resolve(filePath)

      // 严格的安全限制：防止目录穿越攻击
      if (!resolvedPath.startsWith(journalsBase)) {
        throw new Error('Access denied: target path is outside the journals root directory.')
      }

      await attachmentManager.deleteDiaryAttachment(resolvedPath)
      return true
    } catch (e) {
      console.error('[AttachmentIPC] Error in deleteDiaryAttachment:', e)
      throw e
    }
  })

  ipcMain.handle('attachment:listEmojiAttachments', async () => {
    const files = await attachmentManager.listEmojiAttachmentFiles()
    const stored =
      (await settingsManager.get<ToolManagementConfig>('tool_management_config')) ??
      DEFAULT_TOOL_MANAGEMENT_CONFIG
    const tool = normalizeToolManagementConfig(stored)
    return mergeEmojiAttachmentCatalog(files, tool.emojiConfig)
  })

  ipcMain.handle('attachment:deleteEmojiAttachments', async (_, relativePaths: string[]) => {
    const paths = Array.isArray(relativePaths)
      ? relativePaths.filter((item) => typeof item === 'string' && item.length > 0)
      : []
    for (const relativePath of paths) {
      await attachmentManager.deleteEmoji(relativePath)
    }
    const stored =
      (await settingsManager.get<ToolManagementConfig>('tool_management_config')) ??
      DEFAULT_TOOL_MANAGEMENT_CONFIG
    const tool = normalizeToolManagementConfig(stored)
    const emojiConfig = removeEmojisByRelativePaths(tool.emojiConfig, paths)
    await settingsManager.set('tool_management_config', { ...tool, emojiConfig })
    return emojiConfig
  })

  ipcMain.handle(
    'attachment:getThumbnail',
    async (_, filePath: string, maxSize: number = DESKTOP_THUMBNAIL_DEFAULT_MAX_SIZE) => {
      try {
        const safeMaxSize = Math.min(
          1280,
          Math.max(64, Math.round(Number(maxSize) || DESKTOP_THUMBNAIL_DEFAULT_MAX_SIZE))
        )
        const resolvedPath = await resolveAttachmentInputPath(filePath, pathService)
        const roots = await getAttachmentAllowedRoots(pathService)
        if (!isPathUnderAllowedRoots(resolvedPath, roots)) {
          throw new Error('Access denied: target path is outside allowed directories.')
        }

        let st: { mtimeMs: number; size: number }
        try {
          st = await fsPromises.stat(resolvedPath)
        } catch {
          return null
        }

        const cacheKey = `${resolvedPath}|${st.mtimeMs}|${st.size}|${safeMaxSize}`
        const hit = thumbnailCache.get(cacheKey)
        if (hit) {
          thumbnailCache.delete(cacheKey)
          thumbnailCache.set(cacheKey, hit)
          return hit
        }

        const existingTask = inFlightThumbnails.get(cacheKey)
        if (existingTask) {
          return existingTask
        }

        const task = (async (): Promise<string | null> => {
          const fileBuffer = await fsPromises.readFile(resolvedPath)
          const header = inspectImageHeader(fileBuffer)
          if (
            fileBuffer.byteLength <= DESKTOP_THUMBNAIL_PASSTHROUGH_MAX_BYTES &&
            header?.width &&
            header?.height &&
            header.width <= safeMaxSize &&
            header.height <= safeMaxSize &&
            (header.format === 'jpeg' ||
              header.format === 'png' ||
              header.format === 'webp' ||
              header.format === 'gif')
          ) {
            return `data:image/${header.format};base64,${fileBuffer.toString('base64')}`
          }

          await yieldToEventLoop()
          const image = nativeImage.createFromBuffer(fileBuffer)
          if (image.isEmpty()) {
            return null
          }
          const size = image.getSize()

          let width = size.width
          let height = size.height
          if (width > safeMaxSize || height > safeMaxSize) {
            const ratio = Math.min(safeMaxSize / width, safeMaxSize / height)
            width = Math.max(1, Math.round(width * ratio))
            height = Math.max(1, Math.round(height * ratio))
          }

          const resized =
            width !== size.width || height !== size.height
              ? image.resize({ width, height, quality: 'good' })
              : image
          const dataUrl = encodeDesktopThumbnailDataUrl(resized, resolvedPath, header)
          await yieldToEventLoop()
          return dataUrl
        })()

        inFlightThumbnails.set(cacheKey, task)
        try {
          const dataUrl = await task
          if (dataUrl) {
            if (thumbnailCache.size >= THUMBNAIL_CACHE_MAX) {
              const oldest = thumbnailCache.keys().next().value
              if (oldest) thumbnailCache.delete(oldest)
            }
            thumbnailCache.set(cacheKey, dataUrl)
          }
          return dataUrl
        } finally {
          if (inFlightThumbnails.get(cacheKey) === task) {
            inFlightThumbnails.delete(cacheKey)
          }
        }
      } catch (e) {
        console.error('[AttachmentIPC] Error in getThumbnail:', e)
        return null
      }
    }
  )

  ipcMain.handle('attachment:getFullImage', async (_, filePath: string) => {
    try {
      const resolvedPath = await resolveAttachmentInputPath(filePath, pathService)
      const roots = await getAttachmentAllowedRoots(pathService)
      if (!isPathUnderAllowedRoots(resolvedPath, roots)) {
        throw new Error('Access denied: target path is outside allowed directories.')
      }

      if (!existsSync(resolvedPath)) {
        return null
      }

      const ext = path.extname(resolvedPath).toLowerCase()
      if (STREAMABLE_FULL_IMAGE_EXTS.has(ext)) {
        return toLocalProtocolFileUrl(resolvedPath)
      }

      const image = nativeImage.createFromPath(resolvedPath)
      if (image.isEmpty()) {
        return null
      }

      const size = image.getSize()
      const maxDimension = DIARY_IMAGE_MAX_LONG_EDGE
      let finalImage = image
      if (size.width > maxDimension || size.height > maxDimension) {
        const ratio = Math.min(maxDimension / size.width, maxDimension / size.height)
        finalImage = image.resize({
          width: Math.max(1, Math.round(size.width * ratio)),
          height: Math.max(1, Math.round(size.height * ratio)),
          quality: 'best'
        })
      }

      return `data:image/jpeg;base64,${finalImage.toJPEG(90).toString('base64')}`
    } catch (e) {
      console.error('[AttachmentIPC] Error in getFullImage:', e)
      return null
    }
  })
}
