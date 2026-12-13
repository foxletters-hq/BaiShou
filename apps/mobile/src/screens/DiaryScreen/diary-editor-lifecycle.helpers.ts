import type { Dispatch, MutableRefObject, SetStateAction } from 'react'
import type { TFunction } from 'i18next'
import { isLikelyEditorBundleLeak } from '@baishou/ui/native'
import { isExternalStorageRequiredError } from '../../services/storage-permission.service'
import {
  composeDiaryEditorContent,
  extractTagsFromTagLine,
  formatLocalDate,
  joinDiaryContentWithAppendBlock,
  normalizeDiaryTagColorRegistry,
  normalizeDiaryTitle,
  parseDiaryEditorContent,
  pickEntryTagColors,
  prepareDiaryFocusFragmentBody,
  resolveDiaryAppendBlock,
  resolveDiaryAppendSafeMetadata,
  resolveDiaryNewEntryContent,
  shouldSkipDiaryTagExtractionLine,
  type DiaryAppendExistingMetaLike,
  type DiaryTagColorRegistry,
  type DiaryTemplateConfig
} from '@baishou/shared'

const EMPTY_TAGS: string[] = []

export function areDiaryTagsEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false
  }
  return true
}

export function areDiaryTagRegistriesEqual(
  a: DiaryTagColorRegistry,
  b: DiaryTagColorRegistry
): boolean {
  if (a === b) return true
  const keysA = Object.keys(a)
  const keysB = Object.keys(b)
  if (keysA.length !== keysB.length) return false
  for (let i = 0; i < keysA.length; i += 1) {
    const k = keysA[i]!
    if (a[k] !== b[k]) return false
  }
  return true
}

/** 仅定位含 '#' 的行提取标签，避免长文每次同步 split('\n') 分配整篇行数组 */
export function parseDiaryEditorContentFast(full: string): { tags: string[]; body: string } {
  if (!full || !full.includes('#')) {
    return { tags: EMPTY_TAGS, body: full }
  }
  const tags: string[] = []
  const seen = new Set<string>()
  let searchFrom = 0
  while (searchFrom < full.length) {
    const hashIdx = full.indexOf('#', searchFrom)
    if (hashIdx < 0) break
    const lineStart = hashIdx === 0 ? 0 : full.lastIndexOf('\n', hashIdx - 1) + 1
    const nextNl = full.indexOf('\n', hashIdx)
    const lineEnd = nextNl < 0 ? full.length : nextNl
    const line = full.slice(lineStart, lineEnd)
    if (!shouldSkipDiaryTagExtractionLine(line)) {
      for (const tag of extractTagsFromTagLine(line)) {
        if (!seen.has(tag)) {
          seen.add(tag)
          tags.push(tag)
        }
      }
    }
    searchFrom = lineEnd + 1
  }
  return { tags: tags.length > 0 ? tags : EMPTY_TAGS, body: full }
}

type TranslateFn = TFunction

type ToastApi = {
  showError: (message: string) => void
}

type DiaryEditorLifecycleState = {
  setContent: Dispatch<SetStateAction<string>>
  setTitle?: Dispatch<SetStateAction<string>>
  setTags: Dispatch<SetStateAction<string[]>>
  setSelectedDate: Dispatch<SetStateAction<Date>>
  setExistingId: Dispatch<SetStateAction<number | null>>
  setWeather: Dispatch<SetStateAction<string | null>>
  setMood: Dispatch<SetStateAction<string | null>>
  setIsFavorite: Dispatch<SetStateAction<boolean>>
  setTagColorRegistry: Dispatch<SetStateAction<DiaryTagColorRegistry>>
  setOriginalContent: Dispatch<SetStateAction<string>>
  setIsDirty: Dispatch<SetStateAction<boolean>>
  setExternalContentRevision?: Dispatch<SetStateAction<number>>
  setLastSavedAt?: Dispatch<SetStateAction<Date | null>>
}

type DiaryEditorLifecycleRefs = {
  selectedDateRef: MutableRefObject<Date>
  loadedDateKeyRef: MutableRefObject<string | null>
  existingIdRef: MutableRefObject<number | null>
  isDirtyRef: MutableRefObject<boolean>
  metadataDirtyRef: MutableRefObject<boolean>
  savedEditorSnapshotRef: MutableRefObject<{ body: string; tags: string }>
  originalTagsRef: MutableRefObject<string[]>
  previousTagsRef: MutableRefObject<string[]>
  latestContentRef?: MutableRefObject<string>
  isNewEntryModeRef?: MutableRefObject<boolean>
  isFocusFragmentModeRef?: MutableRefObject<boolean>
}

export type CreateDiaryEditorLifecycleHandlersOptions = {
  isAppendMode: boolean
  normalizeDiaryCalendarDate: (date: Date) => Date
  state: DiaryEditorLifecycleState
  refs: DiaryEditorLifecycleRefs
  t: TranslateFn
  toast: ToastApi
}

function parseDiaryTags(raw: string | string[] | null | undefined): string[] {
  if (!raw) return []
  if (Array.isArray(raw)) return raw
  return raw
    .split(',')
    .map((tag) => tag.trim())
    .filter(Boolean)
}

export function createDiaryEditorLifecycleHandlers({
  isAppendMode,
  normalizeDiaryCalendarDate,
  state,
  refs,
  t,
  toast
}: CreateDiaryEditorLifecycleHandlersOptions) {
  const {
    setContent,
    setTitle,
    setTags,
    setSelectedDate,
    setExistingId,
    setWeather,
    setMood,
    setIsFavorite,
    setTagColorRegistry,
    setOriginalContent,
    setIsDirty,
    setExternalContentRevision,
    setLastSavedAt
  } = state

  const {
    selectedDateRef,
    loadedDateKeyRef,
    existingIdRef,
    isDirtyRef,
    metadataDirtyRef,
    savedEditorSnapshotRef,
    originalTagsRef,
    previousTagsRef,
    latestContentRef,
    isNewEntryModeRef,
    isFocusFragmentModeRef
  } = refs

  const initBlankDiaryEntry = (
    templateConfig: DiaryTemplateConfig,
    now: Date,
    targetDate: Date
  ) => {
    loadedDateKeyRef.current = formatLocalDate(targetDate)
    originalTagsRef.current = []
    setTagColorRegistry({})
    const newContent = resolveDiaryNewEntryContent(templateConfig, now)
    if (latestContentRef) latestContentRef.current = newContent
    setContent(newContent)
    setExternalContentRevision?.((rev) => rev + 1)
    savedEditorSnapshotRef.current = {
      body: parseDiaryEditorContent(newContent).body,
      tags: ''
    }
    metadataDirtyRef.current = false
    setIsDirty(false)
    isDirtyRef.current = false
    selectedDateRef.current = targetDate
    setSelectedDate(targetDate)
    setExistingId(null)
    existingIdRef.current = null
    setTitle?.('')
    setWeather(null)
    setMood(null)
    setIsFavorite(false)
    setTags([])
    previousTagsRef.current = []
    setOriginalContent('')
  }

  const applyLoadedDiary = (
    diary: {
      id?: number | null
      title?: string | null
      content: string
      tags?: string | string[] | null
      tagColors?: string | Record<string, number> | null
      date: Date
      weather?: string | null
      mood?: string | null
      isFavorite?: boolean
    },
    templateConfig: DiaryTemplateConfig,
    now: Date,
    options?: {
      skipAppendBlock?: boolean
      markSavedAt?: Date
    }
  ) => {
    const parsedTags = parseDiaryTags(diary.tags)
    const entryTagColors = normalizeDiaryTagColorRegistry(diary.tagColors)
    setTagColorRegistry(entryTagColors)
    previousTagsRef.current = parsedTags
    originalTagsRef.current = parsedTags
    const diaryDate = normalizeDiaryCalendarDate(diary.date)
    loadedDateKeyRef.current = formatLocalDate(diaryDate)
    setExistingId(diary.id ?? null)
    existingIdRef.current = diary.id ?? null
    selectedDateRef.current = diaryDate
    setSelectedDate(diaryDate)
    setTitle?.(normalizeDiaryTitle(diary.title) || '')
    setWeather(diary.weather || null)
    setMood(diary.mood || null)
    setIsFavorite(diary.isFavorite || false)

    if (isAppendMode && !options?.skipAppendBlock) {
      const safeExisting = isLikelyEditorBundleLeak(diary.content || '') ? '' : diary.content || ''
      const composedExisting = composeDiaryEditorContent(safeExisting, parsedTags)
      const timeMark = resolveDiaryAppendBlock(templateConfig, now)
      const composed = joinDiaryContentWithAppendBlock(composedExisting, timeMark)
      const { tags: editorTags } = parseDiaryEditorContent(composedExisting)
      if (latestContentRef) latestContentRef.current = composed
      setContent(composed)
      setExternalContentRevision?.((rev) => rev + 1)
      setOriginalContent(composedExisting.trimEnd())
      savedEditorSnapshotRef.current = {
        body: parseDiaryEditorContent(composed).body,
        tags: editorTags.join(',')
      }
      metadataDirtyRef.current = false
      setIsDirty(false)
      isDirtyRef.current = false
      setTags(editorTags)
      previousTagsRef.current = editorTags
    } else {
      const safeContent = isLikelyEditorBundleLeak(diary.content) ? '' : diary.content
      if (safeContent !== diary.content) {
        toast.showError(
          t('diary.content_corrupted_hint', '日记正文异常，已阻止加载损坏内容，请从备份恢复')
        )
      }
      const composed = composeDiaryEditorContent(safeContent, parsedTags)
      const { tags: editorTags } = parseDiaryEditorContent(composed)
      if (latestContentRef) latestContentRef.current = composed
      setContent(composed)
      setExternalContentRevision?.((rev) => rev + 1)
      setOriginalContent(safeContent)
      savedEditorSnapshotRef.current = {
        body: parseDiaryEditorContent(composed).body,
        tags: editorTags.join(',')
      }
      metadataDirtyRef.current = false
      setIsDirty(false)
      isDirtyRef.current = false
      setTags(editorTags)
      previousTagsRef.current = editorTags
      originalTagsRef.current = editorTags.length > 0 ? editorTags : parsedTags
    }

    if (options?.markSavedAt) {
      setLastSavedAt?.(options.markSavedAt)
    }
  }

  const applyRestoredDiary = (
    restored: Parameters<typeof applyLoadedDiary>[0] | null,
    fallbackPreview: {
      editorContent: string
      weather?: string
      mood?: string
      isFavorite?: boolean
    },
    restoredDate: Date
  ) => {
    if (isNewEntryModeRef) {
      isNewEntryModeRef.current = false
    }
    if (isFocusFragmentModeRef) {
      isFocusFragmentModeRef.current = false
    }
    const savedAt = new Date()
    if (restored) {
      applyLoadedDiary(restored, {}, savedAt, {
        skipAppendBlock: true,
        markSavedAt: savedAt
      })
      return
    }
    const normalizedDate = normalizeDiaryCalendarDate(restoredDate)
    const parsedPreview = parseDiaryEditorContent(fallbackPreview.editorContent)
    if (latestContentRef) latestContentRef.current = fallbackPreview.editorContent
    setContent(fallbackPreview.editorContent)
    setExternalContentRevision?.((rev) => rev + 1)
    setOriginalContent(parsedPreview.body)
    setTags(parsedPreview.tags)
    previousTagsRef.current = parsedPreview.tags
    originalTagsRef.current = parsedPreview.tags
    savedEditorSnapshotRef.current = {
      body: parsedPreview.body,
      tags: parsedPreview.tags.join(',')
    }
    setWeather(fallbackPreview.weather || null)
    setMood(fallbackPreview.mood || null)
    setIsFavorite(Boolean(fallbackPreview.isFavorite))
    loadedDateKeyRef.current = formatLocalDate(normalizedDate)
    selectedDateRef.current = normalizedDate
    setSelectedDate(normalizedDate)
    metadataDirtyRef.current = false
    setIsDirty(false)
    isDirtyRef.current = false
    setLastSavedAt?.(savedAt)
  }

  return { initBlankDiaryEntry, applyLoadedDiary, applyRestoredDiary }
}

export async function loadMobileDiaryEditorEntry(params: {
  id?: string
  date?: string
  isNewEntryMode: boolean
  services: {
    settingsManager: { get: <T>(key: string) => Promise<T | null | undefined> }
    diaryService: {
      findById: (
        id: number
      ) => Promise<
        | Parameters<ReturnType<typeof createDiaryEditorLifecycleHandlers>['applyLoadedDiary']>[0]
        | null
      >
      findByDate: (
        date: Date
      ) => Promise<
        | Parameters<ReturnType<typeof createDiaryEditorLifecycleHandlers>['applyLoadedDiary']>[0]
        | null
      >
    }
  }
  parseDateStr: (raw: string) => Date
  normalizeDiaryCalendarDate: (date: Date) => Date
  initBlankDiaryEntry: (templateConfig: DiaryTemplateConfig, now: Date, targetDate: Date) => void
  applyLoadedDiary: ReturnType<typeof createDiaryEditorLifecycleHandlers>['applyLoadedDiary']
  onTemplateConfigLoaded?: (templateConfig: DiaryTemplateConfig) => void
  captureBeforeEditSnapshot: (
    diary: NonNullable<
      Parameters<ReturnType<typeof createDiaryEditorLifecycleHandlers>['applyLoadedDiary']>[0]
    >
  ) => void
}): Promise<void> {
  const {
    id,
    date,
    isNewEntryMode,
    services,
    parseDateStr: parseDate,
    normalizeDiaryCalendarDate,
    initBlankDiaryEntry,
    applyLoadedDiary,
    onTemplateConfigLoaded,
    captureBeforeEditSnapshot
  } = params
  const templateConfig =
    (await services.settingsManager.get<DiaryTemplateConfig>('diary_template_config')) || {}
  onTemplateConfigLoaded?.(templateConfig)
  const now = new Date()

  if (id) {
    const diary = await services.diaryService.findById(Number(id))
    if (diary) {
      applyLoadedDiary(diary, templateConfig, now)
      captureBeforeEditSnapshot(diary)
    }
    return
  }

  if (isNewEntryMode) {
    const targetDate = date
      ? normalizeDiaryCalendarDate(parseDate(date))
      : normalizeDiaryCalendarDate(now)
    initBlankDiaryEntry(templateConfig, now, targetDate)
    return
  }

  if (date) {
    const existing = await services.diaryService.findByDate(parseDate(date))
    if (existing) {
      applyLoadedDiary(existing, templateConfig, now)
      captureBeforeEditSnapshot(existing)
    } else {
      initBlankDiaryEntry(templateConfig, now, normalizeDiaryCalendarDate(parseDate(date)))
    }
    return
  }

  initBlankDiaryEntry(templateConfig, now, normalizeDiaryCalendarDate(now))
}

export async function handleMobileDiarySaveFailure(params: {
  error: unknown
  t: TFunction
  dialog: {
    confirm: (message: string, options?: { confirmText?: string }) => Promise<boolean>
  }
  toast: ToastApi
  requestStorage: () => Promise<boolean> | void
}): Promise<void> {
  const { error, t, dialog, toast, requestStorage } = params
  const msg = error instanceof Error ? error.message : String(error)
  if (
    isExternalStorageRequiredError(error) ||
    msg.includes('expo-file-system') ||
    msg.includes(t('auto.apps.mobile.src.screens.DiaryScreen.DiaryEditorScreen.L360', '原生存储'))
  ) {
    const openSettings = await dialog.confirm(
      msg.includes('pnpm dev:mobile:clear') ? msg : t('storage.all_files_access_settings_hint'),
      { confirmText: t('settings.check_storage_permission') }
    )
    if (openSettings) void requestStorage()
    return
  }
  if (msg.includes('BaiShou_Root') && msg.includes('externalMakeDirectory')) {
    toast.showError(msg)
    return
  }
  console.error('Failed to save diary:', error)
  toast.showError(msg || t('diary.save_failed').replace(/[:：]?\s*\$e/g, ''))
}

export function buildMobileDiarySaveRequest(params: {
  liveContent: string
  title?: string
  targetDate: Date
  tagColorRegistry: DiaryTagColorRegistry
  weather: string | null
  mood: string | null
  isFavorite: boolean
  isNewEntryMode: boolean
  isFocusFragmentMode?: boolean
  existingId: number | null
  loadedDateKey: string | null
  existingDiary?: DiaryAppendExistingMetaLike | null
  templateConfig?: DiaryTemplateConfig | null
  now?: Date
}) {
  const { tags: parsedTags, body: rawBody } = parseDiaryEditorContent(params.liveContent)
  const entryTagColors = pickEntryTagColors(parsedTags, params.tagColorRegistry)
  const saveId =
    !params.isNewEntryMode &&
    !params.isFocusFragmentMode &&
    params.existingId !== null &&
    params.loadedDateKey === formatLocalDate(params.targetDate)
      ? params.existingId
      : null

  const isAppendSave = saveId === null
  const body =
    params.isFocusFragmentMode && isAppendSave
      ? prepareDiaryFocusFragmentBody(rawBody, params.templateConfig, params.now)
      : rawBody
  const isEmptyFocusFragment = Boolean(params.isFocusFragmentMode && isAppendSave && !body)

  const safeMeta = isAppendSave
    ? resolveDiaryAppendSafeMetadata({
        title: params.title,
        weather: params.weather,
        mood: params.mood,
        isFavorite: params.isFavorite,
        existing: params.existingDiary
      })
    : {
        title: normalizeDiaryTitle(params.title) ?? '',
        weather: params.weather || undefined,
        mood: params.mood || undefined,
        isFavorite: params.isFavorite
      }

  return {
    saveId,
    parsedTags,
    body,
    isEmptyFocusFragment,
    input: {
      title: safeMeta.title ?? '',
      content: body,
      tagColors: Object.keys(entryTagColors).length > 0 ? entryTagColors : undefined,
      date: params.targetDate,
      weather: safeMeta.weather,
      mood: safeMeta.mood,
      isFavorite: safeMeta.isFavorite
    }
  }
}
