import { useTranslation } from 'react-i18next'
import React, {
  useState,
  useMemo,
  useEffect,
  useRef,
  useCallback,
  useContext,
  useSyncExternalStore
} from 'react'
import { useNavigate } from 'react-router-dom'
import { motion } from 'framer-motion'
import {
  EMPTY_PENDING_EMBED_COUNTS,
  isRagEmbedFeatureConfigured,
  shouldShowPendingEmbed,
  isStartupEmbedReminderEnabled,
  shouldShowPendingEmbedReminder,
  shouldShowPendingExtract,
  type GlobalModelsConfig,
  type PendingEmbedCounts,
  type RagConfig
} from '@baishou/shared'
import { useDiaryData } from './hooks/useDiaryData'
import { useStorageIndexing } from './hooks/useStorageIndexing'
import type { DiaryEntry } from './DiaryCard'
import { useSettingsStore, getDefaultRagConfig } from '@baishou/store'
import { useDialog, useToast } from '@baishou/ui'
import { DiaryAppBar } from './components/DiaryAppBar'
import { DiaryGrid } from './components/DiaryGrid'
import { DiaryTimelineList } from './components/DiaryTimelineList'
import { DiaryStatusBar } from './components/DiaryStatusBar'
import { PendingEmbedNotice } from './components/PendingEmbedNotice'
import {
  formatDiaryLocalDateKey,
  hydrateTruncatedDiaryEntries,
  isSameLocalDay,
  persistDiaryViewMode,
  readSavedDiaryViewMode,
  type DiaryViewMode,
  type HydratedDiaryContent
} from './utils/diary-card-meta.util'
import {
  mapRawEntriesToDiaryEntries,
  mergeHydratedDiaryEntries,
  persistDiaryPageSessionState,
  readSavedCurrentPage,
  readSavedFilterMoods,
  readSavedFilterWeathers,
  readSavedPageSize,
  readSavedSelectedMonth
} from './utils/diary-page-session.util'
import {
  getDesktopVaultScopeKey,
  subscribeDesktopVaultScope
} from '../../cache/desktop-vault-scope'
import { SETTINGS_HUB_PREFIX } from '../settings/settings-route.util'
import { getCachedRagActiveState, subscribeRagRuntime } from '../settings/rag-runtime-cache'
import { ragIndexingSnapshotFromState } from '../settings/rag-indexing-snapshot'
import { MainPageCacheActiveContext } from '../../layouts/main-page-cache.context'
import './DiaryPage.css'

export const DiaryPage: React.FC = () => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const toast = useToast()
  const dialog = useDialog()
  const isListPageActive = useContext(MainPageCacheActiveContext)
  const isListPageActiveRef = useRef(isListPageActive)
  isListPageActiveRef.current = isListPageActive
  const vaultScopeKey = useSyncExternalStore(subscribeDesktopVaultScope, getDesktopVaultScopeKey)

  const [viewMode, setViewMode] = useState<DiaryViewMode>(readSavedDiaryViewMode)
  const [searchQuery, setSearchQuery] = useState(
    () => sessionStorage.getItem('diary_searchQuery') || ''
  )
  const [selectedMonth, setSelectedMonth] = useState<Date | null>(readSavedSelectedMonth)
  const [filterWeathers, setFilterWeathers] = useState<string[]>(readSavedFilterWeathers)
  const [filterFavorite, setFilterFavorite] = useState(
    () => sessionStorage.getItem('diary_filterFavorite') === 'true'
  )
  const [filterMoods, setFilterMoods] = useState<string[]>(readSavedFilterMoods)
  const [currentPage, setCurrentPage] = useState(readSavedCurrentPage)
  const [pageSize, setPageSize] = useState(readSavedPageSize)
  const headingColors = useSettingsStore((s) => s.headingColors)
  const newDiaryFocusFragment = useSettingsStore((s) => s.newDiaryFocusFragment)

  const [todayEntry, setTodayEntry] = useState<DiaryEntry | null>(null)
  const [todayRefreshTick, setTodayRefreshTick] = useState(0)
  const [attachmentBasePath, setAttachmentBasePath] = useState<string>('')
  const [imageRefreshRevision, setImageRefreshRevision] = useState(0)
  const [hydratedById, setHydratedById] = useState<Record<number, HydratedDiaryContent>>({})
  const gridScrollRef = useRef<HTMLDivElement>(null)
  const [pendingGraphCount, setPendingGraphCount] = useState(0)
  const [pendingEmbedCount, setPendingEmbedCount] = useState(0)
  const [pendingEmbedParts, setPendingEmbedParts] = useState<PendingEmbedCounts>(
    EMPTY_PENDING_EMBED_COUNTS
  )
  const [graphConfigured, setGraphConfigured] = useState(false)
  const [ragConfigured, setRagConfigured] = useState(false)
  const [embedNotice, setEmbedNotice] = useState<{ count: number; needModel: boolean } | null>(null)
  const initialStatusLoadedRef = useRef(false)
  const statusDirtyRef = useRef(false)
  const subscribeActiveRag = useCallback(
    (onStoreChange: () => void) =>
      isListPageActive ? subscribeRagRuntime(onStoreChange) : () => {},
    [isListPageActive]
  )
  const ragState = useSyncExternalStore(
    subscribeActiveRag,
    getCachedRagActiveState,
    getCachedRagActiveState
  )
  const indexing = ragIndexingSnapshotFromState(ragState)

  const refreshStatusBar = useCallback(async () => {
    try {
      const ragApi = (
        window.api as {
          rag?: { getPendingEmbedCounts?: () => Promise<PendingEmbedCounts> }
        }
      ).rag
      const [pending, embedCounts, globalModels, ragConfig] = await Promise.all([
        window.api.graph.listPendingReextract().catch(() => []),
        (ragApi?.getPendingEmbedCounts?.() ?? Promise.resolve(EMPTY_PENDING_EMBED_COUNTS)).catch(
          () => EMPTY_PENDING_EMBED_COUNTS
        ),
        window.api.settings.getGlobalModels().catch(() => null),
        window.api.settings.getRagConfig().catch(() => null) as Promise<RagConfig | null>
      ])
      const counts =
        embedCounts && typeof embedCounts === 'object' && 'total' in embedCounts
          ? embedCounts
          : EMPTY_PENDING_EMBED_COUNTS
      setPendingGraphCount(Array.isArray(pending) ? pending.length : 0)
      setPendingEmbedCount(counts.total)
      setPendingEmbedParts(counts)
      setGraphConfigured(true)
      const embeddingReady = isRagEmbedFeatureConfigured({
        ragConfig: ragConfig as RagConfig | null,
        globalModels: globalModels as GlobalModelsConfig | null
      })
      setRagConfigured(embeddingReady)
      if (counts.total <= 0) {
        setEmbedNotice(null)
      } else if (
        shouldShowPendingEmbedReminder(counts.total, {
          enabled: isStartupEmbedReminderEnabled(ragConfig as RagConfig | null)
        })
      ) {
        setEmbedNotice({ count: counts.total, needModel: !embeddingReady })
      }
    } catch {
      setPendingGraphCount(0)
      setPendingEmbedCount(0)
      setPendingEmbedParts(EMPTY_PENDING_EMBED_COUNTS)
      setGraphConfigured(false)
      setRagConfigured(false)
    }
  }, [])

  const diaryQuery = useMemo(
    () => ({
      selectedMonth,
      searchQuery,
      filterWeathers,
      filterMoods,
      filterFavorite,
      page: currentPage,
      pageSize
    }),
    [selectedMonth, searchQuery, filterWeathers, filterMoods, filterFavorite, currentPage, pageSize]
  )
  const { entries, totalCount, loading, loadEntries, hasLoadedOnce } = useDiaryData(diaryQuery)
  const storageIndexing = useStorageIndexing()

  useEffect(() => setHydratedById({}), [vaultScopeKey])

  useEffect(() => {
    if (!hasLoadedOnce) return
    if (!isListPageActive) return
    if (!initialStatusLoadedRef.current || statusDirtyRef.current) {
      initialStatusLoadedRef.current = true
      statusDirtyRef.current = false
      void refreshStatusBar()
    }
  }, [refreshStatusBar, hasLoadedOnce, isListPageActive])

  useEffect(() => {
    if (!hasLoadedOnce) return
    if (!isListPageActive) return
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refreshStatusBar()
    }
    const onFocus = () => void refreshStatusBar()
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onFocus)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onFocus)
    }
  }, [refreshStatusBar, hasLoadedOnce, isListPageActive])

  useEffect(() => {
    const api = (window as any).api
    if (!api?.diary?.onSyncEvent) return
    const unsubscribe = api.diary.onSyncEvent((event: { type?: string }) => {
      if (event?.type === 'saved') {
        gridScrollRef.current?.scrollTo({ top: 0, behavior: 'auto' })
      }
      if (
        event?.type === 'attachment-changed' ||
        event?.type === 'vault-resync-complete' ||
        event?.type === 'indexing-complete'
      ) {
        setImageRefreshRevision((n) => n + 1)
      }
      if (
        event?.type === 'saved' ||
        event?.type === 'deleted' ||
        event?.type === 'vault-resync-complete' ||
        event?.type === 'indexing-complete'
      ) {
        setTodayRefreshTick((n) => n + 1)
      }
      if (
        event?.type === 'saved' ||
        event?.type === 'embed-pending-changed' ||
        event?.type === 'embed-failed' ||
        event?.type === 'embed-failure-cleared' ||
        event?.type === 'vault-resync-complete' ||
        event?.type === 'indexing-complete'
      ) {
        if (!hasLoadedOnce) return
        if (!isListPageActiveRef.current) {
          statusDirtyRef.current = true
          return
        }
        void refreshStatusBar()
      }
    })
    return () => {
      if (unsubscribe) unsubscribe()
    }
  }, [refreshStatusBar, hasLoadedOnce])

  useEffect(() => persistDiaryViewMode(viewMode), [viewMode])
  useEffect(() => {
    persistDiaryPageSessionState({
      searchQuery,
      selectedMonth,
      filterWeathers,
      filterFavorite,
      filterMoods,
      currentPage,
      pageSize
    })
  }, [
    searchQuery,
    selectedMonth,
    filterWeathers,
    filterFavorite,
    filterMoods,
    currentPage,
    pageSize
  ])

  useEffect(() => {
    setCurrentPage(1)
    gridScrollRef.current?.scrollTo({ top: 0, behavior: 'auto' })
  }, [selectedMonth, searchQuery, filterWeathers, filterMoods, filterFavorite])

  useEffect(() => {
    gridScrollRef.current?.scrollTo({ top: 0, behavior: 'auto' })
  }, [currentPage, viewMode])

  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize))
  useEffect(() => {
    if (currentPage > totalPages && totalPages > 0) setCurrentPage(totalPages)
  }, [currentPage, totalPages])

  // 获取今日日记（用于决定顶部按钮状态）
  useEffect(() => {
    if (!hasLoadedOnce) return
    if (!isListPageActive) return
    const today = new Date()
    const dateStr = formatDiaryLocalDateKey(today)
    ;(window as any).api?.diary
      ?.findByDate?.(dateStr)
      ?.then((entry: any) => {
        if (!entry) {
          setTodayEntry(null)
          return
        }
        setTodayEntry({
          id: entry.id,
          date: entry.date ? new Date(entry.date) : today,
          title:
            typeof entry.title === 'string' && entry.title.trim() ? entry.title.trim() : undefined,
          content: entry.content || '',
          tags: [],
          preview: entry.content?.substring(0, 500) || ''
        })
      })
      .catch(() => setTodayEntry(null))
  }, [hasLoadedOnce, isListPageActive, todayRefreshTick, vaultScopeKey])

  // 获取当前月份的附件目录路径
  useEffect(() => {
    if (!hasLoadedOnce) return
    if (!selectedMonth) {
      setAttachmentBasePath('')
      return
    }
    if (!isListPageActive) return
    const dateStr = `${selectedMonth.getFullYear()}-${String(selectedMonth.getMonth() + 1).padStart(2, '0')}-01`
    ;(window as any).api?.diary
      ?.getAttachmentDir?.(dateStr)
      ?.then((res: any) => {
        if (res?.success && res.path) setAttachmentBasePath(res.path)
      })
      .catch(() => {})
  }, [selectedMonth, hasLoadedOnce, isListPageActive])

  const baseEntries = useMemo(() => mapRawEntriesToDiaryEntries(entries), [entries])

  // 首屏列表渲染完成后，后台补全长日记的全天时间段、字数与媒体数量
  useEffect(() => {
    if (!hasLoadedOnce) return
    if (!isListPageActive || baseEntries.length === 0) return
    let cancelled = false
    const findByDate = (window as any).api?.diary?.findByDate
    void hydrateTruncatedDiaryEntries(baseEntries, vaultScopeKey, findByDate).then((patch) => {
      if (cancelled || Object.keys(patch).length === 0) return
      setHydratedById((prev) => ({ ...prev, ...patch }))
    })
    return () => {
      cancelled = true
    }
  }, [hasLoadedOnce, isListPageActive, baseEntries, vaultScopeKey])

  const displayEntries = useMemo(
    () => mergeHydratedDiaryEntries(baseEntries, hydratedById),
    [baseEntries, hydratedById]
  )

  const hasTodayEntry = useMemo(() => {
    if (todayEntry) return true
    const now = new Date()
    return displayEntries.some((entry) => isSameLocalDay(entry.date, now))
  }, [todayEntry, displayEntries])

  const isSearching = searchQuery.trim().length > 0
  const showYearMonth = isSearching || selectedMonth === null
  const isCountExact =
    !isSearching || totalCount !== (currentPage - 1) * pageSize + entries.length + 1

  const goToEditor = useCallback(
    (dateStr: string) => {
      sessionStorage.setItem('desktop_last_nav', '/diary')
      navigate(`/diary/${dateStr}`)
    },
    [navigate]
  )

  const handleEditToday = () => {
    const dateStr = formatDiaryLocalDateKey(new Date())
    sessionStorage.setItem('desktop_last_nav', '/diary')
    if (newDiaryFocusFragment) {
      navigate(`/diary/new?date=${dateStr}&focus=1`)
      return
    }
    navigate(hasTodayEntry ? `/diary/${dateStr}?append=1` : `/diary/${dateStr}`)
  }

  const handleAddNew = () => {
    const dateStr = formatDiaryLocalDateKey(new Date())
    sessionStorage.setItem('desktop_last_nav', '/diary')
    if (newDiaryFocusFragment) {
      navigate(`/diary/new?date=${dateStr}&focus=1`)
      return
    }
    navigate(hasTodayEntry ? `/diary/${dateStr}?append=1` : `/diary/new?date=${dateStr}`)
  }

  const handleDeleteEntry = useCallback(
    async (id: number) => {
      const ok = await dialog.confirm(
        t('diary.delete_warning', '您确定要永久删除这篇日记吗？此操作不可逆转。'),
        t('common.confirm_delete', '确认删除')
      )
      if (!ok) return
      try {
        await window.api.diary.delete(id)
        setTodayRefreshTick((n) => n + 1)
        loadEntries()
        toast.showSuccess(t('diary.delete_success', '日记已删除'))
      } catch (e) {
        console.error('Delete failed', e)
        toast.showError(t('diary.delete_failed', '删除失败'))
      }
    },
    [dialog, loadEntries, t, toast]
  )

  const handleDeleteEntryById = useCallback(
    (id: number) => void handleDeleteEntry(id),
    [handleDeleteEntry]
  )
  const handleViewAll = useCallback(() => setSelectedMonth(null), [])

  const muteStartupEmbedReminder = useCallback(async () => {
    const current =
      useSettingsStore.getState().ragConfig ??
      ((await window.api.settings.getRagConfig().catch(() => null)) as RagConfig | null) ??
      getDefaultRagConfig()
    const next = { ...current, startupEmbedReminder: false }
    const setRagConfig = useSettingsStore.getState().setRagConfig
    if (setRagConfig) {
      await setRagConfig(next)
      return
    }
    await window.api.settings.setRagConfig(next)
  }, [])

  const showPendingExtract = shouldShowPendingExtract({
    graphConfigured,
    count: pendingGraphCount
  })
  const showPendingEmbed = shouldShowPendingEmbed({
    ragConfigured,
    count: pendingEmbedCount
  })

  const collectionProps = {
    scrollRef: gridScrollRef,
    entries: displayEntries,
    totalCount,
    currentPage,
    pageSize,
    selectedMonth,
    showYearMonth,
    headingColors,
    loading,
    storageIndexing,
    onGoToEditor: goToEditor,
    onDeleteEntry: handleDeleteEntryById,
    onPageChange: setCurrentPage,
    onPageSizeChange: setPageSize,
    onViewAll: handleViewAll
  }

  return (
    <motion.div
      className="diary-page-container"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -12 }}
      transition={{ duration: 0.2, ease: 'easeOut' }}
    >
      <DiaryAppBar
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        selectedMonth={selectedMonth}
        onMonthChange={setSelectedMonth}
        filterWeathers={filterWeathers}
        onFilterWeathersChange={setFilterWeathers}
        filterMoods={filterMoods}
        onFilterMoodsChange={setFilterMoods}
        filterFavorite={filterFavorite}
        onFilterFavoriteChange={setFilterFavorite}
        totalCount={totalCount}
        isCountExact={isCountExact}
        loading={loading && !hasLoadedOnce}
        viewMode={viewMode}
        onViewModeChange={setViewMode}
        hasTodayEntry={hasTodayEntry}
        focusFragmentMode={newDiaryFocusFragment}
        onEditToday={handleEditToday}
        onAddNew={handleAddNew}
      />

      {viewMode === 'list' ? (
        <DiaryTimelineList {...collectionProps} />
      ) : (
        <DiaryGrid
          {...collectionProps}
          attachmentBasePath={attachmentBasePath}
          imageRefreshRevision={imageRefreshRevision}
        />
      )}

      <DiaryStatusBar
        showPendingExtract={showPendingExtract}
        pendingExtractCount={pendingGraphCount}
        showPendingEmbed={showPendingEmbed}
        pendingEmbedCount={pendingEmbedCount}
        pendingEmbedParts={pendingEmbedParts}
        indexing={indexing}
        onPendingExtractClick={() => navigate('/memory/graph')}
        onPendingEmbedClick={() => navigate('/memory/vectors')}
      />

      {isListPageActive && embedNotice && !indexing ? (
        <PendingEmbedNotice
          count={embedNotice.count}
          needModel={embedNotice.needModel}
          onAction={() => {
            setEmbedNotice(null)
            navigate(embedNotice.needModel ? `${SETTINGS_HUB_PREFIX}/ai-models` : '/memory/vectors')
          }}
          onDismiss={() => setEmbedNotice(null)}
          onMuteStartupReminder={() => {
            void muteStartupEmbedReminder()
            setEmbedNotice(null)
          }}
        />
      ) : null}
    </motion.div>
  )
}
