import React, { useState } from 'react'
import { View, Text, TouchableOpacity, ActivityIndicator, TextInput } from 'react-native'
import { useTranslation } from 'react-i18next'
import { Search, Filter, X } from 'lucide-react-native'
import { YearMonthPicker, useNativeTheme } from '@baishou/ui/native'
import type { MobileDiarySyncMode } from '../../../providers/mobile-sync-entry-visibility.util'
import { diaryAppBarStyles as styles } from './DiaryAppBar.styles'
import { DiaryFilterModal } from './DiaryFilterModal'
import { DiarySyncCloudButton } from './DiarySyncCloudButton'

export interface DiaryAppBarProps {
  searchQuery: string
  onSearch: (query: string) => void
  selectedMonth: Date | null
  onMonthChange: (m: Date | null) => void
  filterWeathers: string[]
  onFilterWeathersChange: (weathers: string[]) => void
  filterMoods: string[]
  onFilterMoodsChange: (moods: string[]) => void
  filterFavorite: boolean
  onFilterFavoriteChange: (v: boolean) => void
  totalCount?: number
  isCountExact?: boolean
  loading?: boolean
  onSyncPress?: () => void
  syncMode?: MobileDiarySyncMode
  isSyncing?: boolean
  syncProgressPercent?: number | null
  hasPendingSync?: boolean
  justSynced?: boolean
  isServerDisconnected?: boolean
  /** 搜索 debounce 进行中 */
  isSearchPending?: boolean
  /** 所在页面是否聚焦；失焦时暂停同步云朵循环动画，避免后台空转 Choreographer */
  isScreenFocused?: boolean
  isSearchOpen: boolean
  onSearchOpenChange: (open: boolean) => void
}

export const DiaryAppBar: React.FC<DiaryAppBarProps> = ({
  searchQuery,
  onSearch,
  selectedMonth,
  onMonthChange,
  filterWeathers,
  onFilterWeathersChange,
  filterMoods,
  onFilterMoodsChange,
  filterFavorite,
  onFilterFavoriteChange,
  totalCount,
  isCountExact = true,
  loading = false,
  onSyncPress,
  syncMode = null,
  isSyncing = false,
  syncProgressPercent = null,
  hasPendingSync = false,
  justSynced = false,
  isServerDisconnected = false,
  isSearchPending = false,
  isScreenFocused = true,
  isSearchOpen,
  onSearchOpenChange
}) => {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()
  const [isFilterOpen, setIsFilterOpen] = useState(false)

  const hasActiveFilters = filterWeathers.length > 0 || filterMoods.length > 0 || filterFavorite
  const isSearching = searchQuery.trim().length > 0

  const baseCount =
    typeof totalCount === 'number'
      ? !isCountExact
        ? Math.max(0, totalCount - 1)
        : totalCount
      : null

  const formatExactOrPlusLabel = (raw: string, numericCount: number): string => {
    if (isCountExact) return raw
    const token = String(numericCount)
    const idx = raw.indexOf(token)
    return idx >= 0 ? `${raw.slice(0, idx)}${token}+${raw.slice(idx + token.length)}` : raw
  }

  const countBadgeText =
    isSearching && baseCount !== null && !loading
      ? formatExactOrPlusLabel(
          t('diary.search_entry_count', '找到 {{count}} 篇', { count: baseCount }),
          baseCount
        )
      : null

  const clearFilters = () => {
    onFilterWeathersChange([])
    onFilterMoodsChange([])
    onFilterFavoriteChange(false)
  }

  const closeSearch = () => {
    onSearchOpenChange(false)
    onSearch('')
  }

  const openSearch = () => {
    onSearchOpenChange(true)
  }

  return (
    <View
      style={[
        styles.appBar,
        {
          backgroundColor: colors.bgSurface,
          borderBottomColor: colors.borderSubtle
        }
      ]}
    >
      {isSearchOpen ? (
        <View style={styles.searchRow}>
          <View
            style={[
              styles.searchSectionWrap,
              styles.searchInputBox,
              {
                backgroundColor: colors.bgSurface,
                borderColor: colors.borderControl
              }
            ]}
          >
            <TextInput
              style={[styles.searchInput, { color: colors.textPrimary }]}
              value={searchQuery}
              onChangeText={onSearch}
              placeholder={t('common.please_search', '请搜索')}
              placeholderTextColor={colors.textTertiary}
              autoFocus
              returnKeyType="search"
              autoCorrect={false}
              autoCapitalize="none"
            />
            {searchQuery.length > 0 ? (
              <TouchableOpacity
                onPress={() => onSearch('')}
                style={styles.inlineClearBtn}
                accessibilityRole="button"
                accessibilityLabel={t('common.clear_search', '清除搜索')}
              >
                <X size={15} color={colors.textTertiary} strokeWidth={2} />
              </TouchableOpacity>
            ) : null}
          </View>
          {countBadgeText ? (
            <View
              style={[
                styles.countBadge,
                { backgroundColor: colors.bgApp, borderColor: colors.borderMuted }
              ]}
            >
              <Text style={[styles.countBadgeText, { color: colors.textSecondary }]}>
                {countBadgeText}
              </Text>
            </View>
          ) : null}
          {isSearchPending ? (
            <ActivityIndicator
              size="small"
              color={colors.primary}
              style={styles.searchPendingSpinner}
            />
          ) : null}
          <TouchableOpacity
            onPress={closeSearch}
            style={styles.closeSearchBtn}
            hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
            accessibilityRole="button"
            accessibilityLabel={t('common.close')}
          >
            <X size={20} color={colors.textPrimary} strokeWidth={2} />
          </TouchableOpacity>
        </View>
      ) : (
        <View style={styles.mainRow}>
          <View style={styles.left}>
            <YearMonthPicker
              selectedMonth={selectedMonth}
              onChange={onMonthChange}
              titlePlaceholder={t('diary.all_diaries')}
            />
            <TouchableOpacity
              style={[
                styles.filterBtn,
                {
                  borderWidth: 1,
                  borderColor: hasActiveFilters ? colors.primary : colors.borderControl,
                  backgroundColor: hasActiveFilters ? colors.primaryLight : colors.bgSurface
                }
              ]}
              onPress={() => setIsFilterOpen(true)}
              accessibilityRole="button"
              accessibilityLabel={t('diary.filter')}
              activeOpacity={0.75}
            >
              <Filter
                size={16}
                color={hasActiveFilters ? colors.primary : colors.textPrimary}
                strokeWidth={2}
              />
              {hasActiveFilters && (
                <View style={[styles.filterBadge, { backgroundColor: colors.primary }]} />
              )}
            </TouchableOpacity>
          </View>

          <View style={styles.right}>
            {onSyncPress && syncMode ? (
              <DiarySyncCloudButton
                syncMode={syncMode}
                isSyncing={isSyncing}
                progressPercent={syncProgressPercent}
                hasPendingSync={hasPendingSync}
                justSynced={justSynced}
                isServerDisconnected={isServerDisconnected}
                animate={isScreenFocused}
                onPress={onSyncPress}
              />
            ) : null}
            <TouchableOpacity
              onPress={openSearch}
              style={styles.iconBtn}
              accessibilityRole="button"
              accessibilityLabel={t('common.search_hint')}
            >
              {isSearchPending ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <Search size={22} color={colors.textPrimary} strokeWidth={2} />
              )}
            </TouchableOpacity>
          </View>
        </View>
      )}

      <DiaryFilterModal
        visible={isFilterOpen}
        onClose={() => setIsFilterOpen(false)}
        filterWeathers={filterWeathers}
        onFilterWeathersChange={onFilterWeathersChange}
        filterMoods={filterMoods}
        onFilterMoodsChange={onFilterMoodsChange}
        filterFavorite={filterFavorite}
        onFilterFavoriteChange={onFilterFavoriteChange}
        hasActiveFilters={hasActiveFilters}
        onClearFilters={clearFilters}
      />
    </View>
  )
}
