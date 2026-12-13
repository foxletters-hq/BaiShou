import { parseJournalMarkdown, type IFileSystem } from '@baishou/core-mobile'
import {
  composeDiaryEditorContent,
  computeDiaryMarkdownHashVariants,
  countDiaryNetWords,
  i18n,
  md5HexCrossPlatform,
  normalizeMoodId,
  normalizeWeatherId,
  persistDiaryTagsInBody,
  resolveDiaryTagsFromSources,
  sha256HexCrossPlatform,
  stripDedicatedTagLinesFromContent
} from '@baishou/shared'
import type { MobileDiaryLocalHistoryListItem } from './diary-local-history.util'

export interface SavedDiaryFallbackInput {
  content: string
  tags?: string[] | string | null
  weather?: string | null
  mood?: string | null
  isFavorite?: boolean | null
  updatedAt?: Date | string | null
}

export function normalizeNewlines(text: string): string {
  return text.indexOf('\r') === -1 ? text : text.replace(/\r\n/g, '\n')
}

export function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength
}

function joinPosix(base: string, ...parts: string[]): string {
  const cleanBase = base.replace(/\/+$/, '')
  const cleanParts = parts.map((p) => p.replace(/^\/+|\/+$/g, '')).filter(Boolean)
  return [cleanBase, ...cleanParts].join('/')
}

export function computeSnapshotContentHash(payload: {
  editorContent: string
  weather: string
  mood: string
  isFavorite: boolean
}): string {
  const raw = JSON.stringify({
    c: normalizeNewlines(payload.editorContent),
    w: payload.weather,
    m: payload.mood,
    f: payload.isFavorite
  })
  return sha256HexCrossPlatform(new TextEncoder().encode(raw))
}

export function buildMobileSnapshotPlainHashCandidates(input: {
  date: string
  content: string
  tags: readonly string[]
  weather?: string
  mood?: string
  isFavorite?: boolean
  existingPlainHashes?: readonly string[]
}): string[] {
  const seen = new Set<string>()
  const pushAll = (hashes: readonly string[] | undefined) => {
    if (!hashes) return
    for (const h of hashes) {
      const clean = (h || '').trim().toLowerCase()
      if (clean) seen.add(clean)
    }
  }

  pushAll(input.existingPlainHashes)

  const dateKey = input.date.split('T')[0]!
  const weather = normalizeWeatherId(input.weather || '') || ''
  const mood = normalizeMoodId(input.mood || '') || ''
  const isFavorite = Boolean(input.isFavorite)
  const body = persistDiaryTagsInBody(input.content ?? '', input.tags.join(','))

  const fmHeader = ['---', `date: ${dateKey}`]
  if (weather) fmHeader.push(`weather: ${weather}`)
  if (mood) fmHeader.push(`mood: ${mood}`)
  if (isFavorite) fmHeader.push('is_favorite: true')

  const editorContent = composeDiaryEditorContent(input.content ?? '', [...input.tags])
  const cleanBody = stripDedicatedTagLinesFromContent(input.content ?? '').trim()
  const topTagLine = input.tags
    .map((t) => `#${String(t).replace(/^#/, '').trim()}`)
    .filter((t) => t.length > 1)
    .join(' ')
  const topTagBody = topTagLine
    ? cleanBody
      ? `${topTagLine}\n${cleanBody}`
      : topTagLine
    : cleanBody

  pushAll(computeDiaryMarkdownHashVariants([...fmHeader, '---', '', body].join('\n')))
  if (topTagBody) {
    pushAll(computeDiaryMarkdownHashVariants([...fmHeader, '---', '', topTagBody].join('\n')))
    pushAll(computeDiaryMarkdownHashVariants(topTagBody))
  }
  if (editorContent) {
    pushAll(computeDiaryMarkdownHashVariants(editorContent))
  }

  return Array.from(seen)
}

export async function readJournalFilePlainHashes(
  fileSystem: IFileSystem,
  journalFilePath?: string | null
): Promise<string[]> {
  if (!journalFilePath) return []
  try {
    if (!(await fileSystem.exists(journalFilePath))) return []
    const raw = await fileSystem.readFile(journalFilePath)
    return computeDiaryMarkdownHashVariants(raw)
  } catch {
    return []
  }
}

export function buildSavedDiaryFallbackDiskInfo(
  savedDiary: SavedDiaryFallbackInput | null | undefined,
  dateKey: string
): CurrentJournalDiskInfo | null {
  if (!savedDiary) return null
  const body = normalizeNewlines(savedDiary.content ?? '')
  const tags = resolveDiaryTagsFromSources(savedDiary.tags ?? undefined, body)
  const editorContent = normalizeNewlines(composeDiaryEditorContent(body, tags))
  if (!/\S/.test(editorContent)) return null
  const weather = normalizeWeatherId(savedDiary.weather || '') || ''
  const mood = normalizeMoodId(savedDiary.mood || '') || ''
  const isFavorite = Boolean(savedDiary.isFavorite)
  const contentHash = computeSnapshotContentHash({ editorContent, weather, mood, isFavorite })
  const semanticSignature = computeSemanticDiarySignature({
    editorContent,
    tags,
    weather,
    mood,
    isFavorite
  })
  const plainHashes = buildMobileSnapshotPlainHashCandidates({
    date: dateKey,
    content: body,
    tags,
    weather,
    mood,
    isFavorite
  })
  const diskPlainHash =
    plainHashes[0] ?? md5HexCrossPlatform(new TextEncoder().encode(editorContent)).toLowerCase()
  let mtimeMs: number | null = null
  if (savedDiary.updatedAt) {
    const parsedTs =
      savedDiary.updatedAt instanceof Date
        ? savedDiary.updatedAt.getTime()
        : Date.parse(String(savedDiary.updatedAt))
    if (Number.isFinite(parsedTs) && parsedTs > 0) mtimeMs = Math.trunc(parsedTs)
  }
  return {
    contentHash,
    semanticSignature,
    diskPlainHash,
    plainHashes,
    sizeBytes: utf8ByteLength(editorContent),
    charCount: countDiaryNetWords(editorContent),
    editorContent,
    bodyContent: body,
    tags,
    weather,
    mood,
    isFavorite,
    mtimeMs
  }
}

export function computeSemanticDiarySignature(payload: {
  editorContent: string
  tags: readonly string[]
  weather: string
  mood: string
  isFavorite: boolean
}): string {
  const cleanBody = stripDedicatedTagLinesFromContent(normalizeNewlines(payload.editorContent))
  const sortedTags = [...payload.tags]
    .map((t) => t.trim())
    .filter(Boolean)
    .sort()
  return JSON.stringify({
    b: cleanBody,
    t: sortedTags,
    w: payload.weather,
    m: payload.mood,
    f: payload.isFavorite
  })
}

export function parseTimestampFromBackupFileName(fileName: string): string {
  const match = /^(\d{10,15})[_-]/.exec(fileName)
  if (match) {
    const ms = Number(match[1])
    if (Number.isFinite(ms) && ms > 946_684_800_000) {
      return new Date(ms).toISOString()
    }
  }
  return new Date(0).toISOString()
}

export async function readCloudRestoreBackupFiles(params: {
  fileSystem: IFileSystem
  syncRoot: string | null
  dateKey: string
}): Promise<
  Array<MobileDiaryLocalHistoryListItem & { filePath: string; semanticSignature: string }>
> {
  if (!params.syncRoot) return []
  const bakDir = joinPosix(params.syncRoot, '.baishou', 'cloud-restore-backups')
  try {
    if (!(await params.fileSystem.exists(bakDir))) return []
    const files = await params.fileSystem.readdir(bakDir)
    const suffix = `${params.dateKey}.md`
    const out: Array<
      MobileDiaryLocalHistoryListItem & { filePath: string; semanticSignature: string }
    > = []
    for (const name of files) {
      if (!name.endsWith(suffix)) continue
      const filePath = joinPosix(bakDir, name)
      try {
        const raw = await params.fileSystem.readFile(filePath)
        const parsed = parseJournalMarkdown(raw, params.dateKey)
        const body = parsed ? parsed.content : raw
        const tags = parsed ? parsed.tags : []
        const editorContent = normalizeNewlines(composeDiaryEditorContent(body, tags))
        if (!/\S/.test(editorContent)) continue
        const weather = normalizeWeatherId(parsed?.weather || '') || ''
        const mood = normalizeMoodId(parsed?.mood || '') || ''
        const isFavorite = Boolean(parsed?.isFavorite)
        const contentHash = computeSnapshotContentHash({
          editorContent,
          weather,
          mood,
          isFavorite
        })
        const semanticSignature = computeSemanticDiarySignature({
          editorContent,
          tags,
          weather,
          mood,
          isFavorite
        })
        const diskPlainHash = md5HexCrossPlatform(new TextEncoder().encode(raw)).toLowerCase()
        const plainHashes = computeDiaryMarkdownHashVariants(raw)
        out.push({
          id: `backup:${encodeURIComponent(name)}`,
          source: 'local',
          createdAt: parseTimestampFromBackupFileName(name),
          sizeBytes: utf8ByteLength(raw),
          charCount: countDiaryNetWords(editorContent),
          summaryLabel: i18n.t('diary.history_reason_legacy_backup', '历史备份文件'),
          contentHash,
          plainHashes,
          diskPlainHash,
          filePath,
          semanticSignature
        })
      } catch {
        // ignore unreadable backup file
      }
    }
    return out
  } catch {
    return []
  }
}

export interface CurrentJournalDiskInfo {
  contentHash: string
  semanticSignature: string
  diskPlainHash: string
  plainHashes: string[]
  sizeBytes: number
  charCount: number
  editorContent: string
  bodyContent: string
  tags: string[]
  weather: string
  mood: string
  isFavorite: boolean
  mtimeMs: number | null
}

export async function resolveCurrentJournalDiskHashes(params: {
  fileSystem: IFileSystem
  journalFilePath?: string | null
  dateKey: string
}): Promise<CurrentJournalDiskInfo | null> {
  if (!params.journalFilePath) return null
  try {
    if (!(await params.fileSystem.exists(params.journalFilePath))) return null
    const raw = await params.fileSystem.readFile(params.journalFilePath)
    const parsed = parseJournalMarkdown(raw, params.dateKey)
    const body = parsed ? parsed.content : raw
    const tags = parsed ? parsed.tags : []
    const editorContent = normalizeNewlines(composeDiaryEditorContent(body, tags))
    if (!/\S/.test(editorContent)) return null
    const weather = normalizeWeatherId(parsed?.weather || '') || ''
    const mood = normalizeMoodId(parsed?.mood || '') || ''
    const isFavorite = Boolean(parsed?.isFavorite)
    const contentHash = computeSnapshotContentHash({
      editorContent,
      weather,
      mood,
      isFavorite
    })
    const semanticSignature = computeSemanticDiarySignature({
      editorContent,
      tags,
      weather,
      mood,
      isFavorite
    })
    const diskPlainHash = md5HexCrossPlatform(new TextEncoder().encode(raw)).toLowerCase()
    const plainHashes = computeDiaryMarkdownHashVariants(raw)
    let mtimeMs: number | null = null
    if (typeof params.fileSystem.stat === 'function') {
      const st = await params.fileSystem.stat(params.journalFilePath).catch(() => null)
      if (st && typeof st.mtimeMs === 'number' && Number.isFinite(st.mtimeMs) && st.mtimeMs > 0) {
        mtimeMs = Math.trunc(st.mtimeMs)
      }
    }
    return {
      contentHash,
      semanticSignature,
      diskPlainHash,
      plainHashes,
      sizeBytes: utf8ByteLength(raw),
      charCount: countDiaryNetWords(editorContent),
      editorContent,
      bodyContent: body,
      tags,
      weather,
      mood,
      isFavorite,
      mtimeMs
    }
  } catch {
    return null
  }
}

export function buildCurrentSavedStateHistoryItem(params: {
  id: string
  diskInfo: CurrentJournalDiskInfo
  existingItems: readonly MobileDiaryLocalHistoryListItem[]
}): MobileDiaryLocalHistoryListItem {
  const { id, diskInfo, existingItems } = params
  const maxExistingTs = existingItems.reduce((max, item) => {
    const ts = Date.parse(item.createdAt)
    return Number.isFinite(ts) && ts > max ? ts : max
  }, 0)
  const baseTs = diskInfo.mtimeMs !== null ? diskInfo.mtimeMs : Date.now()
  const syntheticTs = maxExistingTs > 0 ? Math.max(baseTs, maxExistingTs + 1) : baseTs
  return {
    id,
    source: 'local',
    createdAt: new Date(syntheticTs).toISOString(),
    sizeBytes: diskInfo.sizeBytes,
    charCount: diskInfo.charCount,
    summaryLabel: i18n.t('diary.history_reason_current', '当前已保存状态'),
    contentHash: diskInfo.contentHash,
    plainHashes: diskInfo.plainHashes,
    diskPlainHash: diskInfo.diskPlainHash,
    isCurrentDisk: true
  }
}

export function buildCurrentSavedStatePreview(params: {
  id: string
  diskInfo: CurrentJournalDiskInfo
}) {
  const { id, diskInfo } = params
  return {
    id,
    source: 'local' as const,
    createdAt:
      diskInfo.mtimeMs !== null
        ? new Date(diskInfo.mtimeMs).toISOString()
        : new Date().toISOString(),
    editorContent: diskInfo.editorContent,
    bodyContent: diskInfo.bodyContent,
    tags: diskInfo.tags,
    charCount: diskInfo.charCount,
    ...(diskInfo.weather ? { weather: diskInfo.weather } : {}),
    ...(diskInfo.mood ? { mood: diskInfo.mood } : {}),
    ...(diskInfo.isFavorite ? { isFavorite: true } : {})
  }
}
