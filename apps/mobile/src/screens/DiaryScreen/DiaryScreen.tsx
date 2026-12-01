import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { View, StatusBar, Keyboard, InteractionManager } from 'react-native'
import { FlatList } from 'react-native-gesture-handler'
import { useTranslation } from 'react-i18next'
import { ScreenSafeArea } from '../../components/ScreenSafeArea'
import { useRouter, useFocusEffect, useNavigation } from 'expo-router'
import { useIsFocused } from '@react-navigation/native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { logger } from '@baishou/shared'
import { useNativeTheme, useNativeToast } from '@baishou/ui/native'
import { useStoragePermission } from '../../hooks/useStoragePermission'
import { useBaishou } from '../../providers/BaishouProvider'
import { DiaryAppBar } from './components/DiaryAppBar'
import { DiaryFab } from './components/DiaryFab'
import { DiaryList, type DiaryListEntry } from './components/DiaryList'
import { useDiaryData, type DiaryPageQuery } from './hooks/useDiaryData'
import { useDiaryFilterState } from './hooks/useDiaryFilterState'
import { useDiaryRootExitGuard } from './hooks/useDiaryRootExitGuard'
import { useTodayDiaryEntry } from './hooks/useTodayDiaryEntry'
import { useIncrementalSync } from '../../providers/IncrementalSyncProvider'
import { emitMobileCloudAutoSyncTrigger } from '../../services/mobile-baishou-cloud-session.store'
import { DIARY_FILTER_STORAGE_KEYS } from './diary-filter-state.util'
import { isDiaryEditorRouteActive } from './diary-editor-route.util'
import { preloadDiaryEditorWebViewSource } from '../../hooks/useDiaryEditorWebViewSource'
import { useAttachmentImageLoader } from '../../hooks/useAttachmentImageLoader'
import { resolveDiaryAttachmentUrlForWebView } from '../../services/diary-cm-attachment-url.service'
import { isDiaryAttachmentSrc } from '../../utils/mobile-diary-attachment-resolver'
import { readDiaryListScrollY, saveDiaryListScrollY } from './diary-list-scroll.util'
import { formatDiaryDateStr, mapDiaryListEntries } from './diary-list-display.util'
import { shareMobileImageUri } from './useDiaryEditorAttachments'
import { useDiaryPendingStatus } from './useDiaryPendingStatus'
import { diaryPendingOrganizeCount } from './diary-pending-status.util'
import { DiaryPendingStatusBar } from './DiaryPendingStatusBar'
import { DiaryDeleteConfirmModal } from './DiaryDeleteConfirmModal'
import {
  captureMobileDiaryBeforeDeleteSnapshot,
  readDiaryHistoryMaxSnapshotsPreference
} from './diary-local-history-manage.util'
import { diaryScreenStyles as styles } from './diary-screen.styles'
import {
  hydrateMobileDiaryHeadingColors,
  useMobileDiaryHeadingColorsStore
} from '../../stores/heading-colors.store'

export const DiaryScreen: React.FC = () => {
  const { t } = useTranslation()
  const toast = useNativeToast()
  const { colors, isDark } = useNativeTheme()
  const {
    services,
    dbReady,
    vaultRevision,
    vaultSwitching,
    storageIndexing,
    archiveRestoreEpoch,
    ecosystemResyncEpoch
  } = useBaishou()
  const router = useRouter()
  const navigation = useNavigation()
  const isListFocused = useIsFocused()
  const editorBundlePreloadedRef = useRef(false)
  const headingColors = useMobileDiaryHeadingColorsStore((s) => s.headingColors)
  const {
    needsFullFileAccess,
    request: requestStorage,
    storageReady,
    isStoragePending,
    mountSlow,
    mountFailed,
    retryMount
  } = useStoragePermission()

  const {
    restored: isFilterRestored,
    searchQuery,
    selectedMonth,
    filterWeathers,
    filterMoods,
    filterFavorite,
    currentPage,
    pageSize,
    setSearchQuery,
    setSelectedMonth,
    setFilterWeathers,
    setFilterMoods,
    setFilterFavorite,
    setCurrentPage,
    setPageSize,
    resetFilters
  } = useDiaryFilterState(dbReady)

  const [deletingId, setDeletingId] = useState<number | null>(null)
  const [isSearchOpen, setIsSearchOpen] = useState(false)

  const pendingEditorNavRef = useRef(false)
  const listRef = useRef<FlatList<DiaryListEntry> | null>(null)
  const listScrollYRef = useRef(0)
  const {
    pendingGraphCount,
    pendingEmbedCount,
    pendingEmbedParts,
    graphConfigured,
    ragConfigured
  } = useDiaryPendingStatus()
  const {
    isSyncing,
    isAutoSyncing,
    syncProgressPercent,
    isPlanning,
    diarySyncMode,
    hasPendingSync,
    justSynced,
    isServerDisconnected,
    refreshConfigured,
    runIncrementalSync
  } = useIncrementalSync()

  const diaryQuery: DiaryPageQuery = useMemo(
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

  const diaryListReady = Boolean(
    isFilterRestored && dbReady && services?.diaryService && storageReady && !vaultSwitching
  )

  const { entries, totalCount, isCountExact, loading, searchPending, loadEntries } = useDiaryData(
    dbReady && !vaultSwitching ? services?.diaryService : undefined,
    diaryQuery,
    {
      ready: diaryListReady,
      vaultRevision,
      ecosystemResyncEpoch,
      isScreenFocused: isListFocused
    }
  )

  const { todayEntry, refreshTodayEntry, resolveFreshTodayEntry } = useTodayDiaryEntry({
    dbReady,
    storageReady,
    vaultRevision,
    diaryService: services?.diaryService,
    onDateChanged: () => void loadEntries({ silent: true })
  })

  const clearDiarySearch = useCallback(() => {
    setSearchQuery('')
    setIsSearchOpen(false)
  }, [setSearchQuery])

  const handleDiaryBackPress = useCallback(() => {
    if (isSearchOpen || searchQuery.trim().length > 0) {
      clearDiarySearch()
      return true
    }
    return false
  }, [clearDiarySearch, isSearchOpen, searchQuery])

  useDiaryRootExitGuard({ onBackPress: handleDiaryBackPress })

  useEffect(() => {
    void hydrateMobileDiaryHeadingColors(services?.settingsManager)
  }, [services?.settingsManager])

  useFocusEffect(
    useCallback(() => {
      void hydrateMobileDiaryHeadingColors(services?.settingsManager)
      void refreshConfigured()
      void refreshTodayEntry()
      if (!editorBundlePreloadedRef.current) {
        editorBundlePreloadedRef.current = true
        InteractionManager.runAfterInteractions(() => {
          void preloadDiaryEditorWebViewSource()
        })
      }
      return () => {
        clearDiarySearch()
      }
    }, [clearDiarySearch, refreshConfigured, refreshTodayEntry, services?.settingsManager])
  )

  useEffect(() => {
    if (!dbReady || archiveRestoreEpoch === 0) return
    resetFilters()
    void AsyncStorage.multiSet([
      [DIARY_FILTER_STORAGE_KEYS.selectedMonth, 'all'],
      [DIARY_FILTER_STORAGE_KEYS.searchQuery, ''],
      [DIARY_FILTER_STORAGE_KEYS.filterWeathers, '[]'],
      [DIARY_FILTER_STORAGE_KEYS.filterMoods, '[]'],
      [DIARY_FILTER_STORAGE_KEYS.filterFavorite, 'false'],
      [DIARY_FILTER_STORAGE_KEYS.currentPage, '1']
    ]).catch((e) => logger.error('归档恢复后重置日记筛选失败', e instanceof Error ? e : String(e)))
  }, [archiveRestoreEpoch, dbReady, resetFilters])

  const handleDiarySearch = useCallback(
    (query: string) => {
      setSearchQuery(query)
    },
    [setSearchQuery]
  )

  const openDiaryEditor = useCallback(
    (params: Record<string, string>) => {
      pendingEditorNavRef.current = true
      router.push({ pathname: '/diary-editor', params })
      requestAnimationFrame(() => Keyboard.dismiss())
    },
    [router]
  )

  const handleListScroll = useCallback((offsetY: number) => {
    saveDiaryListScrollY(offsetY)
    if (offsetY >= 0) {
      listScrollYRef.current = offsetY
    }
  }, [])

  useEffect(() => {
    const root = navigation.getParent()
    if (!root) return

    const onNavStateChange = () => {
      const editorActive = isDiaryEditorRouteActive(navigation)
      if (editorActive) {
        pendingEditorNavRef.current = false
      }
    }

    onNavStateChange()
    const unsubscribe = root.addListener('state', onNavStateChange)
    return unsubscribe
  }, [navigation])

  const handleGoToEditor = useCallback(
    (id: number) => {
      const y = Math.max(listScrollYRef.current, readDiaryListScrollY())
      if (y > 2) {
        listRef.current?.scrollToOffset({ offset: y, animated: false })
      }
      openDiaryEditor({ id: String(id) })
    },
    [openDiaryEditor]
  )

  const handleRequestStoragePermission = useCallback(async () => {
    const ok = await requestStorage()
    if (ok && services?.diaryService) {
      await loadEntries()
    }
  }, [loadEntries, requestStorage, services?.diaryService])

  const handleRetryStorageMount = useCallback(async () => {
    const ok = await retryMount()
    if (ok && services?.diaryService) {
      await loadEntries()
    }
  }, [loadEntries, retryMount, services?.diaryService])

  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize))
  useEffect(() => {
    if (currentPage > totalPages && totalPages > 0) setCurrentPage(totalPages)
  }, [currentPage, totalPages, setCurrentPage])

  const displayEntries = useMemo(() => mapDiaryListEntries(entries), [entries])
  const { loadImageUri } = useAttachmentImageLoader(services?.fileSystem)
  const handleLoadEntryImageUri = useCallback(
    async (date: Date, src: string): Promise<string | null> => {
      if (!isDiaryAttachmentSrc(src)) return src
      if (
        !storageReady ||
        !services?.pathService ||
        !services?.fileSystem ||
        vaultRevision < 0 ||
        ecosystemResyncEpoch < 0
      ) {
        return null
      }
      return resolveDiaryAttachmentUrlForWebView(
        services.pathService,
        services.fileSystem,
        date,
        src,
        (absPath) => loadImageUri(absPath, 'thumbnail')
      )
    },
    [
      ecosystemResyncEpoch,
      loadImageUri,
      services?.fileSystem,
      services?.pathService,
      storageReady,
      vaultRevision
    ]
  )

  const ensureStorageThen = useCallback(
    async (action: () => void | Promise<void>) => {
      if (!needsFullFileAccess) {
        await action()
        return
      }
      const ok = await requestStorage()
      if (ok) await action()
    },
    [needsFullFileAccess, requestStorage]
  )

  const handleEditToday = () => {
    void ensureStorageThen(async () => {
      const { dateKey, entry } = await resolveFreshTodayEntry()
      if (entry) {
        openDiaryEditor({ id: String(entry.id), append: '1' })
      } else {
        openDiaryEditor({ date: dateKey })
      }
    })
  }

  const handleAddNew = () => {
    void ensureStorageThen(() => {
      openDiaryEditor({ new: '1', date: formatDiaryDateStr() })
    })
  }

  const performDelete = async () => {
    if (deletingId === null || !services) return
    try {
      const [existingDiary, maxSnapshots] = await Promise.all([
        services.diaryService.findById(deletingId).catch(() => null),
        readDiaryHistoryMaxSnapshotsPreference(AsyncStorage)
      ])
      await captureMobileDiaryBeforeDeleteSnapshot({
        fileSystem: services.fileSystem,
        pathService: services.pathService,
        diary: existingDiary,
        maxSnapshots
      })
      await services.diaryService.delete(deletingId)
      emitMobileCloudAutoSyncTrigger('diary-deleted')
      await loadEntries({ silent: false })
      setDeletingId(null)
      toast.showSuccess(t('diary.delete_success', '日记已删除'))
    } catch (e) {
      logger.error('删除日记失败', e instanceof Error ? e : String(e))
      toast.showError(t('diary.delete_failed', '删除失败'))
    }
  }

  const handleIncrementalSync = useCallback(async () => {
    await runIncrementalSync().catch(() => {})
  }, [runIncrementalSync])
  const handleSyncPress = useCallback(() => {
    void handleIncrementalSync()
  }, [handleIncrementalSync])
  const handleViewAllMonths = useCallback(() => setSelectedMonth(null), [setSelectedMonth])
  const handleCancelDelete = useCallback(() => setDeletingId(null), [])

  const listLoading =
    vaultSwitching ||
    !isFilterRestored ||
    (storageIndexing && entries.length === 0 && totalCount === 0) ||
    (loading && entries.length === 0)
  const listRefreshing = loading && entries.length > 0
  const showYearMonth = Boolean(searchQuery.trim()) || selectedMonth === null

  return (
    <>
      <StatusBar
        barStyle={isDark ? 'light-content' : 'dark-content'}
        backgroundColor={colors.bgSurface}
      />
      <ScreenSafeArea preset="tab" style={{ backgroundColor: colors.bgApp }}>
        <View style={[styles.container, { backgroundColor: colors.bgApp }]}>
          <DiaryAppBar
            searchQuery={searchQuery}
            onSearch={handleDiarySearch}
            isSearchOpen={isSearchOpen}
            onSearchOpenChange={setIsSearchOpen}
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
            loading={listLoading}
            onSyncPress={diarySyncMode ? handleSyncPress : undefined}
            syncMode={diarySyncMode}
            isSyncing={isSyncing || isPlanning || isAutoSyncing}
            syncProgressPercent={syncProgressPercent}
            hasPendingSync={hasPendingSync}
            justSynced={justSynced}
            isServerDisconnected={isServerDisconnected}
            isSearchPending={searchPending}
            isScreenFocused={isListFocused}
          />

          <DiaryList
            listRef={listRef}
            onListScroll={handleListScroll}
            entries={displayEntries}
            totalCount={totalCount}
            currentPage={currentPage}
            pageSize={pageSize}
            selectedMonth={selectedMonth}
            hasActiveSearchOrFilter={Boolean(
              searchQuery.trim() ||
              filterWeathers.length > 0 ||
              filterMoods.length > 0 ||
              filterFavorite
            )}
            showYearMonth={showYearMonth}
            headingColors={headingColors}
            loading={listLoading}
            refreshing={listRefreshing}
            storagePending={isStoragePending}
            storageSlow={mountSlow}
            storageMountFailed={mountFailed}
            vaultSwitching={vaultSwitching}
            storageIndexing={storageIndexing}
            onRetryStorageMount={handleRetryStorageMount}
            onGoToEditor={handleGoToEditor}
            onDeleteEntry={setDeletingId}
            onPageChange={setCurrentPage}
            onPageSizeChange={setPageSize}
            onViewAll={handleViewAllMonths}
            showStoragePermission={needsFullFileAccess}
            onRequestStoragePermission={handleRequestStoragePermission}
            onLoadEntryImageUri={handleLoadEntryImageUri}
            onShareImage={shareMobileImageUri}
          />

          <DiaryPendingStatusBar
            graphConfigured={graphConfigured}
            ragConfigured={ragConfigured}
            pendingGraphCount={pendingGraphCount}
            pendingEmbedCount={pendingEmbedCount}
            pendingEmbedParts={pendingEmbedParts}
          />

          <DiaryFab
            todayEntry={todayEntry}
            onEditToday={handleEditToday}
            onAddNew={handleAddNew}
            hasPendingStatus={
              diaryPendingOrganizeCount({
                graphConfigured,
                ragConfigured,
                pendingGraphCount,
                pendingEmbedCount,
                pendingDiaryCount: pendingEmbedParts.diaries
              }) > 0
            }
          />
        </View>
      </ScreenSafeArea>

      <DiaryDeleteConfirmModal
        visible={deletingId !== null}
        onCancel={handleCancelDelete}
        onConfirm={() => void performDelete()}
      />
    </>
  )
}
