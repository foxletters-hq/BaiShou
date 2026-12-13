import type { TFunction } from 'i18next'
import { View, Text, TouchableOpacity } from 'react-native'
import {
  Input,
  SettingsSliderRow,
  SettingsGroupCard,
  useSettingsCardStyles
} from '@baishou/ui/native'
import {
  ASSISTANT_COMPRESS_KEEP_TURNS_MAX,
  ASSISTANT_COMPRESS_KEEP_TURNS_MIN,
  ASSISTANT_COMPRESS_KEEP_TURNS_STEP,
  ASSISTANT_COMPRESS_THRESHOLD_MAX,
  ASSISTANT_COMPRESS_THRESHOLD_MIN,
  ASSISTANT_COMPRESS_THRESHOLD_STEP,
  DEFAULT_ASSISTANT_COMPRESS_KEEP_TURNS,
  DEFAULT_ASSISTANT_COMPRESS_TOKEN_THRESHOLD,
  getDefaultCompressionSystemPrompt
} from '@baishou/shared'
import { assistantEditScreenStyles as styles } from '../assistant-edit-screen.styles'
import { formatKeepTurns, formatTokens } from '../assistant-edit-format.util'

export type AssistantEditMemorySectionProps = {
  colors: Record<string, string>
  t: TFunction
  i18nLanguage: string
  compressTokenThreshold: number
  setCompressTokenThreshold: (v: number) => void
  compressKeepTurns: number
  setCompressKeepTurns: (v: number) => void
  compressSystemPrompt: string
  setCompressSystemPrompt: (v: string) => void
  persistMemoryConfig: (updates: Record<string, unknown>) => void | Promise<void>
}

export function AssistantEditMemorySection(props: AssistantEditMemorySectionProps) {
  const {
    colors,
    t,
    i18nLanguage,
    compressTokenThreshold,
    setCompressTokenThreshold,
    compressKeepTurns,
    setCompressKeepTurns,
    compressSystemPrompt,
    setCompressSystemPrompt,
    persistMemoryConfig
  } = props
  const cardStyles = useSettingsCardStyles()
  const effectiveThreshold =
    compressTokenThreshold >= ASSISTANT_COMPRESS_THRESHOLD_MIN
      ? compressTokenThreshold
      : DEFAULT_ASSISTANT_COMPRESS_TOKEN_THRESHOLD
  const effectiveKeepTurns =
    compressKeepTurns > 0 ? compressKeepTurns : DEFAULT_ASSISTANT_COMPRESS_KEEP_TURNS

  return (
    <SettingsGroupCard>
      <Text style={[cardStyles.cardTitle, { color: colors.textPrimary }]}>
        {t('agent.assistant.memory_label', '记忆')}
      </Text>

      <View style={styles.row}>
        <Text style={[cardStyles.label, { color: colors.textPrimary }]}>
          {t('agent.assistant.compress_label', '自动压缩')}
        </Text>
        <View style={styles.rowSpacer} />
        <Text style={[styles.valueText, { color: colors.textPrimary }]}>
          {formatTokens(Math.round(effectiveThreshold))}
        </Text>
      </View>

      <Text style={[cardStyles.hint, { color: colors.textSecondary }]}>
        {t('agent.assistant.compress_enabled_desc', '对话超过阈值时自动将旧消息压缩为摘要')}
      </Text>

      <SettingsSliderRow
        title=""
        value={effectiveThreshold}
        min={ASSISTANT_COMPRESS_THRESHOLD_MIN}
        max={Math.max(ASSISTANT_COMPRESS_THRESHOLD_MAX, compressTokenThreshold)}
        step={ASSISTANT_COMPRESS_THRESHOLD_STEP}
        onChange={(next) => {
          const rounded = Math.max(ASSISTANT_COMPRESS_THRESHOLD_MIN, Math.round(next))
          setCompressTokenThreshold(rounded)
          void persistMemoryConfig({ compressTokenThreshold: rounded })
        }}
        formatValue={(v) => formatTokens(Math.round(v))}
      />
      <SettingsSliderRow
        title={t('agent.assistant.compress_keep_turns_label', '保留互动轮数')}
        description={t(
          'agent.assistant.compress_keep_turns_desc',
          '触发压缩时，保留最近若干轮完整原文。一轮以你的消息开始，包含 AI 回复及该轮内的工具调用；更早的轮次会被压缩为摘要。'
        )}
        value={effectiveKeepTurns}
        min={ASSISTANT_COMPRESS_KEEP_TURNS_MIN}
        max={Math.max(ASSISTANT_COMPRESS_KEEP_TURNS_MAX, compressKeepTurns)}
        step={ASSISTANT_COMPRESS_KEEP_TURNS_STEP}
        onChange={(next) => {
          const rounded = Math.max(ASSISTANT_COMPRESS_KEEP_TURNS_MIN, Math.round(next))
          setCompressKeepTurns(rounded)
          void persistMemoryConfig({ compressKeepTurns: rounded })
        }}
        formatValue={(v) => formatKeepTurns(t, v)}
      />

      <View style={[styles.sectionDivider, { backgroundColor: colors.borderSubtle }]} />

      <View style={styles.row}>
        <Text style={[cardStyles.label, { color: colors.textPrimary }]}>
          {t('agent.assistant.compress_system_prompt_label', '压缩提示词')}
        </Text>
        <View style={styles.rowSpacer} />
        <TouchableOpacity
          onPress={() => {
            const defaultPrompt = getDefaultCompressionSystemPrompt(i18nLanguage)
            setCompressSystemPrompt(defaultPrompt)
            void persistMemoryConfig({ compressSystemPrompt: defaultPrompt })
          }}
        >
          <Text style={[styles.resetLink, { color: colors.primary }]}>
            {t('agent.assistant.compress_system_prompt_reset', '恢复默认')}
          </Text>
        </TouchableOpacity>
      </View>
      <Text style={[cardStyles.hint, { color: colors.textSecondary }]}>
        {t(
          'agent.assistant.compress_system_prompt_desc',
          '生成对话压缩摘要时发给模型的系统指令。可自定义压缩时的思考方式与摘要规则。'
        )}
      </Text>
      <Input
        textarea
        multiline
        value={compressSystemPrompt}
        onChangeText={setCompressSystemPrompt}
        style={styles.compressPromptInput}
        textAlignVertical="top"
      />
    </SettingsGroupCard>
  )
}
