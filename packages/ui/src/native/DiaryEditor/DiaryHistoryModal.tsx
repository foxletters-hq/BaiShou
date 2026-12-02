import React from 'react'
import {
  Modal as RNModal,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View
} from 'react-native'
import { Clock, History, X } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import {
  DEFAULT_DIARY_HISTORY_MAX_SNAPSHOTS,
  normalizeDiaryHistoryMaxSnapshots
} from '@baishou/shared'
import { ShimmerLoadingText } from '../ShimmerLoadingText'
import { useNativeTheme } from '../theme'
import { DEFAULT_STROKE_WIDTH } from '../../shared/icons/icon-sizes'
import type {
  DiaryHistoryPreviewResult,
  DiaryHistoryRetentionUpdateResult,
  DiaryHistoryVersionItem
} from './diary-history.types'
import { DiaryHistoryBatchDeleteModal } from './DiaryHistoryBatchDeleteModal'
import { DiaryHistoryPreviewPane } from './DiaryHistoryPreviewPane'
import { DiaryHistoryRetentionBar } from './DiaryHistoryRetentionBar'
import { DiaryHistoryTimelinePane } from './DiaryHistoryTimelinePane'
import { diaryHistoryModalStyles as styles } from './diary-history-modal.styles'
import { useNativeDiaryHistoryModalState } from './useNativeDiaryHistoryModalState'

export interface DiaryHistoryModalProps {
  visible: boolean
  selectedDate: Date
  currentContent: string
  onClose: () => void
  onLoadVersions: (date: Date) => Promise<DiaryHistoryVersionItem[]>
  onPreviewVersion: (
    version: DiaryHistoryVersionItem,
    date: Date
  ) => Promise<DiaryHistoryPreviewResult | null>
  onRestoreVersion: (
    version: DiaryHistoryVersionItem,
    preview: DiaryHistoryPreviewResult,
    date: Date
  ) => Promise<void>
  maxSnapshots?: number
  onChangeMaxSnapshots?: (
    nextMax: number
  ) => Promise<DiaryHistoryRetentionUpdateResult | void> | DiaryHistoryRetentionUpdateResult | void
  onDeleteVersion?: (version: DiaryHistoryVersionItem, date: Date) => Promise<void>
  onDeleteVersions?: (versions: DiaryHistoryVersionItem[], date: Date) => Promise<void>
}

export const DiaryHistoryModal: React.FC<DiaryHistoryModalProps> = ({
  visible,
  selectedDate,
  currentContent,
  onClose,
  onLoadVersions,
  onPreviewVersion,
  onRestoreVersion,
  maxSnapshots = DEFAULT_DIARY_HISTORY_MAX_SNAPSHOTS,
  onChangeMaxSnapshots,
  onDeleteVersion,
  onDeleteVersions
}) => {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()
  const { width: screenWidth, height: screenHeight } = useWindowDimensions()
  const isWide = screenWidth >= 720

  const state = useNativeDiaryHistoryModalState({
    visible,
    selectedDate,
    currentContent,
    onClose,
    onLoadVersions,
    onPreviewVersion,
    onRestoreVersion,
    onChangeMaxSnapshots,
    onDeleteVersion,
    onDeleteVersions
  })

  const maxCardWidth = isWide ? Math.min(screenWidth - 40, 820) : Math.min(screenWidth - 28, 520)
  const maxCardHeight = Math.min(screenHeight * 0.88, 740)
  const hasWorkspace = !state.isLoadingList && !state.listError && state.versions.length > 0

  return (
    <RNModal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={() => {
        if (!state.isModalBusy) onClose()
      }}
    >
      <View style={[styles.backdrop, { backgroundColor: colors.bgOverlay }]}>
        <Pressable
          style={StyleSheet.absoluteFillObject}
          onPress={() => {
            if (!state.isModalBusy) onClose()
          }}
        />
        <View
          style={[
            styles.card,
            {
              maxWidth: maxCardWidth,
              maxHeight: maxCardHeight,
              ...(hasWorkspace ? { height: maxCardHeight } : null),
              backgroundColor: colors.bgSurface,
              borderColor: colors.borderCard
            }
          ]}
        >
          <View style={[styles.header, { borderBottomColor: colors.borderSubtle }]}>
            <View style={styles.headerTitleGroup}>
              <History size={18} color={colors.primary} strokeWidth={DEFAULT_STROKE_WIDTH} />
              <Text style={[styles.headerTitle, { color: colors.textPrimary }]} numberOfLines={1}>
                {t('diary.history_versions', '历史版本')}
              </Text>
              <View
                style={[
                  styles.headerDateChip,
                  { backgroundColor: colors.bgApp, borderColor: colors.borderMuted }
                ]}
              >
                <Text style={[styles.headerDateText, { color: colors.textSecondary }]}>
                  {state.dateLabel}
                </Text>
              </View>
            </View>
            <Pressable
              onPress={onClose}
              disabled={state.isModalBusy}
              style={styles.closeBtn}
              accessibilityRole="button"
              accessibilityLabel={t('common.close', '关闭')}
            >
              <X size={18} color={colors.textSecondary} strokeWidth={DEFAULT_STROKE_WIDTH} />
            </Pressable>
          </View>

          <DiaryHistoryRetentionBar
            maxSnapshots={normalizeDiaryHistoryMaxSnapshots(maxSnapshots)}
            onChangeMaxSnapshots={
              onChangeMaxSnapshots ? (next) => void state.handleChangeRetention(next) : undefined
            }
            isSavingRetention={state.isSavingRetention}
            deletableCount={state.deletableCount}
            isBatchMode={state.isBatchMode}
            selectedBatchCount={state.selectedBatchCount}
            allDeletableSelected={state.allDeletableSelected}
            isBatchDeleting={state.isBatchDeleting}
            canBatchManage={state.canBatchManage}
            onEnterBatchMode={state.handleEnterBatchMode}
            onExitBatchMode={state.handleExitBatchMode}
            onToggleSelectAll={state.handleToggleSelectAll}
            onRequestBatchDelete={state.handleRequestBatchDelete}
            disabled={state.isLoadingList || state.isModalBusy}
          />

          {state.isLoadingList ? (
            <ShimmerLoadingText
              visible
              mode="inline"
              label={t('diary.loading_history', '正在加载历史版本…')}
              fadeInMs={0}
              style={[styles.stateBox, { flex: 0, flexBasis: 'auto' }]}
            />
          ) : state.listError ? (
            <View style={styles.stateBox}>
              <Text style={[styles.stateTitle, { color: colors.error }]}>
                {t('diary.history_load_failed', '读取历史版本失败')}
              </Text>
              <Text style={[styles.stateDesc, { color: colors.textSecondary }]}>
                {state.listError}
              </Text>
            </View>
          ) : state.versions.length === 0 ? (
            <View style={styles.stateBox}>
              <Clock size={28} color={colors.textTertiary} strokeWidth={DEFAULT_STROKE_WIDTH} />
              <Text style={[styles.stateTitle, { color: colors.textPrimary }]}>
                {t('diary.history_empty_title', '暂无历史快照')}
              </Text>
              <Text style={[styles.stateDesc, { color: colors.textSecondary }]}>
                {t(
                  'diary.history_empty_desc',
                  '后续每次编辑或保存日记时会自动留存本地快照；若已登录并解锁白守云，也会自动合并展示 30 天云端加密快照。'
                )}
              </Text>
            </View>
          ) : (
            <View style={{ flex: 1, minHeight: 0 }}>
              <View style={isWide ? styles.workspaceWide : styles.workspaceCompact}>
                <DiaryHistoryTimelinePane
                  isWide={isWide}
                  versions={state.versions}
                  selectedId={state.selectedId}
                  previewCache={state.previewCache}
                  timestampLabels={state.timestampLabels}
                  onSelectVersion={state.handleSelectVersion}
                  isBatchMode={state.isBatchMode}
                  selectedBatchIds={state.selectedBatchIds}
                  onToggleBatchSelect={state.handleToggleBatchSelect}
                />

                <DiaryHistoryPreviewPane
                  selectedVersion={state.selectedVersion}
                  isSelectedLatest={state.isSelectedLatest}
                  activePreview={state.activePreview}
                  currentContent={currentContent}
                  currentCharCount={state.currentCharCount}
                  isLoadingPreview={state.isLoadingPreview}
                  previewError={state.previewError}
                  viewMode={state.viewMode}
                  onChangeViewMode={state.setViewMode}
                  confirmingRestore={state.confirmingRestore}
                  onChangeConfirmingRestore={state.setConfirmingRestore}
                  isRestoring={state.isRestoring}
                  onConfirmRestore={() => void state.handleConfirmRestore()}
                  confirmingDelete={state.confirmingDelete}
                  onChangeConfirmingDelete={state.setConfirmingDelete}
                  isDeleting={state.isDeleting}
                  onConfirmDelete={
                    onDeleteVersion ? () => void state.handleConfirmDelete() : undefined
                  }
                />
              </View>
            </View>
          )}
        </View>
      </View>

      <DiaryHistoryBatchDeleteModal
        visible={visible && state.batchDeleteConfirmVisible}
        selectedCount={state.selectedBatchCount}
        isDeleting={state.isBatchDeleting}
        onCancel={state.handleCancelBatchDelete}
        onConfirm={() => void state.handleConfirmBatchDelete()}
      />
    </RNModal>
  )
}
