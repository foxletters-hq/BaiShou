import React, { useCallback, useMemo } from 'react'
import { View, Text, Pressable, FlatList, StyleSheet, type ListRenderItem } from 'react-native'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { ChevronRight, SquarePen } from 'lucide-react-native'
import { useNativeTheme } from '../theme'
import { DEFAULT_STROKE_WIDTH } from '../../shared/icons/icon-sizes'
import type { SummaryItem } from './gallery-panel.types'
import { formatDateRange, formatSummarySpan, getTitle, getPreview } from './gallery-panel.utils'
import { mobileTypography, sharedTokens } from '../../theme/tokens'

type NativeThemeColors = ReturnType<typeof useNativeTheme>['colors']

interface GallerySummaryListProps {
  compact?: boolean
  items: SummaryItem[]
  selectedSummary?: SummaryItem
  onItemClick: (id: string) => void
  onScroll: (e: any) => void
  onViewportLayout?: (height: number) => void
  onContentSizeChange?: (height: number) => void
  activeTab?: 'weekly' | 'monthly' | 'quarterly' | 'yearly'
}

interface PreparedSummaryRow {
  item: SummaryItem
  id: string
  preview: string
  path: string
}

const MAX_SUMMARY_ROW_CACHE = 300
const summaryRowDerivedCache = new Map<string, { preview: string; path: string }>()

function getCachedSummaryDerived(item: SummaryItem, id: string): { preview: string; path: string } {
  const content = item.content || ''
  const key = `${id}|${item.startDate ?? ''}|${item.endDate ?? ''}|${content.length}|${content.slice(0, 64)}`
  const hit = summaryRowDerivedCache.get(key)
  if (hit) {
    summaryRowDerivedCache.delete(key)
    summaryRowDerivedCache.set(key, hit)
    return hit
  }
  const derived = {
    preview: getPreview(content),
    path: formatSummarySpan(item)
  }
  if (summaryRowDerivedCache.size >= MAX_SUMMARY_ROW_CACHE) {
    const oldest = summaryRowDerivedCache.keys().next().value
    if (oldest !== undefined) summaryRowDerivedCache.delete(oldest)
  }
  summaryRowDerivedCache.set(key, derived)
  return derived
}

interface GallerySummaryRowItemProps {
  row: PreparedSummaryRow
  compact: boolean
  isSelected: boolean
  colors: NativeThemeColors
  t: TFunction
  onItemClick: (id: string) => void
}

const GallerySummaryRowItem = React.memo(function GallerySummaryRowItem({
  row,
  compact,
  isSelected,
  colors,
  t,
  onItemClick
}: GallerySummaryRowItemProps) {
  const { item, id, preview, path } = row
  const handlePress = useCallback(() => onItemClick(id), [id, onItemClick])

  return (
    <Pressable
      style={({ pressed }) =>
        compact
          ? [
              styles.compactCard,
              {
                backgroundColor: colors.bgSurface,
                borderColor: colors.borderMuted,
                opacity: pressed ? 0.92 : 1
              }
            ]
          : [
              styles.item,
              {
                backgroundColor: isSelected
                  ? `rgba(${colors.primaryRgb ?? '91, 168, 245'}, 0.1)`
                  : 'transparent',
                borderLeftColor: isSelected ? colors.primary : 'transparent'
              }
            ]
      }
      onPress={handlePress}
    >
      <View style={styles.itemMain}>
        <View style={styles.itemHeader}>
          <Text
            style={[
              styles.itemTitle,
              compact && styles.itemTitleCompact,
              { color: isSelected ? colors.primary : colors.textPrimary }
            ]}
            numberOfLines={compact ? 2 : 1}
          >
            {getTitle(item, t)}
          </Text>
          {!compact && item.type === 'weekly' ? (
            <Text style={[styles.itemDate, { color: colors.textTertiary }]}>
              {formatDateRange(item)}
            </Text>
          ) : null}
        </View>
        {compact && path ? (
          <Text style={[styles.itemPath, { color: colors.textTertiary }]} numberOfLines={1}>
            {path}
          </Text>
        ) : null}
        {preview ? (
          <Text
            style={[styles.itemPreview, { color: colors.textSecondary }]}
            numberOfLines={compact ? 1 : 2}
          >
            {preview}
          </Text>
        ) : null}
      </View>
      {compact ? (
        <ChevronRight size={22} color={colors.textTertiary} strokeWidth={DEFAULT_STROKE_WIDTH} />
      ) : null}
    </Pressable>
  )
})

export const GallerySummaryList: React.FC<GallerySummaryListProps> = React.memo(
  function GallerySummaryList({
    compact = false,
    items,
    selectedSummary,
    onItemClick,
    onScroll,
    onViewportLayout,
    onContentSizeChange,
    activeTab: _activeTab
  }) {
    const { t } = useTranslation()
    const { colors } = useNativeTheme()
    const selectedIdStr = selectedSummary?.id != null ? String(selectedSummary.id) : null

    const rows = useMemo<PreparedSummaryRow[]>(
      () =>
        items.map((item, idx) => {
          const id = String(item.id ?? `idx-${idx}`)
          const { preview, path } = getCachedSummaryDerived(item, id)
          return { item, id, preview, path }
        }),
      [items]
    )

    const keyExtractor = useCallback((row: PreparedSummaryRow) => row.id, [])

    const renderItem = useCallback<ListRenderItem<PreparedSummaryRow>>(
      ({ item: row }) => (
        <GallerySummaryRowItem
          row={row}
          compact={compact}
          isSelected={!compact && selectedIdStr === row.id}
          colors={colors}
          t={t}
          onItemClick={onItemClick}
        />
      ),
      [colors, compact, onItemClick, selectedIdStr, t]
    )

    const handleLayout = useCallback(
      (e: { nativeEvent: { layout: { height: number } } }) => {
        onViewportLayout?.(e.nativeEvent.layout.height)
      },
      [onViewportLayout]
    )

    const handleContentSize = useCallback(
      (_width: number, height: number) => {
        onContentSizeChange?.(height)
      },
      [onContentSizeChange]
    )

    const listEmpty = useMemo(
      () => (
        <View style={styles.empty}>
          <SquarePen size={48} color={colors.textTertiary} strokeWidth={DEFAULT_STROKE_WIDTH} />
          <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>
            {t('diary.no_content')}
          </Text>
          <Text style={[styles.emptyHint, { color: colors.textSecondary }]}>
            {t('summary.no_data_error')}
          </Text>
        </View>
      ),
      [colors.textPrimary, colors.textSecondary, colors.textTertiary, t]
    )

    return (
      <FlatList
        data={rows}
        extraData={selectedIdStr}
        keyExtractor={keyExtractor}
        renderItem={renderItem}
        ListEmptyComponent={listEmpty}
        style={[
          styles.list,
          compact && styles.listCompact,
          { backgroundColor: compact ? colors.bgApp : colors.bgSurface }
        ]}
        contentContainerStyle={[
          styles.listContent,
          compact && styles.listContentCompact,
          rows.length === 0 && styles.listContentEmpty
        ]}
        onScroll={onScroll}
        onLayout={handleLayout}
        onContentSizeChange={handleContentSize}
        scrollEventThrottle={16}
        showsVerticalScrollIndicator={false}
        initialNumToRender={12}
        maxToRenderPerBatch={10}
        updateCellsBatchingPeriod={32}
        windowSize={7}
      />
    )
  }
)

const styles = StyleSheet.create({
  list: {
    width: '38%',
    minWidth: 140,
    maxWidth: 220,
    flexGrow: 0,
    flexShrink: 0
  },
  listCompact: {
    width: '100%',
    minWidth: 0,
    maxWidth: '100%',
    flex: 1,
    flexGrow: 1,
    flexShrink: 1
  },
  listContent: {
    padding: sharedTokens.spacing.sm,
    flexGrow: 1
  },
  listContentCompact: {
    paddingHorizontal: sharedTokens.spacing.md,
    paddingTop: sharedTokens.spacing.mdTight,
    paddingBottom: sharedTokens.spacing.lg,
    gap: sharedTokens.spacing.mdTight
  },
  listContentEmpty: {
    flexGrow: 1,
    justifyContent: 'center'
  },
  empty: {
    flex: 1,
    minHeight: 280,
    alignItems: 'center',
    justifyContent: 'center',
    gap: sharedTokens.spacing.mdTight,
    paddingHorizontal: sharedTokens.spacing.xl,
    paddingVertical: sharedTokens.spacing.lg
  },
  emptyTitle: {
    fontSize: mobileTypography.primary.fontSize,
    fontWeight: '600'
  },
  emptyHint: {
    fontSize: mobileTypography.secondary.fontSize,
    lineHeight: 22,
    textAlign: 'center'
  },
  item: {
    paddingVertical: sharedTokens.spacing.mdSnug,
    paddingHorizontal: sharedTokens.spacing.md,
    marginBottom: sharedTokens.spacing.xs,
    borderRadius: sharedTokens.radius.control,
    borderLeftWidth: 3
  },
  compactCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.sm,
    borderRadius: sharedTokens.radius.lg,
    borderWidth: 1,
    borderStyle: 'solid',
    paddingVertical: sharedTokens.spacing.md,
    paddingHorizontal: sharedTokens.spacing.md
  },
  itemMain: {
    flex: 1,
    minWidth: 0
  },
  itemHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: sharedTokens.spacing.xsPlus,
    gap: sharedTokens.spacing.sm
  },
  itemTitle: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '600',
    flex: 1
  },
  itemTitleCompact: {
    fontSize: mobileTypography.primary.fontSize,
    marginBottom: 0
  },
  itemDate: {
    fontSize: mobileTypography.caption.fontSize
  },
  itemPath: {
    fontSize: mobileTypography.caption.fontSize,
    marginTop: sharedTokens.spacing.xs,
    marginBottom: sharedTokens.spacing.xs
  },
  itemPreview: {
    fontSize: mobileTypography.secondary.fontSize,
    lineHeight: 18
  }
})
