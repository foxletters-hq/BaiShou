import React, { useState } from 'react'
import { View, Text, TouchableOpacity, type ViewProps } from 'react-native'
import { Rows3 } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import { FloatingModal } from '../FloatingModal'
import { useNativeTheme } from '../theme'
import { DEFAULT_STROKE_WIDTH } from '../../shared/icons/icon-sizes'
import { pageSizeSelectorStyles as styles } from './page-size-selector.styles'

export interface PageSizeSelectorProps extends ViewProps {
  value: number
  options: number[]
  onChange: (size: number) => void
  /** 单位标签，如「条/页」（对齐 Desktop PageSizeSelector） */
  label?: string
}

export const PageSizeSelector: React.FC<PageSizeSelectorProps> = ({
  value,
  options,
  onChange,
  label,
  style,
  ...props
}) => {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()
  const resolvedLabel = label ?? t('common.per_page_suffix', '/ page')
  const [open, setOpen] = useState(false)

  const handleSelect = (size: number) => {
    onChange(size)
    setOpen(false)
  }

  return (
    <View style={[styles.wrapper, style]} {...props}>
      <TouchableOpacity
        activeOpacity={0.7}
        onPress={() => setOpen(true)}
        style={[
          styles.triggerBtn,
          {
            backgroundColor: colors.bgSurface,
            borderColor: colors.borderControl
          }
        ]}
        accessibilityRole="button"
        accessibilityLabel={t('diary.per_page', '条/页')}
      >
        <Text style={[styles.pageSizeValue, { color: colors.primary }]}>{value}</Text>
        <Text style={[styles.pageSizeUnit, { color: colors.textTertiary }]}>{resolvedLabel}</Text>
        <Rows3
          size={14}
          color={colors.textTertiary}
          strokeWidth={DEFAULT_STROKE_WIDTH}
          style={{ opacity: 0.7 }}
        />
      </TouchableOpacity>

      <FloatingModal
        visible={open}
        onClose={() => setOpen(false)}
        maxWidth={256}
        cardStyle={{
          ...styles.dropdownPanel,
          backgroundColor: colors.bgSurface,
          borderColor: colors.borderCard
        }}
      >
        <View style={styles.optionsGrid}>
          {options.map((size) => {
            const selected = size === value
            return (
              <TouchableOpacity
                key={size}
                activeOpacity={0.75}
                onPress={() => handleSelect(size)}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected }}
                style={[
                  styles.optionBtn,
                  selected
                    ? {
                        backgroundColor: colors.primaryLight,
                        borderColor: colors.primary
                      }
                    : {
                        backgroundColor: colors.bgApp,
                        borderColor: colors.borderControl
                      }
                ]}
              >
                <Text
                  style={[
                    styles.optionBtnText,
                    selected ? styles.optionBtnTextSelected : null,
                    { color: selected ? colors.primary : colors.textPrimary }
                  ]}
                >
                  {size}
                </Text>
              </TouchableOpacity>
            )
          })}
        </View>
        <View style={[styles.divider, { backgroundColor: colors.borderSubtle }]} />
        <View style={styles.footer}>
          <Text style={[styles.footerText, { color: colors.textTertiary }]}>{resolvedLabel}</Text>
        </View>
      </FloatingModal>
    </View>
  )
}
