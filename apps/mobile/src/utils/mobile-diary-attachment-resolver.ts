import type { IFileSystem, IStoragePathService } from '@baishou/core-mobile'
import { ATTACHMENT_PREVIEW_MAX_BYTES } from './mobile-attachment-image-cache'
import { resolveAttachmentImageDataUri } from './mobile-attachment-image-resolver'
import {
  externalGetInfoSafe,
  externalReadB64Safe,
  isExternalStoragePath,
  normalizeExternalStoragePath
} from '../services/android-external-fs'

/** fileName → 绝对路径，避免重复全库扫描 */
const diaryAttachmentAbsPathCache = new Map<string, string>()

export function clearDiaryAttachmentAbsPathCache(): void {
  diaryAttachmentAbsPathCache.clear()
}

/** 判定是否为日记相对附件引用（兼容 `attachment/...` 与 `./attachment/...`） */
export function isDiaryAttachmentSrc(src: string | null | undefined): boolean {
  if (!src) return false
  const cleaned = src.trim().replace(/^<|>$/g, '').replace(/^\.\//, '')
  return cleaned.startsWith('attachment/')
}

/**
 * 规范化日记内联附件文件名：
 * - 剥离 `./`、`attachment/` 前缀与 Markdown 尺寸修饰（`| 320`、`=300x`）
 * - 解码 `markdown-it` 等渲染器对中文/空格文件名生成的百分号编码
 * - 拒绝 `..` 路径穿越
 */
export function normalizeDiaryAttachmentFileName(attachmentSrc: string): string {
  const cleaned = attachmentSrc
    .trim()
    .replace(/^<|>$/g, '')
    .replace(/\s*\|\s*\d+\s*$/, '')
    .replace(/\s+=\d*x\d*\s*$/, '')
    .replace(/^\.\//, '')
    .replace(/^attachment\//, '')
    .trim()
  if (!cleaned) return ''

  let decoded = cleaned
  try {
    decoded = decodeURIComponent(cleaned)
  } catch {
    // 非法百分号序列保留原始文件名
  }
  const normalized = decoded.replace(/\\/g, '/')
  if (
    !normalized ||
    normalized.startsWith('/') ||
    normalized.includes('..') ||
    normalized.includes('\0')
  ) {
    return ''
  }
  return normalized
}

function rememberAbsPath(fileName: string, absPath: string): string {
  diaryAttachmentAbsPathCache.set(fileName, absPath)
  return absPath
}

function guessImageMimeType(fileName: string): string {
  if (/\.png$/i.test(fileName)) return 'image/png'
  if (/\.gif$/i.test(fileName)) return 'image/gif'
  if (/\.webp$/i.test(fileName)) return 'image/webp'
  if (/\.bmp$/i.test(fileName)) return 'image/bmp'
  return 'image/jpeg'
}

export async function resolveDiaryAttachmentAbsPath(
  pathService: IStoragePathService,
  fileSystem: IFileSystem,
  date: Date,
  attachmentSrc: string
): Promise<string | null> {
  const fileName = normalizeDiaryAttachmentFileName(attachmentSrc)
  if (!fileName) return null

  const cachedPath = diaryAttachmentAbsPathCache.get(fileName)
  if (cachedPath && (await fileSystem.exists(cachedPath))) {
    return cachedPath
  }

  const primaryDir = await pathService.getDiaryAttachmentDirectory(date)
  const primaryPath = normalizeExternalStoragePath(`${primaryDir}/${fileName}`)
  if (await fileSystem.exists(primaryPath)) {
    return rememberAbsPath(fileName, primaryPath)
  }

  const journalsBase = await pathService.getJournalsBaseDirectory()
  const year = date.getFullYear()
  const month = date.getMonth() + 1

  for (const delta of [-1, 1, -2, 2]) {
    const d = new Date(year, month - 1 + delta, 1)
    const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
    const dir = await pathService.getDiaryAttachmentDirectoryByYearMonth(ym)
    const candidate = normalizeExternalStoragePath(`${dir}/${fileName}`)
    if (await fileSystem.exists(candidate)) return rememberAbsPath(fileName, candidate)
  }

  try {
    const years = await fileSystem.readdir(journalsBase)
    for (const y of years) {
      if (!/^\d{4}$/.test(y)) continue
      const months = await fileSystem.readdir(`${journalsBase}/${y}`)
      for (const m of months) {
        if (!/^\d{1,2}$/.test(m)) continue
        const candidate = normalizeExternalStoragePath(
          `${journalsBase}/${y}/${m}/attachment/${fileName}`
        )
        if (await fileSystem.exists(candidate)) return rememberAbsPath(fileName, candidate)
      }
    }
  } catch {
    // ignore scan errors
  }

  // 兜底：若日记引用了尚未复制到 Journals/.../attachment/ 的会话附件文件名，扫描 Attachments 子目录
  try {
    const attachmentsBase = await pathService.getAttachmentsBaseDirectory()
    const directCandidate = normalizeExternalStoragePath(`${attachmentsBase}/${fileName}`)
    if (await fileSystem.exists(directCandidate)) {
      return rememberAbsPath(fileName, directCandidate)
    }
    const subDirs = await fileSystem.readdir(attachmentsBase)
    for (const sub of subDirs) {
      if (!sub || sub.startsWith('.')) continue
      const candidate = normalizeExternalStoragePath(`${attachmentsBase}/${sub}/${fileName}`)
      if (await fileSystem.exists(candidate)) {
        return rememberAbsPath(fileName, candidate)
      }
    }
  } catch {
    // ignore fallback scan errors
  }

  return null
}

async function readExternalImageDataUri(absPath: string): Promise<string | null> {
  if (!isExternalStoragePath(absPath)) return null
  try {
    const info = externalGetInfoSafe(absPath)
    if (!info.exists || info.isDirectory) return null
    if (info.size > ATTACHMENT_PREVIEW_MAX_BYTES) return null
    const fileName = absPath.split('/').pop() || 'image.jpg'
    const b64 = externalReadB64Safe(absPath)
    if (!b64) return null
    return `data:${guessImageMimeType(fileName)};base64,${b64}`
  } catch {
    return null
  }
}

export async function resolveDiaryAttachmentImageDataUri(
  pathService: IStoragePathService,
  fileSystem: IFileSystem,
  date: Date,
  attachmentSrc: string,
  loadCached?: (absPath: string) => Promise<string | null>
): Promise<string | null> {
  const absPath = await resolveDiaryAttachmentAbsPath(pathService, fileSystem, date, attachmentSrc)
  if (!absPath) return null

  if (loadCached) {
    const cached = await loadCached(absPath)
    if (cached) return cached
  }

  const viaResolver = await resolveAttachmentImageDataUri(fileSystem, absPath, 'preview')
  if (viaResolver) return viaResolver

  return readExternalImageDataUri(absPath)
}
