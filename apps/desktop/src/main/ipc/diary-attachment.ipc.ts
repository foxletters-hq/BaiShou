import { ipcMain, shell } from 'electron'
import * as fs from 'fs/promises'
import * as path from 'path'
import { logger, parseDateStr } from '@baishou/shared'
import {
  compressDiaryImageBuffer,
  isCompressibleDiaryImageExt,
  readCompressImagesOnInsertSetting
} from './attachment.ipc'
import { pathService } from './vault.ipc'

/** 按本地日历日解析 YYYY-MM-DD（或 ISO 日期前缀），避免 new Date('YYYY-MM-DD') 在西半球时区跨月偏移 */
export function parseDiaryAttachmentDate(dateStr: string): Date {
  const datePart = String(dateStr || '').split('T')[0]!
  return parseDateStr(datePart)
}

/** 清理 Markdown 与 local:// URL 中的不安全字符（空格、括号、#?%& 等） */
export function sanitizeDiaryAttachmentBaseName(rawBaseName: string): string {
  return rawBaseName.replace(/[\s()[\]|\\<>#?%&:/"*]+/g, '_') || 'image'
}

/**
 * 日记附件管理 IPC
 *
 * 功能：
 * 1. 上传附件到日记月份目录
 * 2. 打开附件所在文件夹
 * 3. 复制附件到剪贴板
 * 4. 获取附件列表
 */
export function registerDiaryAttachmentIPC() {
  /**
   * 上传附件到日记月份目录
   * @param date 日期字符串 YYYY-MM-DD
   * @param attachments 附件数组，包含文件路径或base64数据
   */
  ipcMain.handle(
    'diary:upload-attachments',
    async (
      _event,
      args: {
        date: string
        attachments: Array<{
          filePath?: string
          fileName?: string
          data?: string // base64
          mimeType?: string
        }>
      }
    ) => {
      try {
        const date = parseDiaryAttachmentDate(args.date)
        const attachDir = await pathService.getDiaryAttachmentDirectory(date)
        const journalsBase = await pathService.getJournalsBaseDirectory()
        const compressEnabled = await readCompressImagesOnInsertSetting()

        const results = await Promise.all(
          args.attachments.map(async (att, index) => {
            try {
              const supportedExt = resolveSupportedDiaryImageExt(att)
              if (!supportedExt) {
                return {
                  success: false,
                  code: 'UNSUPPORTED_NON_IMAGE',
                  error: 'Unsupported non-image file'
                }
              }

              const fileName = att.fileName || 'unknown'
              const uniqueSuffix =
                args.attachments.length > 1 ? `${Date.now()}_${index}` : `${Date.now()}`
              let filePath: string

              if (att.filePath) {
                // 从文件路径复制（大图按开关自动等比缩放压缩；GIF/SVG直接保留原字节）
                const origExt = supportedExt
                const rawBaseName = path.parse(fileName).name || 'image'
                const baseName = sanitizeDiaryAttachmentBaseName(rawBaseName)

                if (compressEnabled && isCompressibleDiaryImageExt(origExt, att.mimeType)) {
                  const sourceBuffer = await fs.readFile(att.filePath)
                  const processed = compressDiaryImageBuffer({
                    buffer: sourceBuffer,
                    ext: origExt,
                    mimeType: att.mimeType,
                    compressEnabled
                  })
                  const newFileName = `${baseName}_${uniqueSuffix}${processed.ext}`
                  filePath = path.join(attachDir, newFileName)
                  await fs.writeFile(filePath, processed.buffer)
                } else {
                  const newFileName = `${baseName}_${uniqueSuffix}${origExt}`
                  filePath = path.join(attachDir, newFileName)
                  await fs.copyFile(att.filePath, filePath)
                }
              } else if (att.data) {
                // 从base64数据写入（剪贴板粘贴图片等）
                const origExt = supportedExt
                const rawBuffer = Buffer.from(att.data.replace(/^data:[^;]+;base64,/, ''), 'base64')
                const processed = compressDiaryImageBuffer({
                  buffer: rawBuffer,
                  ext: origExt,
                  mimeType: att.mimeType,
                  compressEnabled
                })
                const newFileName = `pasted_${uniqueSuffix}${processed.ext}`
                filePath = path.join(attachDir, newFileName)
                await fs.writeFile(filePath, processed.buffer)
              } else {
                return { success: false, error: 'No file path or data provided' }
              }

              // 返回相对路径，用于存储到日记的mediaPaths
              const relativePath = path.relative(journalsBase, filePath)

              return {
                success: true,
                filePath: filePath,
                relativePath: relativePath.replace(/\\/g, '/'),
                fileName: path.basename(filePath)
              }
            } catch (err: any) {
              logger.error('Failed to upload attachment:', err)
              return { success: false, error: err.message }
            }
          })
        )

        return results
      } catch (err: any) {
        logger.error('Failed to upload attachments:', err)
        return [{ success: false, error: err.message }]
      }
    }
  )

  /**
   * 打开附件所在文件夹
   */
  ipcMain.handle('diary:open-attachment-folder', async (_event, filePath: string) => {
    try {
      const folderPath = path.dirname(filePath)
      await shell.openPath(folderPath)
      return { success: true }
    } catch (err: any) {
      logger.error('Failed to open folder:', err)
      return { success: false, error: err.message }
    }
  })

  /**
   * 复制附件到剪贴板
   */
  ipcMain.handle('diary:copy-attachment', async (_event, filePath: string) => {
    try {
      const { clipboard, nativeImage } = await import('electron')

      if (typeof filePath !== 'string' || !filePath) {
        return { success: false, error: 'Invalid path' }
      }

      // data URL：必须写位图，绝不能 writeText（否则粘贴出整段 base64）
      if (filePath.startsWith('data:')) {
        if (!filePath.startsWith('data:image/')) {
          return { success: false, error: 'Unsupported data URL' }
        }
        const image = nativeImage.createFromDataURL(filePath)
        if (image.isEmpty()) {
          return { success: false, error: 'Invalid image data' }
        }
        clipboard.writeImage(image)
        return { success: true }
      }

      const ext = path.extname(filePath).toLowerCase()

      if (['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp'].includes(ext)) {
        const image = nativeImage.createFromPath(filePath)
        if (image.isEmpty()) {
          return { success: false, error: 'Invalid image file' }
        }
        clipboard.writeImage(image)
        return { success: true }
      }

      // 非图片：仅复制短路径文本；拒绝疑似 base64 / 超长串
      if (filePath.length > 2048 || filePath.includes('base64,')) {
        return { success: false, error: 'Cannot copy as image' }
      }
      clipboard.writeText(filePath)
      return { success: true }
    } catch (err: any) {
      logger.error('Failed to copy attachment:', err)
      return { success: false, error: err.message }
    }
  })

  /**
   * 获取附件目录路径（用于预览时解析 attachment/ 引用）
   */
  ipcMain.handle('diary:get-attachment-dir', async (_event, dateStr: string) => {
    try {
      const date = parseDiaryAttachmentDate(dateStr)
      const attachDir = await pathService.getDiaryAttachmentDirectory(date)
      return { success: true, path: attachDir }
    } catch (err: any) {
      logger.error('Failed to get attachment dir:', err)
      return { success: false, error: err.message }
    }
  })

  /**
   * 获取日记附件列表
   */
  ipcMain.handle('diary:list-attachments', async (_event, dateStr: string) => {
    try {
      const date = parseDiaryAttachmentDate(dateStr)
      const attachDir = await pathService.getDiaryAttachmentDirectory(date)

      try {
        await fs.access(attachDir)
      } catch {
        return []
      }

      const files = await fs.readdir(attachDir)
      const attachments = await Promise.all(
        files.map(async (fileName) => {
          const filePath = path.join(attachDir, fileName)
          const stats = await fs.stat(filePath)
          const ext = path.extname(fileName).toLowerCase()

          return {
            fileName,
            filePath,
            size: stats.size,
            isImage: [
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
            ].includes(ext),
            isVideo: ['.mp4', '.webm', '.ogg', '.mov'].includes(ext),
            isAudio: ['.mp3', '.wav', '.ogg', '.aac'].includes(ext),
            createdAt: stats.birthtime
          }
        })
      )

      return attachments
    } catch (err: any) {
      logger.error('Failed to list attachments:', err)
      return []
    }
  })

  /**
   * 删除附件
   */
  ipcMain.handle('diary:delete-attachment', async (_event, filePath: string) => {
    try {
      await fs.unlink(filePath)
      return { success: true }
    } catch (err: any) {
      logger.error('Failed to delete attachment:', err)
      return { success: false, error: err.message }
    }
  })
}

export const SUPPORTED_DIARY_IMAGE_MIME_TO_EXT: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/bmp': '.bmp',
  'image/x-ms-bmp': '.bmp',
  'image/avif': '.avif',
  'image/svg+xml': '.svg'
}

export const SUPPORTED_DIARY_IMAGE_EXTS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.bmp',
  '.avif',
  '.svg'
])

/**
 * 根据 MIME 类型获取日记支持的图片文件扩展名；非图片或未知 MIME 返回 null（禁止回退到 .png）。
 */
export function getExtensionFromMimeType(mimeType?: string): string | null {
  if (!mimeType) return null
  const normalized = mimeType.trim().toLowerCase().split(';')[0] ?? ''
  if (!normalized) return null
  return SUPPORTED_DIARY_IMAGE_MIME_TO_EXT[normalized] ?? null
}

/**
 * 校验并解析日记上传附件的目标图片扩展名；视频、PDF 等非图片一律返回 null。
 */
export function resolveSupportedDiaryImageExt(att: {
  filePath?: string
  fileName?: string
  data?: string
  mimeType?: string
}): string | null {
  const normalizedMime = (att.mimeType ?? '').trim().toLowerCase().split(';')[0] ?? ''
  if (normalizedMime && normalizedMime !== 'application/octet-stream') {
    return getExtensionFromMimeType(normalizedMime)
  }

  if (typeof att.data === 'string' && att.data.startsWith('data:')) {
    const headerMime = att.data.slice(5).split(/[;,]/)[0]?.trim().toLowerCase() ?? ''
    return getExtensionFromMimeType(headerMime)
  }

  const candidateExt = (
    path.extname(att.filePath ?? '') || path.extname(att.fileName ?? '')
  ).toLowerCase()
  if (candidateExt && SUPPORTED_DIARY_IMAGE_EXTS.has(candidateExt)) {
    return candidateExt === '.jpeg' ? '.jpg' : candidateExt
  }

  return null
}
