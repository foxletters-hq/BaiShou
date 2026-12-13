import React from 'react'
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions
} from 'react-native'
import { Check, X } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import { FloatingModal } from '../FloatingModal'
import { scrollIndicatorStyle, useNativeTheme } from '../theme'
import { DEFAULT_STROKE_WIDTH } from '../../shared/icons/icon-sizes'
import { mobileTypography, sharedTokens } from '../../theme/tokens'

export type AttachmentFilterMode = 'year' | 'month' | 'orphan'

export interface AttachmentFilterOptionItem {
  value: string
  label: string
  active: boolean
}

export function buildAttachmentFilterOptions(params: {
  mode: AttachmentFilterMode
  availableYears: string[]
  diaryYear: string
  diaryMonth: string
  diaryOrphanOnly: boolean
  t: (key: string, defaultValue?: string) => string
}): AttachmentFilterOptionItem[] {
  const { mode, availableYears, diaryYear, diaryMonth, diaryOrphanOnly, t } = params

  if (mode === 'year') {
    const yearSuffix = t('common.year_suffix', '年')
    return [
      {
        value: 'all',
        label: t('gallery.filter_all_years', '全部年份'),
        active: diaryYear === 'all'
      },
      ...availableYears.map((year) => ({
        value: year,
        label: `${year}${yearSuffix}`,
        active: diaryYear === year
      }))
    ]
  }

  if (mode === 'month') {
    const monthSuffix = t('common.month_suffix', '月')
    return [
      {
        value: 'all',
        label: t('settings.all_months', '全部月份'),
        active: diaryMonth === 'all'
      },
      ...Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0')).map((m) => ({
        value: m,
        label: `${m}${monthSuffix}`,
        active: diaryMonth === m
      }))
    ]
  }

  return [
    {
      value: 'all',
      label: t('settings.all_filters', '全部筛选'),
      active: !diaryOrphanOnly
    },
    {
      value: 'orphan',
      label: t('settings.tag_orphan', '孤立附件'),
      active: diaryOrphanOnly
    }
  ]
}

interface AttachmentFilterSheetProps {
  visible: boolean
  mode: AttachmentFilterMode
  availableYears: string[]
  diaryYear: string
  diaryMonth: string
  diaryOrphanOnly: boolean
  onClose: () => void
  onSelectYear: (year: string) => void
  onSelectMonth: (month: string) => void
  onSelectOrphanOnly: (orphanOnly: boolean) => void
}

export const AttachmentFilterSheet: React.FC<AttachmentFilterSheetProps> = ({
  visible,
  mode,
  availableYears,
  diaryYear,
  diaryMonth,
  diaryOrphanOnly,
  onClose,
  onSelectYear,
  onSelectMonth,
  onSelectOrphanOnly
}) => {
  const { t } = useTranslation()
  const { colors, isDark } = useNativeTheme()
  const { height: screenHeight } = useWindowDimensions()

  const title =
    mode === 'year'
      ? t('gallery.filter_all_years', '全部年份')
      : mode === 'month'
        ? t('settings.all_months', '全部月份')
        : t('settings.all_filters', '全部筛选')

  const options = buildAttachmentFilterOptions({
    mode,
    availableYears,
    diaryYear,
    diaryMonth,
    diaryOrphanOnly,
    t: (key, defaultValue) => t(key, defaultValue ?? '')
  })

  const listMaxHeight = Math.min(Math.round(screenHeight * 0.56), 360)

  const handleSelect = (value: string) => {
    if (mode === 'year') {
      onSelectYear(value)
    } else if (mode === 'month') {
      onSelectMonth(value)
    } else {
      onSelectOrphanOnly(value === 'orphan')
    }
    onClose()
  }

  return (
    <FloatingModal
      visible={visible}
      onClose={onClose}
      maxWidth={340}
      cardStyle={{
        ...modalStyles.card,
        borderColor: colors.borderCard,
        backgroundColor: colors.bgSurface
      }}
    >
      <View style={[modalStyles.header, { borderBottomColor: colors.borderMuted }]}>
        <Text style={[modalStyles.title, { color: colors.textPrimary }]} numberOfLines={1}>
          {title}
        </Text>
        <TouchableOpacity
          onPress={onClose}
          hitSlop={10}
          style={[modalStyles.closeBtn, { backgroundColor: colors.bgSurfaceHigh }]}
          accessibilityRole="button"
          accessibilityLabel={t('common.close', '关闭')}
        >
          <X size={16} color={colors.textSecondary} strokeWidth={DEFAULT_STROKE_WIDTH} />
        </TouchableOpacity>
      </View>

      <ScrollView
        style={[modalStyles.list, { maxHeight: listMaxHeight }]}
        contentContainerStyle={modalStyles.listContent}
        indicatorStyle={scrollIndicatorStyle(isDark)}
        keyboardShouldPersistTaps="handled"
      >
        {options.map((opt) => (
          <FilterOption
            key={opt.value}
            label={opt.label}
            active={opt.active}
            onPress={() => handleSelect(opt.value)}
            colors={colors}
          />
        ))}
      </ScrollView>
    </FloatingModal>
  )
}

const FilterOption: React.FC<{
  label: string
  active: boolean
  onPress: () => void
  colors: ReturnType<typeof useNativeTheme>['colors']
}> = ({ label, active, onPress, colors }) => (
  <Pressable
    onPress={onPress}
    accessibilityRole="radio"
    accessibilityState={{ checked: active }}
    style={({ pressed }) => [
      modalStyles.option,
      {
        backgroundColor: active ? colors.primaryLight : colors.bgApp,
        borderColor: active ? colors.primary : colors.borderControl,
        opacity: pressed ? 0.78 : 1
      }
    ]}
  >
    <Text
      style={[
        modalStyles.optionText,
        {
          color: active ? colors.primary : colors.textPrimary,
          fontWeight: active ? '600' : '400'
        }
      ]}
      numberOfLines={1}
    >
      {label}
    </Text>
    {active ? <Check size={16} color={colors.primary} strokeWidth={DEFAULT_STROKE_WIDTH} /> : null}
  </Pressable>
)

const modalStyles = StyleSheet.create({
  card: {
    borderRadius: sharedTokens.radius.modal,
    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 8 },
        shadowOpacity: 0.14,
        shadowRadius: 20
      },
      android: {
        elevation: 6
      },
      default: {}
    })
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.sm,
    paddingHorizontal: sharedTokens.spacing.md,
    paddingVertical: sharedTokens.spacing.mdTight,
    borderBottomWidth: StyleSheet.hairlineWidth
  },
  title: {
    flex: 1,
    minWidth: 0,
    fontSize: mobileTypography.title.fontSize,
    fontWeight: mobileTypography.title.fontWeight
  },
  closeBtn: {
    width: 28,
    height: 28,
    borderRadius: sharedTokens.radius.full,
    alignItems: 'center',
    justifyContent: 'center'
  },
  list: {
    flexGrow: 0
  },
  listContent: {
    paddingLeft: sharedTokens.spacing.mdTight,
    paddingRight: sharedTokens.spacing.mdTight,
    paddingVertical: sharedTokens.spacing.smPlus,
    gap: sharedTokens.spacing.xsPlus
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.sm,
    paddingHorizontal: sharedTokens.spacing.mdTight,
    paddingVertical: sharedTokens.spacing.smPlus,
    borderRadius: sharedTokens.radius.control,
    borderWidth: 1
  },
  optionText: {
    flex: 1,
    minWidth: 0,
    fontSize: mobileTypography.body.fontSize
  }
})
