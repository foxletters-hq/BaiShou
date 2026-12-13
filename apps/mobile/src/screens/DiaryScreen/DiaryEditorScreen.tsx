import React, { useState, useEffect, useCallback, useRef } from 'react'
import { Keyboard, Animated } from 'react-native'
import { ScreenSafeArea } from '../../components/ScreenSafeArea'
import { useTranslation } from 'react-i18next'
import { useLocalSearchParams, useRouter, useNavigation } from 'expo-router'
import { useFocusEffect } from '@react-navigation/native'
import {
  DiaryEditor,
  type DiaryEditorHandle,
  ShimmerLoadingText,
  useNativeTheme,
  useDialog,
  useNativeToast
} from '@baishou/ui/native'
import {
  syncDiaryTagColorRegistry,
  formatLocalDate,
  parseDateStr,
  type DiaryTagColorRegistry,
  type DiaryTemplateConfig
} from '@baishou/shared'
import { useBaishou } from '../../providers/BaishouProvider'
import { useStoragePermission } from '../../hooks/useStoragePermission'
import { useAttachmentImageLoader } from '../../hooks/useAttachmentImageLoader'
import { useDiaryEditorWebViewSource } from '../../hooks/useDiaryEditorWebViewSource'
import { useMarkdownToolbarOrder } from '../../hooks/useMarkdownToolbarOrder'
import { useTTS } from '../../hooks/useTTS'
import { hydrateMobileDiaryHeadingColors, useMobileDiaryHeadingColorsStore } from '../../stores'
import { FullFileAccessGate } from '../../components/FullFileAccessGate'
import {
  areDiaryTagRegistriesEqual,
  areDiaryTagsEqual,
  createDiaryEditorLifecycleHandlers,
  loadMobileDiaryEditorEntry,
  parseDiaryEditorContentFast
} from './diary-editor-lifecycle.helpers'
import {
  useDiaryEditorAttachments,
  useDiaryEditorExitGuard,
  useDiaryEditorSaveAction
} from './useDiaryEditorAttachments'
import { useMobileDiaryEditorHistory } from './useMobileDiaryEditorHistory'
import {
  DiaryRemoteUpdateBanner,
  useMobileDiaryRemoteUpdateBanner
} from './components/DiaryRemoteUpdateBanner'
import { useMobileDiaryAiTitle } from './diary-ai-title.util'

const DIARY_TTS_PLAYBACK_ID = 'diary-editor'

export const DiaryEditorScreen: React.FC = () => {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()
  const dialog = useDialog()
  const toast = useNativeToast()
  const {
    id,
    date,
    append,
    focus,
    new: newParam
  } = useLocalSearchParams<{
    id?: string
    date?: string
    append?: string
    focus?: string
    new?: string
  }>()
  const router = useRouter()
  const navigation = useNavigation()
  const { services, dbReady, ecosystemResyncEpoch } = useBaishou()
  const { granted: storageGranted, request: requestStorage } = useStoragePermission()
  const { toolOrder, saveToolOrder } = useMarkdownToolbarOrder()
  const { ttsPlayingMsgId, handleTtsReadAloud } = useTTS()
  const headingColors = useMobileDiaryHeadingColorsStore((s) => s.headingColors)

  const [content, setContent] = useState('')
  const [title, setTitle] = useState('')
  const [externalContentRevision, setExternalContentRevision] = useState(0)
  const [tags, setTags] = useState<string[]>([])
  const [selectedDate, setSelectedDate] = useState(() => parseDateStr(formatLocalDate(new Date())))
  const selectedDateRef = useRef(selectedDate)
  const loadedDateKeyRef = useRef<string | null>(null)
  const existingIdRef = useRef<number | null>(null)
  const [weather, setWeather] = useState<string | null>(null)
  const [mood, setMood] = useState<string | null>(null)
  const [isFavorite, setIsFavorite] = useState(false)
  const [existingId, setExistingId] = useState<number | null>(null)
  const [, setOriginalContent] = useState('')
  const [loading, setLoading] = useState(true)
  const [savePhase, setSavePhase] = useState<'idle' | 'saving' | 'leaving'>('idle')
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null)
  const leaveOpacity = useRef(new Animated.Value(1)).current
  const [isDirty, setIsDirty] = useState(false)
  const isDirtyRef = useRef(false)
  const metadataDirtyRef = useRef(false)
  const savedEditorSnapshotRef = useRef<{ body: string; tags: string }>({ body: '', tags: '' })
  const originalTagsRef = useRef<string[]>([])
  const editorWebViewSource = useDiaryEditorWebViewSource()
  const [tagColorRegistry, setTagColorRegistry] = useState<DiaryTagColorRegistry>({})
  const previousTagsRef = useRef<string[]>([])
  const diaryEditorRef = useRef<DiaryEditorHandle>(null)
  const latestContentRef = useRef(content)
  latestContentRef.current = content

  const dismissEditorKeyboard = useCallback(() => {
    Keyboard.dismiss()
  }, [])

  useFocusEffect(
    useCallback(() => {
      return () => {
        dismissEditorKeyboard()
      }
    }, [dismissEditorKeyboard])
  )

  const handleReadAloud = useCallback(() => {
    void (async () => {
      const live = (await diaryEditorRef.current?.flushContent()) ?? latestContentRef.current
      await handleTtsReadAloud(live, DIARY_TTS_PLAYBACK_ID)
    })()
  }, [handleTtsReadAloud])

  const isAppendMode = append === '1'
  const isNewEntryMode = newParam === '1'
  const isFocusFragmentMode = isNewEntryMode && focus === '1'
  const isNewEntryModeRef = useRef(isNewEntryMode)
  const isFocusFragmentModeRef = useRef(isFocusFragmentMode)
  const templateConfigRef = useRef<DiaryTemplateConfig>({})
  isNewEntryModeRef.current = isNewEntryMode
  isFocusFragmentModeRef.current = isFocusFragmentMode
  selectedDateRef.current = selectedDate
  existingIdRef.current = existingId

  const normalizeDiaryCalendarDate = useCallback((date: Date) => {
    return parseDateStr(formatLocalDate(date))
  }, [])

  const handleDateChange = useCallback(
    (date: Date) => {
      const normalized = normalizeDiaryCalendarDate(date)
      const prevKey = formatLocalDate(selectedDateRef.current)
      const nextKey = formatLocalDate(normalized)
      if (prevKey === nextKey) return

      selectedDateRef.current = normalized
      setSelectedDate(normalized)
      metadataDirtyRef.current = true
      setIsDirty(true)
      isDirtyRef.current = true

      if (
        loadedDateKeyRef.current &&
        loadedDateKeyRef.current !== nextKey &&
        existingIdRef.current !== null
      ) {
        existingIdRef.current = null
        setExistingId(null)
      }
    },
    [normalizeDiaryCalendarDate]
  )

  const { initBlankDiaryEntry, applyLoadedDiary, applyRestoredDiary } =
    createDiaryEditorLifecycleHandlers({
      isAppendMode,
      normalizeDiaryCalendarDate,
      state: {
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
      },
      refs: {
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
      },
      t,
      toast
    })

  const currentDraft = { content, weather: weather || '', mood: mood || '', isFavorite }
  const draftSnapshotRef = useRef(currentDraft)
  draftSnapshotRef.current = currentDraft

  const {
    historyMaxSnapshots,
    captureSnapshot,
    handleChangeHistoryMaxSnapshots,
    handleLoadHistoryVersions,
    handlePreviewHistoryVersion,
    handleRestoreHistoryVersion,
    handleDeleteHistoryVersion,
    handleDeleteHistoryVersions
  } = useMobileDiaryEditorHistory({
    services,
    getCurrentDraft: () => ({
      ...draftSnapshotRef.current,
      content: latestContentRef.current
    }),
    onRestoredDiary: applyRestoredDiary
  })

  useEffect(() => {
    void hydrateMobileDiaryHeadingColors(services?.settingsManager)
  }, [services?.settingsManager])

  useEffect(() => {
    if (!dbReady || !services) return

    let cancelled = false
    setLoading(true)

    void loadMobileDiaryEditorEntry({
      id,
      date,
      isNewEntryMode,
      services,
      parseDateStr,
      normalizeDiaryCalendarDate,
      initBlankDiaryEntry,
      applyLoadedDiary,
      onTemplateConfigLoaded: (cfg) => {
        templateConfigRef.current = cfg
      },
      captureBeforeEditSnapshot: (entry) => {
        void captureSnapshot({
          date: entry.date,
          content: entry.content,
          tags: entry.tags,
          weather: entry.weather,
          mood: entry.mood,
          isFavorite: entry.isFavorite,
          reason: 'before-edit'
        })
      }
    })
      .catch((e) => {
        console.error('Failed to load diary:', e)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
    // initBlankDiaryEntry / applyLoadedDiary 使用稳定 setState + ref，勿放入 deps
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 见上
  }, [
    id,
    date,
    append,
    focus,
    newParam,
    dbReady,
    services,
    isAppendMode,
    isNewEntryMode,
    isFocusFragmentMode,
    normalizeDiaryCalendarDate
  ])

  const { performSaveInPlace, handleSave } = useDiaryEditorSaveAction({
    services,
    savePhase,
    setSavePhase,
    title,
    weather,
    mood,
    isFavorite,
    tagColorRegistry,
    templateConfigRef,
    diaryEditorRef,
    latestContentRef,
    selectedDateRef,
    isNewEntryModeRef,
    isFocusFragmentModeRef,
    existingIdRef,
    loadedDateKeyRef,
    savedEditorSnapshotRef,
    metadataDirtyRef,
    isDirtyRef,
    setExistingId,
    setContent,
    setIsDirty,
    setLastSavedAt,
    applySavedMergedDiary: (saved, savedAt) =>
      applyLoadedDiary(saved, {}, savedAt, { skipAppendBlock: true, markSavedAt: savedAt }),
    normalizeDiaryCalendarDate,
    captureSnapshot,
    dismissEditorKeyboard,
    leaveOpacity,
    router,
    t,
    dialog,
    toast,
    requestStorage
  })

  const handleEditorDirty = useCallback(() => {
    if (isDirtyRef.current) return
    isDirtyRef.current = true
    setIsDirty(true)
  }, [])

  const handleContentChange = useCallback((text: string) => {
    latestContentRef.current = text
    const { tags: parsedTags, body } = parseDiaryEditorContentFast(text)
    if (!areDiaryTagsEqual(previousTagsRef.current, parsedTags)) {
      setTagColorRegistry((prev) => {
        const next = syncDiaryTagColorRegistry(parsedTags, previousTagsRef.current, prev)
        previousTagsRef.current = parsedTags
        return areDiaryTagRegistriesEqual(prev, next) ? prev : next
      })
    }
    setContent(text)
    setTags((prev) => (areDiaryTagsEqual(prev, parsedTags) ? prev : parsedTags))
    const saved = savedEditorSnapshotRef.current
    const tagsKey = parsedTags.length > 0 ? parsedTags.join(',') : ''
    const contentUnchanged = saved.body === body && saved.tags === tagsKey
    const dirty = !contentUnchanged || metadataDirtyRef.current
    isDirtyRef.current = dirty
    setIsDirty((prev) => (prev === dirty ? prev : dirty))
  }, [])

  const markMetadataDirty = useCallback(() => {
    metadataDirtyRef.current = true
    isDirtyRef.current = true
    setIsDirty((prev) => (prev ? prev : true))
  }, [])

  const handleTagsChange = useCallback(
    (newTags: string[]) => {
      setTags((prev) => (areDiaryTagsEqual(prev, newTags) ? prev : newTags))
      markMetadataDirty()
    },
    [markMetadataDirty]
  )

  const handleMoodChange = useCallback(
    (newMood: string) => {
      setMood(newMood || null)
      markMetadataDirty()
    },
    [markMetadataDirty]
  )

  const handleWeatherChange = useCallback(
    (newWeather: string | null) => {
      setWeather(newWeather)
      markMetadataDirty()
    },
    [markMetadataDirty]
  )

  const handleFavoriteChange = useCallback(
    (newIsFavorite: boolean) => {
      setIsFavorite(newIsFavorite)
      markMetadataDirty()
    },
    [markMetadataDirty]
  )

  const handleTitleChange = useCallback(
    (nextTitle: string) => {
      setTitle(nextTitle)
      markMetadataDirty()
    },
    [markMetadataDirty]
  )

  const flushLatestContent = useCallback(
    async () => (await diaryEditorRef.current?.flushContent()) ?? latestContentRef.current,
    []
  )

  const { isGeneratingTitle, handleGenerateTitle } = useMobileDiaryAiTitle({
    settingsManager: services?.settingsManager,
    flushContent: flushLatestContent,
    selectedDateRef,
    onTitleGenerated: handleTitleChange,
    t,
    toast
  })

  const { loadImageUri } = useAttachmentImageLoader(services?.fileSystem)
  const {
    pickingImages,
    resolveAttachmentUrl,
    handlePickImages,
    handlePasteImages,
    handleShareImage
  } = useDiaryEditorAttachments({
    services,
    selectedDate,
    content,
    attachmentRefreshRevision: ecosystemResyncEpoch,
    loadImageUri,
    setIsDirty
  })

  const handlePasteUnsupportedFile = useCallback(() => {
    toast.showWarning(t('common.diary_image_only_toast', '日记仅支持插入图片文件'))
  }, [t, toast])

  const { handleBack } = useDiaryEditorExitGuard({
    navigation,
    dialog,
    router,
    t,
    isDirty,
    isDirtyRef,
    setIsDirty,
    dismissEditorKeyboard,
    onSaveAndLeave: async () => {
      await performSaveInPlace(true)
    }
  })

  const { hasRemoteUpdate, reloadRemoteUpdate, dismissRemoteUpdate } =
    useMobileDiaryRemoteUpdateBanner({
      ecosystemResyncEpoch,
      dbReady,
      loading,
      disabled: isFocusFragmentMode,
      savePhase,
      lastSavedAt,
      selectedDateRef,
      isDirtyRef,
      savedEditorSnapshotRef,
      findByDate: services?.diaryService
        ? (targetDate) => services.diaryService.findByDate(targetDate)
        : null,
      onApplyLoadedDiary: (disk) =>
        applyLoadedDiary(disk, {}, new Date(), { skipAppendBlock: true })
    })

  const isEditorReady = !loading && !!editorWebViewSource

  return (
    <ScreenSafeArea preset="screen" style={{ backgroundColor: colors.bgSurface }}>
      <FullFileAccessGate granted={storageGranted} onRequest={() => void requestStorage()}>
        {!isEditorReady ? (
          <ShimmerLoadingText
            visible
            mode="inline"
            label={t('diary.loading_diary', '正在加载日记…')}
            fadeInMs={0}
          />
        ) : (
          <Animated.View style={{ flex: 1, opacity: leaveOpacity }}>
            <DiaryRemoteUpdateBanner
              visible={hasRemoteUpdate}
              t={t}
              onReload={() => void reloadRemoteUpdate()}
              onDismiss={dismissRemoteUpdate}
            />
            <DiaryEditor
              ref={diaryEditorRef}
              content={content}
              title={title}
              onTitleChange={handleTitleChange}
              onGenerateTitle={handleGenerateTitle}
              isGeneratingTitle={isGeneratingTitle}
              externalContentRevision={externalContentRevision}
              attachmentRefreshRevision={ecosystemResyncEpoch}
              tags={tags}
              selectedDate={selectedDate}
              weather={weather || ''}
              mood={mood || ''}
              isFavorite={isFavorite}
              editorWebViewSource={editorWebViewSource}
              webViewActive
              onDirty={handleEditorDirty}
              onContentChange={handleContentChange}
              onTagsChange={handleTagsChange}
              tagColorRegistry={tagColorRegistry}
              onDateChange={handleDateChange}
              onWeatherChange={handleWeatherChange}
              onMoodChange={handleMoodChange}
              onFavoriteChange={handleFavoriteChange}
              onPickImages={handlePickImages}
              onPasteImages={handlePasteImages}
              onPasteUnsupportedFile={handlePasteUnsupportedFile}
              pickingImages={pickingImages}
              resolveAttachmentUrl={resolveAttachmentUrl}
              markdownToolbarOrder={toolOrder}
              onMarkdownToolbarOrderChange={saveToolOrder}
              onReadAloud={handleReadAloud}
              isTtsPlaying={ttsPlayingMsgId === DIARY_TTS_PLAYBACK_ID}
              onLoadHistoryVersions={handleLoadHistoryVersions}
              onPreviewHistoryVersion={handlePreviewHistoryVersion}
              onRestoreHistoryVersion={handleRestoreHistoryVersion}
              historyMaxSnapshots={historyMaxSnapshots}
              onChangeHistoryMaxSnapshots={handleChangeHistoryMaxSnapshots}
              onDeleteHistoryVersion={handleDeleteHistoryVersion}
              onDeleteHistoryVersions={handleDeleteHistoryVersions}
              isDirty={isDirty}
              lastSavedAt={lastSavedAt}
              headingColors={headingColors}
              onShareImage={handleShareImage}
              savePhase={savePhase}
              onSave={handleSave}
              onCancel={handleBack}
            />
          </Animated.View>
        )}
      </FullFileAccessGate>
    </ScreenSafeArea>
  )
}
