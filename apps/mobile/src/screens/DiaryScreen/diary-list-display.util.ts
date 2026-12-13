import { parseDateStr, type DiaryTagColorRegistry } from '@baishou/shared'
import type { DiaryListEntry } from './components/DiaryList'

export type DiaryListSourceRow = {
  id: number
  date?: string | Date
  title?: string
  createdAt?: string | Date
  updatedAt?: string | Date
  content?: string
  tags?: string[]
  preview?: string
  weather?: string
  mood?: string
  location?: string
  isFavorite?: boolean
  hasMedia?: boolean
  tagColors?: DiaryTagColorRegistry
  matchSimilarity?: number
}

const EMPTY_TAGS: string[] = []
const MAX_DIARY_ENTRY_CACHE = 400

interface CachedDiaryListEntryRecord {
  dateRaw: string | number
  tzOffset: number
  title?: string
  content: string
  preview: string
  weather?: string
  mood?: string
  location?: string
  isFavorite?: boolean
  hasMedia?: boolean
  updatedAt?: Date | string
  matchSimilarity?: number
  tagColors?: DiaryTagColorRegistry
  tags: string[]
  entry: DiaryListEntry
}

const diaryEntryRowCache = new Map<number, CachedDiaryListEntryRecord>()

function sameStringArray(a: readonly string[], b: readonly string[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false
  }
  return true
}

function resolveRawDateKey(date?: string | Date, createdAt?: string | Date): string | number {
  if (date instanceof Date) return date.getTime()
  if (typeof date === 'string' && date) return date
  if (createdAt instanceof Date) return `c:${createdAt.getTime()}`
  if (typeof createdAt === 'string' && createdAt) return `c:${createdAt}`
  return ''
}

export function formatDiaryDateStr(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export function mapDiaryListEntries(entries: DiaryListSourceRow[] | undefined): DiaryListEntry[] {
  if (!entries?.length) return []
  const tzOffset = new Date(2026, 0, 1).getTimezoneOffset()

  return entries.map((e) => {
    const content = e.content || ''
    const preview = e.preview || (content ? content.substring(0, 500) : '')
    const nextTags = e.tags && e.tags.length > 0 ? e.tags : EMPTY_TAGS
    const dateRaw = resolveRawDateKey(e.date, e.createdAt)
    const cached = dateRaw !== '' ? diaryEntryRowCache.get(e.id) : undefined

    if (
      cached &&
      cached.dateRaw === dateRaw &&
      cached.tzOffset === tzOffset &&
      cached.title === e.title &&
      cached.content === content &&
      cached.preview === preview &&
      cached.weather === e.weather &&
      cached.mood === e.mood &&
      cached.location === e.location &&
      cached.isFavorite === e.isFavorite &&
      cached.hasMedia === e.hasMedia &&
      cached.updatedAt === e.updatedAt &&
      cached.matchSimilarity === e.matchSimilarity &&
      cached.tagColors === e.tagColors &&
      sameStringArray(cached.tags, nextTags)
    ) {
      return cached.entry
    }

    let parsedDate = new Date()
    if (e.date) {
      const pd =
        typeof e.date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(e.date)
          ? parseDateStr(e.date)
          : new Date(e.date)
      if (!isNaN(pd.getTime())) parsedDate = pd
    } else if (e.createdAt) {
      const cd = new Date(e.createdAt)
      if (!isNaN(cd.getTime())) parsedDate = cd
    }

    const entry: DiaryListEntry = {
      id: e.id,
      date: parsedDate,
      title: e.title,
      content,
      tags: nextTags,
      preview,
      weather: e.weather,
      mood: e.mood,
      location: e.location,
      isFavorite: e.isFavorite,
      hasMedia: e.hasMedia,
      tagColors: e.tagColors,
      ...(e.updatedAt !== undefined ? { updatedAt: e.updatedAt } : {}),
      ...(e.matchSimilarity !== undefined ? { matchSimilarity: e.matchSimilarity } : {})
    }

    if (dateRaw !== '') {
      if (diaryEntryRowCache.size >= MAX_DIARY_ENTRY_CACHE && !diaryEntryRowCache.has(e.id)) {
        const oldestKey = diaryEntryRowCache.keys().next().value
        if (oldestKey !== undefined) diaryEntryRowCache.delete(oldestKey)
      }
      diaryEntryRowCache.set(e.id, {
        dateRaw,
        tzOffset,
        title: e.title,
        content,
        preview,
        weather: e.weather,
        mood: e.mood,
        location: e.location,
        isFavorite: e.isFavorite,
        hasMedia: e.hasMedia,
        updatedAt: e.updatedAt,
        matchSimilarity: e.matchSimilarity,
        tagColors: e.tagColors,
        tags: nextTags,
        entry
      })
    }

    return entry
  })
}
