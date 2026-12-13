import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, ScrollView, Text, TouchableOpacity, View } from 'react-native'
import { useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { ChevronDown, Folder, RefreshCw } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import { collectAvailableHistoryMonths, type VaultDiaryHistoryEntry } from '@baishou/shared'
import {
  HelpTooltip,
  SegmentedControl,
  ShimmerLoadingText,
  scrollIndicatorStyle,
  useNativeTheme,
  useNativeToast
} from '@baishou/ui/native'
import { sharedTokens } from '@baishou/ui/theme/tokens'
import { StackScreenLayout } from '../../components/StackScreenLayout'
import { getStackScreenChrome } from '../../components/stackScreenChrome'
import { useBaishou } from '../../providers/BaishouProvider'
import { OfficialCloudVaultPickerModal } from './OfficialCloudVaultPickerModal'
import { OfficialCloudVersionsCalendarCard } from './OfficialCloudVersionsCalendarCard'
import { OfficialCloudVersionsEntryListCard } from './OfficialCloudVersionsEntryListCard'
import { officialCloudVersionsStyles as styles } from './official-cloud-versions.styles'
import {
  resolveMobileVersionsBodySections,
  type VersionsFilterMode
} from './official-cloud-versions-view.util'
import { useOfficialCloudVersionsIndex } from './useOfficialCloudVersionsIndex'

const WEEKDAY_FALLBACKS = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const

function parseYearMonth(ym: string): { year: number; month: number } {
  const [yStr, mStr] = ym.split('-')
  const year = Number.parseInt(yStr ?? '', 10)
  const month = Number.parseInt(mStr ?? '', 10)
  if (Number.isFinite(year) && Number.isFinite(month) && month >= 1 && month <= 12) {
    return { year, month }
  }
  const now = new Date()
  return { year: now.getFullYear(), month: now.getMonth() + 1 }
}

export const OfficialCloudVersionsScreen: React.FC = () => {
  const { t } = useTranslation()
  const { colors, isDark } = useNativeTheme()
  const insets = useSafeAreaInsets()
  const router = useRouter()
  const toast = useNativeToast()
  const { services } = useBaishou()

  const { loading, refreshing, loadError, canAccessVersions, groups, loadHistoryIndex } =
    useOfficialCloudVersionsIndex({ services, t, toast })

  const now = new Date()
  const [selectedVaultKey, setSelectedVaultKey] = useState<string>('')
  const [vaultPickerVisible, setVaultPickerVisible] = useState(false)
  const [filterMode, setFilterMode] = useState<VersionsFilterMode>('all')
  const [viewYear, setViewYear] = useState<number>(now.getFullYear())
  const [viewMonth, setViewMonth] = useState<number>(now.getMonth() + 1)
  const autoAlignedKeyRef = useRef<string>('')

  const weekdayList = useMemo(() => {
    const raw = t('common.weekdays', { returnObjects: true })
    if (Array.isArray(raw) && raw.length >= 8 && raw.every((x) => typeof x === 'string')) {
      return raw as string[]
    }
    return [...WEEKDAY_FALLBACKS]
  }, [t])

  useEffect(() => {
    if (groups.length === 0) {
      setSelectedVaultKey('')
      return
    }
    if (!selectedVaultKey || !groups.some((g) => g.vaultKey === selectedVaultKey)) {
      setSelectedVaultKey(groups[0]!.vaultKey)
    }
  }, [groups, selectedVaultKey])

  const activeGroup = useMemo(
    () => groups.find((g) => g.vaultKey === selectedVaultKey) ?? groups[0] ?? null,
    [groups, selectedVaultKey]
  )

  const filteredEntries = useMemo(() => {
    if (!activeGroup) return []
    if (filterMode === 'deleted') {
      return activeGroup.entries.filter((e) => e.isDeleted)
    }
    return activeGroup.entries
  }, [activeGroup, filterMode])

  const availableMonths = useMemo(
    () => collectAvailableHistoryMonths(filteredEntries),
    [filteredEntries]
  )

  useEffect(() => {
    if (availableMonths.length === 0) return
    const alignKey = `${activeGroup?.vaultKey ?? ''}::${filterMode}::${availableMonths[0] ?? ''}`
    if (autoAlignedKeyRef.current === alignKey) return
    autoAlignedKeyRef.current = alignKey
    const latest = parseYearMonth(availableMonths[0]!)
    setViewYear(latest.year)
    setViewMonth(latest.month)
  }, [activeGroup?.vaultKey, availableMonths, filterMode])

  const handlePrevMonth = useCallback(() => {
    setViewMonth((prev) => {
      if (prev === 1) {
        setViewYear((y) => y - 1)
        return 12
      }
      return prev - 1
    })
  }, [])

  const handleNextMonth = useCallback(() => {
    setViewMonth((prev) => {
      if (prev === 12) {
        setViewYear((y) => y + 1)
        return 1
      }
      return prev + 1
    })
  }, [])

  const handleJumpToMonth = useCallback((ym: string) => {
    const parsed = parseYearMonth(ym)
    setViewYear(parsed.year)
    setViewMonth(parsed.month)
  }, [])

  const handleSelectEntry = useCallback(
    (entry: VaultDiaryHistoryEntry) => {
      router.push({
        pathname: '/settings/official-cloud-versions-detail',
        params: {
          vaultName: entry.vaultName,
          vaultDirName: entry.vaultDirName,
          vaultKey: entry.vaultKey,
          relPath: entry.relPath,
          dateKey: entry.dateKey ?? '',
          displayName: entry.displayName,
          isDeleted: entry.isDeleted ? '1' : '0'
        }
      })
    },
    [router]
  )

  const bodySections = useMemo(
    () =>
      resolveMobileVersionsBodySections({
        filterMode,
        entries: activeGroup?.entries ?? []
      }),
    [activeGroup?.entries, filterMode]
  )

  const chrome = getStackScreenChrome(colors)
  const totalInVault = activeGroup?.totalCount ?? 0
  const deletedInVault = activeGroup?.deletedCount ?? 0
  const helpContent = t(
    'official_cloud.versions_help_content',
    '1. 双重守护来源：自动汇总「白守云加密快照」与「本机历史快照」，断网或仅本机编辑也能回退。\n2. 正常日记（蓝点）：当前仍在小窝中的日记。点击日历上的日期可查看历次修改记录、对比内容差异，并一键回退到旧版本（恢复前会自动备份当前内容）。\n3. 已删除（红点）：正文已被删除、但云端或本机仍留有历史快照的日记（相当于日记回收站）。切换到「已删除」可跨月份一眼找回整篇日记，或点击「彻底清除历史」永久销毁以释放空间。\n4. 留存规则：单篇日记默认保留最近 5 个版本（可在日记历史设置中调整）；云端快照保留 30 天，且每篇最新 1 份快照豁免超期自动清理。'
  )

  return (
    <StackScreenLayout
      title={t('official_cloud.versions_page_title', '历史版本时光机')}
      {...chrome}
      rightAction={
        <View style={styles.headerActionsRow}>
          <HelpTooltip content={helpContent} hitSlop={8} />
          <TouchableOpacity
            onPress={() => void loadHistoryIndex()}
            disabled={loading || refreshing}
            hitSlop={8}
            style={styles.headerRefreshBtn}
            accessibilityRole="button"
            accessibilityLabel={t('official_cloud.btn_refresh_overview', '刷新状态')}
          >
            {refreshing ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : (
              <RefreshCw size={18} color={colors.textPrimary} strokeWidth={2} />
            )}
          </TouchableOpacity>
        </View>
      }
    >
      <ScrollView
        style={styles.flex1}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: insets.bottom + sharedTokens.spacing.xl },
          loading ? { flexGrow: 1 } : null
        ]}
        indicatorStyle={scrollIndicatorStyle(isDark)}
        showsVerticalScrollIndicator={false}
      >
        {!canAccessVersions ? (
          <View
            style={[
              styles.bannerCard,
              { backgroundColor: colors.bgSurface, borderColor: colors.warning }
            ]}
          >
            <Text style={[styles.caption, { color: colors.textSecondary }]}>
              {t(
                'official_cloud.err_versions_subscription_locked',
                '当前云同步会员未开通或已超过 30 天宽限期，暂无法查看云端历史版本；请先开通或续费会员。'
              )}
            </Text>
          </View>
        ) : null}

        {loadError ? (
          <View
            style={[
              styles.bannerCard,
              { backgroundColor: colors.bgSurface, borderColor: colors.warning }
            ]}
          >
            <Text style={[styles.caption, { color: colors.textPrimary }]}>{loadError}</Text>
          </View>
        ) : null}

        {loading ? (
          <ShimmerLoadingText
            visible
            mode="inline"
            label={t('diary.loading_history', '正在加载历史版本…')}
            fadeInMs={0}
            style={[styles.centerBox, { minHeight: sharedTokens.spacing.xxxl * 2 }]}
          />
        ) : groups.length === 0 ? (
          <View
            style={[
              styles.emptyCard,
              { backgroundColor: colors.bgSurface, borderColor: colors.borderCard }
            ]}
          >
            <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>
              {t('official_cloud.versions_no_candidates', '暂未检索到可回退的日记历史记录')}
            </Text>
            <Text style={[styles.caption, styles.emptyDesc, { color: colors.textSecondary }]}>
              {t(
                'official_cloud.versions_empty_index_desc',
                '后续编辑、同步或删除日记后，会自动在此按小窝与日期归档历史快照，支持随时找回或彻底清除。'
              )}
            </Text>
          </View>
        ) : (
          <View style={styles.stack}>
            <View
              style={[
                styles.sectionCard,
                { backgroundColor: colors.bgSurface, borderColor: colors.borderCard }
              ]}
            >
              <View style={styles.sectionHeaderRow}>
                <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
                  {t('official_cloud.versions_select_vault', '选择小窝')}
                </Text>
                <Text style={[styles.caption, { color: colors.textTertiary }]}>
                  {t('official_cloud.versions_vault_summary', '共 {{vaults}} 个小窝', {
                    vaults: groups.length
                  })}
                </Text>
              </View>

              <TouchableOpacity
                activeOpacity={0.75}
                onPress={() => setVaultPickerVisible(true)}
                accessibilityRole="button"
                accessibilityLabel={t('official_cloud.versions_select_vault', '选择小窝')}
                style={[
                  styles.vaultPickerTrigger,
                  {
                    backgroundColor: colors.bgSurface,
                    borderColor: colors.borderControl
                  }
                ]}
              >
                <View style={styles.vaultTriggerLeft}>
                  <Folder size={16} color={colors.primary} strokeWidth={2} />
                  <Text
                    style={[styles.vaultTriggerName, { color: colors.textPrimary }]}
                    numberOfLines={1}
                  >
                    {activeGroup?.vaultName ?? ''}
                  </Text>
                </View>

                <View style={styles.vaultTriggerMeta}>
                  <Text style={[styles.vaultChipCount, { color: colors.textTertiary }]}>
                    {t('official_cloud.versions_entry_count', '{{count}} 篇', {
                      count: totalInVault
                    })}
                  </Text>
                  {deletedInVault > 0 ? (
                    <View
                      style={[styles.deletedDotBadge, { backgroundColor: colors.errorContainer }]}
                    >
                      <Text
                        style={[
                          styles.deletedDotBadgeText,
                          { color: colors.onErrorContainer ?? colors.error }
                        ]}
                      >
                        {t('official_cloud.versions_deleted_short_count', '删 {{count}}', {
                          count: deletedInVault
                        })}
                      </Text>
                    </View>
                  ) : null}
                  <ChevronDown size={16} color={colors.textSecondary} strokeWidth={2} />
                </View>
              </TouchableOpacity>

              <SegmentedControl<VersionsFilterMode>
                value={filterMode}
                onChange={setFilterMode}
                size="small"
                options={[
                  {
                    value: 'all',
                    label: t('official_cloud.versions_filter_all', '全部日记 ({{count}})', {
                      count: totalInVault
                    })
                  },
                  {
                    value: 'deleted',
                    label: t('official_cloud.versions_filter_deleted', '已删除 ({{count}})', {
                      count: deletedInVault
                    })
                  }
                ]}
              />
            </View>

            {bodySections.showCalendar ? (
              <OfficialCloudVersionsCalendarCard
                year={viewYear}
                month={viewMonth}
                entries={filteredEntries}
                availableMonths={availableMonths}
                colors={colors}
                onPrevMonth={handlePrevMonth}
                onNextMonth={handleNextMonth}
                onJumpToMonth={handleJumpToMonth}
                onSelectEntry={handleSelectEntry}
              />
            ) : null}

            {bodySections.showEntryList ? (
              <OfficialCloudVersionsEntryListCard
                filterMode={filterMode}
                viewYear={viewYear}
                viewMonth={viewMonth}
                entries={bodySections.listedEntries}
                weekdayList={weekdayList}
                colors={colors}
                onSelectEntry={handleSelectEntry}
              />
            ) : null}
          </View>
        )}
      </ScrollView>

      <OfficialCloudVaultPickerModal
        visible={vaultPickerVisible}
        groups={groups}
        selectedVaultKey={activeGroup?.vaultKey ?? ''}
        colors={colors}
        isDark={isDark}
        onSelectVault={setSelectedVaultKey}
        onClose={() => setVaultPickerVisible(false)}
      />
    </StackScreenLayout>
  )
}
