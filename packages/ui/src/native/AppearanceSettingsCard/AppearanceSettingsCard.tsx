import React, { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, MonitorSmartphone, Moon, Palette, Sun } from 'lucide-react-native'
import {
  APP_UI_LANGUAGE_ORDER,
  normalizeUiFontSizeLevel,
  UI_FONT_SIZE_LEVEL_DEFAULT,
  UI_FONT_SIZE_LEVEL_MAX,
  UI_FONT_SIZE_LEVEL_MIN,
  UI_FONT_SIZE_SCALES
} from '@baishou/shared'
import { Pressable, Text, TouchableOpacity, View } from 'react-native'
import { useNativeTheme } from '../theme'
import type { AppearanceSettingsProps, ThemeMode } from './appearance-settings.types'
import { PRESET_THEME_COLORS, isPresetThemeColor } from '../../theme/preset-theme-colors'
import { mobileTypography, sharedTokens } from '../../theme/tokens'
import { appearanceSettingsStyles as styles } from './appearance-settings.styles'
import { AppearanceSettingsColorModal } from './AppearanceSettingsColorModal'
import { CustomThemeColorDot } from './CustomThemeColorDot'
import { SettingsExpansionTile } from '../settings/SettingsExpansionTile'
import { NativeSlider } from '../Slider'
import { DEFAULT_STROKE_WIDTH, NAV_ICON_SIZE } from '../../shared/icons/icon-sizes'

const FONT_SIZE_TICKS = Array.from(
  { length: UI_FONT_SIZE_LEVEL_MAX - UI_FONT_SIZE_LEVEL_MIN + 1 },
  (_, i) => i + UI_FONT_SIZE_LEVEL_MIN
)

export const AppearanceSettingsCard: React.FC<AppearanceSettingsProps> = ({
  themeMode,
  seedColor,
  language,
  fontSizeLevel = UI_FONT_SIZE_LEVEL_DEFAULT,
  onThemeModeChange,
  onSeedColorChange,
  onLanguageChange,
  onFontSizeLevelChange,
  embedded = false,
  isLast = false
}) => {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()
  const [showColorModal, setShowColorModal] = useState(false)
  /** 点击后立刻切选中态，避免等父组件异步回写期间框停在旧项 */
  const [selectedLanguage, setSelectedLanguage] = useState(language)
  const resolvedFontSizeLevel = normalizeUiFontSizeLevel(fontSizeLevel)
  const [draftFontSizeLevel, setDraftFontSizeLevel] = useState(resolvedFontSizeLevel)
  const previewFontScale = UI_FONT_SIZE_SCALES[draftFontSizeLevel] ?? 1

  useEffect(() => {
    setSelectedLanguage(language)
  }, [language])

  useEffect(() => {
    setDraftFontSizeLevel(resolvedFontSizeLevel)
  }, [resolvedFontSizeLevel])

  const themeOptions = useMemo<
    ReadonlyArray<{
      mode: ThemeMode
      label: string
      Icon: typeof MonitorSmartphone
    }>
  >(
    () => [
      {
        mode: 'system',
        label: t('settings.theme_system', '跟随系统'),
        Icon: MonitorSmartphone
      },
      {
        mode: 'light',
        label: t('settings.theme_light', '浅色模式'),
        Icon: Sun
      },
      {
        mode: 'dark',
        label: t('settings.theme_dark', '深色模式'),
        Icon: Moon
      }
    ],
    [t]
  )

  const languageOptions = useMemo(
    () => [
      { val: 'system' as const, label: t('settings.language_system', '跟随系统') },
      ...APP_UI_LANGUAGE_ORDER.map((val) => ({
        val,
        label:
          val === 'zh'
            ? t(
                'auto.packages.ui.src.native.AppearanceSettingsCard.AppearanceSettingsCard.L36',
                '简体中文'
              )
            : val === 'zh-TW'
              ? t(
                  'auto.packages.ui.src.native.AppearanceSettingsCard.AppearanceSettingsCard.L38',
                  '繁體中文'
                )
              : val === 'en'
                ? 'English'
                : t(
                    'auto.packages.ui.src.native.AppearanceSettingsCard.AppearanceSettingsCard.L41',
                    '日本語'
                  )
      }))
    ],
    [t]
  )

  const currentThemeLabel =
    themeOptions.find((item) => item.mode === themeMode)?.label ?? themeOptions[0].label
  const currentLangLabel =
    languageOptions.find((item) => item.val === selectedLanguage)?.label ?? selectedLanguage

  const isCustomColor = !isPresetThemeColor(seedColor)

  const openColorPicker = () => {
    setShowColorModal(true)
  }

  const fontSizeLabelForTick = (level: number) => {
    if (level === UI_FONT_SIZE_LEVEL_MIN) return t('settings.font_size_small', '小')
    if (level === UI_FONT_SIZE_LEVEL_DEFAULT) return t('settings.font_size_default', '默认')
    if (level === UI_FONT_SIZE_LEVEL_MAX) return t('settings.font_size_large', '大')
    return ''
  }

  const fontSizeTickLeftPct = (level: number): `${number}%` => {
    const span = UI_FONT_SIZE_LEVEL_MAX - UI_FONT_SIZE_LEVEL_MIN
    if (span <= 0) return '0%'
    return `${((level - UI_FONT_SIZE_LEVEL_MIN) / span) * 100}%` as `${number}%`
  }

  const content = (
    <>
      <Text style={[styles.label, { color: colors.textPrimary }]}>
        {t('settings.theme_mode', '主题模式')}
      </Text>
      <View
        accessibilityRole="tablist"
        accessibilityLabel={t('settings.theme_mode', '主题模式')}
        style={[
          styles.themeGroup,
          {
            backgroundColor: colors.bgSurfaceNormal,
            borderColor: colors.borderControl
          }
        ]}
      >
        {themeOptions.map(({ mode, label, Icon }) => {
          const active = themeMode === mode
          const tintColor = active ? colors.primary : colors.textSecondary
          return (
            <Pressable
              key={mode}
              accessibilityRole="tab"
              accessibilityLabel={label}
              accessibilityState={{ selected: active }}
              style={[
                styles.themeBtn,
                active && {
                  backgroundColor: colors.bgSurface,
                  borderColor: colors.borderSubtle
                }
              ]}
              onPress={() => {
                if (mode !== themeMode) onThemeModeChange(mode)
              }}
            >
              <View style={styles.themeBtnIcon} pointerEvents="none">
                <Icon size={14} strokeWidth={DEFAULT_STROKE_WIDTH} color={tintColor} />
              </View>
              <Text
                style={[
                  styles.themeBtnLabel,
                  { color: tintColor, fontWeight: active ? '600' : '500' }
                ]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.82}
              >
                {label}
              </Text>
            </Pressable>
          )
        })}
      </View>

      <Text
        style={[styles.label, { color: colors.textPrimary, marginTop: sharedTokens.spacing.md }]}
      >
        {t('settings.theme_color', '主题色')}
      </Text>
      <View style={styles.colorPalette}>
        {PRESET_THEME_COLORS.map((c) => {
          const active = seedColor.toUpperCase() === c.toUpperCase()
          return (
            <TouchableOpacity
              key={c}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel={c}
              accessibilityState={{ selected: active }}
              style={[
                styles.colorOption,
                { backgroundColor: c },
                active && { borderWidth: 2, borderColor: colors.textPrimary }
              ]}
              onPress={() => onSeedColorChange(c)}
            >
              {active ? <Check size={15} strokeWidth={2.4} color={colors.textOnPrimary} /> : null}
            </TouchableOpacity>
          )
        })}
        <CustomThemeColorDot
          isCustom={isCustomColor}
          seedColor={seedColor}
          active={isCustomColor}
          accessibilityLabel={t('settings.custom_color', '自定义颜色')}
          onPress={openColorPicker}
        />
      </View>

      <View style={[styles.divider, { backgroundColor: colors.borderSubtle }]} />

      <Text style={[styles.label, { color: colors.textPrimary }]}>
        {t('settings.language', '显示语言')}
      </Text>
      <View style={styles.langWrap}>
        {languageOptions.map((lang) => {
          const active = selectedLanguage === lang.val
          return (
            <TouchableOpacity
              key={lang.val}
              activeOpacity={0.6}
              style={[
                styles.langChip,
                { borderColor: colors.borderMuted },
                active && {
                  backgroundColor: colors.primaryLight,
                  borderColor: colors.primary
                }
              ]}
              onPress={() => {
                setSelectedLanguage(lang.val)
                onLanguageChange(lang.val)
              }}
            >
              <Text
                style={[
                  styles.langText,
                  { color: colors.textPrimary },
                  active && { fontWeight: '600', color: colors.primary }
                ]}
              >
                {lang.label}
              </Text>
            </TouchableOpacity>
          )
        })}
      </View>

      {onFontSizeLevelChange ? (
        <>
          <View style={[styles.divider, { backgroundColor: colors.borderSubtle }]} />
          <View style={styles.fontSizeBlock}>
            <Text style={[styles.label, { color: colors.textPrimary }]}>
              {t('settings.font_size', '字体大小')}
            </Text>
            <View style={styles.fontSizeSliderWrap}>
              <NativeSlider
                value={draftFontSizeLevel}
                minValue={UI_FONT_SIZE_LEVEL_MIN}
                maxValue={UI_FONT_SIZE_LEVEL_MAX}
                step={1}
                commitOnChangeEnd
                onChange={(next) => setDraftFontSizeLevel(normalizeUiFontSizeLevel(next))}
                onChangeEnd={(next) => {
                  const level = normalizeUiFontSizeLevel(next)
                  setDraftFontSizeLevel(level)
                  onFontSizeLevelChange(level)
                }}
              />
            </View>
            <View style={styles.fontSizeTicks} pointerEvents="none">
              {FONT_SIZE_TICKS.map((level) => (
                <View
                  key={level}
                  style={[
                    styles.fontSizeTick,
                    {
                      left: fontSizeTickLeftPct(level),
                      backgroundColor: colors.borderMuted
                    }
                  ]}
                />
              ))}
            </View>
            <View style={styles.fontSizeLabels} pointerEvents="none">
              {FONT_SIZE_TICKS.filter((level) => fontSizeLabelForTick(level)).map((level) => {
                const scale = UI_FONT_SIZE_SCALES[level] ?? 1
                const isFirst = level === UI_FONT_SIZE_LEVEL_MIN
                const isLast = level === UI_FONT_SIZE_LEVEL_MAX
                const labelWidth = 48
                return (
                  <View
                    key={level}
                    style={[
                      styles.fontSizeLabel,
                      {
                        left: fontSizeTickLeftPct(level),
                        width: labelWidth,
                        marginLeft: isFirst ? 0 : isLast ? -labelWidth : -labelWidth / 2,
                        alignItems: isFirst ? 'flex-start' : isLast ? 'flex-end' : 'center'
                      }
                    ]}
                  >
                    <Text
                      disableGlobalFontScale
                      style={{
                        fontSize: Math.round(mobileTypography.caption.fontSize * scale),
                        color:
                          level === draftFontSizeLevel ? colors.textPrimary : colors.textSecondary,
                        fontWeight: level === draftFontSizeLevel ? '500' : '400'
                      }}
                    >
                      {fontSizeLabelForTick(level)}
                    </Text>
                  </View>
                )
              })}
            </View>
            <View
              style={{
                backgroundColor: colors.bgSurface,
                borderColor: colors.borderSubtle,
                borderRadius: sharedTokens.radius.md,
                borderWidth: 1,
                paddingHorizontal: sharedTokens.spacing.md,
                paddingVertical: sharedTokens.spacing.smPlus,
                marginTop: sharedTokens.spacing.mdPlus
              }}
            >
              <Text
                disableGlobalFontScale
                style={{
                  fontSize: Math.round(mobileTypography.secondary.fontSize * previewFontScale),
                  color: colors.textSecondary,
                  marginBottom: sharedTokens.spacing.xs
                }}
              >
                {t('settings.font_size_preview_title', '字阶实时预览')}
              </Text>
              <Text
                disableGlobalFontScale
                style={{
                  fontSize: Math.round(mobileTypography.body.fontSize * previewFontScale),
                  lineHeight: Math.round(
                    (mobileTypography.body.lineHeight ?? 24) * previewFontScale
                  ),
                  color: colors.textPrimary
                }}
              >
                {t(
                  'settings.font_size_preview_text',
                  '白守相伴，落笔生温。用心记录生活中的每一次灵感与温存。'
                )}
              </Text>
            </View>
          </View>
        </>
      ) : null}

      <AppearanceSettingsColorModal
        visible={showColorModal}
        initialColor={seedColor}
        onClose={() => setShowColorModal(false)}
        onSave={(color) => {
          onSeedColorChange(color)
          setShowColorModal(false)
        }}
      />
    </>
  )

  return (
    <SettingsExpansionTile
      embedded={embedded}
      isLast={isLast}
      icon={
        <Palette
          size={NAV_ICON_SIZE}
          strokeWidth={DEFAULT_STROKE_WIDTH}
          color={colors.textSecondary}
        />
      }
      title={t('settings.appearance', '外观与多语言')}
      subtitle={embedded ? undefined : `${currentThemeLabel} · ${currentLangLabel}`}
    >
      {content}
    </SettingsExpansionTile>
  )
}
