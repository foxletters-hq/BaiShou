import React, { useMemo } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import { buildHistoryMonthCalendarCells, type VaultDiaryHistoryEntry } from '@baishou/shared'
import { Button, type useNativeTheme } from '@baishou/ui/native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'

type ThemeColors = ReturnType<typeof useNativeTheme>['colors']

export interface OfficialCloudVersionsCalendarCardProps {
  year: number
  month: number
  entries: readonly VaultDiaryHistoryEntry[]
  availableMonths: readonly string[]
  colors: ThemeColors
  onPrevMonth: () => void
  onNextMonth: () => void
  onJumpToMonth: (yearMonth: string) => void
  onSelectEntry: (entry: VaultDiaryHistoryEntry) => void
}

const WEEKDAY_FALLBACKS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const

export const OfficialCloudVersionsCalendarCard: React.FC<
  OfficialCloudVersionsCalendarCardProps
> = ({
  year,
  month,
  entries,
  availableMonths,
  colors,
  onPrevMonth,
  onNextMonth,
  onJumpToMonth,
  onSelectEntry
}) => {
  const { t } = useTranslation()

  const cells = useMemo(
    () => buildHistoryMonthCalendarCells(year, month, entries),
    [entries, month, year]
  )

  const currentYm = `${year}-${String(month).padStart(2, '0')}`
  const monthHasEntries = useMemo(() => cells.some((c) => c.entry !== null), [cells])
  const latestAvailableMonth = availableMonths[0] ?? null

  const weekdayLabels = useMemo(() => {
    const raw = t('common.weekdays', { returnObjects: true })
    if (Array.isArray(raw) && raw.length >= 8 && raw.every((x) => typeof x === 'string')) {
      const list = raw as string[]
      return [list[7]!, list[1]!, list[2]!, list[3]!, list[4]!, list[5]!, list[6]!]
    }
    return [...WEEKDAY_FALLBACKS]
  }, [t])

  const monthTitle = t('official_cloud.versions_calendar_month_title', '{{year}} 年 {{month}} 月', {
    year,
    month
  })

  return (
    <View
      style={[styles.card, { backgroundColor: colors.bgSurface, borderColor: colors.borderCard }]}
    >
      <View style={styles.headerRow}>
        <Pressable
          onPress={onPrevMonth}
          hitSlop={8}
          style={({ pressed }) => [
            styles.navBtn,
            {
              backgroundColor: colors.bgApp,
              borderColor: colors.borderControl,
              opacity: pressed ? 0.72 : 1
            }
          ]}
          accessibilityRole="button"
          accessibilityLabel={t('official_cloud.versions_prev_month', '上一个月')}
        >
          <ChevronLeft size={16} color={colors.textPrimary} strokeWidth={2} />
        </Pressable>

        <View style={styles.monthTitleWrap}>
          <Calendar size={15} color={colors.primary} strokeWidth={2} />
          <Text style={[styles.monthTitle, { color: colors.textPrimary }]}>{monthTitle}</Text>
        </View>

        <Pressable
          onPress={onNextMonth}
          hitSlop={8}
          style={({ pressed }) => [
            styles.navBtn,
            {
              backgroundColor: colors.bgApp,
              borderColor: colors.borderControl,
              opacity: pressed ? 0.72 : 1
            }
          ]}
          accessibilityRole="button"
          accessibilityLabel={t('official_cloud.versions_next_month', '下一个月')}
        >
          <ChevronRight size={16} color={colors.textPrimary} strokeWidth={2} />
        </Pressable>
      </View>

      <View style={styles.weekRow}>
        {weekdayLabels.map((label, idx) => (
          <View key={idx} style={styles.weekCell}>
            <Text style={[styles.weekText, { color: colors.textTertiary }]}>{label}</Text>
          </View>
        ))}
      </View>

      <View style={styles.grid}>
        {cells.map((cell) => {
          if (cell.dayNumber === null) {
            return <View key={cell.key} style={styles.dayCellOuter} />
          }
          const entry = cell.entry
          const isDeleted = Boolean(entry?.isDeleted)
          const hasRecord = Boolean(entry)

          return (
            <View key={cell.key} style={styles.dayCellOuter}>
              <Pressable
                disabled={!hasRecord}
                onPress={() => {
                  if (entry) onSelectEntry(entry)
                }}
                accessibilityRole="button"
                accessibilityLabel={cell.dateKey ?? undefined}
                style={({ pressed }) => [
                  styles.dayCellInner,
                  hasRecord
                    ? {
                        backgroundColor: isDeleted ? colors.errorContainer : colors.primaryLight,
                        borderColor: isDeleted ? colors.error : colors.primary,
                        borderWidth: 1,
                        opacity: pressed ? 0.75 : 1
                      }
                    : {
                        backgroundColor: 'transparent',
                        borderColor: 'transparent',
                        borderWidth: 1
                      }
                ]}
              >
                <Text
                  style={[
                    styles.dayNumber,
                    {
                      color: hasRecord
                        ? isDeleted
                          ? (colors.onErrorContainer ?? colors.error)
                          : colors.primary
                        : colors.textTertiary,
                      fontWeight: hasRecord ? '600' : '400'
                    }
                  ]}
                >
                  {cell.dayNumber}
                </Text>
                <View
                  style={[
                    styles.dot,
                    {
                      backgroundColor: hasRecord
                        ? isDeleted
                          ? colors.error
                          : colors.primary
                        : 'transparent'
                    }
                  ]}
                />
              </Pressable>
            </View>
          )
        })}
      </View>

      <View style={[styles.footerRow, { borderTopColor: colors.borderSubtle }]}>
        <View style={styles.legendRow}>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: colors.primary }]} />
            <Text style={[styles.legendText, { color: colors.textSecondary }]}>
              {t('official_cloud.versions_legend_active', '正常日记')}
            </Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: colors.error }]} />
            <Text style={[styles.legendText, { color: colors.textSecondary }]}>
              {t('official_cloud.versions_legend_deleted', '已删除（可找回）')}
            </Text>
          </View>
        </View>

        {!monthHasEntries && latestAvailableMonth && latestAvailableMonth !== currentYm ? (
          <Button variant="outline" size="sm" onPress={() => onJumpToMonth(latestAvailableMonth)}>
            {t('official_cloud.versions_jump_latest_month', '跳至 {{ym}}', {
              ym: latestAvailableMonth
            })}
          </Button>
        ) : null}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    borderRadius: sharedTokens.radius.card,
    borderWidth: 1,
    padding: sharedTokens.spacing.md,
    gap: sharedTokens.spacing.sm
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.sm
  },
  navBtn: {
    width: 32,
    height: 32,
    borderRadius: sharedTokens.radius.sm,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center'
  },
  monthTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus
  },
  monthTitle: {
    fontSize: mobileTypography.primary.fontSize,
    fontWeight: '600',
    fontVariant: ['tabular-nums']
  },
  weekRow: {
    flexDirection: 'row',
    marginTop: sharedTokens.spacing.xxs
  },
  weekCell: {
    width: '14.2857%',
    alignItems: 'center',
    paddingVertical: sharedTokens.spacing.xxs
  },
  weekText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '500'
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap'
  },
  dayCellOuter: {
    width: '14.2857%',
    padding: 2
  },
  dayCellInner: {
    height: 40,
    borderRadius: sharedTokens.radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2
  },
  dayNumber: {
    fontSize: mobileTypography.secondary.fontSize,
    fontVariant: ['tabular-nums']
  },
  dot: {
    width: 5,
    height: 5,
    borderRadius: sharedTokens.radius.full
  },
  footerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.sm,
    paddingTop: sharedTokens.spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth
  },
  legendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: sharedTokens.spacing.mdTight
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xs
  },
  legendDot: {
    width: 7,
    height: 7,
    borderRadius: sharedTokens.radius.full
  },
  legendText: {
    fontSize: mobileTypography.caption.fontSize
  }
})
