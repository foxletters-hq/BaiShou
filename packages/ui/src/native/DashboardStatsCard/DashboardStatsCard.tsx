import { useTranslation } from 'react-i18next'
import React from 'react'
import { View, Text, Pressable, ActivityIndicator } from 'react-native'
import type { LucideProps } from 'lucide-react-native'
import {
  BarChart3,
  BookOpen,
  Calendar,
  CalendarRange,
  Columns3,
  LayoutGrid,
  RefreshCw
} from 'lucide-react-native'
import { useNativeTheme } from '../../native/theme'
import { DEFAULT_STROKE_WIDTH } from '../../shared/icons/icon-sizes'
import { styles } from './dashboard-stats-card.styles'

export interface DashboardStatsCardProps {
  totalDiaryCount: number
  totalWeeklyCount: number
  totalMonthlyCount: number
  totalQuarterlyCount: number
  totalYearlyCount: number
  onRescan?: () => void
  rescanning?: boolean
}

interface PeriodTileSpec {
  key: string
  icon: React.ComponentType<LucideProps>
  label: string
  count: number
  segmentOpacity: number
}

export const DashboardStatsCard: React.FC<DashboardStatsCardProps> = ({
  totalDiaryCount,
  totalWeeklyCount,
  totalMonthlyCount,
  totalQuarterlyCount,
  totalYearlyCount,
  onRescan,
  rescanning = false
}) => {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()
  const totalArchives =
    totalWeeklyCount + totalMonthlyCount + totalQuarterlyCount + totalYearlyCount
  const totalRecords = totalDiaryCount + totalArchives
  const diarySharePct = totalRecords > 0 ? Math.round((totalDiaryCount / totalRecords) * 100) : 0
  const archiveSharePct = totalRecords > 0 ? Math.max(0, 100 - diarySharePct) : 0
  const countUnit = t('summary.copy_preview_unit', '篇')
  const diaryArchiveLabel = t('recall.tab_diary', '日记档案')
  const diarySublabel =
    totalRecords > 0 ? `${diaryArchiveLabel} · ${diarySharePct}%` : diaryArchiveLabel

  const periodRows: [PeriodTileSpec[], PeriodTileSpec[]] = [
    [
      {
        key: 'weekly',
        icon: Columns3,
        label: t('summary.stats_weekly', '周度'),
        count: totalWeeklyCount,
        segmentOpacity: 0.62
      },
      {
        key: 'monthly',
        icon: LayoutGrid,
        label: t('summary.stats_monthly', '月度'),
        count: totalMonthlyCount,
        segmentOpacity: 0.44
      }
    ],
    [
      {
        key: 'quarterly',
        icon: CalendarRange,
        label: t('summary.stats_quarterly', '季度'),
        count: totalQuarterlyCount,
        segmentOpacity: 0.3
      },
      {
        key: 'yearly',
        icon: Calendar,
        label: t('summary.stats_yearly', '年度'),
        count: totalYearlyCount,
        segmentOpacity: 0.2
      }
    ]
  ]

  const compositionSegments = [
    { key: 'diary', count: totalDiaryCount, opacity: 1 },
    ...periodRows.flat().map((item) => ({
      key: item.key,
      count: item.count,
      opacity: item.segmentOpacity
    }))
  ].filter((seg) => seg.count > 0)

  const renderPeriodTile = (item: PeriodTileSpec) => {
    const Icon = item.icon
    return (
      <View
        key={item.key}
        style={[
          styles.periodTile,
          {
            backgroundColor: colors.bgApp,
            borderColor: colors.borderMuted
          }
        ]}
      >
        <View style={styles.periodLeading}>
          <View
            style={[
              styles.periodIconWrap,
              {
                backgroundColor: colors.bgSurface,
                borderColor: colors.borderMuted
              }
            ]}
          >
            <Icon size={13} color={colors.textSecondary} strokeWidth={DEFAULT_STROKE_WIDTH} />
          </View>
          <Text style={[styles.periodLabel, { color: colors.textSecondary }]} numberOfLines={1}>
            {item.label}
          </Text>
        </View>
        <Text style={[styles.periodCount, { color: colors.textPrimary }]}>{item.count}</Text>
      </View>
    )
  }

  return (
    <View
      style={[styles.card, { backgroundColor: colors.bgSurface, borderColor: colors.borderMuted }]}
    >
      <View style={styles.header}>
        <View style={styles.headerTitleRow}>
          <BarChart3
            size={18}
            color={colors.primary}
            strokeWidth={DEFAULT_STROKE_WIDTH}
            style={styles.headerIcon}
          />
          <Text style={[styles.headerTitle, { color: colors.textPrimary }]} numberOfLines={1}>
            {t('summary.stats_panel', '统计面板')}
          </Text>
        </View>
        <View style={styles.headerTrailing}>
          <View
            style={[
              styles.archivePill,
              { backgroundColor: colors.bgApp, borderColor: colors.borderMuted }
            ]}
          >
            <Text style={[styles.archivePillText, { color: colors.textSecondary }]}>
              {t('summary.stats_archives_summary', '归档 {{count}} 篇', {
                count: totalArchives
              })}
            </Text>
          </View>
          {onRescan ? (
            <Pressable
              style={[
                styles.rescanButton,
                {
                  backgroundColor: colors.bgSurfaceNormal ?? colors.bgApp,
                  borderColor: colors.borderMuted,
                  opacity: rescanning ? 0.6 : 1
                }
              ]}
              onPress={onRescan}
              disabled={rescanning}
              accessibilityRole="button"
              accessibilityLabel={t('summary.rescan')}
            >
              {rescanning ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <RefreshCw
                  size={16}
                  color={colors.textSecondary}
                  strokeWidth={DEFAULT_STROKE_WIDTH}
                />
              )}
            </Pressable>
          ) : null}
        </View>
      </View>

      <View style={styles.body}>
        <View
          style={[
            styles.primaryCard,
            {
              backgroundColor: colors.bgApp,
              borderColor: colors.primaryTrackMuted
            }
          ]}
        >
          <View style={styles.primaryLeft}>
            <View style={[styles.primaryIconWrap, { backgroundColor: colors.primaryContainer }]}>
              <BookOpen size={17} color={colors.primary} strokeWidth={DEFAULT_STROKE_WIDTH} />
            </View>
            <View style={styles.primaryCopy}>
              <Text style={[styles.primaryLabel, { color: colors.textPrimary }]} numberOfLines={1}>
                {t('summary.stats_daily', '日记')}
              </Text>
              <Text
                style={[styles.primarySublabel, { color: colors.textSecondary }]}
                numberOfLines={1}
              >
                {diarySublabel}
              </Text>
            </View>
          </View>
          <View style={styles.primaryMetric}>
            <Text style={[styles.primaryCount, { color: colors.primary }]}>{totalDiaryCount}</Text>
            {countUnit ? (
              <Text style={[styles.primaryUnit, { color: colors.textSecondary }]}>{countUnit}</Text>
            ) : null}
          </View>
        </View>

        <View style={styles.periodGrid}>
          {periodRows.map((row, idx) => (
            <View key={idx} style={styles.periodRow}>
              {row.map((item) => renderPeriodTile(item))}
            </View>
          ))}
        </View>
      </View>

      <View style={[styles.compositionSection, { borderTopColor: colors.borderMuted }]}>
        <View style={styles.compositionMeta}>
          <Text
            style={[styles.compositionTotal, { color: colors.textSecondary }]}
            numberOfLines={1}
          >
            {t('summary.copy_preview_total', '共 {{count}} 项', { count: totalRecords })}
          </Text>
          <View style={styles.compositionLegend}>
            <View style={styles.legendItem}>
              <View style={[styles.legendDot, { backgroundColor: colors.primary }]} />
              <Text style={[styles.legendText, { color: colors.textTertiary }]} numberOfLines={1}>
                {t('summary.stats_daily', '日记')} {diarySharePct}%
              </Text>
            </View>
            <View style={styles.legendItem}>
              <View
                style={[styles.legendDot, { backgroundColor: colors.primary, opacity: 0.58 }]}
              />
              <Text style={[styles.legendText, { color: colors.textTertiary }]} numberOfLines={1}>
                {t('summary.history_tab', '历史归档')} {archiveSharePct}%
              </Text>
            </View>
          </View>
        </View>
        <View
          style={[
            styles.compositionTrack,
            { backgroundColor: colors.bgSurfaceNormal ?? colors.bgApp }
          ]}
        >
          {compositionSegments.map((seg) => (
            <View
              key={seg.key}
              style={[
                styles.compositionSegment,
                {
                  flex: seg.count,
                  backgroundColor: colors.primary,
                  opacity: seg.opacity
                }
              ]}
            />
          ))}
        </View>
      </View>
    </View>
  )
}
