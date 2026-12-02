import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { View, Text, StyleSheet, Pressable, Modal, ScrollView } from 'react-native'
import { useTranslation } from 'react-i18next'
import { formatLocalDate } from '@baishou/shared'
import { generateHeatmapMatrix } from '../../utils/heatmap-matrix'
import { useNativeTheme } from '../theme'
import { mobileTypography, sharedTokens } from '../../theme/tokens'
import { HeatmapDayCell, HEATMAP_CELL_SIZE } from './HeatmapDayCell'

export interface ActivityHeatmapProps {
  data: Array<{ date: string; count: number }>
  year?: number
  availableYears?: number[]
  onYearChange?: (year: number) => void
}

export interface HeatmapColumnCell {
  date: string
  count: number
}

export function buildActivityHeatmapColumnsAndMonths(
  data: Array<{ date: string; count: number }>,
  year: number,
  monthLabels: readonly string[]
): {
  columns: Array<Array<HeatmapColumnCell | null>>
  monthIndices: Array<{ label: string; index: number }>
} {
  const rowMatrix = generateHeatmapMatrix(data, year)
  const numCols = rowMatrix[0]?.length ?? 0

  const columns: Array<Array<HeatmapColumnCell | null>> = Array.from(
    { length: numCols },
    (_, colIdx) =>
      Array.from({ length: 7 }, (__, dayIdx) => {
        const cell = rowMatrix[dayIdx]?.[colIdx]
        if (!cell || cell.date.getFullYear() !== year) {
          return null
        }
        return {
          date: formatLocalDate(cell.date),
          count: cell.count
        }
      })
  )

  const monthIndices: Array<{ label: string; index: number }> = []
  for (let month = 0; month < 12; month++) {
    const firstDow = new Date(year, month, 1).getDay()
    const row = rowMatrix[firstDow] ?? []
    const colIdx = row.findIndex(
      (cell) =>
        cell.date.getFullYear() === year &&
        cell.date.getMonth() === month &&
        cell.date.getDate() === 1
    )
    monthIndices.push({
      label: monthLabels[month] ?? '',
      index: colIdx >= 0 ? colIdx : 0
    })
  }

  return { columns, monthIndices }
}

/** 与桌面 ActivityHeatmap：空档用 surface-highest，有记录用实心 primary */
const getColorForCount = (
  count: number,
  colors: { bgSurfaceHighest?: string; bgSurfaceNormal: string; primary: string }
): string => {
  if (count === 0) return colors.bgSurfaceHighest ?? colors.bgSurfaceNormal
  return colors.primary
}

export const ActivityHeatmap: React.FC<ActivityHeatmapProps> = React.memo(function ActivityHeatmap({
  data,
  year = new Date().getFullYear(),
  availableYears,
  onYearChange
}) {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()
  const cardBorder = colors.borderMuted
  const [showYearPicker, setShowYearPicker] = useState(false)
  const [selectedCell, setSelectedCell] = useState<HeatmapColumnCell | null>(null)
  const interactionsLabel = t('activity.interactions', '篇日记')

  useEffect(() => {
    setSelectedCell(null)
  }, [year])

  const handleSelectCell = useCallback((cell: HeatmapColumnCell) => {
    setSelectedCell((prev) => (prev?.date === cell.date ? null : cell))
  }, [])

  const MONTHS = useMemo(
    () => [
      t('common.jan'),
      t('common.feb'),
      t('common.mar'),
      t('common.apr'),
      t('common.may'),
      t('common.jun'),
      t('common.jul'),
      t('common.aug'),
      t('common.sep'),
      t('common.oct'),
      t('common.nov'),
      t('common.dec')
    ],
    [t]
  )

  const DAYS = useMemo(
    () => [
      t('common.sun'),
      t('common.mon'),
      t('common.tue'),
      t('common.wed'),
      t('common.thu'),
      t('common.fri'),
      t('common.sat')
    ],
    [t]
  )

  const allYears = useMemo(() => {
    if (availableYears && availableYears.length > 0) {
      return [...availableYears].sort((a, b) => a - b)
    }
    if (data.length > 0) {
      const yearSet = new Set<number>()
      data.forEach((d) => {
        const y = parseInt(d.date.substring(0, 4), 10)
        if (!isNaN(y)) yearSet.add(y)
      })
      return Array.from(yearSet).sort((a, b) => a - b)
    }
    return [new Date().getFullYear()]
  }, [data, availableYears])

  const { columns: heatmapMatrix, monthIndices } = useMemo(
    () => buildActivityHeatmapColumnsAndMonths(data, year, MONTHS),
    [data, year, MONTHS]
  )

  const totalCount = useMemo(() => data.reduce((a, b) => a + b.count, 0), [data])

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: colors.bgSurface,
          borderColor: cardBorder,
          borderWidth: 1
        }
      ]}
    >
      <View style={styles.header}>
        <Text style={[styles.title, { color: colors.textPrimary }]}>
          {year} {t('activity.yearly_records')}
        </Text>
        <View style={styles.selectors}>
          {onYearChange && (
            <Pressable
              style={[styles.yearBtn, { borderColor: colors.borderControl }]}
              onPress={() => setShowYearPicker(true)}
            >
              <Text style={{ color: colors.primary, fontWeight: '600' }}>
                {year}
                {t('common.year_suffix')} ▾
              </Text>
            </Pressable>
          )}
          <Text style={[styles.totalBadge, { color: colors.textSecondary }]}>
            {totalCount} {t('activity.interactions')}
          </Text>
        </View>
      </View>

      <Modal
        visible={showYearPicker}
        transparent
        animationType="fade"
        onRequestClose={() => setShowYearPicker(false)}
      >
        <Pressable style={styles.overlay} onPress={() => setShowYearPicker(false)}>
          <View style={[styles.yearModal, { backgroundColor: colors.bgSurface }]}>
            <Text style={[styles.yearModalTitle, { color: colors.textPrimary }]}>
              {t('activity.select_year')}
            </Text>
            <ScrollView contentContainerStyle={styles.yearGrid}>
              {allYears.map((y) => (
                <Pressable
                  key={y}
                  style={[
                    styles.yearOption,
                    {
                      backgroundColor: y === year ? colors.primary + '20' : colors.bgSurfaceNormal,
                      borderColor: y === year ? colors.primary : colors.borderControl
                    }
                  ]}
                  onPress={() => {
                    onYearChange?.(y)
                    setShowYearPicker(false)
                  }}
                >
                  <Text
                    style={{
                      color: y === year ? colors.primary : colors.textPrimary,
                      fontWeight: y === year ? '700' : '400'
                    }}
                  >
                    {y}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        </Pressable>
      </Modal>

      <View style={styles.chartArea}>
        <View style={styles.dayLabels}>
          {DAYS.map((day, i) => (
            <Text
              key={day}
              numberOfLines={1}
              style={[
                styles.dayLabel,
                { color: colors.textTertiary, opacity: i % 2 === 0 ? 1 : 0 }
              ]}
            >
              {day}
            </Text>
          ))}
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.horizontalScroll}
        >
          <View>
            <View style={styles.monthRow}>
              {monthIndices.map((m, i) => (
                <Text
                  key={i}
                  style={[
                    styles.monthLabel,
                    {
                      color: colors.textTertiary,
                      left: m.index * (CELL_SIZE + CELL_GAP)
                    }
                  ]}
                >
                  {m.label}
                </Text>
              ))}
            </View>

            <View style={styles.grid}>
              {heatmapMatrix.map((week, wi) => (
                <View key={wi} style={styles.weekColumn}>
                  {week.map((cell, di) => (
                    <HeatmapDayCell
                      key={cell ? cell.date : `empty-${wi}-${di}`}
                      cell={cell}
                      isSelected={cell !== null && selectedCell?.date === cell.date}
                      bgColor={cell ? getColorForCount(cell.count, colors) : 'transparent'}
                      selectedBorderColor={colors.textPrimary}
                      interactionsLabel={interactionsLabel}
                      onSelectCell={handleSelectCell}
                    />
                  ))}
                </View>
              ))}
            </View>
          </View>
        </ScrollView>
      </View>

      {selectedCell ? (
        <View
          style={[
            styles.cellHintBar,
            { backgroundColor: colors.bgSurfaceNormal, borderColor: colors.borderMuted }
          ]}
        >
          <Text style={[styles.cellHintText, { color: colors.textSecondary }]}>
            {selectedCell.date} · {selectedCell.count} {interactionsLabel}
          </Text>
        </View>
      ) : null}
    </View>
  )
})

const CELL_SIZE = HEATMAP_CELL_SIZE
const CELL_GAP = 2

const styles = StyleSheet.create({
  container: {
    padding: sharedTokens.spacing.md,
    borderRadius: sharedTokens.radius.lg,
    borderStyle: 'solid'
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: sharedTokens.spacing.mdTight,
    flexWrap: 'wrap',
    gap: sharedTokens.spacing.sm
  },
  title: {
    fontSize: mobileTypography.primary.fontSize,
    fontWeight: '600'
  },
  selectors: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.mdTight
  },
  yearBtn: {
    paddingHorizontal: sharedTokens.spacing.smPlus,
    paddingVertical: sharedTokens.spacing.xsPlus,
    borderRadius: sharedTokens.radius.sm,
    borderWidth: 1
  },
  totalBadge: {
    fontSize: mobileTypography.secondary.fontSize
  },
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.4)',
    justifyContent: 'center',
    padding: sharedTokens.spacing.lg
  },
  yearModal: {
    borderRadius: sharedTokens.radius.md,
    padding: sharedTokens.spacing.md,
    maxHeight: '60%'
  },
  yearModalTitle: {
    fontSize: mobileTypography.primary.fontSize,
    fontWeight: '600',
    marginBottom: sharedTokens.spacing.mdTight
  },
  yearGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: sharedTokens.spacing.sm,
    paddingRight: sharedTokens.spacing.mdTight
  },
  yearOption: {
    paddingHorizontal: sharedTokens.spacing.md,
    paddingVertical: sharedTokens.spacing.smPlus,
    borderRadius: sharedTokens.radius.sm,
    borderWidth: 1
  },
  chartArea: {
    flexDirection: 'row'
  },
  dayLabels: {
    justifyContent: 'space-between',
    paddingVertical: sharedTokens.spacing.mdPlus,
    marginRight: sharedTokens.spacing.xs,
    width: 28,
    height: 7 * (CELL_SIZE + CELL_GAP)
  },
  dayLabel: {
    fontSize: mobileTypography.caption.fontSize,
    width: 28,
    textAlign: 'center'
  },
  horizontalScroll: {
    flex: 1
  },
  monthRow: {
    height: 18,
    position: 'relative',
    marginBottom: sharedTokens.spacing.xs
  },
  monthLabel: {
    fontSize: mobileTypography.caption.fontSize,
    position: 'absolute'
  },
  grid: {
    flexDirection: 'row'
  },
  weekColumn: {
    flexDirection: 'column',
    marginRight: CELL_GAP
  },
  cell: {
    width: CELL_SIZE,
    height: CELL_SIZE,
    borderRadius: sharedTokens.radius.xxs,
    marginBottom: CELL_GAP
  },
  cellHintBar: {
    marginTop: sharedTokens.spacing.sm,
    paddingHorizontal: sharedTokens.spacing.smPlus,
    paddingVertical: sharedTokens.spacing.xs,
    borderRadius: sharedTokens.radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    alignSelf: 'flex-start'
  },
  cellHintText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '500'
  }
})
