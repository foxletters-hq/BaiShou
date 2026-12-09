import { parseDateStr } from '@baishou/shared'
import type { IFileSystem } from '../fs/file-system.types'
import * as path from '../fs/path.util'
import type { IStoragePathService } from '../vault/storage-path.types'
import { extractAttachmentMediaPathsFromMarkdown } from './journal-markdown.parser'

export const ALLOWED_CHAT_DIARY_IMAGE_EXTS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.bmp',
  '.heic',
  '.heif',
  '.avif',
  '.svg'
])

export type SaveChatImageToDiaryFsResult =
  | {
      ok: true
      fileName: string
      markdown: string
      relativeMediaPath: string
    }
  | {
      ok: false
      message: string
    }

function hasPathTraversalSegment(raw: string): boolean {
  return /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(raw) || raw.includes('\0')
}

function parseImageFileNameInput(rawInput: string): {
  baseName: string
  hintSessionId?: string
} | null {
  const trimmed = rawInput.trim().replace(/^file:\/\/\/?/i, '')
  if (!trimmed || hasPathTraversalSegment(trimmed)) return null

  const normalized = trimmed.replace(/\\/g, '/')
  const parts = normalized.split('/').filter(Boolean)
  if (parts.length === 0) return null

  const baseName = parts[parts.length - 1]!
  if (!baseName || baseName === '.' || baseName === '..') return null

  let hintSessionId: string | undefined
  const attachIdx = parts.findIndex((p) => p.toLowerCase() === 'attachments')
  if (attachIdx >= 0 && parts.length > attachIdx + 2) {
    hintSessionId = parts[attachIdx + 1]
  } else if (parts.length === 2) {
    hintSessionId = parts[0]
  }

  return { baseName, hintSessionId }
}

async function safeReaddir(fs: IFileSystem, dirPath: string): Promise<string[]> {
  try {
    return await fs.readdir(dirPath)
  } catch {
    return []
  }
}

async function safeMtimeMs(fs: IFileSystem, filePath: string): Promise<number> {
  try {
    const st = await fs.stat(filePath)
    return st.mtimeMs ?? 0
  } catch {
    return 0
  }
}

function splitNameAndExt(fileName: string): { stem: string; ext: string } {
  const dotIdx = fileName.lastIndexOf('.')
  if (dotIdx <= 0) return { stem: fileName, ext: '' }
  return {
    stem: fileName.slice(0, dotIdx),
    ext: fileName.slice(dotIdx).toLowerCase()
  }
}

async function findInSessionDirectory(
  fs: IFileSystem,
  sessionDir: string,
  baseName: string,
  stem: string,
  ext: string
): Promise<string | null> {
  const exactPath = path.join(sessionDir, baseName)
  if (await fs.exists(exactPath)) {
    return exactPath
  }

  const entries = await safeReaddir(fs, sessionDir)
  if (entries.length === 0) return null

  // Case-insensitive exact match or `${stem}_${timestamp}${ext}` match
  const lowerBase = baseName.toLowerCase()
  const lowerPrefix = `${stem.toLowerCase()}_`
  const prefixMatches: string[] = []

  for (const entry of entries) {
    if (entry.toLowerCase() === lowerBase) {
      return path.join(sessionDir, entry)
    }
    const parsed = splitNameAndExt(entry)
    if (parsed.ext === ext && parsed.stem.toLowerCase().startsWith(lowerPrefix)) {
      prefixMatches.push(entry)
    }
  }

  if (prefixMatches.length > 0) {
    const scored = await Promise.all(
      prefixMatches.map(async (entry) => {
        const full = path.join(sessionDir, entry)
        return { full, mtime: await safeMtimeMs(fs, full), entry }
      })
    )
    scored.sort((a, b) => b.mtime - a.mtime || b.entry.localeCompare(a.entry))
    return scored[0]!.full
  }

  // Fallback when session directory has exactly one image with matching extension
  const sameExtImages = entries.filter((entry) => splitNameAndExt(entry).ext === ext)
  if (sameExtImages.length === 1) {
    return path.join(sessionDir, sameExtImages[0]!)
  }

  return null
}

async function locateSourceChatImage(params: {
  fs: IFileSystem
  attachmentsBase: string
  sessionIds: string[]
  baseName: string
  stem: string
  ext: string
}): Promise<string | null> {
  const { fs, attachmentsBase, sessionIds, baseName, stem, ext } = params

  for (const sid of sessionIds) {
    const found = await findInSessionDirectory(
      fs,
      path.join(attachmentsBase, sid),
      baseName,
      stem,
      ext
    )
    if (found) return found
  }

  // Cross-session exact match fallback (e.g. external MCP call without sessionId)
  const sessionDirs = await safeReaddir(fs, attachmentsBase)
  const candidates: Array<{ full: string; mtime: number }> = []
  for (const sub of sessionDirs) {
    if (!sub || sub.startsWith('.')) continue
    const candidate = path.join(attachmentsBase, sub, baseName)
    if (await fs.exists(candidate)) {
      candidates.push({ full: candidate, mtime: await safeMtimeMs(fs, candidate) })
    }
  }
  if (candidates.length > 0) {
    candidates.sort((a, b) => b.mtime - a.mtime)
    return candidates[0]!.full
  }

  return null
}

async function allocateUniqueAttachmentFileName(
  fs: IFileSystem,
  attachDir: string,
  stem: string,
  ext: string
): Promise<string> {
  const cleanStem = stem.replace(/[\s()[\]|\\<>#?%&+]+/g, '_') || 'chat_image'
  const baseFileName = /_\d{10,}$/.test(cleanStem)
    ? `${cleanStem}${ext}`
    : `${cleanStem}_${Date.now()}${ext}`

  if (!(await fs.exists(path.join(attachDir, baseFileName)))) {
    return baseFileName
  }

  const baseStem = splitNameAndExt(baseFileName).stem
  for (let i = 1; i <= 999; i += 1) {
    const nextName = `${baseStem}_${i}${ext}`
    if (!(await fs.exists(path.join(attachDir, nextName)))) {
      return nextName
    }
  }
  return `${baseStem}_${Date.now()}${ext}`
}

export async function saveChatImageToDiaryWithFs(params: {
  pathService: IStoragePathService
  fileSystem: IFileSystem
  sessionId?: string
  date: string
  imageFileName: string
  alt?: string
}): Promise<SaveChatImageToDiaryFsResult> {
  const dateStr = params.date.trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return { ok: false, message: 'Error: Invalid date format. Expected YYYY-MM-DD.' }
  }

  const parsedInput = parseImageFileNameInput(params.imageFileName)
  if (!parsedInput) {
    return { ok: false, message: 'Error: Invalid or unsafe imageFileName.' }
  }

  const { stem, ext } = splitNameAndExt(parsedInput.baseName)
  if (!ext || !ALLOWED_CHAT_DIARY_IMAGE_EXTS.has(ext)) {
    return {
      ok: false,
      message: `Error: Unsupported diary image extension "${ext || 'none'}". Diaries only support image files.`
    }
  }

  try {
    const attachmentsBase = await params.pathService.getAttachmentsBaseDirectory()
    const sessionIds: string[] = []
    const cleanSessionId = (params.sessionId ?? '').trim().replace(/[\\/]/g, '')
    if (cleanSessionId && cleanSessionId !== '__mcp_external__') {
      sessionIds.push(cleanSessionId)
    }
    if (
      parsedInput.hintSessionId &&
      !sessionIds.includes(parsedInput.hintSessionId) &&
      !hasPathTraversalSegment(parsedInput.hintSessionId)
    ) {
      sessionIds.push(parsedInput.hintSessionId)
    }

    const sourcePath = await locateSourceChatImage({
      fs: params.fileSystem,
      attachmentsBase,
      sessionIds,
      baseName: parsedInput.baseName,
      stem,
      ext
    })

    if (!sourcePath) {
      return {
        ok: false,
        message: `Error: Session image "${parsedInput.baseName}" was not found in chat attachments.`
      }
    }

    const diaryAttachDir = await params.pathService.getDiaryAttachmentDirectory(
      parseDateStr(dateStr)
    )
    await params.fileSystem.mkdir(diaryAttachDir, { recursive: true })

    const finalFileName = await allocateUniqueAttachmentFileName(
      params.fileSystem,
      diaryAttachDir,
      stem,
      ext
    )
    const destPath = path.join(diaryAttachDir, finalFileName)
    await params.fileSystem.copyFile(sourcePath, destPath)

    const safeAlt = (params.alt ?? '').replace(/[\r\n[\]]+/g, ' ').trim()
    const relativeMediaPath = `attachment/${finalFileName}`
    const markdown = `![${safeAlt}](${relativeMediaPath})`

    return {
      ok: true,
      fileName: finalFileName,
      markdown,
      relativeMediaPath
    }
  } catch (err) {
    return {
      ok: false,
      message: `Error: Failed to copy chat image to diary attachments: ${err instanceof Error ? err.message : String(err)}`
    }
  }
}

export function mergeDiaryAttachmentMediaPaths(
  existingMediaPaths: readonly string[] | undefined,
  markdownContent: string
): string[] {
  const fromContent = extractAttachmentMediaPathsFromMarkdown(markdownContent)
  const merged = new Set<string>(existingMediaPaths ?? [])
  for (const item of fromContent) {
    merged.add(item)
  }
  return [...merged]
}
