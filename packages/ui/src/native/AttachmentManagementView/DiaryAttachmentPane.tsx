import React, { useState } from 'react'
import { View, Text, TouchableOpacity } from 'react-native'
import { Calendar, CheckSquare, ChevronDown, Folder, Tag, Trash2 } from 'lucide-react-native'
import { useNativeTheme } from '../theme'
import { DEFAULT_STROKE_WIDTH } from '../../shared/icons/icon-sizes'
import type { AttachmentManagementViewModel } from './useAttachmentManagementView'
import type { AttachmentFilterMode } from './AttachmentFilterSheet'
import { attachmentManagementStyles as styles } from './attachment-management.styles'
import { OverviewCard } from './OverviewCard'
import { DiaryAttachmentGrid } from './DiaryAttachmentGrid'
import { AttachmentFilterSheet } from './AttachmentFilterSheet'

export const DiaryAttachmentPane: React.FC<{ vm: AttachmentManagementViewModel }> = ({ vm }) => {
  const { colors } = useNativeTheme()
  const [filterSheet, setFilterSheet] = useState<AttachmentFilterMode | null>(null)

  const {
    t,
    formatSize,
    diaryTotalSizeMB,
    diaryAttachments,
    diaryOrphanSizeMB,
    availableYears,
    diaryYear,
    setDiaryYear,
    diaryMonth,
    setDiaryMonth,
    diaryOrphanOnly,
    setDiaryOrphanOnly,
    pagedDiaryAttachments,
    selectedDiaryPaths,
    isDeleting,
    handleDeleteDiarySelected,
    toggleSelectAllDiary
  } = vm

  const yearActive = diaryYear !== 'all'
  const monthActive = diaryMonth !== 'all'
  const orphanActive = diaryOrphanOnly
  const showActionRow = pagedDiaryAttachments.length > 0

  return (
    <View>
      <OverviewCard
        items={[
          {
            label: t('settings.diary_attachment_total_size', '日记附件空间'),
            value: formatSize(diaryTotalSizeMB),
            valueColor: colors.primary
          },
          {
            label: t('settings.diary_attachment_total_count', '日记文件总数'),
            value: String(diaryAttachments.length)
          },
          {
            label: t('settings.diary_attachment_orphans_size', '孤立残余体积'),
            value: formatSize(diaryOrphanSizeMB),
            valueColor: diaryOrphanSizeMB > 0 ? colors.error : colors.textPrimary
          }
        ]}
      />

      <View style={styles.toolbar}>
        <View style={styles.filterRow}>
          {availableYears.length > 0 && (
            <TouchableOpacity
              activeOpacity={0.75}
              style={[
                styles.filterChip,
                {
                  backgroundColor: yearActive ? colors.primaryLight : colors.bgSurface,
                  borderColor: yearActive ? colors.primary : colors.borderControl
                }
              ]}
              onPress={() => setFilterSheet('year')}
            >
              <View style={styles.filterChipLeading}>
                <Calendar
                  size={13}
                  color={yearActive ? colors.primary : colors.textSecondary}
                  strokeWidth={DEFAULT_STROKE_WIDTH}
                />
                <Text
                  style={[
                    styles.filterChipText,
                    { color: yearActive ? colors.primary : colors.textPrimary }
                  ]}
                >
                  {diaryYear === 'all'
                    ? t('gallery.filter_all_years', '全部年份')
                    : `${diaryYear}${t('common.year_suffix', '年')}`}
                </Text>
              </View>
              <ChevronDown
                size={13}
                color={yearActive ? colors.primary : colors.textSecondary}
                strokeWidth={DEFAULT_STROKE_WIDTH}
              />
            </TouchableOpacity>
          )}

          <TouchableOpacity
            activeOpacity={0.75}
            style={[
              styles.filterChip,
              {
                backgroundColor: monthActive ? colors.primaryLight : colors.bgSurface,
                borderColor: monthActive ? colors.primary : colors.borderControl
              }
            ]}
            onPress={() => setFilterSheet('month')}
          >
            <View style={styles.filterChipLeading}>
              <Folder
                size={13}
                color={monthActive ? colors.primary : colors.textSecondary}
                strokeWidth={DEFAULT_STROKE_WIDTH}
              />
              <Text
                style={[
                  styles.filterChipText,
                  { color: monthActive ? colors.primary : colors.textPrimary }
                ]}
              >
                {diaryMonth === 'all'
                  ? t('settings.all_months', '全部月份')
                  : `${diaryMonth}${t('common.month_suffix', '月')}`}
              </Text>
            </View>
            <ChevronDown
              size={13}
              color={monthActive ? colors.primary : colors.textSecondary}
              strokeWidth={DEFAULT_STROKE_WIDTH}
            />
          </TouchableOpacity>

          <TouchableOpacity
            activeOpacity={0.75}
            style={[
              styles.filterChip,
              {
                backgroundColor: orphanActive ? colors.primaryLight : colors.bgSurface,
                borderColor: orphanActive ? colors.primary : colors.borderControl
              }
            ]}
            onPress={() => setFilterSheet('orphan')}
          >
            <View style={styles.filterChipLeading}>
              <Tag
                size={13}
                color={orphanActive ? colors.primary : colors.textSecondary}
                strokeWidth={DEFAULT_STROKE_WIDTH}
              />
              <Text
                style={[
                  styles.filterChipText,
                  { color: orphanActive ? colors.primary : colors.textPrimary }
                ]}
              >
                {diaryOrphanOnly
                  ? t('settings.tag_orphan', '孤立附件')
                  : t('settings.all_filters', '全部筛选')}
              </Text>
            </View>
            <ChevronDown
              size={13}
              color={orphanActive ? colors.primary : colors.textSecondary}
              strokeWidth={DEFAULT_STROKE_WIDTH}
            />
          </TouchableOpacity>
        </View>

        {showActionRow ? (
          <View style={styles.tabRow}>
            <View style={styles.actionLeftGroup}>
              <TouchableOpacity
                activeOpacity={0.75}
                style={[
                  styles.actionBtn,
                  { backgroundColor: colors.bgSurface, borderColor: colors.borderControl }
                ]}
                onPress={toggleSelectAllDiary}
              >
                <CheckSquare
                  size={14}
                  color={colors.textSecondary}
                  strokeWidth={DEFAULT_STROKE_WIDTH}
                />
                <Text style={[styles.actionBtnText, { color: colors.textPrimary }]}>
                  {selectedDiaryPaths.size === pagedDiaryAttachments.length
                    ? t('settings.attachment_deselect_all', '取消全选')
                    : t('settings.attachment_select_all', '全选本页')}
                </Text>
              </TouchableOpacity>
              {selectedDiaryPaths.size > 0 && (
                <TouchableOpacity
                  activeOpacity={0.75}
                  style={[
                    styles.actionBtn,
                    { backgroundColor: colors.error, borderColor: colors.error }
                  ]}
                  onPress={() => void handleDeleteDiarySelected()}
                  disabled={isDeleting}
                >
                  <Trash2
                    size={14}
                    color={colors.textOnPrimary}
                    strokeWidth={DEFAULT_STROKE_WIDTH}
                  />
                  <Text style={[styles.actionBtnText, { color: colors.textOnPrimary }]}>
                    {t('settings.attachment_delete_selected', '删除已选 ($count)').replace(
                      '$count',
                      selectedDiaryPaths.size.toString()
                    )}
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          </View>
        ) : null}
      </View>

      <DiaryAttachmentGrid vm={vm} />

      <AttachmentFilterSheet
        visible={filterSheet !== null}
        mode={filterSheet ?? 'year'}
        availableYears={availableYears}
        diaryYear={diaryYear}
        diaryMonth={diaryMonth}
        diaryOrphanOnly={diaryOrphanOnly}
        onClose={() => setFilterSheet(null)}
        onSelectYear={setDiaryYear}
        onSelectMonth={setDiaryMonth}
        onSelectOrphanOnly={setDiaryOrphanOnly}
      />
    </View>
  )
}
