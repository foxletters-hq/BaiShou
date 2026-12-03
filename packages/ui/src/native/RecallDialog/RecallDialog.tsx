import React from 'react'
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions
} from 'react-native'
import { ArrowUpCircle, Search, Sparkles, X } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import { useNativeTheme } from '../theme'
import { SegmentedContent, SegmentedControl } from '../SegmentedControl'
import { DEFAULT_STROKE_WIDTH } from '../../shared/icons/icon-sizes'
import { DashboardSharedMemoryCard } from '../DashboardSharedMemoryCard'
import { Pagination } from '../Pagination'
import type { NativeRecallDialogProps } from './recall-dialog.types'
import { useRecallDialog, RECALL_MEMORY_PAGE_SIZE } from './useRecallDialog'
import { RecallDialogItem } from './RecallDialogItem'
import { RecallDialogDiaryItem } from './RecallDialogDiaryItem'
import { styles } from './recall-dialog.styles'
import { mobileTypography, sharedTokens } from '../../theme/tokens'

export type { RecallItem, NativeRecallDialogProps } from './recall-dialog.types'

export const RecallDialog: React.FC<NativeRecallDialogProps> = ({
  isOpen,
  onClose,
  items,
  isSearching,
  onInject,
  onSearch,
  searchMode = 'semantic',
  onToggleSearchMode,
  lookbackMonths,
  onMonthsChanged,
  onCopyContext,
  onCopyDiarySnippet,
  copyPreview,
  copyPreviewLoading,
  copyPrefix,
  onCopyPrefixChange
}) => {
  const { t } = useTranslation()
  const { colors, tokens, maxModalWidth } = useNativeTheme()
  const { height: windowHeight } = useWindowDimensions()
  const modalMaxHeight = Math.min(Math.floor(windowHeight * 0.8), 580)
  const dialog = useRecallDialog(isOpen, items, onSearch, onInject, onClose, searchMode)
  const showSharedMemoryCard =
    dialog.activeTab === 'diary' && onCopyContext && onMonthsChanged && lookbackMonths != null

  const memoryPageCount = Math.max(1, Math.ceil(items.length / RECALL_MEMORY_PAGE_SIZE))
  const safeMemoryPage = Math.min(dialog.memoryPage, memoryPageCount)
  const pagedMemoryItems =
    dialog.activeTab === 'memory'
      ? items.slice(
          (safeMemoryPage - 1) * RECALL_MEMORY_PAGE_SIZE,
          safeMemoryPage * RECALL_MEMORY_PAGE_SIZE
        )
      : items

  if (!isOpen) return null

  const searchPlaceholder =
    searchMode === 'semantic'
      ? t('recall.search_semantic_hint', '语义搜索记忆内容...')
      : t('recall.search_text_hint', '关键词搜索记忆内容...')
  const hasSearchQuery = dialog.searchQuery.trim().length > 0

  return (
    <Modal
      visible={isOpen}
      transparent
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <View style={[styles.overlay, { backgroundColor: colors.overlay }]}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel={t('common.close', '关闭')}
        />

        <View style={styles.dialogWrap} pointerEvents="box-none">
          <View
            style={[
              styles.dialog,
              {
                width: '92%',
                maxWidth: maxModalWidth,
                maxHeight: modalMaxHeight,
                backgroundColor: colors.bgSurface,
                borderColor: colors.borderCard
              }
            ]}
          >
            <View style={[styles.header, { borderBottomColor: colors.borderSubtle }]}>
              <View style={styles.headerTopRow}>
                <View style={styles.headerTitleGroup}>
                  <View style={[styles.headerBadge, { backgroundColor: colors.primaryLight }]}>
                    <Sparkles size={15} color={colors.primary} strokeWidth={DEFAULT_STROKE_WIDTH} />
                  </View>
                  <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>
                    {t('settings.recall_memories', '唤醒回忆')}
                  </Text>
                </View>

                <Pressable
                  onPress={onClose}
                  style={[styles.closeBtn, { backgroundColor: colors.bgSurfaceHigh }]}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  accessibilityRole="button"
                  accessibilityLabel={t('common.close', '关闭')}
                >
                  <X size={16} color={colors.textSecondary} strokeWidth={2} />
                </Pressable>
              </View>

              <SegmentedControl
                stretch
                size="small"
                value={dialog.activeTab}
                onChange={dialog.switchTab}
                options={[
                  {
                    value: 'diary',
                    label: t('recall.tab_diary', '日记档案')
                  },
                  {
                    value: 'memory',
                    label: t('recall.tab_memory', '向量记忆')
                  }
                ]}
              />
            </View>

            <SegmentedContent value={dialog.activeTab}>
              {dialog.activeTab === 'memory' ? (
                <View style={[styles.searchSection, { borderBottomColor: colors.borderSubtle }]}>
                  <View
                    style={[
                      styles.searchBox,
                      {
                        backgroundColor: colors.bgSurfaceLow,
                        borderColor: colors.borderControl
                      }
                    ]}
                  >
                    <View style={styles.searchInputInner}>
                      <View pointerEvents="none" style={styles.searchIconInside}>
                        <Search
                          size={16}
                          color={colors.textSecondary}
                          strokeWidth={DEFAULT_STROKE_WIDTH}
                        />
                      </View>
                      <TextInput
                        style={[styles.searchInput, { color: colors.textPrimary }]}
                        placeholder={searchPlaceholder}
                        placeholderTextColor={colors.textTertiary}
                        value={dialog.searchQuery}
                        onChangeText={dialog.setSearchQuery}
                        returnKeyType="search"
                        autoCorrect={false}
                        autoCapitalize="none"
                      />
                      {dialog.searchQuery.length > 0 ? (
                        <TouchableOpacity
                          onPress={() => dialog.setSearchQuery('')}
                          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                          activeOpacity={0.7}
                          style={styles.searchClearBtn}
                        >
                          <X
                            size={15}
                            color={colors.textTertiary}
                            strokeWidth={DEFAULT_STROKE_WIDTH}
                          />
                        </TouchableOpacity>
                      ) : null}
                    </View>
                  </View>

                  {onToggleSearchMode ? (
                    <SegmentedControl
                      stretch
                      size="small"
                      value={searchMode}
                      accessibilityLabel={t('recall.search_mode', '搜索方式')}
                      onChange={(mode) => {
                        if (mode !== searchMode) {
                          onToggleSearchMode()
                        }
                      }}
                      options={[
                        { value: 'semantic', label: t('recall.search_semantic', '语义搜索') },
                        { value: 'text', label: t('recall.search_text', '文本搜索') }
                      ]}
                    />
                  ) : null}
                </View>
              ) : null}
            </SegmentedContent>

            <ScrollView
              style={styles.listArea}
              contentContainerStyle={styles.listContent}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              <SegmentedContent value={`${dialog.activeTab}:${searchMode}`}>
                {dialog.activeTab === 'diary' ? (
                  <View style={styles.diaryWrap}>
                    {showSharedMemoryCard && (
                      <DashboardSharedMemoryCard
                        embedded
                        lookbackMonths={lookbackMonths}
                        onMonthsChanged={onMonthsChanged}
                        onCopyContext={onCopyContext}
                        copyPreview={copyPreview}
                        copyPreviewLoading={copyPreviewLoading}
                        copyPrefix={copyPrefix}
                        onCopyPrefixChange={onCopyPrefixChange}
                      />
                    )}
                    {isSearching ? (
                      <View style={styles.emptyStateCompact}>
                        <ActivityIndicator size="small" color={colors.primary} />
                        <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
                          {t('common.loading', '加载中...')}
                        </Text>
                      </View>
                    ) : (
                      items.map((item) => (
                        <RecallDialogDiaryItem
                          key={item.id}
                          item={item}
                          onCopy={onCopyDiarySnippet}
                        />
                      ))
                    )}
                  </View>
                ) : isSearching ? (
                  <View style={styles.emptyState}>
                    <ActivityIndicator size="small" color={colors.primary} />
                    <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
                      {t('common.loading', '加载中...')}
                    </Text>
                  </View>
                ) : items.length === 0 ? (
                  <View style={styles.emptyState}>
                    {!hasSearchQuery ? (
                      <View
                        style={[styles.emptyIconBadge, { backgroundColor: colors.bgSurfaceHigh }]}
                      >
                        <Search
                          size={18}
                          color={colors.textTertiary}
                          strokeWidth={DEFAULT_STROKE_WIDTH}
                        />
                      </View>
                    ) : null}
                    <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
                      {hasSearchQuery
                        ? t('recall.no_results', '未在库中匹配到任何历史记忆碎片。')
                        : t(
                            'recall.search_empty_prompt',
                            '输入关键词或想法，检索相关的历史记忆片段'
                          )}
                    </Text>
                  </View>
                ) : (
                  pagedMemoryItems.map((item) => (
                    <RecallDialogItem
                      key={item.id}
                      item={item}
                      isSelected={dialog.selectedIds.has(item.id)}
                      onToggle={dialog.toggleSelect}
                    />
                  ))
                )}
              </SegmentedContent>
            </ScrollView>

            <SegmentedContent value={dialog.activeTab}>
              {dialog.activeTab === 'memory' && items.length > RECALL_MEMORY_PAGE_SIZE ? (
                <View style={[styles.paginationArea, { borderTopColor: colors.borderSubtle }]}>
                  <Pagination
                    current={safeMemoryPage}
                    total={memoryPageCount}
                    onChange={dialog.setMemoryPage}
                    showJumper={false}
                    siblingCount={0}
                  />
                </View>
              ) : null}
            </SegmentedContent>

            <SegmentedContent value={dialog.activeTab}>
              {dialog.activeTab === 'memory' ? (
                <View
                  style={[
                    styles.footer,
                    {
                      borderTopColor: colors.borderSubtle,
                      backgroundColor: colors.bgSurface
                    }
                  ]}
                >
                  <View
                    style={[
                      styles.selectionPill,
                      {
                        backgroundColor: colors.bgSurfaceLow,
                        borderColor: colors.borderSubtle
                      }
                    ]}
                  >
                    <Text style={[styles.selectionCount, { color: colors.textSecondary }]}>
                      {t('recall.selected', '已选择')}
                    </Text>
                    <Text style={[styles.selectionNumber, { color: colors.primary }]}>
                      {dialog.selectedIds.size}
                    </Text>
                  </View>
                  <Pressable
                    onPress={dialog.handleInject}
                    disabled={dialog.selectedIds.size === 0}
                    style={({ pressed }) => ({
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: sharedTokens.spacing.xsPlus,
                      paddingHorizontal: tokens.spacing.md,
                      paddingVertical: tokens.spacing.sm,
                      borderRadius: tokens.radius.control,
                      backgroundColor:
                        dialog.selectedIds.size > 0 ? colors.primary : colors.bgSurfaceHigh,
                      opacity: pressed ? 0.85 : dialog.selectedIds.size === 0 ? 0.6 : 1
                    })}
                  >
                    <ArrowUpCircle
                      size={16}
                      color={dialog.selectedIds.size > 0 ? colors.onPrimary : colors.textTertiary}
                      strokeWidth={DEFAULT_STROKE_WIDTH}
                    />
                    <Text
                      style={{
                        fontSize: mobileTypography.secondary.fontSize,
                        fontWeight: '600',
                        color: dialog.selectedIds.size > 0 ? colors.onPrimary : colors.textTertiary
                      }}
                    >
                      {t('recall.inject', '提取至当前上下文对话')}
                    </Text>
                  </Pressable>
                </View>
              ) : null}
            </SegmentedContent>
          </View>
        </View>
      </View>
    </Modal>
  )
}
