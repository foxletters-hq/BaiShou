import React, { useCallback, useState } from 'react'
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native'
import { useTranslation } from 'react-i18next'
import { useNativeTheme } from '../theme'
import { DatePickerFloatingModal } from '../DatePicker/DatePickerFloatingModal'
import { iconSizes, mobileTypography, sharedTokens } from '../../theme/tokens'

interface DiaryEditorAppBarTitleProps {
  isSummaryMode: boolean
  selectedDate: Date
  onDateChanged?: (date: Date) => void
}

const WEEKDAY_KEYS = [
  'diary.weekday_sun',
  'diary.weekday_mon',
  'diary.weekday_tue',
  'diary.weekday_wed',
  'diary.weekday_thu',
  'diary.weekday_fri',
  'diary.weekday_sat'
] as const

export const DiaryEditorAppBarTitle: React.FC<DiaryEditorAppBarTitleProps> = React.memo(
  function DiaryEditorAppBarTitle({ isSummaryMode, selectedDate, onDateChanged }) {
    const { t } = useTranslation()
    const { colors } = useNativeTheme()
    const [pickerOpen, setPickerOpen] = useState(false)

    const monthNames = t('common.months', { returnObjects: true }) as string[]
    const month = selectedDate.getMonth() + 1
    const day = selectedDate.getDate()
    const weekday = t(WEEKDAY_KEYS[selectedDate.getDay()])
    const monthShort = Array.isArray(monthNames)
      ? monthNames[selectedDate.getMonth()]
      : String(month)

    const formattedDate = t(
      'diary.date_format_editor_title',
      '{{year}}年{{month}}月{{day}}日 {{weekday}}',
      {
        year: selectedDate.getFullYear(),
        month,
        monthShort,
        day,
        weekday
      }
    )

    const openPicker = useCallback(() => {
      if (isSummaryMode || !onDateChanged) return
      setPickerOpen(true)
    }, [isSummaryMode, onDateChanged])

    const closePicker = useCallback(() => {
      setPickerOpen(false)
    }, [])

    const confirmPicker = useCallback(
      (date: Date) => {
        onDateChanged?.(date)
        setPickerOpen(false)
      },
      [onDateChanged]
    )

    return (
      <>
        <TouchableOpacity
          style={styles.container}
          activeOpacity={0.6}
          onPress={openPicker}
          disabled={isSummaryMode || !onDateChanged}
        >
          <View style={styles.titleContent}>
            <Text style={[styles.titleText, { color: colors.textPrimary }]} numberOfLines={1}>
              {isSummaryMode ? t('diary.edit_summary') : formattedDate}
            </Text>
            {!isSummaryMode && onDateChanged && (
              <Text style={[styles.titleIcon, { color: colors.textSecondary }]}>▼</Text>
            )}
          </View>
        </TouchableOpacity>

        {pickerOpen ? (
          <DatePickerFloatingModal
            visible={pickerOpen}
            value={selectedDate}
            onClose={closePicker}
            onConfirm={confirmPicker}
          />
        ) : null}
      </>
    )
  }
)

const styles = StyleSheet.create({
  container: {
    paddingVertical: sharedTokens.spacing.sm,
    paddingHorizontal: sharedTokens.spacing.sm,
    borderRadius: sharedTokens.radius.lgPlus,
    backgroundColor: 'transparent',
    maxWidth: '100%'
  },
  titleContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: sharedTokens.spacing.xsPlus,
    maxWidth: '100%'
  },
  titleText: {
    fontSize: mobileTypography.title.fontSize,
    fontWeight: '600',
    flexShrink: 1
  },
  titleIcon: {
    fontSize: iconSizes.xs,
    flexShrink: 0
  }
})
