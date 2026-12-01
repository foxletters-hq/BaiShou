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
  buildDiarySavePayload,
  createDiaryInitialStateRecord,
  isDiaryMetadataDirty,
  isDiarySnapshotDirty,
  normalizeLoadedDiaryEntry,
  useDialog,
  useToast,
  type DiaryEditorInitialState
} from '@baishou/ui'
import { promptDiaryEditorLeaveDecision } from './diary-editor-leave.util'
import { useDiaryEditorDirtyState } from './useDiaryEditorDirtyState'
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

  const parseInitialDate = useCallback((): Date => {
    if (!dateStr || dateStr === 'new') {
      return safeParseDate(searchParams.get('date') ?? undefined)
    }
    return safeParseDate(dateStr)
  }, [dateStr, searchParams])

  const [selectedDate, setSelectedDate] = useState<Date>(() => parseInitialDate())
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
  const stateSnapshotRef = useRef({
    content: '',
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
    latestContentRef.current = content
    stateSnapshotRef.current = {
      content,
      selectedDate,
      weather,
      mood,
      isFavorite,
      mediaPaths
    }
  }, [content, selectedDate, weather, mood, isFavorite, mediaPaths, latestContentRef])

  const loadTemplateConfig = useCallback(async (): Promise<DiaryTemplateConfig> => {
    try {
      const api = (window as any).api?.settings
      if (api?.getDiaryTemplateConfig) return (await api.getDiaryTemplateConfig()) || {}
    } catch (e) {
      logger.warn('Failed to load diary template config', { error: e })
    }
    return {}
  }, [])

  const fetchAttachmentDir = useCallback(async (date: Date): Promise<string> => {
    try {
      const api = (window as any).api?.diary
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
      setWeather(loaded.weather)
      setMood(loaded.mood)
      setIsFavorite(loaded.isFavorite)
      setMediaPaths(loaded.mediaPaths)
      syncCleanContent(nextContent)
      if (markSavedNow) setLastSavedAt(new Date())
      initialStateRef.current = createDiaryInitialStateRecord({
        content: nextContent,
        selectedDate: targetDate,
        weather: loaded.weather,
        mood: loaded.mood,
        isFavorite: loaded.isFavorite,
        mediaPaths: loaded.mediaPaths
      })
    },
    [syncCleanContent]
  )

  useEffect(() => {
    let cancelled = false

    const emptyLoadedEntry = (composedContent: string) => ({
      id: null,
      composedContent,
      weather: '',
      mood: '',
      isFavorite: false,
      mediaPaths: [] as string[]
    })

    const initEditor = async () => {
      setIsLoading(true)
      setLastSavedAt(null)
      const initialDate = parseInitialDate()
      const api = typeof window !== 'undefined' ? (window as any).api?.diary : undefined

      if (!dateStr || dateStr === 'new') {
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

      if (api) {
        try {
          const [templateConfig, diary, attPath] = await Promise.all([
            loadTemplateConfig(),
            api.findByDate(dateStr),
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

  const selectedYearMonthKey = `${selectedDate.getFullYear()}-${String(selectedDate.getMonth() + 1).padStart(2, '0')}`
  const lastFetchedAttachmentYmRef = useRef<string>('')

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
      savePhase,
      savePhaseRef,
      initialStateRef,
      latestContentRef,
      stateSnapshotRef,
      applyLoadedEntry,
      onAttachmentRefresh: triggerImageRefresh
    })

  const autoSave = useCallback(
    async (newContent: string) => {
      const currentId = diaryIdRef.current
      if (!/\S/.test(newContent) && !currentId) return
      try {
        const api = typeof window !== 'undefined' ? (window as any).api?.diary : undefined
        const snapshot = {
          content: newContent,
          selectedDate,
          weather,
          mood,
          isFavorite,
          mediaPaths
        }
        if (api) {
          const { selectedDateStr, payload } = buildDiarySavePayload(snapshot)
          const saved = await api.save(currentId, payload)
          let resolvedId: number | null = saved?.id ?? currentId
          if (!resolvedId && typeof api.findByDate === 'function') {
            const persisted = await api.findByDate(selectedDateStr)
            resolvedId = persisted?.id ?? null
          }
          if (resolvedId && resolvedId !== diaryIdRef.current) {
            diaryIdRef.current = resolvedId
            setDiaryId(resolvedId)
          }
        }
        clearDirtyCompareTimer()
        latestContentRef.current = newContent
        setIsDirty(false)
        clearRemoteUpdate()
        setLastSavedAt(new Date())
        initialStateRef.current = createDiaryInitialStateRecord(snapshot)
      } catch (e: unknown) {
        logger.error('Diary save failed', { error: e })
        throw e
      }
    },
    [
      selectedDate,
      weather,
      mood,
      isFavorite,
      mediaPaths,
      clearDirtyCompareTimer,
      clearRemoteUpdate,
      latestContentRef,
      setIsDirty
    ]
  )

  const goBackToSidebar = useCallback(() => {
    const lastNav = sessionStorage.getItem('desktop_last_nav')
    navigate(lastNav && lastNav !== '/diary' ? lastNav : '/diary')
  }, [navigate])

  const formatSaveError = useCallback(
    (err: unknown) => {
      const msg = err instanceof Error ? err.message.trim() : ''
      if (msg) return msg
      return t('diary.save_failed', '保存失败：$e')
        .replace(/[:：]\s*\$e$/, '')
        .replace('$e', '')
    },
    [t]
  )

  const performInPlaceSave = useCallback(
    async (overrideContent?: string) => {
      if (savePhaseRef.current !== 'idle') return
      const targetContent =
        typeof overrideContent === 'string' ? overrideContent : latestContentRef.current
      savePhaseRef.current = 'saving'
      setSavePhase('saving')
      try {
        await autoSave(targetContent)
        toast.showSuccess(t('common.saved', '已保存'))
      } catch (e: unknown) {
        toast.showError(formatSaveError(e))
      } finally {
        savePhaseRef.current = 'idle'
        setSavePhase('idle')
      }
    },
    [autoSave, formatSaveError, latestContentRef, t, toast]
  )

  const currentMeta = { selectedDate, weather, mood, isFavorite, mediaPaths }

  const handleBack = async () => {
    if (savePhaseRef.current !== 'idle') return
    if (isDiarySnapshotDirty(initialStateRef.current, latestContentRef.current, currentMeta)) {
      const decision = await promptDiaryEditorLeaveDecision(dialog, t)
      if (decision === 'stay') return
      if (decision === 'save-and-leave') {
        savePhaseRef.current = 'saving'
        setSavePhase('saving')
        try {
          await autoSave(latestContentRef.current)
          savePhaseRef.current = 'leaving'
          setSavePhase('leaving')
          await new Promise((resolve) => setTimeout(resolve, 240))
          goBackToSidebar()
        } catch (e: unknown) {
          toast.showError(formatSaveError(e))
          savePhaseRef.current = 'idle'
          setSavePhase('idle')
        }
        return
      }
    }
    goBackToSidebar()
  }

  const hasUnsavedChanges =
    !isLoading &&
    (isDirty ||
      (initialStateRef.current
        ? isDiaryMetadataDirty(initialStateRef.current, currentMeta)
        : false))

  const flushForExternalSync = useCallback(async (): Promise<boolean> => {
    if (savePhaseRef.current !== 'idle') return false
    savePhaseRef.current = 'saving'
    setSavePhase('saving')
    try {
      await autoSave(latestContentRef.current)
      return true
    } catch (e: unknown) {
      toast.showError(formatSaveError(e))
      return false
    } finally {
      savePhaseRef.current = 'idle'
      setSavePhase('idle')
    }
  }, [autoSave, formatSaveError, latestContentRef, toast])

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

  const applyRestoredEntry = useCallback(
    (
      restoredRaw: unknown,
      fallback: { editorContent: string; weather?: string; mood?: string; isFavorite?: boolean },
      targetDate: Date
    ) => {
      const nextLoaded =
        restoredRaw && typeof restoredRaw === 'object'
          ? normalizeLoadedDiaryEntry(restoredRaw as Record<string, unknown>)
          : {
              id: diaryIdRef.current,
              composedContent: fallback.editorContent,
              weather: fallback.weather ?? weather,
              mood: fallback.mood ?? mood,
              isFavorite: fallback.isFavorite ?? isFavorite,
              mediaPaths
            }
      clearRemoteUpdate()
      applyLoadedEntry(nextLoaded, targetDate, undefined, true)
    },
    [weather, mood, isFavorite, mediaPaths, applyLoadedEntry, clearRemoteUpdate]
  )

  return {
    t,
    isLoading,
    attachmentBasePath,
    imageRefreshRevision,
    content,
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
    handleBack,
    handleSave: performInPlaceSave,
    handleQuickSave: performInPlaceSave,
    applyRestoredEntry,
    goBackToSidebar,
    setSelectedDate,
    setWeather,
    setMood,
    setIsFavorite,
    setMediaPaths,
    setIsDirty
  }
}
