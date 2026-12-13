import React, { useState, useMemo } from 'react'
import { Text, TouchableOpacity } from 'react-native'
import { ChevronDown } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import { useNativeTheme } from '../theme'
import { DEFAULT_STROKE_WIDTH } from '../../shared/icons/icon-sizes'
import type { YearMonthPickerProps } from './year-month-picker.types'
import { formatYearMonthLabel, isNonCurrentMonthSelected } from './year-month-picker.utils'
import { yearMonthPickerStyles as styles } from './year-month-picker.styles'
import { YearMonthPickerModal } from './YearMonthPickerModal'

export const YearMonthPicker: React.FC<YearMonthPickerProps> = ({
  selectedMonth,
  onChange,
  titlePlaceholder
}) => {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()
  const tagBackgroundColor = colors.bgSurface
  const [isOpen, setIsOpen] = useState(false)
  const placeholder = titlePlaceholder ?? t('diary.all_diaries')

  const displayText = useMemo(() => {
    if (!selectedMonth) return placeholder
    return formatYearMonthLabel(selectedMonth.getFullYear(), selectedMonth.getMonth(), t)
  }, [selectedMonth, placeholder, t])

  const isActive = isNonCurrentMonthSelected(selectedMonth)

  return (
    <>
      <TouchableOpacity
        style={[
          styles.triggerBtn,
          {
            backgroundColor: isActive ? colors.primaryLight : tagBackgroundColor,
            borderWidth: 1,
            borderColor: isActive ? colors.primary : colors.borderControl
          }
        ]}
        onPress={() => setIsOpen(true)}
        activeOpacity={0.75}
      >
        <Text
          style={[styles.triggerText, { color: isActive ? colors.primary : colors.textPrimary }]}
          numberOfLines={1}
        >
          {displayText}
        </Text>
        <ChevronDown
          size={14}
          color={isActive ? colors.primary : colors.textSecondary}
          strokeWidth={DEFAULT_STROKE_WIDTH}
        />
      </TouchableOpacity>

      <YearMonthPickerModal
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        selectedMonth={selectedMonth}
        onChange={onChange}
        colors={colors}
        selectionBandColor={tagBackgroundColor}
      />
    </>
  )
}
