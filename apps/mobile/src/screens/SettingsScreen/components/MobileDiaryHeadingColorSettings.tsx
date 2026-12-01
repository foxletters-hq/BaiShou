import React, { useEffect, useState } from 'react'
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { Palette, RotateCcw } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import {
  DIARY_HEADING_COLOR_PRESETS,
  DIARY_HEADING_LEVELS,
  normalizeDiaryHeadingColor,
  SettingsGroupCard,
  useNativeTheme,
  useSettingsCardStyles,
  type DiaryHeadingLevel
} from '@baishou/ui/native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'
import { useBaishou } from '../../../providers/BaishouProvider'
import {
  hydrateMobileDiaryHeadingColors,
  resetAllMobileDiaryHeadingColors,
  setMobileDiaryHeadingColor,
  useMobileDiaryHeadingColorsStore
} from '../../../stores'

function resolveHeadingSampleText(
  level: DiaryHeadingLevel,
  t: (key: string, fallback: string) => string
): string {
  switch (level) {
    case 'h1':
      return t('diary.heading_h1_sample', '一级标题')
    case 'h2':
      return t('diary.heading_h2_sample', '二级标题')
    case 'h3':
      return t('diary.heading_h3_sample', '三级标题')
    case 'h4':
      return t('diary.heading_h4_sample', '四级标题')
    case 'h5':
      return t('diary.heading_h5_sample', '12:29 · 五级标题 / 时间戳')
    case 'h6':
      return t('diary.heading_h6_sample', '六级标题')
  }
}

export const MobileDiaryHeadingColorSettings: React.FC = () => {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()
  const cardStyles = useSettingsCardStyles()
  const { services } = useBaishou()
  const headingColors = useMobileDiaryHeadingColorsStore((s) => s.headingColors)
  const [expanded, setExpanded] = useState(false)
  const [draftHexByLevel, setDraftHexByLevel] = useState<
    Partial<Record<DiaryHeadingLevel, string>>
  >({})

  useEffect(() => {
    void hydrateMobileDiaryHeadingColors(services?.settingsManager)
  }, [services?.settingsManager])

  useEffect(() => {
    setDraftHexByLevel(headingColors)
  }, [headingColors])

  const customizedCount = Object.keys(headingColors).length

  const handleCommitHex = (level: DiaryHeadingLevel, rawValue: string) => {
    const trimmed = rawValue.trim()
    if (!trimmed) {
      void setMobileDiaryHeadingColor(level, null, services?.settingsManager)
      return
    }
    const normalized = normalizeDiaryHeadingColor(trimmed.startsWith('#') ? trimmed : `#${trimmed}`)
    if (normalized) {
      void setMobileDiaryHeadingColor(level, normalized, services?.settingsManager)
    } else {
      setDraftHexByLevel((prev) => ({ ...prev, [level]: headingColors[level] ?? '' }))
    }
  }

  return (
    <SettingsGroupCard>
      <View style={styles.headerRow}>
        <View style={[styles.iconBadge, { backgroundColor: colors.primaryLight }]}>
          <Palette size={18} color={colors.primary} strokeWidth={2} />
        </View>
        <View style={styles.headerTextCol}>
          <Text style={[cardStyles.cardTitle, { color: colors.textPrimary, marginBottom: 0 }]}>
            {t('diary.heading_colors_title', '小标题文字颜色')}
          </Text>
          {customizedCount > 0 ? (
            <Text style={[styles.countBadgeText, { color: colors.primary }]}>
              {t('diary.heading_colors_customized_count', '已自定义 {{count}} 级', {
                count: customizedCount
              })}
            </Text>
          ) : null}
        </View>
        <Pressable
          testID="heading-colors-toggle-expand"
          onPress={() => setExpanded((prev) => !prev)}
          style={[styles.expandBtn, { backgroundColor: colors.bgSurfaceHighest }]}
        >
          <Text style={[styles.expandBtnText, { color: colors.textSecondary }]}>
            {expanded
              ? t('diary.heading_colors_collapse', '收起')
              : t('diary.heading_colors_expand', '展开配置')}
          </Text>
        </Pressable>
      </View>

      <Text style={[styles.sectionDesc, { color: colors.textSecondary }]}>
        {t(
          'diary.heading_colors_desc_short',
          '单独配置 H1–H6 各级标题颜色（H5 对应时间段锚点），未设置时跟随主题默认色'
        )}
      </Text>

      {expanded ? (
        <View style={[styles.levelList, { borderTopColor: colors.borderSubtle }]}>
          {customizedCount > 0 ? (
            <View style={styles.resetAllRow}>
              <Pressable
                testID="heading-colors-reset-all"
                onPress={() => void resetAllMobileDiaryHeadingColors(services?.settingsManager)}
                style={[styles.resetAllBtn, { borderColor: colors.borderControl }]}
              >
                <RotateCcw size={13} color={colors.textSecondary} strokeWidth={2} />
                <Text style={[styles.resetAllText, { color: colors.textSecondary }]}>
                  {t('diary.heading_colors_reset_all', '全部恢复默认')}
                </Text>
              </Pressable>
            </View>
          ) : null}

          {DIARY_HEADING_LEVELS.map((level) => {
            const activeColor = headingColors[level]
            const badge = level.toUpperCase()
            const defaultSampleColor = level === 'h5' ? colors.primary : colors.textPrimary

            return (
              <View key={level} style={[styles.levelCard, { borderColor: colors.borderMuted }]}>
                <View style={styles.levelTopRow}>
                  <View style={[styles.levelBadge, { backgroundColor: colors.bgSurfaceHighest }]}>
                    <Text style={[styles.levelBadgeText, { color: colors.textSecondary }]}>
                      {badge}
                    </Text>
                  </View>
                  <Text
                    style={[styles.sampleText, { color: activeColor ?? defaultSampleColor }]}
                    numberOfLines={1}
                  >
                    {resolveHeadingSampleText(level, t)}
                  </Text>
                  {activeColor ? (
                    <Pressable
                      testID={`heading-color-reset-${level}`}
                      onPress={() =>
                        void setMobileDiaryHeadingColor(level, null, services?.settingsManager)
                      }
                      hitSlop={8}
                      accessibilityLabel={t(
                        'diary.heading_reset_single',
                        '恢复 {{badge}} 默认颜色',
                        {
                          badge
                        }
                      )}
                    >
                      <RotateCcw size={15} color={colors.textTertiary} strokeWidth={2} />
                    </Pressable>
                  ) : null}
                </View>

                <View style={styles.swatchRow}>
                  <Pressable
                    testID={`heading-color-default-${level}`}
                    onPress={() =>
                      void setMobileDiaryHeadingColor(level, null, services?.settingsManager)
                    }
                    style={[
                      styles.defaultChip,
                      {
                        borderColor: !activeColor ? colors.primary : colors.borderControl,
                        backgroundColor: !activeColor ? colors.primaryLight : 'transparent'
                      }
                    ]}
                  >
                    <Text
                      style={[
                        styles.defaultChipText,
                        { color: !activeColor ? colors.primary : colors.textSecondary }
                      ]}
                    >
                      {t('diary.heading_color_default', '默认')}
                    </Text>
                  </Pressable>

                  {DIARY_HEADING_COLOR_PRESETS.map((preset) => {
                    const isSelected = activeColor === preset
                    return (
                      <Pressable
                        key={preset}
                        testID={`heading-color-preset-${level}-${preset}`}
                        onPress={() =>
                          void setMobileDiaryHeadingColor(level, preset, services?.settingsManager)
                        }
                        style={[
                          styles.swatchOuter,
                          {
                            borderColor: isSelected ? colors.primary : 'transparent'
                          }
                        ]}
                      >
                        <View style={[styles.swatchDot, { backgroundColor: preset }]} />
                      </Pressable>
                    )
                  })}

                  <TextInput
                    testID={`heading-color-hex-${level}`}
                    value={draftHexByLevel[level] ?? ''}
                    onChangeText={(val) =>
                      setDraftHexByLevel((prev) => ({ ...prev, [level]: val }))
                    }
                    onEndEditing={(e) => handleCommitHex(level, e.nativeEvent.text)}
                    placeholder="#RRGGBB"
                    placeholderTextColor={colors.textTertiary}
                    autoCapitalize="none"
                    autoCorrect={false}
                    maxLength={7}
                    accessibilityLabel={t(
                      'diary.heading_custom_color_input',
                      '{{badge}} 自定义颜色',
                      { badge }
                    )}
                    style={[
                      styles.hexInput,
                      {
                        color: colors.textPrimary,
                        borderColor: colors.borderControl,
                        backgroundColor: colors.bgApp
                      }
                    ]}
                  />
                </View>
              </View>
            )
          })}
        </View>
      ) : null}
    </SettingsGroupCard>
  )
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.sm
  },
  iconBadge: {
    width: 32,
    height: 32,
    borderRadius: sharedTokens.radius.sm,
    alignItems: 'center',
    justifyContent: 'center'
  },
  headerTextCol: {
    flex: 1,
    minWidth: 0
  },
  countBadgeText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600',
    marginTop: 1
  },
  expandBtn: {
    paddingHorizontal: sharedTokens.spacing.smPlus,
    paddingVertical: sharedTokens.spacing.xs,
    borderRadius: sharedTokens.radius.sm
  },
  expandBtnText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600'
  },
  sectionDesc: {
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: 18,
    marginTop: sharedTokens.spacing.sm
  },
  levelList: {
    marginTop: sharedTokens.spacing.smPlus,
    paddingTop: sharedTokens.spacing.smPlus,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: sharedTokens.spacing.sm
  },
  resetAllRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end'
  },
  resetAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: sharedTokens.spacing.sm,
    paddingVertical: sharedTokens.spacing.xs,
    borderRadius: sharedTokens.radius.sm,
    borderWidth: 1
  },
  resetAllText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '500'
  },
  levelCard: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: sharedTokens.radius.md,
    padding: sharedTokens.spacing.sm,
    gap: sharedTokens.spacing.xsPlus
  },
  levelTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.sm
  },
  levelBadge: {
    paddingHorizontal: sharedTokens.spacing.xsPlus,
    paddingVertical: 2,
    borderRadius: sharedTokens.radius.xs
  },
  levelBadgeText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '700'
  },
  sampleText: {
    flex: 1,
    fontSize: mobileTypography.body.fontSize,
    fontWeight: '700'
  },
  swatchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6
  },
  defaultChip: {
    paddingHorizontal: sharedTokens.spacing.xsPlus,
    paddingVertical: 4,
    borderRadius: sharedTokens.radius.xs,
    borderWidth: 1
  },
  defaultChipText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600'
  },
  swatchOuter: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center'
  },
  swatchDot: {
    width: 18,
    height: 18,
    borderRadius: 9
  },
  hexInput: {
    minWidth: 82,
    height: 28,
    borderWidth: 1,
    borderRadius: sharedTokens.radius.xs,
    paddingHorizontal: 6,
    paddingVertical: 0,
    fontSize: mobileTypography.caption.fontSize
  }
})
