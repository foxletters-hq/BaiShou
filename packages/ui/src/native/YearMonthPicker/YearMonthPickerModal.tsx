import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { View, Text, Pressable, ScrollView } from 'react-native'
import { X } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import type { useNativeTheme } from '../theme'
import { DEFAULT_STROKE_WIDTH } from '../../shared/icons/icon-sizes'
import { getPickerYearRange } from '../../utils/date'
import type { YearMonthPickerProps } from './year-month-picker.types'
import {
  TWO_PANE_HEIGHT,
  YEAR_PANE_ITEM_HEIGHT,
  yearMonthPickerStyles as styles
} from './year-month-picker.styles'
import { FloatingModal } from '../FloatingModal'

const MONTH_ROWS = [
  [1, 2, 3],
  [4, 5, 6],
  [7, 8, 9],
  [10, 11, 12]
] as const

export function resolveInitialPickerViewYear(
  selectedMonth: Date | null,
  now: Date = new Date()
): number {
  return selectedMonth ? selectedMonth.getFullYear() : now.getFullYear()
}

export function buildPickerMonthDate(viewYear: number, monthOneBased: number): Date {
  return new Date(viewYear, monthOneBased - 1, 1)
}

export function YearMonthPickerModal({
  isOpen,
  onClose,
  selectedMonth,
  onChange,
  colors
}: {
  isOpen: boolean
  onClose: () => void
  selectedMonth: Date | null
  onChange: YearMonthPickerProps['onChange']
  colors: ReturnType<typeof useNativeTheme>['colors']
  selectionBandColor?: string
}) {
  const { t } = useTranslation()
  const yearScrollRef = useRef<ScrollView | null>(null)

  const [viewYear, setViewYear] = useState(() => resolveInitialPickerViewYear(selectedMonth))
  const [prevIsOpen, setPrevIsOpen] = useState(isOpen)

  if (isOpen !== prevIsOpen) {
    setPrevIsOpen(isOpen)
    if (isOpen) {
      setViewYear(resolveInitialPickerViewYear(selectedMonth))
    }
  }

  useEffect(() => {
    if (isOpen) {
      setViewYear(resolveInitialPickerViewYear(selectedMonth))
    }
  }, [isOpen, selectedMonth])

  const yearsBlock = useMemo(() => getPickerYearRange(false), [])
  const rawMonthNames = t('common.months', { returnObjects: true })
  const monthNames = Array.isArray(rawMonthNames) ? (rawMonthNames as string[]) : []
  const monthSuffix = t('common.month_suffix', '月')

  useEffect(() => {
    if (!isOpen) return
    const idx = yearsBlock.indexOf(viewYear)
    if (idx < 0) return
    const rowStride = YEAR_PANE_ITEM_HEIGHT + 2
    const targetOffset = Math.max(
      0,
      idx * rowStride - TWO_PANE_HEIGHT / 2 + YEAR_PANE_ITEM_HEIGHT / 2
    )
    const timer = setTimeout(() => {
      yearScrollRef.current?.scrollTo({ y: targetOffset, animated: false })
    }, 0)
    return () => clearTimeout(timer)
  }, [isOpen, viewYear, yearsBlock])

  const handleSelectYear = useCallback((year: number) => {
    setViewYear(year)
  }, [])

  const handleSelectMonth = useCallback(
    (monthOneBased: number) => {
      onChange(buildPickerMonthDate(viewYear, monthOneBased))
      onClose()
    },
    [onChange, onClose, viewYear]
  )

  const handleClear = useCallback(() => {
    onChange(null)
    onClose()
  }, [onChange, onClose])

  const handleThisMonth = useCallback(() => {
    const now = new Date()
    onChange(new Date(now.getFullYear(), now.getMonth(), 1))
    onClose()
  }, [onChange, onClose])

  const now = new Date()
  const currentPhysicalYear = now.getFullYear()
  const currentPhysicalMonth = now.getMonth() + 1

  return (
    <FloatingModal visible={isOpen} onClose={onClose} maxWidth={380}>
      <View style={[styles.header, { borderBottomColor: colors.borderSubtle }]}>
        <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>
          {t('diary.select_month', '选择月份')}
        </Text>
        <Pressable
          onPress={onClose}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel={t('common.close', '关闭')}
        >
          <X size={18} color={colors.textSecondary} strokeWidth={DEFAULT_STROKE_WIDTH} />
        </Pressable>
      </View>

      <View style={styles.twoPaneContainer}>
        <ScrollView
          ref={yearScrollRef}
          style={[
            styles.yearPane,
            { backgroundColor: colors.bgApp, borderRightColor: colors.borderSubtle }
          ]}
          contentContainerStyle={styles.yearPaneContent}
          showsVerticalScrollIndicator={false}
        >
          {yearsBlock.map((year) => {
            const isActiveView = viewYear === year
            const isSelectedYear = selectedMonth?.getFullYear() === year
            return (
              <Pressable
                key={year}
                testID={`ym-picker-year-${year}`}
                accessibilityRole="button"
                accessibilityState={{ selected: isActiveView }}
                onPress={() => handleSelectYear(year)}
                style={[
                  styles.yearItem,
                  isActiveView
                    ? { backgroundColor: colors.primaryLight }
                    : isSelectedYear
                      ? { backgroundColor: colors.bgSurface }
                      : null
                ]}
              >
                <Text
                  style={[
                    styles.yearItemText,
                    {
                      color: isActiveView || isSelectedYear ? colors.primary : colors.textSecondary
                    },
                    isActiveView ? styles.yearItemTextActive : null
                  ]}
                >
                  {year}
                </Text>
              </Pressable>
            )
          })}
        </ScrollView>

        <View style={styles.monthPane}>
          {MONTH_ROWS.map((rowMonths, rowIdx) => (
            <View key={rowIdx} style={styles.monthRow}>
              {rowMonths.map((month) => {
                const isSelected =
                  selectedMonth?.getFullYear() === viewYear &&
                  selectedMonth?.getMonth() + 1 === month
                const isCurrentMonth =
                  currentPhysicalYear === viewYear && currentPhysicalMonth === month
                const label = monthNames[month - 1] ?? `${month}${monthSuffix}`
                return (
                  <View key={month} style={styles.monthCellWrap}>
                    <Pressable
                      testID={`ym-picker-month-${month}`}
                      accessibilityRole="button"
                      accessibilityState={{ selected: isSelected }}
                      onPress={() => handleSelectMonth(month)}
                      style={[
                        styles.monthBtn,
                        {
                          backgroundColor: isSelected ? colors.primaryLight : colors.bgSurface,
                          borderColor: isSelected
                            ? colors.primary
                            : isCurrentMonth
                              ? colors.primaryTrackMuted
                              : colors.borderControl
                        }
                      ]}
                    >
                      <Text
                        style={[
                          styles.monthBtnText,
                          {
                            color:
                              isSelected || isCurrentMonth ? colors.primary : colors.textPrimary
                          },
                          isSelected ? styles.monthBtnTextSelected : null
                        ]}
                        numberOfLines={1}
                      >
                        {label}
                      </Text>
                    </Pressable>
                  </View>
                )
              })}
            </View>
          ))}
        </View>
      </View>

      <View style={[styles.footer, { borderTopColor: colors.borderSubtle }]}>
        <Pressable
          testID="ym-picker-view-all"
          style={[
            styles.footerBtn,
            { backgroundColor: colors.bgSurface, borderColor: colors.borderControl }
          ]}
          onPress={handleClear}
        >
          <Text
            style={[styles.footerBtnText, { color: colors.textPrimary, textAlign: 'center' }]}
            numberOfLines={2}
          >
            {t('common.view_all', '查看全部')}
          </Text>
        </Pressable>
        <Pressable
          testID="ym-picker-this-month"
          style={[
            styles.footerBtn,
            { backgroundColor: colors.primaryLight, borderColor: colors.primary }
          ]}
          onPress={handleThisMonth}
        >
          <Text
            style={[styles.footerBtnText, { color: colors.primary, textAlign: 'center' }]}
            numberOfLines={2}
          >
            {t('common.this_month', '跳转本月')}
          </Text>
        </Pressable>
      </View>
    </FloatingModal>
  )
}
