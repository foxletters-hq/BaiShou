import { useState, useEffect, useRef, useCallback } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  formatLocalDate,
  safeParseDate,
  logger,
  joinDiaryContentWithAppendBlock,
  resolveDiaryAppendBlock,
  resolveDiaryNewEntryContent,
  type DiaryTemplateConfig
} from '@baishou/shared'
import {
  createDiaryInitialStateRecord,
  isDiaryMetadataDirty,
  normalizeLoadedDiaryEntry,
  useDialog,
  useToast,
  type DiaryEditorInitialState
} from '@baishou/ui'
import { getDesktopDiaryApi, getDesktopSettingsTemplateApi } from './diary-editor-save.util'
import { useDiaryEditorDirtyState } from './useDiaryEditorDirtyState'
import { useDiaryEditorPersistence } from './useDiaryEditorPersistence'
import { useDiaryRemoteUpdateSync } from './useDiaryRemoteUpdateSync'
import { registerActiveDiaryEditorSyncBridge } from '../../../lib/active-diary-editor-sync-bridge'

export function useDiaryEditorPage() {
  const { t } = useTranslation()
  const { dateStr } = useParams()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const toast = useToast()
  const dialog = useDialog()

  const isAppendMode = searchParams.get('append') === '1'
  const isNewEntryRoute = !dateStr || dateStr === 'new'
  const isFocusFragmentMode = isNewEntryRoute && searchParams.get('focus') === '1'

  const parseInitialDate = useCallback((): Date => {
    if (!dateStr || dateStr === 'new') {
      return safeParseDate(searchParams.get('date') ?? undefined)
    }
    return safeParseDate(dateStr)
  }, [dateStr, searchParams])

  const [selectedDate, setSelectedDate] = useState<Date>(() => parseInitialDate())
  const [title, setTitle] = useState('')
  const [isGeneratingTitle, setIsGeneratingTitle] = useState(false)
  const [weather, setWeather] = useState('')
  const [mood, setMood] = useState('')
  const [isFavorite, setIsFavorite] = useState(false)
  const [diaryId, setDiaryId] = useState<number | null>(null)
  const [mediaPaths, setMediaPaths] = useState<string[]>([])
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [attachmentBasePath, setAttachmentBasePath] = useState('')
  const [imageRefreshRevision, setImageRefreshRevision] = useState(0)
  const [savePhase, setSavePhase] = useState<'idle' | 'saving' | 'leaving'>('idle')
  const triggerImageRefresh = useCallback(() => {
    setImageRefreshRevision((n) => n + 1)
  }, [])

  const initialStateRef = useRef<DiaryEditorInitialState | null>(null)
  const {
    content,
    isDirty,
    setIsDirty,
    latestContentRef,
    getLatestContent,
    clearDirtyCompareTimer,
    syncCleanContent,
    handleContentChange
  } = useDiaryEditorDirtyState(initialStateRef)
  const diaryIdRef = useRef<number | null>(null)
  const savePhaseRef = useRef<'idle' | 'saving' | 'leaving'>('idle')
  const savingRef = useRef(false)
  const leavingRef = useRef(false)
  const isFocusFragmentModeRef = useRef(isFocusFragmentMode)
  const templateConfigRef = useRef<DiaryTemplateConfig>({})
  const stateSnapshotRef = useRef({
    content: '',
    title: '',
    selectedDate: parseInitialDate(),
    weather: '',
    mood: '',
    isFavorite: false,
    mediaPaths: [] as string[]
  })

  useEffect(() => {
    diaryIdRef.current = diaryId
  }, [diaryId])

  useEffect(() => {
    savePhaseRef.current = savePhase
  }, [savePhase])

  useEffect(() => {
    isFocusFragmentModeRef.current = isFocusFragmentMode
  }, [isFocusFragmentMode])

  useEffect(() => {
    latestContentRef.current = content
    stateSnapshotRef.current = {
      content,
      title,
      selectedDate,
      weather,
      mood,
      isFavorite,
      mediaPaths
    }
  }, [content, title, selectedDate, weather, mood, isFavorite, mediaPaths, latestContentRef])

  const loadTemplateConfig = useCallback(async (): Promise<DiaryTemplateConfig> => {
    try {
      const api = getDesktopSettingsTemplateApi()
      if (api?.getDiaryTemplateConfig) {
        const cfg = (await api.getDiaryTemplateConfig()) || {}
        templateConfigRef.current = cfg
        return cfg
      }
    } catch (e) {
      logger.warn('Failed to load diary template config', { error: e })
    }
    templateConfigRef.current = {}
    return {}
  }, [])

  const fetchAttachmentDir = useCallback(async (date: Date): Promise<string> => {
    try {
      const api = getDesktopDiaryApi()
      if (!api?.getAttachmentDir) return ''
      const result = await api.getAttachmentDir(formatLocalDate(date))
      return result?.success && result.path ? result.path : ''
    } catch (e) {
      logger.warn('Failed to load diary attachment dir', { error: e })
      return ''
    }
  }, [])

  const applyLoadedEntry = useCallback(
    (
      loaded: {
        id: number | null
        title: string
        composedContent: string
        weather: string
        mood: string
        isFavorite: boolean
        mediaPaths: string[]
      },
      targetDate: Date,
      overrideContent?: string,
      markSavedNow = false
    ) => {
      const nextContent = overrideContent ?? loaded.composedContent
      diaryIdRef.current = loaded.id
      setDiaryId(loaded.id)
      setTitle(loaded.title)
      setWeather(loaded.weather)
      setMood(loaded.mood)
      setIsFavorite(loaded.isFavorite)
      setMediaPaths(loaded.mediaPaths)
      syncCleanContent(nextContent)
      if (markSavedNow) setLastSavedAt(new Date())
      initialStateRef.current = createDiaryInitialStateRecord({
        content: nextContent,
        title: loaded.title,
        selectedDate: targetDate,
        weather: loaded.weather,
        mood: loaded.mood,
        isFavorite: loaded.isFavorite,
        mediaPaths: loaded.mediaPaths
      })
    },
    [syncCleanContent]
  )

  const selectedYearMonthKey = `${selectedDate.getFullYear()}-${String(selectedDate.getMonth() + 1).padStart(2, '0')}`
  const lastFetchedAttachmentYmRef = useRef<string>('')

  useEffect(() => {
    let cancelled = false

    const emptyLoadedEntry = (composedContent: string) => ({
      id: null,
      title: '',
      composedContent,
      weather: '',
      mood: '',
      isFavorite: false,
      mediaPaths: [] as string[]
    })

    const initEditor = async () => {
      setIsLoading(true)
      setLastSavedAt(null)
      savingRef.current = false
      leavingRef.current = false
      savePhaseRef.current = 'idle'
      setSavePhase('idle')
      const initialDate = parseInitialDate()
      const api = getDesktopDiaryApi()

      if (isNewEntryRoute) {
        const [templateConfig, attPath] = await Promise.all([
          loadTemplateConfig(),
          fetchAttachmentDir(initialDate)
        ])
        if (cancelled) return
        if (attPath) {
          lastFetchedAttachmentYmRef.current = `${initialDate.getFullYear()}-${String(initialDate.getMonth() + 1).padStart(2, '0')}`
        }
        setAttachmentBasePath(attPath)
        const initialContent = resolveDiaryNewEntryContent(templateConfig, new Date())
        applyLoadedEntry(emptyLoadedEntry(initialContent), initialDate)
        setIsLoading(false)
        return
      }

      if (api?.findByDate) {
        try {
          const [templateConfig, diary, attPath] = await Promise.all([
            loadTemplateConfig(),
            api.findByDate(dateStr!),
            fetchAttachmentDir(initialDate)
          ])
          if (cancelled) return
          if (attPath) {
            lastFetchedAttachmentYmRef.current = `${initialDate.getFullYear()}-${String(initialDate.getMonth() + 1).padStart(2, '0')}`
          }
          setAttachmentBasePath(attPath)

          const now = new Date()
          if (diary) {
            const loaded = normalizeLoadedDiaryEntry(diary)
            const initialContent = isAppendMode
              ? joinDiaryContentWithAppendBlock(
                  loaded.composedContent,
                  resolveDiaryAppendBlock(templateConfig, now)
                )
              : loaded.composedContent
            applyLoadedEntry(loaded, initialDate, initialContent)
          } else {
            const initialContent = resolveDiaryNewEntryContent(templateConfig, now)
            applyLoadedEntry(emptyLoadedEntry(initialContent), initialDate)
          }
        } catch (e: unknown) {
          logger.error('Failed to load diary', { error: e, dateStr })
          const fallbackConfig = await loadTemplateConfig()
          const fallback = resolveDiaryNewEntryContent(fallbackConfig, new Date())
          applyLoadedEntry(emptyLoadedEntry(fallback), initialDate)
        } finally {
          if (!cancelled) setIsLoading(false)
        }
      } else if (!cancelled) {
        setIsLoading(false)
      }
    }

    void initEditor()
    return () => {
      cancelled = true
    }
  }, [
    dateStr,
    isAppendMode,
    isNewEntryRoute,
    isFocusFragmentMode,
    parseInitialDate,
    loadTemplateConfig,
    fetchAttachmentDir,
    applyLoadedEntry
  ])

  // 编辑器挂载并完成首轮同步后，以实际展示状态作为「未修改」基线
  useEffect(() => {
    if (isLoading) return
    let cancelled = false
    let rafId = 0

    const commitBaseline = () => {
      if (cancelled) return
      clearDirtyCompareTimer()
      const snap = stateSnapshotRef.current
      initialStateRef.current = createDiaryInitialStateRecord({
        content: latestContentRef.current,
        title: snap.title,
        selectedDate: snap.selectedDate,
        weather: snap.weather,
        mood: snap.mood,
        isFavorite: snap.isFavorite,
        mediaPaths: snap.mediaPaths
      })
      setIsDirty(false)
    }

    rafId = requestAnimationFrame(() => {
      rafId = requestAnimationFrame(commitBaseline)
    })

    return () => {
      cancelled = true
      cancelAnimationFrame(rafId)
    }
  }, [isLoading, dateStr, isAppendMode, clearDirtyCompareTimer, latestContentRef, setIsDirty])

  useEffect(() => {
    if (isLoading) return
    if (lastFetchedAttachmentYmRef.current === selectedYearMonthKey && attachmentBasePath) {
      return
    }
    let cancelled = false
    void fetchAttachmentDir(selectedDate).then((attPath) => {
      if (cancelled || !attPath) return
      lastFetchedAttachmentYmRef.current = selectedYearMonthKey
      setAttachmentBasePath((prev) => (prev === attPath ? prev : attPath))
    })
    return () => {
      cancelled = true
    }
  }, [isLoading, selectedYearMonthKey, selectedDate, attachmentBasePath, fetchAttachmentDir])

  const { hasRemoteUpdate, clearRemoteUpdate, reloadRemoteUpdate, dismissRemoteUpdate } =
    useDiaryRemoteUpdateSync({
      isLoading,
      disabled: isFocusFragmentMode,
      savePhase,
      savePhaseRef,
      initialStateRef,
      latestContentRef,
      stateSnapshotRef,
      applyLoadedEntry,
      onAttachmentRefresh: triggerImageRefresh
    })

  const goBackToSidebar = useCallback(() => {
    const lastNav = sessionStorage.getItem('desktop_last_nav')
    navigate(lastNav && lastNav !== '/diary' ? lastNav : '/diary')
  }, [navigate])

  const { performInPlaceSave, handleBack, flushForExternalSync } = useDiaryEditorPersistence({
    t,
    title,
    selectedDate,
    weather,
    mood,
    isFavorite,
    mediaPaths,
    diaryIdRef,
    savePhaseRef,
    savingRef,
    leavingRef,
    isFocusFragmentModeRef,
    templateConfigRef,
    initialStateRef,
    latestContentRef,
    setDiaryId,
    setSavePhase,
    setIsDirty,
    setLastSavedAt,
    clearDirtyCompareTimer,
    clearRemoteUpdate,
    applyLoadedEntry,
    goBackToSidebar,
    toast,
    dialog
  })

  const currentMeta = { title, selectedDate, weather, mood, isFavorite, mediaPaths }
  const hasUnsavedChanges =
    !isLoading &&
    (isDirty ||
      (initialStateRef.current
        ? isDiaryMetadataDirty(initialStateRef.current, currentMeta)
        : false))

  useEffect(() => {
    registerActiveDiaryEditorSyncBridge({
      isDirty: hasUnsavedChanges,
      flushSave: flushForExternalSync
    })
  }, [hasUnsavedChanges, flushForExternalSync])

  useEffect(() => {
    return () => {
      registerActiveDiaryEditorSyncBridge(null)
    }
  }, [])

  const handleGenerateTitle = useCallback(async () => {
    if (isGeneratingTitle) return
    const liveContent = getLatestContent()
    if (!liveContent.trim()) {
      toast.showWarning(t('diary.ai_title_empty_content', '先写点正文再让 AI 总结标题吧'))
      return
    }
    const api = getDesktopDiaryApi()
    if (!api?.generateTitle) return
    setIsGeneratingTitle(true)
    try {
      const res = await api.generateTitle({
        content: liveContent,
        dateStr: formatLocalDate(stateSnapshotRef.current.selectedDate)
      })
      if (res?.ok && res.title) {
        setTitle(res.title)
        return
      }
      if (res?.code === 'NO_MODEL') {
        toast.showWarning(
          t('diary.ai_title_no_model', '请先在设置「全局默认模型」中配置默认命名与日记标题模型')
        )
        return
      }
      if (res?.code === 'EMPTY_CONTENT') {
        toast.showWarning(t('diary.ai_title_empty_content', '先写点正文再让 AI 总结标题吧'))
        return
      }
      toast.showError(res?.error || t('diary.ai_title_failed', '生成标题失败，请稍后重试'))
    } catch (e: unknown) {
      logger.warn('Failed to generate diary title', { error: e })
      toast.showError(t('diary.ai_title_failed', '生成标题失败，请稍后重试'))
    } finally {
      setIsGeneratingTitle(false)
    }
  }, [getLatestContent, isGeneratingTitle, t, toast])

  const applyRestoredEntry = useCallback(
    (
      restoredRaw: unknown,
      fallback: { editorContent: string; weather?: string; mood?: string; isFavorite?: boolean },
      targetDate: Date
    ) => {
      isFocusFragmentModeRef.current = false
      const nextLoaded =
        restoredRaw && typeof restoredRaw === 'object'
          ? normalizeLoadedDiaryEntry(restoredRaw as Record<string, unknown>)
          : {
              id: diaryIdRef.current,
              title,
              composedContent: fallback.editorContent,
              weather: fallback.weather ?? weather,
              mood: fallback.mood ?? mood,
              isFavorite: fallback.isFavorite ?? isFavorite,
              mediaPaths
            }
      clearRemoteUpdate()
      applyLoadedEntry(nextLoaded, targetDate, undefined, true)
    },
    [title, weather, mood, isFavorite, mediaPaths, applyLoadedEntry, clearRemoteUpdate]
  )

  return {
    t,
    isLoading,
    attachmentBasePath,
    imageRefreshRevision,
    content,
    title,
    isGeneratingTitle,
    selectedDate,
    weather,
    mood,
    isFavorite,
    mediaPaths,
    lastSavedAt,
    isDirty: hasUnsavedChanges,
    isSaving: savePhase !== 'idle',
    savePhase,
    hasRemoteUpdate,
    reloadRemoteUpdate,
    dismissRemoteUpdate,
    getLatestContent,
    handleContentChange,
    handleGenerateTitle,
    handleBack,
    handleSave: performInPlaceSave,
    handleQuickSave: performInPlaceSave,
    applyRestoredEntry,
    goBackToSidebar,
    setTitle,
    setSelectedDate,
    setWeather,
    setMood,
    setIsFavorite,
    setMediaPaths,
    setIsDirty
  }
}
