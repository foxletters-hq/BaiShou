import React, { useMemo, useCallback, memo, type RefObject } from 'react'
import { View, StyleSheet, ActivityIndicator, useWindowDimensions } from 'react-native'
import { FlatList } from 'react-native-gesture-handler'
import { useTranslation } from 'react-i18next'
import {
  areDiaryHeadingColorsEqual,
  DiaryCard,
  formatDiaryHeadingColorsKey,
  useNativeTheme,
  type DiaryHeadingColorsMap
} from '@baishou/ui/native'
import { sharedTokens } from '@baishou/ui/theme/tokens'
import type { DiaryTagColorRegistry } from '@baishou/shared'
import { DEFAULT_DIARY_PAGE_SIZE, DIARY_PAGE_SIZE_OPTIONS } from '../diary-filter-state.util'
import {
  DiaryListStatusView,
  DiaryPaginationBar,
  shouldShowDiaryListStatusView
} from './DiaryListStates'

export { DEFAULT_DIARY_PAGE_SIZE, DIARY_PAGE_SIZE_OPTIONS }

export interface DiaryListEntry {
  id: number
  date: Date
  title?: string
  content: string
  tags: string[]
  preview: string
  weather?: string
  mood?: string
  location?: string
  isFavorite?: boolean
  hasMedia?: boolean
  tagColors?: DiaryTagColorRegistry
  updatedAt?: Date | string
  /** 语义搜索相似度 0–1，仅语义模式展示 */
  matchSimilarity?: number
}

export interface DiaryListProps {
  entries: DiaryListEntry[]
  totalCount: number
  currentPage: number
  pageSize: number
  selectedMonth: Date | null
  hasActiveSearchOrFilter?: boolean
  showYearMonth?: boolean
  headingColors?: DiaryHeadingColorsMap
  loading: boolean
  refreshing?: boolean
  storagePending?: boolean
  storageSlow?: boolean
  storageMountFailed?: boolean
  vaultSwitching?: boolean
  storageIndexing?: boolean
  onRetryStorageMount?: () => void | Promise<void>
  onGoToEditor: (id: number) => void
  onDeleteEntry: (id: number) => void
  onPageChange: (page: number) => void
  onPageSizeChange: (size: number) => void
  onViewAll: () => void
  showStoragePermission?: boolean
  onRequestStoragePermission?: () => void | Promise<void>
  listRef?: RefObject<FlatList<DiaryListEntry> | null>
  onListScroll?: (offsetY: number) => void
  scrollEnabled?: boolean
  onLoadEntryImageUri?: (date: Date, src: string) => Promise<string | null>
  onShareImage?: (uri: string) => Promise<void> | void
}

const EMPTY_DIARY_TAGS: string[] = []

type DiaryListRowProps = {
  item: DiaryListEntry
  noContentLabel: string
  showYearMonth: boolean
  headingColors?: DiaryHeadingColorsMap
  onGoToEditor: (id: number) => void
  onDeleteEntry: (id: number) => void
  onLoadEntryImageUri?: (date: Date, src: string) => Promise<string | null>
  onShareImage?: (uri: string) => Promise<void> | void
}

function areDiaryListRowPropsEqual(prev: DiaryListRowProps, next: DiaryListRowProps): boolean {
  if (
    prev.showYearMonth !== next.showYearMonth ||
    prev.noContentLabel !== next.noContentLabel ||
    !areDiaryHeadingColorsEqual(prev.headingColors, next.headingColors) ||
    prev.onGoToEditor !== next.onGoToEditor ||
    prev.onDeleteEntry !== next.onDeleteEntry ||
    prev.onLoadEntryImageUri !== next.onLoadEntryImageUri ||
    prev.onShareImage !== next.onShareImage
  ) {
    return false
  }
  if (prev.item === next.item) return true
  return (
    prev.item.id === next.item.id &&
    prev.item.date.getTime() === next.item.date.getTime() &&
    prev.item.title === next.item.title &&
    prev.item.preview === next.item.preview &&
    prev.item.content === next.item.content &&
    prev.item.weather === next.item.weather &&
    prev.item.mood === next.item.mood &&
    prev.item.isFavorite === next.item.isFavorite &&
    prev.item.hasMedia === next.item.hasMedia &&
    prev.item.updatedAt === next.item.updatedAt &&
    prev.item.matchSimilarity === next.item.matchSimilarity &&
    prev.item.tagColors === next.item.tagColors &&
    prev.item.tags === next.item.tags
  )
}

const DiaryListRow = memo(function DiaryListRow({
  item,
  noContentLabel,
  showYearMonth,
  headingColors,
  onGoToEditor,
  onDeleteEntry,
  onLoadEntryImageUri,
  onShareImage
}: DiaryListRowProps) {
  const handleOpen = useCallback(() => onGoToEditor(item.id), [item.id, onGoToEditor])
  const handleDelete = useCallback(() => onDeleteEntry(item.id), [item.id, onDeleteEntry])
  const handleLoadImageUri = useCallback(
    (src: string) =>
      onLoadEntryImageUri ? onLoadEntryImageUri(item.date, src) : Promise.resolve(null),
    [item.date, onLoadEntryImageUri]
  )

  return (
    <View style={styles.cardCell}>
      <DiaryCard
        id={item.id}
        title={item.title}
        contentSnippet={item.preview || noContentLabel}
        fullContent={item.content || undefined}
        tags={item.tags?.length ? item.tags : EMPTY_DIARY_TAGS}
        tagColorRegistry={item.tagColors}
        headingColors={headingColors}
        createdAt={item.date}
        weather={item.weather}
        mood={item.mood}
        isFavorite={item.isFavorite}
        hasMedia={item.hasMedia}
        showYearMonth={showYearMonth}
        matchSimilarity={item.matchSimilarity}
        loadImageUri={onLoadEntryImageUri ? handleLoadImageUri : undefined}
        onShareImage={onShareImage}
        onClick={handleOpen}
        onEdit={handleOpen}
        onDelete={handleDelete}
      />
    </View>
  )
}, areDiaryListRowPropsEqual)

export const DiaryList: React.FC<DiaryListProps> = memo(function DiaryList({
  entries,
  totalCount,
  currentPage,
  pageSize,
  selectedMonth,
  hasActiveSearchOrFilter = false,
  showYearMonth = false,
  headingColors,
  loading,
  refreshing = false,
  storagePending = false,
  storageSlow = false,
  storageMountFailed = false,
  vaultSwitching = false,
  storageIndexing = false,
  onRetryStorageMount,
  onGoToEditor,
  onDeleteEntry,
  onPageChange,
  onPageSizeChange,
  onViewAll,
  showStoragePermission,
  onRequestStoragePermission,
  listRef,
  onListScroll,
  scrollEnabled = true,
  onLoadEntryImageUri,
  onShareImage
}) {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()
  const { width } = useWindowDimensions()

  const numColumns = width > 700 ? 2 : 1
  const showPagination = totalCount > pageSize
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize))
  const safeCurrentPage = Math.min(currentPage, totalPages)
  const noContentLabel = t('diary.no_content_preview')

  const paginationInfo = useMemo(
    () =>
      t('diary.pagination_info')
        .replace('$total', String(totalCount))
        .replace('$page', String(safeCurrentPage))
        .replace('$pages', String(totalPages)),
    [t, totalCount, safeCurrentPage, totalPages]
  )

  const paginationBarProps = useMemo(
    () => ({
      paginationInfo,
      pageSize,
      safeCurrentPage,
      totalPages,
      width,
      onPageChange,
      onPageSizeChange
    }),
    [paginationInfo, pageSize, safeCurrentPage, totalPages, width, onPageChange, onPageSizeChange]
  )

  const renderItem = useCallback(
    ({ item }: { item: DiaryListEntry }) => (
      <DiaryListRow
        item={item}
        noContentLabel={noContentLabel}
        showYearMonth={showYearMonth}
        headingColors={headingColors}
        onGoToEditor={onGoToEditor}
        onDeleteEntry={onDeleteEntry}
        onLoadEntryImageUri={onLoadEntryImageUri}
        onShareImage={onShareImage}
      />
    ),
    [
      headingColors,
      noContentLabel,
      onDeleteEntry,
      onGoToEditor,
      onLoadEntryImageUri,
      onShareImage,
      showYearMonth
    ]
  )

  const keyExtractor = useCallback((item: DiaryListEntry) => String(item.id), [])

  const handleScroll = useCallback(
    (event: { nativeEvent: { contentOffset: { y: number } } }) => {
      onListScroll?.(event.nativeEvent.contentOffset.y)
    },
    [onListScroll]
  )

  const listExtraData = useMemo(
    () => ({
      showYearMonth,
      noContentLabel,
      headingKey: formatDiaryHeadingColorsKey(headingColors),
      onLoadEntryImageUri,
      onShareImage
    }),
    [headingColors, noContentLabel, onLoadEntryImageUri, onShareImage, showYearMonth]
  )

  const listHeader = useMemo(
    () => (
      <>
        {refreshing ? (
          <View style={styles.refreshBar}>
            <ActivityIndicator size="small" color={colors.primary} />
          </View>
        ) : null}
        {showPagination ? <DiaryPaginationBar placement="top" {...paginationBarProps} /> : null}
      </>
    ),
    [colors.primary, paginationBarProps, refreshing, showPagination]
  )

  const listFooter = useMemo(
    () =>
      showPagination ? <DiaryPaginationBar placement="bottom" {...paginationBarProps} /> : null,
    [paginationBarProps, showPagination]
  )

  if (
    shouldShowDiaryListStatusView({
      entriesCount: entries.length,
      totalCount,
      loading,
      storagePending,
      storageSlow,
      storageMountFailed,
      vaultSwitching,
      storageIndexing,
      showStoragePermission,
      onRequestStoragePermission
    })
  ) {
    return (
      <DiaryListStatusView
        entriesCount={entries.length}
        totalCount={totalCount}
        selectedMonth={selectedMonth}
        hasActiveSearchOrFilter={hasActiveSearchOrFilter}
        loading={loading}
        storagePending={storagePending}
        storageSlow={storageSlow}
        storageMountFailed={storageMountFailed}
        vaultSwitching={vaultSwitching}
        storageIndexing={storageIndexing}
        showStoragePermission={showStoragePermission}
        onRequestStoragePermission={onRequestStoragePermission}
        onRetryStorageMount={onRetryStorageMount}
        onViewAll={onViewAll}
      />
    )
  }

  return (
    <FlatList
      ref={listRef}
      key={`diary-grid-${numColumns}`}
      data={entries}
      numColumns={numColumns}
      keyExtractor={keyExtractor}
      renderItem={renderItem}
      style={{ flex: 1, backgroundColor: colors.bgApp }}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={[styles.listContent, { backgroundColor: colors.bgApp }]}
      columnWrapperStyle={numColumns > 1 ? styles.columnWrapper : undefined}
      ListHeaderComponent={listHeader}
      ListFooterComponent={listFooter}
      extraData={listExtraData}
      initialNumToRender={8}
      maxToRenderPerBatch={6}
      updateCellsBatchingPeriod={32}
      windowSize={7}
      removeClippedSubviews={false}
      overScrollMode="never"
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets={false}
      scrollEnabled={scrollEnabled}
      {...(onListScroll ? { onScroll: handleScroll, scrollEventThrottle: 16 as const } : {})}
    />
  )
})

const styles = StyleSheet.create({
  listContent: {
    paddingHorizontal: sharedTokens.spacing.md,
    paddingTop: sharedTokens.spacing.mdTight,
    paddingBottom: 176
  },
  refreshBar: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: sharedTokens.spacing.sm
  },
  columnWrapper: { gap: sharedTokens.spacing.mdTight },
  cardCell: { flex: 1, marginBottom: sharedTokens.spacing.mdTight }
})
