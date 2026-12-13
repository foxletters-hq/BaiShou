import React from 'react'
import { View, Text, TouchableOpacity } from 'react-native'
import { useTranslation } from 'react-i18next'
import { Eye, EyeOff } from 'lucide-react-native'
import { useNativeTheme } from '../theme'
import { DEFAULT_STROKE_WIDTH } from '../../shared/icons/icon-sizes'
import { NativeSlider } from '../Slider'
import { Input } from '../Input/Input'
import { Select } from '../Select/Select'
import { Button } from '../Button'
import { HelpTooltip } from '../Tooltip/HelpTooltip'
import type { TtsProviderConfig } from './tts-provider-settings.types'
import { TtsModelCombobox } from './TtsModelCombobox'
import { Switch } from '../Switch/Switch'
import {
  ELEVENLABS_TTS_MAX_SPEED,
  ELEVENLABS_TTS_MIN_SPEED,
  clampElevenLabsTtsSpeed,
  getTtsDefaultBaseUrl,
  isMimoVoiceCloneModel,
  supportsTtsProviderStreaming,
  type TtsVoiceOption
} from '@baishou/shared'
import { ttsProviderSettingsStyles as styles } from './tts-provider-settings.styles'

interface TtsBasicFieldsProps {
  layout?: 'section' | 'groupCard'
  config: TtsProviderConfig
  providerOptions: { value: string; label: string }[]
  formatOptions: { value: string; label: string }[]
  showApiKey: boolean
  showApiKeyField: boolean
  apiKeyOptional: boolean
  canFetchModels: boolean
  canFetchVoices: boolean
  loadingModels: boolean
  loadingVoices: boolean
  modelPlaceholder: string
  voicePlaceholder: string
  getModelOptions: () => string[]
  getVoiceOptions: () => TtsVoiceOption[]
  isModelDropdownOpen: boolean
  isVoiceDropdownOpen: boolean
  onUpdate: (patch: Partial<TtsProviderConfig>) => void
  onProviderChange: (id: string) => void
  onToggleApiKey: () => void
  onFetchModels: () => void
  onFetchVoices: () => void
  onSelectModel: (modelId: string) => void
  onSelectVoice: (voiceId: string) => void
  onModelDropdownOpen: () => void
  onModelDropdownToggle: () => void
  onModelTextChange: (text: string) => void
  onVoiceDropdownOpen: () => void
  onVoiceDropdownToggle: () => void
  onVoiceTextChange: (text: string) => void
  showSpeedControl: boolean
  showVoiceField?: boolean
}

export const TtsBasicFields: React.FC<TtsBasicFieldsProps> = ({
  layout = 'section',
  config,
  providerOptions,
  formatOptions,
  showApiKey,
  showApiKeyField,
  apiKeyOptional,
  canFetchModels,
  canFetchVoices,
  loadingModels,
  loadingVoices,
  modelPlaceholder,
  voicePlaceholder,
  getModelOptions,
  getVoiceOptions,
  isModelDropdownOpen,
  isVoiceDropdownOpen,
  onUpdate,
  onProviderChange,
  onToggleApiKey,
  onFetchModels,
  onFetchVoices,
  onSelectModel,
  onSelectVoice,
  onModelDropdownOpen,
  onModelDropdownToggle,
  onModelTextChange,
  onVoiceDropdownOpen,
  onVoiceDropdownToggle,
  onVoiceTextChange,
  showSpeedControl,
  showVoiceField = true
}) => {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()

  const compact = layout === 'groupCard'
  const fieldWrapStyle = compact ? styles.fieldGroupCard : styles.fieldGroup
  const sectionDividerStyle = [styles.fieldGroupDivider, { borderTopColor: colors.borderSubtle }]

  const Section: React.FC<{ children: React.ReactNode; raised?: boolean }> = ({
    children,
    raised
  }) => {
    if (compact) {
      return (
        <>
          <View style={[styles.divider, { backgroundColor: colors.borderSubtle }]} />
          <View style={[styles.fieldGroupCard, raised && styles.fieldGroupRaised]}>{children}</View>
        </>
      )
    }
    return <View style={[sectionDividerStyle, raised && styles.fieldGroupRaised]}>{children}</View>
  }

  const isElevenLabs = config.id === 'elevenlabs-tts'

  const baseUrlPlaceholder =
    config.id === 'mimo-tts'
      ? t('tts.settings.mimo_base_url_placeholder')
      : config.id === 'minimax-tts'
        ? t('tts.settings.minimax_base_url_placeholder')
        : isElevenLabs
          ? t('tts.settings.elevenlabs_base_url_placeholder')
          : getTtsDefaultBaseUrl(config.id)

  const showStreamToggle =
    supportsTtsProviderStreaming(config.id) &&
    !(config.id === 'mimo-tts' && isMimoVoiceCloneModel(config.modelId || ''))

  const voiceOptions = isElevenLabs ? getVoiceOptions() : []
  const voiceOptionIds = voiceOptions.map((item) => item.id)
  const voiceOptionLabels: Record<string, string> = {}
  for (const item of voiceOptions) {
    voiceOptionLabels[item.id] = item.category ? `${item.name} (${item.category})` : item.name
  }

  const rawSpeed =
    typeof config.speed === 'number' && Number.isFinite(config.speed)
      ? config.speed
      : Number(config.speed) || 1
  const minSpeed = isElevenLabs ? ELEVENLABS_TTS_MIN_SPEED : 0.5
  const maxSpeed = isElevenLabs ? ELEVENLABS_TTS_MAX_SPEED : 2.0
  const displayedSpeed = isElevenLabs ? clampElevenLabsTtsSpeed(rawSpeed) : rawSpeed

  return (
    <>
      <View style={[fieldWrapStyle, styles.inlineFieldRow, styles.providerRow]}>
        <Text style={[styles.label, styles.labelInline, { color: colors.textPrimary }]}>
          {t('tts.settings.provider_label')}
        </Text>
        <View style={styles.providerSelectWrap}>
          <Select
            variant="settings"
            compact
            options={providerOptions}
            value={config.id}
            onValueChange={onProviderChange}
            presentation="center"
          />
        </View>
      </View>

      <Section>
        <Text style={[styles.label, { color: colors.textPrimary }]}>
          {t('tts.settings.base_url_label')}
        </Text>
        <Input
          style={styles.input}
          value={config.baseUrl}
          onChangeText={(v) => onUpdate({ baseUrl: v })}
          placeholder={baseUrlPlaceholder}
          autoCapitalize="none"
          autoCorrect={false}
        />
      </Section>

      {showApiKeyField && (
        <Section>
          <View style={styles.labelRow}>
            <Text style={[styles.label, styles.labelInline, { color: colors.textPrimary }]}>
              {apiKeyOptional
                ? t('tts.settings.api_key_optional_label')
                : t('tts.settings.api_key_label')}
            </Text>
            {apiKeyOptional && <HelpTooltip content={t('tts.settings.api_key_tooltip')} />}
          </View>
          {apiKeyOptional && (
            <Text style={[styles.helperText, { color: colors.textTertiary }]}>
              {t('tts.settings.api_key_optional_hint')}
            </Text>
          )}
          <Input
            style={styles.input}
            value={config.apiKey}
            onChangeText={(v) => onUpdate({ apiKey: v })}
            placeholder={
              isElevenLabs
                ? t('tts.settings.elevenlabs_api_key_placeholder')
                : t('tts.settings.api_key_placeholder')
            }
            secureTextEntry={!showApiKey}
            autoCapitalize="none"
            autoCorrect={false}
            rightSlot={
              <TouchableOpacity
                activeOpacity={0.7}
                onPress={onToggleApiKey}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                style={styles.visibilityToggle}
                accessibilityLabel={showApiKey ? t('common.hide') : t('common.show')}
              >
                {showApiKey ? (
                  <EyeOff
                    size={22}
                    color={colors.textSecondary}
                    strokeWidth={DEFAULT_STROKE_WIDTH}
                  />
                ) : (
                  <Eye size={22} color={colors.textSecondary} strokeWidth={DEFAULT_STROKE_WIDTH} />
                )}
              </TouchableOpacity>
            }
          />
        </Section>
      )}

      <Section>
        <Text style={[styles.label, { color: colors.textPrimary }]}>
          {t('tts.settings.model_id_label')}
        </Text>
        <View style={styles.modelRow}>
          <View style={styles.modelInput}>
            <TtsModelCombobox
              value={config.modelId}
              placeholder={modelPlaceholder}
              options={getModelOptions()}
              isOpen={isModelDropdownOpen}
              onChangeText={onModelTextChange}
              onFocus={onModelDropdownOpen}
              onToggleDropdown={onModelDropdownToggle}
              onSelect={onSelectModel}
            />
          </View>
          {canFetchModels && (
            <Button
              variant="outline"
              size="md"
              onPress={onFetchModels}
              isLoading={loadingModels}
              isDisabled={loadingModels}
              style={styles.fetchModelsBtn}
            >
              {loadingModels ? t('tts.settings.fetching_models') : t('tts.settings.fetch_models')}
            </Button>
          )}
        </View>
      </Section>

      {showVoiceField && (
        <Section>
          <Text style={[styles.label, { color: colors.textPrimary }]}>
            {t('tts.settings.voice_label')}
          </Text>
          {isElevenLabs ? (
            <View style={styles.modelRow}>
              <View style={styles.modelInput}>
                <TtsModelCombobox
                  value={config.voice}
                  placeholder={voicePlaceholder}
                  options={voiceOptionIds}
                  optionLabels={voiceOptionLabels}
                  modalTitle={t('tts.settings.select_voice_title', '选择发音人 (Voice ID)')}
                  searchPlaceholder={t(
                    'tts.settings.search_or_custom_voice',
                    '搜索音色名称或输入自定义 Voice ID…'
                  )}
                  customLabel={t('tts.settings.use_custom_voice_label', '使用自定义 Voice ID')}
                  noMatchedText={t(
                    'tts.settings.no_matched_preset_voice',
                    '未找到匹配的音色，可点击上方直接使用自定义 Voice ID'
                  )}
                  noOptionsText={t(
                    'tts.settings.no_preset_voices',
                    '暂无已拉取音色，可直接输入 Voice ID 或先点击「获取」'
                  )}
                  isOpen={isVoiceDropdownOpen}
                  onChangeText={onVoiceTextChange}
                  onFocus={onVoiceDropdownOpen}
                  onToggleDropdown={onVoiceDropdownToggle}
                  onSelect={onSelectVoice}
                />
              </View>
              {canFetchVoices && (
                <Button
                  variant="outline"
                  size="md"
                  onPress={onFetchVoices}
                  isLoading={loadingVoices}
                  isDisabled={loadingVoices}
                  style={styles.fetchModelsBtn}
                >
                  {loadingVoices
                    ? t('tts.settings.fetching_voices', '获取中...')
                    : t('tts.settings.fetch_voices', '获取')}
                </Button>
              )}
            </View>
          ) : (
            <Input
              style={styles.input}
              value={config.voice}
              onChangeText={(v) => onUpdate({ voice: v })}
              placeholder={voicePlaceholder}
              autoCapitalize="none"
              autoCorrect={false}
            />
          )}
          <Text style={[styles.helperText, { color: colors.textTertiary }]}>
            {isElevenLabs ? t('tts.settings.elevenlabs_voice_hint') : t('tts.settings.voice_hint')}
          </Text>
        </Section>
      )}

      {showSpeedControl && (
        <Section>
          <View style={styles.sliderHeader}>
            <Text style={[styles.label, styles.labelInline, { color: colors.textPrimary }]}>
              {t('tts.settings.speed_label')}
            </Text>
            <Text style={[styles.sliderValue, { color: colors.primary }]}>
              {displayedSpeed.toFixed(1)}x
            </Text>
          </View>
          <NativeSlider
            value={displayedSpeed}
            minValue={minSpeed}
            maxValue={maxSpeed}
            step={0.1}
            onChange={(v) => onUpdate({ speed: v })}
          />
          <View style={styles.rangeRow}>
            <Text style={[styles.rangeLabel, { color: colors.textTertiary }]}>
              {minSpeed.toFixed(1)}x
            </Text>
            <Text style={[styles.rangeLabel, { color: colors.textTertiary }]}>
              {maxSpeed.toFixed(1)}x
            </Text>
          </View>
          {isElevenLabs && (
            <Text style={[styles.helperText, { color: colors.textTertiary }]}>
              {t('tts.settings.elevenlabs_speed_hint')}
            </Text>
          )}
        </Section>
      )}

      {showStreamToggle && (
        <Section>
          <View style={styles.switchRow}>
            <Text style={[styles.label, styles.labelInline, { color: colors.textPrimary }]}>
              {t('tts.settings.stream_label', '启用流式合成')}
            </Text>
            <Switch
              value={config.stream !== false}
              onValueChange={(v) => onUpdate({ stream: v })}
            />
          </View>
          <Text style={[styles.helperText, { color: colors.textTertiary }]}>
            {config.id === 'minimax-tts'
              ? t(
                  'tts.settings.stream_hint_minimax',
                  '推荐长文本（>3000 字）开启；朗读时将整段文本一次提交给流式接口'
                )
              : t(
                  'tts.settings.stream_hint_mimo',
                  '预置音色支持真流式；音色复刻/设计为官方兼容模式'
                )}
          </Text>
        </Section>
      )}

      <Section>
        <View style={styles.inlineFieldRow}>
          <Text style={[styles.label, styles.labelInline, { color: colors.textPrimary }]}>
            {t('tts.settings.format_label')}
          </Text>
          <Select
            variant="settings"
            compact
            options={formatOptions}
            value={config.responseFormat}
            onValueChange={(v) => onUpdate({ responseFormat: v })}
            presentation="center"
          />
        </View>
      </Section>
    </>
  )
}
