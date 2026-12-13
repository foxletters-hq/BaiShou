import React, { useCallback } from 'react'
import { View, StyleSheet, useWindowDimensions, ActivityIndicator } from 'react-native'
import { useTranslation } from 'react-i18next'
import { useNativeTheme } from '../theme'
import { SegmentedContent } from '../SegmentedControl'
import { ShimmerLoadingText } from '../ShimmerLoadingText'
import type { GalleryImage, GalleryPanelProps, SummaryItem } from './gallery-panel.types'
import { useGalleryPanel } from './useGalleryPanel'
import { GalleryTabsHeader } from './GalleryTabsHeader'
import { GalleryYearPickerModal } from './GalleryYearPickerModal'
import { GallerySummaryList } from './GallerySummaryList'
import { GallerySummaryDetail } from './GallerySummaryDetail'
import { GalleryImageGrid } from './GalleryImageGrid'
import { sharedTokens } from '../../theme/tokens'

export type { GalleryImage, SummaryItem, GalleryPanelProps } from './gallery-panel.types'
export type { SummaryTab } from './gallery-panel.utils'

const COMPACT_BREAKPOINT = 720
const EMPTY_SUMMARIES: SummaryItem[] = []
const EMPTY_IMAGES: GalleryImage[] = []

/** 记忆画廊：宽屏双栏；手机列表 + 点击进入详情 */
export const GalleryPanel: React.FC<GalleryPanelProps> = React.memo(function GalleryPanel({
  images,
  onImagePress,
  summaries,
  loading = false,
  onOpen,
  onEdit,
  onDelete,
  onSave
}) {
  const isSummaryMode = summaries !== undefined
  const summaryItems = summaries ?? EMPTY_SUMMARIES
  const { width } = useWindowDimensions()
  const isCompact = width < COMPACT_BREAKPOINT
  const { t } = useTranslation()
  const { colors } = useNativeTheme()
  const { setIsYearPickerOpen, handleItemClick, ...panel } = useGalleryPanel({
    summaries: summaryItems,
    onOpen,
    onSave
  })

  const handleListItemPress = useCallback(
    (id: string) => {
      if (isCompact) {
        onOpen?.(id)
        return
      }
      handleItemClick(id)
    },
    [handleItemClick, isCompact, onOpen]
  )

  const handleOpenYearPicker = useCallback(() => setIsYearPickerOpen(true), [setIsYearPickerOpen])
  const handleCloseYearPicker = useCallback(() => setIsYearPickerOpen(false), [setIsYearPickerOpen])

  if (!isSummaryMode) {
    return <GalleryImageGrid images={images ?? EMPTY_IMAGES} onImagePress={onImagePress} />
  }

  const showBlockingLoad = loading && summaryItems.length === 0

  return (
    <View style={styles.root}>
      <GalleryTabsHeader
        compact={isCompact}
        activeTab={panel.activeTab}
        selectedYear={panel.selectedYear}
        availableYears={panel.availableYears}
        isYearPickerOpen={panel.isYearPickerOpen}
        onTabChange={panel.handleTabChange}
        onOpenYearPicker={handleOpenYearPicker}
      />

      <GalleryYearPickerModal
        isOpen={panel.isYearPickerOpen}
        selectedYear={panel.selectedYear}
        availableYears={panel.availableYears}
        onClose={handleCloseYearPicker}
        onYearChange={panel.handleYearChange}
      />

      <SegmentedContent value={panel.activeTab} style={styles.body}>
        {showBlockingLoad ? (
          <ShimmerLoadingText
            visible
            mode="inline"
            label={t('summary.loading_summary', '正在加载总结…')}
            fadeInMs={0}
            style={{ backgroundColor: colors.bgApp }}
          />
        ) : isCompact ? (
          <GallerySummaryList
            compact
            items={panel.displayedSummaries}
            onItemClick={handleListItemPress}
            onScroll={panel.handleScroll}
            onViewportLayout={panel.handleViewportLayout}
            onContentSizeChange={panel.handleContentSizeChange}
            activeTab={panel.activeTab}
          />
        ) : (
          <View
            style={[
              styles.layout,
              {
                backgroundColor: colors.bgSurface,
                borderColor: colors.borderSubtle
              }
            ]}
          >
            <GallerySummaryList
              items={panel.displayedSummaries}
              selectedSummary={panel.selectedSummary}
              onItemClick={handleListItemPress}
              onScroll={panel.handleScroll}
              onViewportLayout={panel.handleViewportLayout}
              onContentSizeChange={panel.handleContentSizeChange}
              activeTab={panel.activeTab}
            />
            <GallerySummaryDetail
              summary={panel.selectedSummary}
              isEditing={panel.isEditing}
              editContent={panel.editContent}
              isSaving={panel.isSaving}
              canInlineEdit={!!onSave}
              onEditContentChange={panel.setEditContent}
              onStartInlineEdit={panel.handleStartInlineEdit}
              onEdit={onEdit}
              onDelete={onDelete}
              onSave={panel.handleSave}
              onCancel={panel.handleCancel}
            />
          </View>
        )}

        {loading && !showBlockingLoad ? (
          <View style={[styles.refreshOverlay, { backgroundColor: colors.bgApp + 'CC' }]}>
            <ActivityIndicator size="small" color={colors.primary} />
          </View>
        ) : null}
      </SegmentedContent>
    </View>
  )
})

const styles = StyleSheet.create({
  root: {
    flex: 1,
    minHeight: 0
  },
  body: {
    flex: 1,
    minHeight: 0,
    position: 'relative'
  },
  refreshOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center'
  },
  layout: {
    flex: 1,
    flexDirection: 'row',
    minHeight: 0,
    borderWidth: 1,
    borderTopWidth: 0,
    borderBottomLeftRadius: sharedTokens.radius.md,
    borderBottomRightRadius: sharedTokens.radius.md,
    overflow: 'hidden'
  }
})
