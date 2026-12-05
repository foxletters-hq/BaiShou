import i18n from 'i18next'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { stripStickerFileExtension } from '@baishou/shared'
import type { IStoragePathService } from '../vault/storage-path.types'
import type { EmojiAttachmentFileItem, EmojiImportResult } from './attachment-manager.types'
import { getDirectoryFiles } from './attachment-manager.utils'

export type { EmojiImportResult }

const STICKER_RELATIVE_PREFIX = 'emojis/'
const SUPPORTED_STICKER_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp'])

function extractStickerBasename(relativeOrUrl: string): string {
  const parts = relativeOrUrl.replace(/\\/g, '/').split('/')
  return parts[parts.length - 1] || relativeOrUrl
}

function decodeLocalProtocolSource(rawUri: string): {
  alreadyImportedKey: string | null
  localFilePath: string
} {
  const normalizedSlashes = rawUri.replace(/\\/g, '/')
  const markerIndex = normalizedSlashes.toLowerCase().lastIndexOf(`/${STICKER_RELATIVE_PREFIX}`)
  if (markerIndex >= 0) {
    const tail = normalizedSlashes.slice(markerIndex + 1)
    const fileName = extractStickerBasename(tail)
    if (fileName) {
      return { alreadyImportedKey: `${STICKER_RELATIVE_PREFIX}${fileName}`, localFilePath: '' }
    }
  }

  try {
    return {
      alreadyImportedKey: null,
      localFilePath: fileURLToPath(rawUri.replace(/^local:/i, 'file:'))
    }
  } catch {
    return {
      alreadyImportedKey: null,
      localFilePath: decodeURIComponent(rawUri.replace(/^local:\/\//i, ''))
    }
  }
}

function parseBase64StickerDataUri(
  dataUri: string
): { extension: string; payload: Buffer } | undefined {
  const headerEnd = dataUri.indexOf(';base64,')
  if (!dataUri.startsWith('data:image/') || headerEnd < 0) return undefined

  const subtype = dataUri
    .slice('data:image/'.length, headerEnd)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
  if (!subtype) return undefined

  const extension = subtype === 'jpeg' ? '.jpg' : `.${subtype}`
  const base64Body = dataUri.slice(headerEnd + ';base64,'.length)
  if (!base64Body) return undefined

  return {
    extension,
    payload: Buffer.from(base64Body, 'base64')
  }
}

async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await fs.access(targetPath)
    return true
  } catch {
    return false
  }
}

/**
 * 小窝表情贴纸文件读写与路径映射算子（桌面端 Node 文件系统实现）
 */
export class AttachmentEmojiOps {
  constructor(private readonly storagePaths: IStoragePathService) {}

  async importEmoji(rawSource: string): Promise<EmojiImportResult> {
    const trimmed = rawSource?.trim() ?? ''
    if (!trimmed) {
      return {
        relativePath: '',
        originalName: '',
        error: i18n.t(
          'auto.packages.core.src.attachments.attachment.manager.emoji.L22',
          '源路径为空'
        )
      }
    }

    if (trimmed.startsWith(STICKER_RELATIVE_PREFIX)) {
      return { relativePath: trimmed, originalName: '', error: null }
    }

    let resolvedSource = trimmed
    if (trimmed.toLowerCase().startsWith('local://')) {
      const decoded = decodeLocalProtocolSource(trimmed)
      if (decoded.alreadyImportedKey) {
        return { relativePath: decoded.alreadyImportedKey, originalName: '', error: null }
      }
      resolvedSource = decoded.localFilePath
    }

    try {
      const stickerDir = await this.storagePaths.getEmojisDirectory()
      const decodedDataUri = parseBase64StickerDataUri(resolvedSource)
      if (decodedDataUri) {
        const stem = `emoji_${Date.now()}`
        const fileName = `${stem}${decodedDataUri.extension}`
        await fs.writeFile(path.join(stickerDir, fileName), decodedDataUri.payload)
        return {
          relativePath: `${STICKER_RELATIVE_PREFIX}${fileName}`,
          originalName: stem,
          error: null
        }
      }

      if (!(await pathExists(resolvedSource))) {
        return {
          relativePath: '',
          originalName: '',
          error: `未找到待导入的贴纸文件: ${path.basename(resolvedSource)}`
        }
      }

      const fileName = path.basename(resolvedSource)
      const defaultDisplayName = stripStickerFileExtension(fileName)
      const destinationPath = path.join(stickerDir, fileName)

      if (await pathExists(destinationPath)) {
        const [sourceCanonical, destCanonical] = await Promise.all([
          fs.realpath(resolvedSource),
          fs.realpath(destinationPath).catch(() => '')
        ])
        if (sourceCanonical !== destCanonical) {
          return {
            relativePath: '',
            originalName: defaultDisplayName,
            error: `同名贴纸已存在（${fileName}），请修改文件名后再导入`
          }
        }
        return {
          relativePath: `${STICKER_RELATIVE_PREFIX}${fileName}`,
          originalName: defaultDisplayName,
          error: null
        }
      }

      await fs.copyFile(resolvedSource, destinationPath)
      return {
        relativePath: `${STICKER_RELATIVE_PREFIX}${fileName}`,
        originalName: defaultDisplayName,
        error: null
      }
    } catch (err: unknown) {
      const detail = err instanceof Error ? err.message : String(err)
      return {
        relativePath: '',
        originalName: '',
        error: `贴纸导入异常: ${detail}`
      }
    }
  }

  async resolveEmojiPath(relativePath: string): Promise<string> {
    if (!relativePath || !relativePath.startsWith(STICKER_RELATIVE_PREFIX)) {
      return relativePath
    }

    const stickerDir = await this.storagePaths.getEmojisDirectory()
    const fullPath = path.join(stickerDir, extractStickerBasename(relativePath))
    if (!(await pathExists(fullPath))) {
      throw new Error('EMOJI_FILE_NOT_FOUND')
    }

    return pathToFileURL(fullPath).href.replace(/^file:/i, 'local:')
  }

  async listEmojis(): Promise<string[]> {
    const entries = await this.listEmojiAttachmentFiles()
    return entries.map((entry) => entry.relativePath)
  }

  async listEmojiAttachmentFiles(): Promise<EmojiAttachmentFileItem[]> {
    const stickerDir = await this.storagePaths.getEmojisDirectory()
    const entries = await getDirectoryFiles(stickerDir)
    return entries
      .filter((entry) => SUPPORTED_STICKER_EXTENSIONS.has(path.extname(entry.name).toLowerCase()))
      .map((entry) => ({
        ...entry,
        relativePath: `${STICKER_RELATIVE_PREFIX}${entry.name}`
      }))
  }

  async deleteEmoji(relativePath: string): Promise<boolean> {
    if (!relativePath || !relativePath.startsWith(STICKER_RELATIVE_PREFIX)) {
      return false
    }

    const stickerDir = await this.storagePaths.getEmojisDirectory()
    const fullPath = path.join(stickerDir, extractStickerBasename(relativePath))
    try {
      await fs.unlink(fullPath)
      return true
    } catch {
      return false
    }
  }
}
