import {
  composeDiaryEditorContent,
  formatLocalDate,
  normalizeDiaryTags,
  normalizeDiaryTitle,
  normalizeMoodId,
  normalizeWeatherId,
  parseDiaryEditorContent
} from '@baishou/shared'

export interface DiaryEditorInitialState {
  content: string
  normalizedContent: string
  title: string
  selectedDate: Date
  selectedDateKey: string
  weather: string
  mood: string
  isFavorite: boolean
  mediaPaths: string[]
  sortedMediaKey: string
}

export interface DiaryEditorLiveSnapshot {
  content: string
  title?: string
  selectedDate: Date
  weather: string
  mood: string
  isFavorite: boolean
  mediaPaths: string[]
}

export interface NormalizedLoadedDiary {
  id: number | null
  title: string
  composedContent: string
  weather: string
  mood: string
  isFavorite: boolean
  mediaPaths: string[]
}

export function normalizeDiaryContentForCompare(text: string): string {
  return text.indexOf('\r') === -1 ? text : text.replace(/\r\n/g, '\n')
}

export function buildSortedMediaKey(paths: readonly string[]): string {
  if (paths.length === 0) return ''
  if (paths.length === 1) return paths[0] ?? ''
  return [...paths].sort().join(',')
}

export function createDiaryInitialStateRecord(
  input: DiaryEditorLiveSnapshot
): DiaryEditorInitialState {
  const mediaCopy = [...input.mediaPaths]
  return {
    content: input.content,
    normalizedContent: normalizeDiaryContentForCompare(input.content),
    title: input.title ?? '',
    selectedDate: input.selectedDate,
    selectedDateKey: formatLocalDate(input.selectedDate),
    weather: input.weather,
    mood: input.mood,
    isFavorite: input.isFavorite,
    mediaPaths: mediaCopy,
    sortedMediaKey: buildSortedMediaKey(mediaCopy)
  }
}

export function isDiaryMetadataDirty(
  init: DiaryEditorInitialState,
  current: Omit<DiaryEditorLiveSnapshot, 'content'>
): boolean {
  if ((current.title ?? '') !== init.title) return true
  if (current.weather !== init.weather) return true
  if (current.mood !== init.mood) return true
  if (current.isFavorite !== init.isFavorite) return true
  if (formatLocalDate(current.selectedDate) !== init.selectedDateKey) return true
  if (buildSortedMediaKey(current.mediaPaths) !== init.sortedMediaKey) return true
  return false
}

export function isDiarySnapshotDirty(
  init: DiaryEditorInitialState | null,
  currentContent: string,
  currentMeta: Omit<DiaryEditorLiveSnapshot, 'content'>
): boolean {
  if (!init) return false
  if (normalizeDiaryContentForCompare(currentContent) !== init.normalizedContent) {
    return true
  }
  return isDiaryMetadataDirty(init, currentMeta)
}

export function normalizeLoadedDiaryEntry(diary: {
  id?: number | null
  title?: string | null
  content?: string | null
  tags?: unknown
  weather?: string | null
  mood?: string | null
  isFavorite?: boolean | null
  mediaPaths?: string[] | null
}): NormalizedLoadedDiary {
  const parsedTags = normalizeDiaryTags(diary.tags as string[] | string | undefined)
  return {
    id: diary.id || null,
    title: normalizeDiaryTitle(diary.title) || '',
    composedContent: composeDiaryEditorContent(diary.content || '', parsedTags),
    weather: normalizeWeatherId(diary.weather || '') || '',
    mood: normalizeMoodId(diary.mood || '') || '',
    isFavorite: Boolean(diary.isFavorite),
    mediaPaths: diary.mediaPaths ? [...diary.mediaPaths] : []
  }
}

export function buildDiarySavePayload(snapshot: DiaryEditorLiveSnapshot) {
  const selectedDateStr = formatLocalDate(snapshot.selectedDate)
  const { body } = parseDiaryEditorContent(snapshot.content)
  return {
    selectedDateStr,
    payload: {
      date: selectedDateStr,
      content: body,
      title: normalizeDiaryTitle(snapshot.title) ?? '',
      weather: snapshot.weather,
      mood: snapshot.mood,
      isFavorite: snapshot.isFavorite,
      mediaPaths: snapshot.mediaPaths
    }
  }
}
