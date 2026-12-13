import React, { useState } from 'react'
import { ActivityIndicator, Pressable, Text, View } from 'react-native'
import { ChevronDown, ChevronUp, ListChecks, SlidersHorizontal, Trash2 } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import { DIARY_HISTORY_MAX_SNAPSHOTS_OPTIONS } from '@baishou/shared'
import { useNativeTheme } from '../theme'
import { DEFAULT_STROKE_WIDTH } from '../../shared/icons/icon-sizes'
import { diaryHistoryModalStyles as styles } from './diary-history-modal.styles'

export interface DiaryHistoryRetentionBarProps {
  maxSnapshots: number
  onChangeMaxSnapshots?: (nextMax: number) => void
  isSavingRetention?: boolean
  deletableCount: number
  isBatchMode: boolean
  selectedBatchCount: number
  allDeletableSelected: boolean
  isBatchDeleting: boolean
  canBatchManage: boolean
  onEnterBatchMode?: () => void
  onExitBatchMode?: () => void
  onToggleSelectAll?: () => void
  onRequestBatchDelete?: () => void
  disabled?: boolean
}

export const DiaryHistoryRetentionBar: React.FC<DiaryHistoryRetentionBarProps> = ({
  maxSnapshots,
  onChangeMaxSnapshots,
  isSavingRetention = false,
  deletableCount,
  isBatchMode,
  selectedBatchCount,
  allDeletableSelected,
  isBatchDeleting,
  canBatchManage,
  onEnterBatchMode,
  onExitBatchMode,
  onToggleSelectAll,
  onRequestBatchDelete,
  disabled = false
}) => {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()
  const [pickerOpen, setPickerOpen] = useState(false)

  const canChangeRetention =
    Boolean(onChangeMaxSnapshots) && !disabled && !isSavingRetention && !isBatchMode
  const canEnterBatch =
    canBatchManage &&
    Boolean(onEnterBatchMode) &&
    deletableCount > 0 &&
    !disabled &&
    !isBatchDeleting
  const canToggleSelectAll =
    Boolean(onToggleSelectAll) && deletableCount > 0 && !disabled && !isBatchDeleting
  const canDeleteSelected =
    Boolean(onRequestBatchDelete) && selectedBatchCount > 0 && !disabled && !isBatchDeleting

  const handleSelectOption = (option: number) => {
    setPickerOpen(false)
    if (option === maxSnapshots || !onChangeMaxSnapshots) return
    onChangeMaxSnapshots(option)
  }

  return (
    <View
      style={[
        styles.retentionBar,
        {
          backgroundColor: colors.bgSurface,
          borderBottomColor: colors.borderSubtle
        }
      ]}
    >
      <View style={styles.retentionTopRow}>
        <View style={styles.retentionLeftGroup}>
          <SlidersHorizontal
            size={13}
            color={colors.textSecondary}
            strokeWidth={DEFAULT_STROKE_WIDTH}
          />
          <Text style={[styles.retentionLabel, { color: colors.textSecondary }]}>
            {t('diary.history_retention_label', '保留上限')}
          </Text>
          <Pressable
            onPress={() => {
              if (!canChangeRetention) return
              setPickerOpen((prev) => !prev)
            }}
            disabled={!canChangeRetention}
            accessibilityRole="button"
            accessibilityLabel={t('diary.history_retention_label', '保留上限')}
            accessibilityState={{
              expanded: pickerOpen && !isBatchMode,
              disabled: !canChangeRetention
            }}
            style={[
              styles.retentionTriggerBtn,
              {
                backgroundColor: pickerOpen && !isBatchMode ? colors.primaryLight : colors.bgApp,
                borderColor: pickerOpen && !isBatchMode ? colors.primary : colors.borderMuted,
                opacity: canChangeRetention ? 1 : 0.6
              }
            ]}
          >
            {isSavingRetention ? <ActivityIndicator size="small" color={colors.primary} /> : null}
            <Text
              style={[
                styles.retentionTriggerText,
                { color: pickerOpen && !isBatchMode ? colors.primary : colors.textPrimary }
              ]}
            >
              {t('diary.history_retention_value', '保留 {{count}} 份', { count: maxSnapshots })}
            </Text>
            {onChangeMaxSnapshots ? (
              pickerOpen && !isBatchMode ? (
                <ChevronUp size={13} color={colors.primary} strokeWidth={DEFAULT_STROKE_WIDTH} />
              ) : (
                <ChevronDown
                  size={13}
                  color={colors.textSecondary}
                  strokeWidth={DEFAULT_STROKE_WIDTH}
                />
              )
            ) : null}
          </Pressable>
        </View>

        {isBatchMode ? (
          <View style={styles.batchActionsGroup}>
            <Pressable
              onPress={() => onToggleSelectAll?.()}
              disabled={!canToggleSelectAll}
              accessibilityRole="button"
              style={[
                styles.batchPill,
                {
                  backgroundColor: colors.bgApp,
                  borderColor: allDeletableSelected ? colors.primary : colors.borderMuted,
                  opacity: canToggleSelectAll ? 1 : 0.5
                }
              ]}
            >
              <Text
                style={[
                  styles.batchPillText,
                  { color: allDeletableSelected ? colors.primary : colors.textPrimary }
                ]}
              >
                {allDeletableSelected
                  ? t('diary.history_batch_deselect_all', '取消全选')
                  : t('diary.history_batch_select_all', '全选')}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => onRequestBatchDelete?.()}
              disabled={!canDeleteSelected}
              accessibilityRole="button"
              style={[
                styles.batchPill,
                {
                  backgroundColor: colors.bgApp,
                  borderColor: canDeleteSelected ? colors.error : colors.borderMuted,
                  opacity: canDeleteSelected ? 1 : 0.5
                }
              ]}
            >
              {isBatchDeleting ? (
                <ActivityIndicator size="small" color={colors.error} />
              ) : (
                <Trash2
                  size={12}
                  color={canDeleteSelected ? colors.error : colors.textTertiary}
                  strokeWidth={DEFAULT_STROKE_WIDTH}
                />
              )}
              <Text
                style={[
                  styles.batchPillText,
                  { color: canDeleteSelected ? colors.error : colors.textTertiary }
                ]}
              >
                {t('diary.history_batch_delete_selected', '删除 ({{count}})', {
                  count: selectedBatchCount
                })}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => onExitBatchMode?.()}
              disabled={isBatchDeleting}
              accessibilityRole="button"
              style={[
                styles.batchPill,
                {
                  backgroundColor: colors.primaryLight,
                  borderColor: colors.primary,
                  opacity: isBatchDeleting ? 0.5 : 1
                }
              ]}
            >
              <Text style={[styles.batchPillText, { color: colors.primary }]}>
                {t('diary.history_batch_done', '完成')}
              </Text>
            </Pressable>
          </View>
        ) : canBatchManage ? (
          <View style={styles.batchActionsGroup}>
            <Pressable
              onPress={() => {
                setPickerOpen(false)
                onEnterBatchMode?.()
              }}
              disabled={!canEnterBatch}
              accessibilityRole="button"
              accessibilityState={{ disabled: !canEnterBatch }}
              style={[
                styles.batchPill,
                {
                  backgroundColor: colors.bgApp,
                  borderColor: colors.borderMuted,
                  opacity: canEnterBatch ? 1 : 0.45
                }
              ]}
            >
              <ListChecks
                size={12}
                color={canEnterBatch ? colors.textPrimary : colors.textTertiary}
                strokeWidth={DEFAULT_STROKE_WIDTH}
              />
              <Text
                style={[
                  styles.batchPillText,
                  { color: canEnterBatch ? colors.textPrimary : colors.textTertiary }
                ]}
              >
                {t('diary.history_batch_manage', '批量管理')}
              </Text>
            </Pressable>
          </View>
        ) : null}
      </View>

      {pickerOpen && !isBatchMode && onChangeMaxSnapshots ? (
        <View style={styles.retentionOptionsRow}>
          {DIARY_HISTORY_MAX_SNAPSHOTS_OPTIONS.map((option) => {
            const active = option === maxSnapshots
            return (
              <Pressable
                key={option}
                onPress={() => handleSelectOption(option)}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                style={[
                  styles.retentionOptionChip,
                  {
                    backgroundColor: active ? colors.primaryLight : colors.bgApp,
                    borderColor: active ? colors.primary : colors.borderMuted
                  }
                ]}
              >
                <Text
                  style={[
                    styles.retentionOptionText,
                    { color: active ? colors.primary : colors.textSecondary }
                  ]}
                >
                  {t('diary.history_retention_value', '保留 {{count}} 份', { count: option })}
                </Text>
              </Pressable>
            )
          })}
        </View>
      ) : null}
    </View>
  )
}
