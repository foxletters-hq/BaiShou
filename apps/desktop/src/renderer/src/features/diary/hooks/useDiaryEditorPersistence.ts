import {
  useCallback,
  useRef,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction
} from 'react'
import type { TFunction } from 'i18next'
import { formatLocalDate, logger, type DiaryTemplateConfig } from '@baishou/shared'
import {
  createDiaryInitialStateRecord,
  isDiarySnapshotDirty,
  type DiaryEditorInitialState,
  type NormalizedLoadedDiary
} from '@baishou/ui'
import { promptDiaryEditorLeaveDecision } from './diary-editor-leave.util'
import {
  getDesktopDiaryApi,
  prepareDesktopDiarySavePayload,
  resolveMergedDiaryToSyncBack,
  type DesktopRawDiaryRecord
} from './diary-editor-save.util'

export interface UseDiaryEditorPersistenceOptions {
  t: TFunction
  title: string
  selectedDate: Date
  weather: string
  mood: string
  isFavorite: boolean
  mediaPaths: string[]
  diaryIdRef: MutableRefObject<number | null>
  savePhaseRef: MutableRefObject<'idle' | 'saving' | 'leaving'>
  savingRef: MutableRefObject<boolean>
  leavingRef: MutableRefObject<boolean>
  isFocusFragmentModeRef: MutableRefObject<boolean>
  templateConfigRef: MutableRefObject<DiaryTemplateConfig>
  initialStateRef: MutableRefObject<DiaryEditorInitialState | null>
  latestContentRef: MutableRefObject<string>
  setDiaryId: Dispatch<SetStateAction<number | null>>
  setSavePhase: Dispatch<SetStateAction<'idle' | 'saving' | 'leaving'>>
  setIsDirty: Dispatch<SetStateAction<boolean>>
  setLastSavedAt: Dispatch<SetStateAction<Date | null>>
  clearDirtyCompareTimer: () => void
  clearRemoteUpdate: () => void
  applyLoadedEntry: (
    loaded: NormalizedLoadedDiary,
    targetDate: Date,
    overrideContent?: string,
    markSavedNow?: boolean
  ) => void
  goBackToSidebar: () => void
  toast: {
    showSuccess: (message: string) => void
    showError: (message: string) => void
    showWarning: (message: string) => void
  }
  dialog: Parameters<typeof promptDiaryEditorLeaveDecision>[0]
}

export function useDiaryEditorPersistence(options: UseDiaryEditorPersistenceOptions) {
  const {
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
  } = options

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

  const autoSave = useCallback(
    async (
      newContent: string,
      saveOpts?: { willLeave?: boolean }
    ): Promise<{ status: 'saved' | 'empty' | 'skipped'; mergedWithExisting: boolean }> => {
      const currentId = diaryIdRef.current
      const isFocusFragment = isFocusFragmentModeRef.current && currentId === null
      const willLeave = Boolean(saveOpts?.willLeave)

      try {
        const api = getDesktopDiaryApi()
        const snapshot = {
          content: newContent,
          title,
          selectedDate,
          weather,
          mood,
          isFavorite,
          mediaPaths
        }
        const selectedDateStr = formatLocalDate(selectedDate)
        const existingOnDisk: DesktopRawDiaryRecord | null =
          currentId === null && api?.findByDate
            ? await api.findByDate(selectedDateStr).catch(() => null)
            : null

        const prepared = prepareDesktopDiarySavePayload({
          snapshot,
          currentId,
          isFocusFragmentMode: isFocusFragment,
          existingOnDisk,
          templateConfig: templateConfigRef.current
        })

        if (prepared.emptyFocusFragment) {
          toast.showWarning(t('diary.focus_fragment_empty_hint', '请先写点内容再保存'))
          return { status: 'empty', mergedWithExisting: false }
        }
        if (prepared.skippedBlankNew) {
          return { status: 'skipped', mergedWithExisting: false }
        }

        const mergedWithExisting = Boolean(
          currentId === null && existingOnDisk?.content && /\S/.test(existingOnDisk.content)
        )

        let saved: DesktopRawDiaryRecord | null | undefined = null
        if (api?.save) {
          saved = await api.save(currentId, prepared.payload)
          if (!saved?.id && currentId === null && api.findByDate) {
            const persisted = await api.findByDate(prepared.selectedDateStr)
            if (persisted) {
              saved = saved ? { ...persisted, ...saved, id: persisted.id } : persisted
            }
          }
        }

        const resolvedId: number | null = saved?.id ?? currentId
        const mergedLoaded = !willLeave
          ? resolveMergedDiaryToSyncBack({
              currentId,
              submittedBody: prepared.submittedBody,
              saved
            })
          : null

        if (mergedLoaded) {
          isFocusFragmentModeRef.current = false
          clearRemoteUpdate()
          applyLoadedEntry(
            { ...mergedLoaded, id: mergedLoaded.id ?? resolvedId },
            selectedDate,
            undefined,
            true
          )
          return { status: 'saved', mergedWithExisting }
        }

        if (resolvedId && resolvedId !== diaryIdRef.current) {
          diaryIdRef.current = resolvedId
          setDiaryId(resolvedId)
        }
        clearDirtyCompareTimer()
        latestContentRef.current = newContent
        setIsDirty(false)
        clearRemoteUpdate()
        setLastSavedAt(new Date())
        initialStateRef.current = createDiaryInitialStateRecord(snapshot)
        return { status: 'saved', mergedWithExisting }
      } catch (e: unknown) {
        logger.error('Diary save failed', { error: e })
        throw e
      }
    },
    [
      title,
      selectedDate,
      weather,
      mood,
      isFavorite,
      mediaPaths,
      diaryIdRef,
      isFocusFragmentModeRef,
      templateConfigRef,
      applyLoadedEntry,
      clearDirtyCompareTimer,
      clearRemoteUpdate,
      initialStateRef,
      latestContentRef,
      setDiaryId,
      setIsDirty,
      setLastSavedAt,
      t,
      toast
    ]
  )

  const performInPlaceSave = useCallback(
    async (overrideContent?: string) => {
      if (savingRef.current || leavingRef.current || savePhaseRef.current !== 'idle') return
      const targetContent =
        typeof overrideContent === 'string' ? overrideContent : latestContentRef.current
      const leaveAfterFocusSave = isFocusFragmentModeRef.current && diaryIdRef.current === null
      savingRef.current = true
      savePhaseRef.current = 'saving'
      setSavePhase('saving')
      try {
        const result = await autoSave(targetContent, { willLeave: leaveAfterFocusSave })
        if (result.status !== 'saved') {
          savingRef.current = false
          savePhaseRef.current = 'idle'
          setSavePhase('idle')
          return
        }
        if (leaveAfterFocusSave) {
          leavingRef.current = true
          toast.showSuccess(
            result.mergedWithExisting
              ? t('diary.fragment_merged_toast', '已合并至今日日记')
              : t('common.saved', '已保存')
          )
          savePhaseRef.current = 'leaving'
          setSavePhase('leaving')
          await new Promise((resolve) => setTimeout(resolve, 240))
          goBackToSidebar()
          return
        }
        toast.showSuccess(t('common.saved', '已保存'))
        savingRef.current = false
        savePhaseRef.current = 'idle'
        setSavePhase('idle')
      } catch (e: unknown) {
        toast.showError(formatSaveError(e))
        savingRef.current = false
        leavingRef.current = false
        savePhaseRef.current = 'idle'
        setSavePhase('idle')
      }
    },
    [
      autoSave,
      diaryIdRef,
      formatSaveError,
      goBackToSidebar,
      isFocusFragmentModeRef,
      latestContentRef,
      leavingRef,
      savePhaseRef,
      savingRef,
      setSavePhase,
      t,
      toast
    ]
  )

  const currentMetaRef = useRef({ title, selectedDate, weather, mood, isFavorite, mediaPaths })
  currentMetaRef.current = { title, selectedDate, weather, mood, isFavorite, mediaPaths }

  const handleBack = useCallback(async () => {
    if (savingRef.current || leavingRef.current || savePhaseRef.current !== 'idle') return
    if (
      isDiarySnapshotDirty(
        initialStateRef.current,
        latestContentRef.current,
        currentMetaRef.current
      )
    ) {
      const decision = await promptDiaryEditorLeaveDecision(dialog, t)
      if (decision === 'stay') return
      if (decision === 'save-and-leave') {
        if (savingRef.current || leavingRef.current || savePhaseRef.current !== 'idle') return
        savingRef.current = true
        savePhaseRef.current = 'saving'
        setSavePhase('saving')
        try {
          const result = await autoSave(latestContentRef.current, { willLeave: true })
          if (result.status === 'empty') {
            savingRef.current = false
            savePhaseRef.current = 'idle'
            setSavePhase('idle')
            return
          }
          leavingRef.current = true
          savePhaseRef.current = 'leaving'
          setSavePhase('leaving')
          await new Promise((resolve) => setTimeout(resolve, 240))
          goBackToSidebar()
        } catch (e: unknown) {
          toast.showError(formatSaveError(e))
          savingRef.current = false
          leavingRef.current = false
          savePhaseRef.current = 'idle'
          setSavePhase('idle')
        }
        return
      }
    }
    goBackToSidebar()
  }, [
    autoSave,
    dialog,
    formatSaveError,
    goBackToSidebar,
    initialStateRef,
    latestContentRef,
    leavingRef,
    savePhaseRef,
    savingRef,
    setSavePhase,
    t,
    toast
  ])

  const flushForExternalSync = useCallback(async (): Promise<boolean> => {
    if (savingRef.current || leavingRef.current || savePhaseRef.current !== 'idle') return false
    savingRef.current = true
    savePhaseRef.current = 'saving'
    setSavePhase('saving')
    try {
      const result = await autoSave(latestContentRef.current, { willLeave: false })
      return result.status === 'saved'
    } catch (e: unknown) {
      toast.showError(formatSaveError(e))
      return false
    } finally {
      if (!leavingRef.current) {
        savingRef.current = false
        savePhaseRef.current = 'idle'
        setSavePhase('idle')
      }
    }
  }, [
    autoSave,
    formatSaveError,
    latestContentRef,
    leavingRef,
    savePhaseRef,
    savingRef,
    setSavePhase,
    toast
  ])

  return { performInPlaceSave, handleBack, flushForExternalSync }
}
