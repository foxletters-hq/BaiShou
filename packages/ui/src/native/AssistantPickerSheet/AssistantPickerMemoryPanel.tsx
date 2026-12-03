import React, { useCallback, useEffect, useState } from 'react'
import { View, Text, StyleSheet, ActivityIndicator, TouchableOpacity } from 'react-native'
import { useTranslation } from 'react-i18next'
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
import { useNativeTheme } from '../theme'
import { Input } from '../Input'
import { HelpTooltip } from '../Tooltip/HelpTooltip'
import { SettingsSliderRow } from '../settings/SettingsSliderRow'
import { mobileTypography, sharedTokens } from '../../theme/tokens'
import type {
  AssistantMemoryConfigPatch,
  AssistantPickerSheetAssistant
} from './assistant-picker-sheet.types'

function formatTokens(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  if (value >= 1_000) return `${Math.round(value / 1_000)}K`
  return String(value)
}

export function AssistantPickerMemoryPanel({
  assistant,
  isSaving,
  onSaveMemoryConfig
}: {
  assistant: AssistantPickerSheetAssistant | null
  isSaving?: boolean
  onSaveMemoryConfig?: (assistantId: string, updates: AssistantMemoryConfigPatch) => Promise<void>
}) {
  const { t, i18n } = useTranslation()
  const { colors } = useNativeTheme()

  const [compressTokenThreshold, setCompressTokenThreshold] = useState(
    DEFAULT_ASSISTANT_COMPRESS_TOKEN_THRESHOLD
  )
  const [compressKeepTurns, setCompressKeepTurns] = useState(DEFAULT_ASSISTANT_COMPRESS_KEEP_TURNS)
  const [compressSystemPrompt, setCompressSystemPrompt] = useState('')

  useEffect(() => {
    if (!assistant) return
    const rawThreshold = assistant.compressTokenThreshold
    setCompressTokenThreshold(
      rawThreshold != null && rawThreshold > 0
        ? Math.max(ASSISTANT_COMPRESS_THRESHOLD_MIN, rawThreshold)
        : DEFAULT_ASSISTANT_COMPRESS_TOKEN_THRESHOLD
    )
    setCompressKeepTurns(assistant.compressKeepTurns ?? DEFAULT_ASSISTANT_COMPRESS_KEEP_TURNS)
    setCompressSystemPrompt(
      assistant.compressSystemPrompt?.trim() || getDefaultCompressionSystemPrompt(i18n.language)
    )
  }, [assistant, i18n.language])

  const persist = useCallback(
    async (updates: AssistantMemoryConfigPatch) => {
      if (!assistant?.id || !onSaveMemoryConfig) return
      await onSaveMemoryConfig(assistant.id, updates)
    },
    [assistant?.id, onSaveMemoryConfig]
  )

  if (!assistant) {
    return (
      <View style={styles.emptyWrap}>
        <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
          {t('agent.assistant.pick_for_memory', '请先选择一个伙伴以调整记忆设置')}
        </Text>
      </View>
    )
  }

  return (
    <View style={styles.panel}>
      <View style={styles.sectionHeader}>
        <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
          {t('agent.assistant.memory_label', '记忆')}
        </Text>
        {isSaving ? <ActivityIndicator size="small" color={colors.primary} /> : null}
      </View>

      <View
        style={[
          styles.card,
          { backgroundColor: colors.bgSurfaceNormal, borderColor: colors.borderSubtle }
        ]}
      >
        <View style={styles.row}>
          <Text style={[styles.label, { color: colors.textPrimary }]}>
            {t('agent.assistant.compress_label', '自动压缩')}
          </Text>
          <HelpTooltip
            content={t(
              'agent.assistant.compress_tooltip',
              '当对话上下文超过设定的 Token 阈值时，系统会自动压缩早期对话内容，保留最近的对话轮数。'
            )}
            size={15}
          />
          <View style={styles.rowSpacer} />
          <Text style={[styles.value, { color: colors.primary }]}>
            {formatTokens(Math.round(compressTokenThreshold))}
          </Text>
        </View>
        <SettingsSliderRow
          title=""
          value={compressTokenThreshold}
          min={ASSISTANT_COMPRESS_THRESHOLD_MIN}
          max={Math.max(ASSISTANT_COMPRESS_THRESHOLD_MAX, compressTokenThreshold)}
          step={ASSISTANT_COMPRESS_THRESHOLD_STEP}
          onChange={(next) => {
            const rounded = Math.max(ASSISTANT_COMPRESS_THRESHOLD_MIN, Math.round(next))
            setCompressTokenThreshold(rounded)
            void persist({ compressTokenThreshold: rounded })
          }}
          formatValue={(v) => formatTokens(Math.round(v))}
        />
        <SettingsSliderRow
          title={t('agent.assistant.compress_keep_turns_label', '保留互动轮数')}
          description={t(
            'agent.assistant.compress_keep_turns_desc',
            '触发压缩时，保留最近若干轮完整原文。'
          )}
          value={compressKeepTurns}
          min={ASSISTANT_COMPRESS_KEEP_TURNS_MIN}
          max={Math.max(ASSISTANT_COMPRESS_KEEP_TURNS_MAX, compressKeepTurns)}
          step={ASSISTANT_COMPRESS_KEEP_TURNS_STEP}
          onChange={(next) => {
            const rounded = Math.max(ASSISTANT_COMPRESS_KEEP_TURNS_MIN, Math.round(next))
            setCompressKeepTurns(rounded)
            void persist({ compressKeepTurns: rounded })
          }}
          formatValue={(v) => String(Math.round(v))}
        />
        <View style={[styles.divider, { backgroundColor: colors.borderSubtle }]} />
        <View style={styles.row}>
          <Text style={[styles.label, { color: colors.textPrimary }]}>
            {t('agent.assistant.compress_system_prompt_label', '压缩提示词')}
          </Text>
          <View style={styles.rowSpacer} />
          <TouchableOpacity
            onPress={() => {
              const defaultPrompt = getDefaultCompressionSystemPrompt(i18n.language)
              setCompressSystemPrompt(defaultPrompt)
              void persist({ compressSystemPrompt: defaultPrompt })
            }}
          >
            <Text style={[styles.resetLink, { color: colors.primary }]}>
              {t('agent.assistant.compress_system_prompt_reset', '恢复默认')}
            </Text>
          </TouchableOpacity>
        </View>
        <Text style={[styles.hint, { color: colors.textSecondary }]}>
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
          onBlur={() => {
            const nextPrompt =
              compressSystemPrompt.trim() || getDefaultCompressionSystemPrompt(i18n.language)
            if (nextPrompt !== compressSystemPrompt) {
              setCompressSystemPrompt(nextPrompt)
            }
            void persist({ compressSystemPrompt: nextPrompt })
          }}
          style={styles.promptInput}
          textAlignVertical="top"
        />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  panel: {
    gap: sharedTokens.spacing.mdTight
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.sm,
    marginTop: sharedTokens.spacing.xs
  },
  sectionTitle: {
    fontSize: mobileTypography.body.fontSize,
    fontWeight: '600'
  },
  card: {
    borderWidth: 1,
    borderRadius: sharedTokens.radius.md,
    padding: sharedTokens.spacing.mdSnug,
    gap: sharedTokens.spacing.sm
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus
  },
  rowSpacer: {
    flex: 1
  },
  label: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '600'
  },
  value: {
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '600'
  },
  hint: {
    fontSize: mobileTypography.caption.fontSize
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginVertical: sharedTokens.spacing.xxs
  },
  resetLink: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600'
  },
  promptInput: {
    minHeight: 88,
    maxHeight: 160
  },
  emptyWrap: {
    paddingVertical: sharedTokens.spacing.lg,
    alignItems: 'center'
  },
  emptyText: {
    fontSize: mobileTypography.secondary.fontSize,
    textAlign: 'center'
  }
})
