import React, { useEffect, useMemo, useState } from 'react'
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  type StyleProp,
  type ViewStyle
} from 'react-native'
import { Check, Plus, Search, X } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import { useNativeTheme } from '../theme'
import { DEFAULT_STROKE_WIDTH } from '../../shared/icons/icon-sizes'
import { Button } from '../Button'
import { Input } from '../Input/Input'
import { Modal } from '../Modal'
import { settingsSelectorStyles } from '../SettingsSelector/settings-selector.styles'
import { mobileControlTokens, mobileTypography, sharedTokens } from '../../theme/tokens'

interface TtsModelComboboxProps {
  value: string
  placeholder: string
  options: string[]
  optionLabels?: Record<string, string>
  modalTitle?: string
  searchPlaceholder?: string
  customLabel?: string
  noMatchedText?: string
  noOptionsText?: string
  isOpen: boolean
  onChangeText: (text: string) => void
  onFocus: () => void
  onToggleDropdown: () => void
  onSelect: (modelId: string) => void
  triggerStyle?: StyleProp<ViewStyle>
  style?: StyleProp<ViewStyle>
  compact?: boolean
}

export const TtsModelCombobox: React.FC<TtsModelComboboxProps> = ({
  value,
  placeholder,
  options,
  optionLabels,
  modalTitle,
  searchPlaceholder,
  customLabel,
  noMatchedText,
  noOptionsText,
  isOpen,
  onChangeText,
  onFocus,
  onToggleDropdown,
  onSelect,
  triggerStyle,
  style,
  compact = false
}) => {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()
  const [searchQuery, setSearchQuery] = useState('')

  const trimmedQuery = searchQuery.trim()
  const filteredOptions = useMemo(() => {
    const query = trimmedQuery.toLowerCase()
    if (!query) return options
    return options.filter((opt) => {
      if (opt.toLowerCase().includes(query)) return true
      const label = optionLabels?.[opt]
      return label ? label.toLowerCase().includes(query) : false
    })
  }, [options, optionLabels, trimmedQuery])

  const hasValue = Boolean(value.trim())
  const displayValue = hasValue ? (optionLabels?.[value] ?? value) : placeholder

  useEffect(() => {
    if (isOpen) {
      setSearchQuery('')
    }
  }, [isOpen])

  const close = () => {
    if (isOpen) onToggleDropdown()
  }

  const applyCustom = () => {
    if (!trimmedQuery) return
    onChangeText(trimmedQuery)
    onSelect(trimmedQuery)
    close()
  }

  const showCustomApply =
    trimmedQuery.length > 0 &&
    !options.some((opt) => opt.toLowerCase() === trimmedQuery.toLowerCase())

  return (
    <View style={[compact ? comboboxStyles.compactWrapper : comboboxStyles.wrapper, style]}>
      <TouchableOpacity
        activeOpacity={0.7}
        style={[
          settingsSelectorStyles.trigger,
          {
            backgroundColor: colors.bgSurface,
            borderColor: colors.borderControl,
            borderRadius: sharedTokens.radius.md,
            height: mobileControlTokens.height,
            minHeight: mobileControlTokens.height,
            paddingHorizontal: mobileControlTokens.inputPaddingHorizontal,
            paddingVertical: sharedTokens.spacing.xs
          },
          compact && {
            height: mobileControlTokens.height,
            minHeight: mobileControlTokens.height,
            paddingHorizontal: mobileControlTokens.inputPaddingHorizontal,
            paddingVertical: sharedTokens.spacing.xs,
            borderRadius: sharedTokens.radius.md,
            gap: sharedTokens.spacing.xs
          },
          triggerStyle
        ]}
        onPress={() => {
          onFocus()
          onToggleDropdown()
        }}
      >
        <Text
          style={[
            settingsSelectorStyles.triggerValue,
            {
              fontSize: mobileTypography.secondary.fontSize,
              color: hasValue ? colors.textPrimary : colors.textTertiary
            }
          ]}
          numberOfLines={1}
        >
          {displayValue}
        </Text>
        <Text style={[settingsSelectorStyles.chevron, { color: colors.textTertiary }]}>›</Text>
      </TouchableOpacity>

      <Modal visible={isOpen} onClose={close} avoidKeyboard>
        <View style={comboboxStyles.modalBody}>
          <View style={comboboxStyles.modalHeader}>
            <View style={comboboxStyles.modalTitleRow}>
              <Text style={[comboboxStyles.modalTitle, { color: colors.textPrimary }]}>
                {modalTitle ?? t('tts.settings.select_model_title', '选择模型 ID')}
              </Text>
              {options.length > 0 ? (
                <View
                  style={[comboboxStyles.countBadge, { backgroundColor: colors.bgSurfaceHigh }]}
                >
                  <Text style={[comboboxStyles.countText, { color: colors.textSecondary }]}>
                    {options.length}
                  </Text>
                </View>
              ) : null}
            </View>
            <TouchableOpacity
              onPress={close}
              activeOpacity={0.7}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              style={[comboboxStyles.closeBtn, { backgroundColor: colors.bgSurfaceHigh }]}
              accessibilityRole="button"
              accessibilityLabel={t('common.close', '关闭')}
            >
              <X size={16} color={colors.textSecondary} strokeWidth={DEFAULT_STROKE_WIDTH} />
            </TouchableOpacity>
          </View>

          <Input
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder={
              searchPlaceholder ??
              t('tts.settings.search_or_custom_model', '搜索预设或输入自定义模型 ID…')
            }
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="done"
            keyboardAware={false}
            onSubmitEditing={applyCustom}
            leftSlot={
              <Search size={16} color={colors.textTertiary} strokeWidth={DEFAULT_STROKE_WIDTH} />
            }
            rightSlot={
              searchQuery.length > 0 ? (
                <TouchableOpacity
                  onPress={() => setSearchQuery('')}
                  activeOpacity={0.7}
                  hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                  accessibilityRole="button"
                  accessibilityLabel={t('common.clear_search', '清除搜索')}
                >
                  <X size={15} color={colors.textTertiary} strokeWidth={DEFAULT_STROKE_WIDTH} />
                </TouchableOpacity>
              ) : undefined
            }
          />

          {showCustomApply ? (
            <TouchableOpacity
              activeOpacity={0.75}
              style={[
                comboboxStyles.customCard,
                {
                  backgroundColor: colors.primaryLight,
                  borderColor: colors.primary
                }
              ]}
              onPress={applyCustom}
            >
              <View style={[comboboxStyles.customIconWrap, { backgroundColor: colors.bgSurface }]}>
                <Plus size={15} color={colors.primary} strokeWidth={2.2} />
              </View>
              <View style={comboboxStyles.customTextCol}>
                <Text style={[comboboxStyles.customLabel, { color: colors.primary }]}>
                  {customLabel ?? t('tts.settings.use_custom_model_label', '使用自定义模型 ID')}
                </Text>
                <Text
                  style={[comboboxStyles.customValue, { color: colors.textPrimary }]}
                  numberOfLines={1}
                >
                  {trimmedQuery}
                </Text>
              </View>
              <View style={[comboboxStyles.customApplyPill, { backgroundColor: colors.primary }]}>
                <Text style={[comboboxStyles.customApplyText, { color: colors.textOnPrimary }]}>
                  {t('tts.settings.use_custom_model', '使用')}
                </Text>
              </View>
            </TouchableOpacity>
          ) : null}

          <ScrollView
            keyboardShouldPersistTaps="handled"
            style={comboboxStyles.optionsList}
            contentContainerStyle={comboboxStyles.optionsContent}
            showsVerticalScrollIndicator={false}
          >
            {filteredOptions.length === 0 ? (
              <View
                style={[
                  comboboxStyles.emptyCard,
                  {
                    backgroundColor: colors.bgApp,
                    borderColor: colors.borderSubtle
                  }
                ]}
              >
                <Text style={[comboboxStyles.emptyText, { color: colors.textSecondary }]}>
                  {trimmedQuery.length > 0
                    ? (noMatchedText ??
                      t(
                        'tts.settings.no_matched_preset_model',
                        '未找到匹配的预设模型，可点击上方直接使用自定义模型 ID'
                      ))
                    : (noOptionsText ??
                      t(
                        'tts.settings.no_preset_models',
                        '暂无预设模型，可直接输入模型 ID 或先点击「获取」'
                      ))}
                </Text>
              </View>
            ) : (
              filteredOptions.map((opt, index) => {
                const selected = opt === value
                const label = optionLabels?.[opt]
                const hasDistinctLabel = Boolean(label && label !== opt)
                return (
                  <TouchableOpacity
                    key={`${opt}-${index}`}
                    activeOpacity={0.75}
                    style={[
                      comboboxStyles.optionCard,
                      {
                        backgroundColor: selected ? colors.primaryLight : colors.bgSurface,
                        borderColor: selected ? colors.primary : colors.borderSubtle,
                        borderWidth: selected ? 1.5 : 1
                      }
                    ]}
                    onPress={() => {
                      onSelect(opt)
                      close()
                    }}
                  >
                    <View style={comboboxStyles.optionTextCol}>
                      <Text
                        style={[
                          comboboxStyles.optionText,
                          {
                            color: selected ? colors.primary : colors.textPrimary,
                            fontWeight: selected ? '600' : '400'
                          }
                        ]}
                        numberOfLines={2}
                      >
                        {label ?? opt}
                      </Text>
                      {hasDistinctLabel ? (
                        <Text
                          style={[comboboxStyles.optionSubText, { color: colors.textTertiary }]}
                          numberOfLines={1}
                        >
                          {opt}
                        </Text>
                      ) : null}
                    </View>
                    <View
                      style={[
                        comboboxStyles.radioBadge,
                        {
                          borderColor: selected ? colors.primary : colors.borderControl,
                          borderWidth: selected ? 1.5 : 1,
                          backgroundColor: selected ? colors.primary : 'transparent'
                        }
                      ]}
                    >
                      {selected ? (
                        <Check size={12} color={colors.textOnPrimary} strokeWidth={2.5} />
                      ) : null}
                    </View>
                  </TouchableOpacity>
                )
              })
            )}
          </ScrollView>

          <Button variant="outline" size="md" style={comboboxStyles.cancelBtn} onPress={close}>
            {t('common.cancel', '取消')}
          </Button>
        </View>
      </Modal>
    </View>
  )
}

const comboboxStyles = StyleSheet.create({
  wrapper: {
    flex: 1
  },
  compactWrapper: {
    flex: 1,
    minWidth: 100
  },
  modalBody: {
    gap: sharedTokens.spacing.mdTight
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.sm
  },
  modalTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.sm,
    flex: 1,
    minWidth: 0
  },
  modalTitle: {
    fontSize: mobileTypography.title.fontSize,
    fontWeight: mobileTypography.title.fontWeight
  },
  countBadge: {
    minWidth: 22,
    height: 20,
    paddingHorizontal: sharedTokens.spacing.xsPlus,
    borderRadius: sharedTokens.radius.full,
    alignItems: 'center',
    justifyContent: 'center'
  },
  countText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600'
  },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: sharedTokens.radius.full,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  },
  customCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.smPlus,
    paddingHorizontal: sharedTokens.spacing.mdTight,
    paddingVertical: sharedTokens.spacing.smPlus,
    borderRadius: sharedTokens.radius.md,
    borderWidth: 1.5
  },
  customIconWrap: {
    width: 28,
    height: 28,
    borderRadius: sharedTokens.radius.full,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  },
  customTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 2
  },
  customLabel: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600'
  },
  customValue: {
    fontSize: mobileTypography.body.fontSize,
    fontWeight: '500'
  },
  customApplyPill: {
    paddingHorizontal: sharedTokens.spacing.smPlus,
    paddingVertical: sharedTokens.spacing.xs,
    borderRadius: sharedTokens.radius.sm,
    flexShrink: 0
  },
  customApplyText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600'
  },
  optionsList: {
    maxHeight: 280
  },
  optionsContent: {
    gap: sharedTokens.spacing.sm
  },
  optionCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.smPlus,
    minHeight: 46,
    paddingHorizontal: sharedTokens.spacing.mdTight,
    paddingVertical: sharedTokens.spacing.smPlus,
    borderRadius: sharedTokens.radius.md
  },
  optionTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 2
  },
  optionText: {
    fontSize: mobileTypography.body.fontSize,
    lineHeight: 20
  },
  optionSubText: {
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: 16
  },
  radioBadge: {
    width: 20,
    height: 20,
    borderRadius: sharedTokens.radius.full,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  },
  emptyCard: {
    borderWidth: 1,
    borderRadius: sharedTokens.radius.md,
    paddingHorizontal: sharedTokens.spacing.md,
    paddingVertical: sharedTokens.spacing.lg,
    alignItems: 'center',
    justifyContent: 'center'
  },
  emptyText: {
    fontSize: mobileTypography.secondary.fontSize,
    lineHeight: 20,
    textAlign: 'center'
  },
  cancelBtn: {
    width: '100%'
  }
})
