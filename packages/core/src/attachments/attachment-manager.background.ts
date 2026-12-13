import { copyFile, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { logger } from '@baishou/shared'
import type { IStoragePathService } from '../vault/storage-path.types'

const WALLPAPER_POOL_DIR = 'backgrounds'
const WALLPAPER_KEY_PREFIX = `${WALLPAPER_POOL_DIR}/`
const INLINE_IMAGE_DATA_URL_PATTERN = /^data:image\/([a-zA-Z0-9.+-]+);base64,([\s\S]+)$/

function parseWallpaperKeyFromLocalScheme(candidateUri: string): string | null {
  const normalized = candidateUri.replace(/\\/g, '/')
  const marker = `/${WALLPAPER_POOL_DIR}/`
  const markerIndex = normalized.lastIndexOf(marker)
  if (markerIndex < 0) return null

  const tail = normalized.slice(markerIndex + marker.length).split(/[?#]/, 1)[0] ?? ''
  const decodedLeaf = decodeURIComponent(tail).trim()
  if (!decodedLeaf || decodedLeaf.includes('/') || decodedLeaf === '.' || decodedLeaf === '..') {
    return null
  }
  return `${WALLPAPER_KEY_PREFIX}${decodedLeaf}`
}

function unwrapLocalOrFileScheme(rawLocation: string): string {
  if (rawLocation.startsWith('file:')) {
    return fileURLToPath(rawLocation)
  }
  if (/^local:/i.test(rawLocation)) {
    const asFileUrl = rawLocation.replace(/^local:/i, 'file:')
    try {
      return fileURLToPath(asFileUrl)
    } catch {
      return decodeURIComponent(rawLocation.replace(/^local:\/*/i, ''))
    }
  }
  return rawLocation
}

function extensionFromImageSubType(subType: string): string {
  const cleaned = subType.trim().toLowerCase()
  if (cleaned === 'jpeg' || cleaned === 'pjpeg' || cleaned === 'jpg') {
    return '.jpg'
  }
  if (cleaned === 'svg+xml') {
    return '.svg'
  }
  const safeToken = cleaned.replace(/[^a-z0-9]/g, '')
  return safeToken ? `.${safeToken}` : '.png'
}

function isInsideDirectory(candidatePath: string, directoryPath: string): boolean {
  const rel = path.relative(path.resolve(directoryPath), path.resolve(candidatePath))
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

/**
 * 桌面端与 Node 运行时对话壁纸存储处理器：
 * 负责将外部图像文件或 Base64 Data URL 归档至活跃工作区 `Attachments/backgrounds/`，
 * 并在渲染阶段将相对存储键还原为 `local://` 协议地址。
 */
export class AttachmentBackgroundOps {
  private readonly storagePaths: IStoragePathService

  constructor(storagePaths: IStoragePathService) {
    this.storagePaths = storagePaths
  }

  async importBackground(sourceLocation: string): Promise<string> {
    if (!sourceLocation || sourceLocation.trim().length === 0) {
      return sourceLocation
    }
    if (sourceLocation.startsWith(WALLPAPER_KEY_PREFIX)) {
      return sourceLocation
    }
    if (/^local:/i.test(sourceLocation)) {
      const existingKey = parseWallpaperKeyFromLocalScheme(sourceLocation)
      if (existingKey) {
        return existingKey
      }
    }

    try {
      const poolDirectory = await this.storagePaths.getChatBackgroundsDirectory()

      if (sourceLocation.startsWith('data:image/')) {
        const inlineMatch = INLINE_IMAGE_DATA_URL_PATTERN.exec(sourceLocation)
        if (inlineMatch?.[1] && inlineMatch[2]) {
          const ext = extensionFromImageSubType(inlineMatch[1])
          const targetLeaf = `bg_${Date.now()}${ext}`
          const targetFile = path.join(poolDirectory, targetLeaf)
          await writeFile(targetFile, Buffer.from(inlineMatch[2], 'base64'))
          return `${WALLPAPER_KEY_PREFIX}${targetLeaf}`
        }
      }

      const localFsPath = unwrapLocalOrFileScheme(sourceLocation)
      if (isInsideDirectory(localFsPath, poolDirectory)) {
        return `${WALLPAPER_KEY_PREFIX}${path.basename(path.resolve(localFsPath))}`
      }

      const fileInfo = await stat(localFsPath).catch(() => null)
      if (!fileInfo?.isFile()) {
        logger.warn(`[WallpaperStorage] 待导入的壁纸源文件不存在或不可读: ${localFsPath}`)
        return ''
      }

      const normalizedExt = path.extname(localFsPath).toLowerCase()
      const targetLeaf = `bg_${Date.now()}${normalizedExt}`
      await copyFile(localFsPath, path.join(poolDirectory, targetLeaf))
      return `${WALLPAPER_KEY_PREFIX}${targetLeaf}`
    } catch (err) {
      logger.error('[WallpaperStorage] 导入对话壁纸失败', {
        error: err instanceof Error ? err.message : String(err)
      })
      return unwrapLocalOrFileScheme(sourceLocation)
    }
  }

  async resolveBackgroundPath(storedKey: string): Promise<string> {
    if (!storedKey || !storedKey.startsWith(WALLPAPER_KEY_PREFIX)) {
      return storedKey
    }

    const safeLeaf = path.basename(storedKey.replace(/\\/g, '/'))
    const poolDirectory = await this.storagePaths.getChatBackgroundsDirectory()
    const physicalFile = path.join(poolDirectory, safeLeaf)
    const fileInfo = await stat(physicalFile).catch(() => null)

    if (!fileInfo?.isFile()) {
      logger.warn(`[WallpaperStorage] 壁纸物理文件缺失: ${storedKey}`)
      throw new Error('BACKGROUND_FILE_NOT_FOUND')
    }

    return pathToFileURL(physicalFile).href.replace(/^file:/i, 'local:')
  }
}
