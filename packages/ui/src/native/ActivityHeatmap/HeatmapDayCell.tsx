import React, { useCallback } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { sharedTokens } from '../../theme/tokens'
import type { HeatmapColumnCell } from './ActivityHeatmap'

export const HEATMAP_CELL_SIZE = 13

export interface HeatmapDayCellProps {
  cell: HeatmapColumnCell | null
  isSelected: boolean
  bgColor: string
  selectedBorderColor: string
  interactionsLabel: string
  onSelectCell: (cell: HeatmapColumnCell) => void
}

export const HeatmapDayCell = React.memo(function HeatmapDayCell({
  cell,
  isSelected,
  bgColor,
  selectedBorderColor,
  interactionsLabel,
  onSelectCell
}: HeatmapDayCellProps) {
  const handlePress = useCallback(() => {
    if (cell) onSelectCell(cell)
  }, [cell, onSelectCell])

  if (!cell) {
    return <View style={styles.emptyCell} />
  }

  return (
    <Pressable
      hitSlop={2}
      accessibilityRole="button"
      accessibilityLabel={`${cell.date} : ${cell.count} ${interactionsLabel}`}
      onPress={handlePress}
      style={[
        styles.cell,
        { backgroundColor: bgColor },
        isSelected ? { borderWidth: 1.5, borderColor: selectedBorderColor } : null
      ]}
    />
  )
})

const styles = StyleSheet.create({
  cell: {
    width: HEATMAP_CELL_SIZE,
    height: HEATMAP_CELL_SIZE,
    borderRadius: sharedTokens.radius.xxs,
    marginBottom: 2
  },
  emptyCell: {
    width: HEATMAP_CELL_SIZE,
    height: HEATMAP_CELL_SIZE,
    borderRadius: sharedTokens.radius.xxs,
    marginBottom: 2,
    backgroundColor: 'transparent'
  }
})
