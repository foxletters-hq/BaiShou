import React from 'react'
import { Minimize2 } from 'lucide-react'
import { HelpTooltip } from '../HelpTooltip'
import {
  ASSISTANT_COMPRESS_KEEP_TURNS_MAX,
  ASSISTANT_COMPRESS_KEEP_TURNS_MIN,
  ASSISTANT_COMPRESS_KEEP_TURNS_STEP,
  ASSISTANT_COMPRESS_THRESHOLD_MAX,
  ASSISTANT_COMPRESS_THRESHOLD_MIN,
  ASSISTANT_COMPRESS_THRESHOLD_STEP,
  getDefaultCompressionSystemPrompt
} from '@baishou/shared'
import styles from './AssistantPickerSheet.module.css'
import { settingsTypography, sharedTokens } from '../../theme/tokens'
import type { AssistantPickerSheetViewModel } from './useAssistantPickerSheet'

export function AssistantPickerMemoryTab({ vm }: { vm: AssistantPickerSheetViewModel }) {
  const {
    t,
    editingCompressThreshold,
    setEditingCompressThreshold,
    editingCompressKeepTurns,
    setEditingCompressKeepTurns,
    editingCompressSystemPrompt,
    setEditingCompressSystemPrompt,
    saveConfig,
    isSaving,
    i18n
  } = vm
  return (
    <>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          marginBottom: sharedTokens.spacing.sm,
          gap: sharedTokens.spacing.sm
        }}
      >
        <Minimize2 size={14} color="var(--color-primary)" />
        <h3 className={styles.sectionTitle}>
          {t('agent.assistant.compress_label', 'Auto Compress')}
        </h3>
        <HelpTooltip
          content={t(
            'agent.assistant.compress_tooltip',
            'When conversation context exceeds the set Token threshold, the system will automatically compress early conversation content, keeping recent conversation rounds.'
          )}
        />
      </div>
      <div className={styles.memoryOptionCard}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            marginBottom: 12
          }}
        >
          <span
            style={{
              fontSize: settingsTypography.label.fontSize,
              color: 'var(--text-secondary)'
            }}
          >
            {t('agent.assistant.compress_token_threshold_label', 'Token 阈值')}
          </span>
          <div style={{ flex: 1 }}></div>
          <span
            style={{
              fontSize: settingsTypography.label.fontSize,
              fontWeight: '600',
              color: 'var(--color-primary)'
            }}
          >
            {editingCompressThreshold >= 10000
              ? (editingCompressThreshold / 10000).toFixed(
                  editingCompressThreshold % 10000 === 0 ? 0 : 1
                ) + 'w'
              : editingCompressThreshold}
          </span>
        </div>
        <input
          type="range"
          className={styles.sliderInput}
          min={ASSISTANT_COMPRESS_THRESHOLD_MIN}
          max={Math.max(ASSISTANT_COMPRESS_THRESHOLD_MAX, editingCompressThreshold)}
          step={ASSISTANT_COMPRESS_THRESHOLD_STEP}
          value={editingCompressThreshold}
          onChange={(e) =>
            setEditingCompressThreshold(
              Math.max(ASSISTANT_COMPRESS_THRESHOLD_MIN, Number(e.target.value))
            )
          }
          onPointerUp={(e) =>
            void saveConfig({
              compressTokenThreshold: Math.max(
                ASSISTANT_COMPRESS_THRESHOLD_MIN,
                Number((e.currentTarget as HTMLInputElement).value)
              )
            })
          }
          onKeyUp={(e) =>
            void saveConfig({
              compressTokenThreshold: Math.max(
                ASSISTANT_COMPRESS_THRESHOLD_MIN,
                Number((e.currentTarget as HTMLInputElement).value)
              )
            })
          }
        />
        <div
          style={{
            width: '100%',
            height: 1,
            background: 'var(--border-muted)',
            margin: '16px 0'
          }}
        ></div>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            marginBottom: sharedTokens.spacing.mdTight
          }}
        >
          <span
            style={{
              fontSize: settingsTypography.label.fontSize,
              color: 'var(--text-secondary)'
            }}
          >
            {t('agent.assistant.compress_keep_turns_label', 'Keep Recent Turns')}
          </span>
          <div style={{ flex: 1 }}></div>
          <span
            style={{
              fontSize: settingsTypography.label.fontSize,
              fontWeight: '600',
              color: 'var(--color-primary)'
            }}
          >
            {t('agent.assistant.compress_keep_turns_unit', '$count turns').replace(
              '$count',
              String(editingCompressKeepTurns)
            )}
          </span>
        </div>
        <input
          type="range"
          className={styles.sliderInput}
          min={ASSISTANT_COMPRESS_KEEP_TURNS_MIN}
          max={Math.max(ASSISTANT_COMPRESS_KEEP_TURNS_MAX, editingCompressKeepTurns)}
          step={ASSISTANT_COMPRESS_KEEP_TURNS_STEP}
          value={editingCompressKeepTurns}
          onChange={(e) => setEditingCompressKeepTurns(Number(e.target.value))}
          onPointerUp={(e) =>
            void saveConfig({
              compressKeepTurns: Number((e.currentTarget as HTMLInputElement).value)
            })
          }
          onKeyUp={(e) =>
            void saveConfig({
              compressKeepTurns: Number((e.currentTarget as HTMLInputElement).value)
            })
          }
        />
        <div
          style={{
            width: '100%',
            height: 1,
            background: 'var(--border-muted)',
            margin: '16px 0'
          }}
        />
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: sharedTokens.spacing.sm,
            marginBottom: sharedTokens.spacing.sm
          }}
        >
          <span
            style={{
              fontSize: settingsTypography.label.fontSize,
              fontWeight: 600,
              color: 'var(--text-primary)'
            }}
          >
            {t('agent.assistant.compress_system_prompt_label', '压缩提示词')}
          </span>
          <HelpTooltip content={t('agent.assistant.compress_system_prompt_desc')} />
          <div style={{ flex: 1 }} />
          <button
            type="button"
            style={{
              fontSize: settingsTypography.meta.fontSize,
              color: 'var(--color-primary)',
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              textDecoration: 'underline'
            }}
            onClick={() => {
              const def = getDefaultCompressionSystemPrompt(i18n.language)
              setEditingCompressSystemPrompt(def)
            }}
          >
            {t('agent.assistant.compress_system_prompt_reset', '恢复默认')}
          </button>
        </div>
        <textarea
          className={styles.promptTextarea}
          rows={6}
          value={editingCompressSystemPrompt}
          onChange={(e) => setEditingCompressSystemPrompt(e.target.value)}
          spellCheck={false}
        />
        <div
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            marginTop: sharedTokens.spacing.mdTight,
            paddingBottom: sharedTokens.spacing.xs
          }}
        >
          <button
            type="button"
            disabled={isSaving}
            style={{
              fontSize: settingsTypography.label.fontSize,
              padding: '6px 16px',
              borderRadius: sharedTokens.radius.sm,
              border: 'none',
              cursor: isSaving ? 'not-allowed' : 'pointer',
              background: 'var(--color-primary)',
              color: 'var(--text-on-primary)',
              opacity: isSaving ? 0.6 : 1
            }}
            onClick={() => {
              void saveConfig({
                compressSystemPrompt: editingCompressSystemPrompt.trim() || null
              })
            }}
          >
            {t('common.save', '保存')}
          </button>
        </div>
      </div>
    </>
  )
}
