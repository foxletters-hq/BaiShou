import {
  WEATHER_IDS,
  normalizeDiaryTags,
  normalizeMoodIdForFilter,
  normalizeWeatherId,
  prepareDiaryCardPreviewMarkdown,
  type MoodId,
  type WeatherId
} from '@baishou/shared'
import type { DiaryEntry } from '../DiaryCard'
import type { HydratedDiaryContent } from './diary-card-meta.util'

const ALLOWED_PAGE_SIZES = [20, 30, 50, 80, 100]

export function readSavedSelectedMonth(): Date | null {
  const saved = sessionStorage.getItem('diary_selectedMonth')
  if (saved === 'all') return null
  if (saved) {
    try {
      const d = new Date(saved)
      if (!isNaN(d.getTime())) return d
    } catch {
      /* ignore invalid date */
    }
  }
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth(), 1)
}

export function readSavedFilterWeathers(): string[] {
  try {
    const saved = sessionStorage.getItem('diary_filterWeathers')
    if (!saved) return []
    const parsed = JSON.parse(saved) as unknown
    if (!Array.isArray(parsed)) return []
    const ids = parsed
      .map((w) => normalizeWeatherId(String(w)))
      .filter((w): w is WeatherId => (WEATHER_IDS as readonly string[]).includes(w))
    return [...new Set(ids)]
  } catch {
    return []
  }
}

export function readSavedFilterMoods(): string[] {
  try {
    const saved = sessionStorage.getItem('diary_filterMoods')
    if (!saved) return []
    const parsed = JSON.parse(saved) as unknown
    if (!Array.isArray(parsed)) return []
    const ids = parsed
      .map((m) => normalizeMoodIdForFilter(String(m)))
      .filter((m): m is MoodId => m != null)
    return [...new Set(ids)]
  } catch {
    return []
  }
}

export function readSavedCurrentPage(): number {
  const saved = sessionStorage.getItem('diary_currentPage')
  return saved ? Math.max(1, Number(saved)) : 1
}

export function readSavedPageSize(): number {
  const saved = sessionStorage.getItem('diary_pageSize')
  const parsed = saved ? Number(saved) : 50
  return ALLOWED_PAGE_SIZES.includes(parsed) ? parsed : 50
}

export function mapRawEntriesToDiaryEntries(rawEntries: readonly any[]): DiaryEntry[] {
  if (!rawEntries || rawEntries.length === 0) return []
  return rawEntries.map((e) => ({
    id: e.id,
    date: e.date ? new Date(e.date) : new Date(),
    title: typeof e.title === 'string' && e.title.trim() ? e.title.trim() : undefined,
    content: e.content || '',
    tags: normalizeDiaryTags(e.tags),
    preview: e.preview || e.content?.substring(0, 500) || '',
    weather: e.weather,
    mood: e.mood,
    location: e.location,
    isFavorite: e.isFavorite,
    hasMedia: e.hasMedia || false,
    mediaPaths: Array.isArray(e.mediaPaths) ? e.mediaPaths : undefined
  }))
}

export function mergeHydratedDiaryEntries(
  baseEntries: DiaryEntry[],
  hydratedById: Readonly<Record<number, HydratedDiaryContent>>
): DiaryEntry[] {
  if (baseEntries.length === 0 || Object.keys(hydratedById).length === 0) return baseEntries
  return baseEntries.map((entry) => {
    const hydrated = hydratedById[entry.id]
    if (!hydrated || entry.content) return entry
    const hasVisiblePreview = prepareDiaryCardPreviewMarkdown(entry.preview).length > 0
    return {
      ...entry,
      content: hydrated.content,
      preview: hasVisiblePreview ? entry.preview : hydrated.content.substring(0, 500),
      mediaPaths: entry.mediaPaths ?? hydrated.mediaPaths
    }
  })
}

export function persistDiaryPageSessionState(state: {
  searchQuery: string
  selectedMonth: Date | null
  filterWeathers: string[]
  filterFavorite: boolean
  filterMoods: string[]
  currentPage: number
  pageSize: number
}): void {
  sessionStorage.setItem('diary_searchQuery', state.searchQuery)
  sessionStorage.setItem(
    'diary_selectedMonth',
    state.selectedMonth ? state.selectedMonth.toISOString() : 'all'
  )
  sessionStorage.setItem('diary_filterWeathers', JSON.stringify(state.filterWeathers))
  sessionStorage.setItem('diary_filterFavorite', String(state.filterFavorite))
  sessionStorage.setItem('diary_filterMoods', JSON.stringify(state.filterMoods))
  sessionStorage.setItem('diary_currentPage', String(state.currentPage))
  sessionStorage.setItem('diary_pageSize', String(state.pageSize))
}
