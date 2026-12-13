import React from 'react'
import { useTranslation } from 'react-i18next'
import {
  ASSISTANT_COMPRESS_KEEP_TURNS_MAX,
  ASSISTANT_COMPRESS_KEEP_TURNS_MIN,
  ASSISTANT_COMPRESS_KEEP_TURNS_STEP,
  ASSISTANT_COMPRESS_THRESHOLD_MAX,
  ASSISTANT_COMPRESS_THRESHOLD_MIN,
  ASSISTANT_COMPRESS_THRESHOLD_STEP
} from '@baishou/shared'
import { HelpTooltip } from '../HelpTooltip'
import { formatTokens, readRangeInputValue } from './assistant-edit.utils'
import styles from './AssistantEditPage.module.css'

interface AssistantEditCompressionSectionProps {
  compressThreshold: number
  compressKeepTurns: number
  onCompressThresholdChange: (value: number) => void
  onCompressThresholdCommit?: (value: number) => void
  onCompressKeepTurnsChange: (value: number) => void
  onCompressKeepTurnsCommit?: (value: number) => void
}

function commitRangeValue(target: EventTarget, commit?: (value: number) => void): void {
  if (!commit) return
  commit(readRangeInputValue(target))
}

export const AssistantEditCompressionSection: React.FC<AssistantEditCompressionSectionProps> = ({
  compressThreshold,
  compressKeepTurns,
  onCompressThresholdChange,
  onCompressThresholdCommit,
  onCompressKeepTurnsChange,
  onCompressKeepTurnsCommit
}) => {
  const { t } = useTranslation()
  const thresholdMin = ASSISTANT_COMPRESS_THRESHOLD_MIN
  const thresholdMax = Math.max(ASSISTANT_COMPRESS_THRESHOLD_MAX, compressThreshold)
  const thresholdSpan = Math.max(1, thresholdMax - thresholdMin)
  const keepTurnsMin = ASSISTANT_COMPRESS_KEEP_TURNS_MIN
  const keepTurnsMax = Math.max(ASSISTANT_COMPRESS_KEEP_TURNS_MAX, compressKeepTurns)
  const keepTurnsSpan = Math.max(1, keepTurnsMax - keepTurnsMin)

  return (
    <>
      <div className={styles.row}>
        <div className={styles.fieldLabelGroup}>
          <label className={styles.fieldLabel} style={{ marginBottom: 0 }}>
            {t('agent.assistant.compress_label', '自动压缩')}
          </label>
          <HelpTooltip
            content={t(
              'agent.assistant.compress_tooltip',
              '当对话上下文超过设定的 Token 阈值时，系统会自动压缩早期对话内容，保留最近的对话轮数。'
            )}
          />
        </div>
        <div style={{ flex: 1 }} />
        <span className={styles.valueText}>{formatTokens(Math.round(compressThreshold))}</span>
      </div>
      <div className={styles.descText}>
        {t('agent.assistant.compress_enabled_desc', '对话超过阈值时自动将旧消息压缩为摘要')}
      </div>

      <div className={styles.sliderContainer}>
        <input
          type="range"
          className={styles.rangeInput}
          min={thresholdMin}
          max={thresholdMax}
          step={ASSISTANT_COMPRESS_THRESHOLD_STEP}
          value={compressThreshold}
          onChange={(e) => onCompressThresholdChange(Number(e.target.value))}
          onPointerUp={(e) => commitRangeValue(e.currentTarget, onCompressThresholdCommit)}
          onKeyUp={(e) => commitRangeValue(e.currentTarget, onCompressThresholdCommit)}
          style={{
            backgroundSize: `${((compressThreshold - thresholdMin) * 100) / thresholdSpan}% 100%`
          }}
        />
      </div>
      <div className={styles.spacer16} />
      <div className={styles.row}>
        <div className={styles.fieldLabelGroup}>
          <label className={styles.fieldLabel} style={{ marginBottom: 0 }}>
            {t('agent.assistant.compress_keep_turns_label', '保留互动轮数')}
          </label>
          <HelpTooltip
            content={t(
              'agent.assistant.compress_keep_turns_tooltip',
              '触发压缩时，按设定轮数保留最近对话的完整原文（含每轮内的工具调用），以保证上下文连贯。'
            )}
          />
        </div>
        <div style={{ flex: 1 }} />
        <span className={styles.valueText}>
          {Math.round(compressKeepTurns)} {t('common.turns', '轮')}
        </span>
      </div>
      <div className={styles.sliderContainer}>
        <input
          type="range"
          className={styles.rangeInput}
          min={keepTurnsMin}
          max={keepTurnsMax}
          step={ASSISTANT_COMPRESS_KEEP_TURNS_STEP}
          value={compressKeepTurns}
          onChange={(e) => onCompressKeepTurnsChange(Number(e.target.value))}
          onPointerUp={(e) => commitRangeValue(e.currentTarget, onCompressKeepTurnsCommit)}
          onKeyUp={(e) => commitRangeValue(e.currentTarget, onCompressKeepTurnsCommit)}
          style={{
            backgroundSize: `${((compressKeepTurns - keepTurnsMin) * 100) / keepTurnsSpan}% 100%`
          }}
        />
      </div>
    </>
  )
}
