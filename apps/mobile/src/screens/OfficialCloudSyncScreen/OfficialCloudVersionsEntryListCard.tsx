import React from 'react'
import { Pressable, Text, View } from 'react-native'
import { ChevronRight, Cloud, HardDrive, Trash2 } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import type { VaultDiaryHistoryEntry } from '@baishou/shared'
import type { useNativeTheme } from '@baishou/ui/native'
import { officialCloudVersionsStyles as styles } from './official-cloud-versions.styles'
import { formatOfficialCloudLocalDateTime } from './official-cloud-mobile.utils'

type ThemeColors = ReturnType<typeof useNativeTheme>['colors']

export interface OfficialCloudVersionsEntryListCardProps {
  filterMode: 'all' | 'deleted'
  viewYear: number
  viewMonth: number
  entries: readonly VaultDiaryHistoryEntry[]
  weekdayList: readonly string[]
  colors: ThemeColors
  onSelectEntry: (entry: VaultDiaryHistoryEntry) => void
}

function formatEntryDateWithWeekday(
  dateKey: string | null,
  fallbackName: string,
  weekdays: readonly string[]
): string {
  if (!dateKey || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return fallbackName
  const [y, m, d] = dateKey.split('-').map((n) => Number.parseInt(n, 10))
  if (!y || !m || !d) return dateKey
  const jsDay = new Date(y, m - 1, d).getDay()
  const isoDay = jsDay === 0 ? 7 : jsDay
  const label = weekdays[isoDay] ?? ''
  return label ? `${dateKey} · ${label}` : dateKey
}

export const OfficialCloudVersionsEntryListCard: React.FC<
  OfficialCloudVersionsEntryListCardProps
> = ({ filterMode, viewYear, viewMonth, entries, weekdayList, colors, onSelectEntry }) => {
  const { t } = useTranslation()

  return (
    <View
      style={[
        styles.sectionCard,
        { backgroundColor: colors.bgSurface, borderColor: colors.borderCard }
      ]}
    >
      <View style={styles.sectionHeaderRow}>
        <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
          {filterMode === 'deleted'
            ? t('official_cloud.versions_deleted_list_title', '已删除日记（可找回 / 彻底清除）')
            : t('official_cloud.versions_month_list_title', '{{year}} 年 {{month}} 月记录', {
                year: viewYear,
                month: viewMonth
              })}
        </Text>
        <Text style={[styles.caption, { color: colors.textTertiary }]}>
          {t('official_cloud.versions_entry_count', '{{count}} 篇', {
            count: entries.length
          })}
        </Text>
      </View>

      {entries.length === 0 ? (
        <Text style={[styles.caption, { color: colors.textTertiary }]}>
          {filterMode === 'deleted'
            ? t('official_cloud.versions_no_deleted_in_vault', '该小窝下暂无已删除日记的历史版本')
            : t(
                'official_cloud.versions_no_entries_in_month',
                '本月暂无日记历史记录，可切换月份查看'
              )}
        </Text>
      ) : (
        <View style={styles.entryList}>
          {entries.map((entry) => (
            <Pressable
              key={entry.id}
              onPress={() => onSelectEntry(entry)}
              style={({ pressed }) => [
                styles.entryRow,
                {
                  backgroundColor: colors.bgApp,
                  borderColor: entry.isDeleted ? colors.error : colors.borderMuted,
                  opacity: pressed ? 0.78 : 1
                }
              ]}
            >
              <View style={styles.flex1}>
                <View style={styles.entryTitleRow}>
                  <Text
                    style={[styles.entryDateText, { color: colors.textPrimary }]}
                    numberOfLines={1}
                  >
                    {formatEntryDateWithWeekday(entry.dateKey, entry.displayName, weekdayList)}
                  </Text>
                  {entry.isDeleted ? (
                    <View style={[styles.statusPill, { backgroundColor: colors.errorContainer }]}>
                      <Trash2
                        size={11}
                        color={colors.onErrorContainer ?? colors.error}
                        strokeWidth={2}
                      />
                      <Text
                        style={[
                          styles.statusPillText,
                          { color: colors.onErrorContainer ?? colors.error }
                        ]}
                      >
                        {t('official_cloud.versions_tag_deleted', '已删除')}
                      </Text>
                    </View>
                  ) : null}
                </View>
                <View style={styles.entryMetaRow}>
                  {entry.hasCloud ? (
                    <View style={styles.sourceInline}>
                      <Cloud size={11} color={colors.primary} strokeWidth={2} />
                      <Text style={[styles.metaSmall, { color: colors.primary }]}>
                        {t('diary.history_source_cloud', '白守云')}
                      </Text>
                    </View>
                  ) : null}
                  {entry.hasLocal ? (
                    <View style={styles.sourceInline}>
                      <HardDrive size={11} color={colors.textSecondary} strokeWidth={2} />
                      <Text style={[styles.metaSmall, { color: colors.textSecondary }]}>
                        {t('diary.history_source_local', '本机')}
                      </Text>
                    </View>
                  ) : null}
                  {entry.lastModified ? (
                    <Text style={[styles.metaSmall, { color: colors.textTertiary }]}>
                      {formatOfficialCloudLocalDateTime(entry.lastModified, false)}
                    </Text>
                  ) : null}
                </View>
              </View>
              <ChevronRight size={16} color={colors.textTertiary} strokeWidth={2} />
            </Pressable>
          ))}
        </View>
      )}
    </View>
  )
}
