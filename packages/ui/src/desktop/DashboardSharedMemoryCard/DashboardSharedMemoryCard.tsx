import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight, Copy, Loader2, TextQuote, X } from 'lucide-react'
import type { SharedMemoryCopyPreview } from '@baishou/shared'
import {
  clampSharedMemoryLookbackMonths,
  SHARED_MEMORY_LOOKBACK_MIN,
  SHARED_MEMORY_LOOKBACK_SLIDER_BASE
} from '@baishou/shared'
import { Input } from '../Input/Input'
import { Modal } from '../Modal/Modal'
import { Tooltip } from '../Tooltip/Tooltip'
import { HelpTooltip } from '../HelpTooltip'
import { useDialog } from '../Dialog'
import { buildSharedMemoryPreviewChips } from '../../shared/shared-memory-preview.util'
import { formatCompactTokenCount } from '../../shared/token-usage-display'
import './DashboardSharedMemoryCard.css'

interface DashboardSharedMemoryCardProps {
  lookbackMonths: number
  onMonthsChanged: (val: number) => void
  onCopyContext: () => void | Promise<void>
  copyPreview?: SharedMemoryCopyPreview | null
  copyPreviewLoading?: boolean
  copyPrefix?: string
  onCopyPrefixChange?: (prefix: string) => void
}

function SharedMemoryCopyPreviewBar({
  preview,
  loading,
  onOpenDetails
}: {
  preview?: SharedMemoryCopyPreview | null
  loading?: boolean
  onOpenDetails: () => void
}) {
  const { t } = useTranslation()

  if (loading && !preview) {
    return (
      <div className="sm-previewBar sm-previewBarStatic">
        <Loader2 size={14} className="sm-previewSpinner" aria-hidden="true" />
        <span>{t('summary.copy_preview_loading', '正在统计可复制内容…')}</span>
      </div>
    )
  }

  if (!preview) return null

  if (preview.total === 0) {
    return (
      <div className="sm-previewBar sm-previewBarStatic">
        <span>{t('summary.copy_preview_empty', '当前回溯范围内暂无可复制内容')}</span>
      </div>
    )
  }

  return (
    <button type="button" className="sm-previewBar" onClick={onOpenDetails} aria-haspopup="dialog">
      <div className="sm-previewBarLeft">
        <div className="sm-previewBarLine1">
          <span className="sm-previewBarTitle">
            {t('summary.copy_preview_title', '复制将包含')}
          </span>
          <span className="sm-previewBarSep" aria-hidden="true">
            ·
          </span>
          <span className="sm-previewBarCount">
            {t('summary.copy_preview_total', '共 {{count}} 项', { count: preview.total })}
          </span>
          {loading ? (
            <Loader2 size={12} className="sm-previewSpinnerInline" aria-hidden="true" />
          ) : null}
        </div>
        <div className="sm-previewBarLine2">
          {t('summary.copy_preview_estimated_size', '约 {{chars}} 字 · 约 {{tokens}} tokens', {
            chars: preview.estimatedChars.toLocaleString(),
            tokens: formatCompactTokenCount(preview.estimatedTokens)
          })}
        </div>
      </div>
      <span className="sm-previewBarAction">
        <span>{t('summary.copy_preview_view_details', '查看明细')}</span>
        <ChevronRight size={14} aria-hidden="true" />
      </span>
    </button>
  )
}

function SharedMemoryCopyDetailsModal({
  isOpen,
  onClose,
  lookbackMonths,
  preview
}: {
  isOpen: boolean
  onClose: () => void
  lookbackMonths: number
  preview: SharedMemoryCopyPreview | null
}) {
  const { t } = useTranslation()

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return undefined
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onClose])

  if (!isOpen || !preview || preview.total === 0) return null

  const items = buildSharedMemoryPreviewChips(preview, (key, fallback) => t(key, fallback))
  const unit = t('summary.copy_preview_unit', '篇')
  const lookbackLabel = t('summary.lookback_period', '过去 $months 个月').replace(
    '$months',
    String(lookbackMonths)
  )

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      closeOnOverlayClick
      animation="fade"
      className="sm-detailsModal"
      aria-label={t('summary.copy_preview_title', '复制将包含')}
      title={
        <div className="sm-modalHeader">
          <div className="sm-modalTitleGroup">
            <span className="sm-modalTitle">{t('summary.copy_preview_title', '复制将包含')}</span>
            <span className="sm-modalSubtitle">{lookbackLabel}</span>
          </div>
          <button
            type="button"
            className="sm-modalClose"
            onClick={onClose}
            aria-label={t('common.close', '关闭')}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      }
    >
      <div className="sm-modalBody">
        <div className="sm-modalList">
          {items.map((item) => (
            <div key={item.key} className="sm-modalRow">
              <span className="sm-modalRowLabel">{item.label}</span>
              <span className="sm-modalRowBadge">
                {item.count}
                {unit}
              </span>
            </div>
          ))}
        </div>
        <div className="sm-modalFooter">
          <span className="sm-modalFooterTotal">
            {t('summary.copy_preview_total', '共 {{count}} 项', { count: preview.total })}
          </span>
          <span className="sm-modalFooterMeta">
            {t('summary.copy_preview_estimated_size', '约 {{chars}} 字 · 约 {{tokens}} tokens', {
              chars: preview.estimatedChars.toLocaleString(),
              tokens: formatCompactTokenCount(preview.estimatedTokens)
            })}
          </span>
        </div>
      </div>
    </Modal>
  )
}

export const DashboardSharedMemoryCard: React.FC<DashboardSharedMemoryCardProps> = ({
  lookbackMonths,
  onMonthsChanged,
  onCopyContext,
  copyPreview,
  copyPreviewLoading,
  copyPrefix = '',
  onCopyPrefixChange
}) => {
  const { t } = useTranslation()
  const dialog = useDialog()
  const [copying, setCopying] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [lookbackDraft, setLookbackDraft] = useState(lookbackMonths)
  const lookbackDraftRef = useRef(lookbackMonths)
  const draggingRef = useRef(false)
  lookbackDraftRef.current = lookbackDraft

  useEffect(() => {
    if (draggingRef.current) return
    setLookbackDraft(lookbackMonths)
  }, [lookbackMonths])

  useEffect(() => {
    if (!copyPreview || copyPreview.total === 0) {
      setDetailsOpen(false)
    }
  }, [copyPreview])

  const commitLookback = useCallback(
    (raw?: number) => {
      draggingRef.current = false
      const next = clampSharedMemoryLookbackMonths(
        raw === undefined ? lookbackDraftRef.current : raw
      )
      setLookbackDraft(next)
      if (next !== lookbackMonths) {
        onMonthsChanged(next)
      }
    },
    [lookbackMonths, onMonthsChanged]
  )

  const handleCopyPress = useCallback(async () => {
    if (copying) return
    setCopying(true)
    try {
      await onCopyContext()
    } finally {
      setCopying(false)
    }
  }, [copying, onCopyContext])

  const handlePrefixSettings = useCallback(async () => {
    if (!onCopyPrefixChange) return
    const next = await dialog.prompt(
      t('summary.copy_prefix_hint', '会自动附加在拷贝内容的最前方（例如：这是我们的回忆...）'),
      copyPrefix.trim() || t('summary.copy_prefix_default', '这是我们的回忆'),
      t('summary.copy_prefix_label', '拷贝前缀'),
      true
    )
    if (next != null) {
      onCopyPrefixChange(next)
    }
  }, [copyPrefix, dialog, onCopyPrefixChange, t])

  const sliderMax = Math.max(SHARED_MEMORY_LOOKBACK_SLIDER_BASE, lookbackDraft)
  const sliderPct =
    ((lookbackDraft - SHARED_MEMORY_LOOKBACK_MIN) * 100) /
    Math.max(1, sliderMax - SHARED_MEMORY_LOOKBACK_MIN)

  return (
    <div className="dashboard-shared-memory-card">
      <div className="sm-header">
        <div className="sm-header-main">
          <svg
            viewBox="0 0 24 24"
            width="20"
            height="20"
            fill="var(--color-primary)"
            className="sm-header-icon"
          >
            <path d="M10.74 13.91l-1.92-2.1c.96-1.55 1.57-3.05 1.83-4.5h-1.9c-.43 0-.82-.28-.95-.69a1.002 1.002 0 0 1 .95-1.31h4.08c.55 0 1 .45 1 1 0 3.01-1.28 5.76-3.09 7.6zM18.74 13.91l-1.92-2.1c.96-1.55 1.57-3.05 1.83-4.5h-1.9c-.43 0-.82-.28-.95-.69a1.002 1.002 0 0 1 .95-1.31h4.08c.55 0 1 .45 1 1 0 3.01-1.28 5.76-3.09 7.6z" />
          </svg>
          <span className="sm-header-title">{t('summary.shared_memory', '共同回忆')}</span>
          <HelpTooltip
            size={15}
            content={t(
              'summary.shared_memory_tooltip',
              '根据所选的回溯周期，自动汇总该时间范围内的日记与阶段总结，提炼为高浓度的生活记忆。\n\n在与伙伴对话或生成新总结时注入，让 AI 能自然延续对你近期生活轨迹与关键事件的了解。'
            )}
          />
        </div>
        {onCopyPrefixChange ? (
          <Tooltip content={t('summary.copy_prefix_label', '拷贝前缀')}>
            <button
              type="button"
              className="sm-prefix-btn"
              onClick={() => void handlePrefixSettings()}
              aria-label={t('summary.copy_prefix_label', '拷贝前缀')}
            >
              <TextQuote size={16} />
            </button>
          </Tooltip>
        ) : null}
      </div>

      <div className="sm-controls">
        <div className="sm-label-row">
          <span className="sm-label">{t('summary.lookback_label', 'Lookback (months)')}</span>
          <Input
            type="number"
            fieldSize="small"
            className="sm-number-input-host"
            min={SHARED_MEMORY_LOOKBACK_MIN}
            value={lookbackDraft}
            onChange={(e) =>
              setLookbackDraft(clampSharedMemoryLookbackMonths(parseInt(e.target.value, 10) || 1))
            }
            onBlur={() => commitLookback()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
            }}
          />
        </div>
        <div className="sm-slider-container">
          <input
            type="range"
            min={SHARED_MEMORY_LOOKBACK_MIN}
            max={sliderMax}
            step={1}
            value={Math.min(lookbackDraft, sliderMax)}
            onChange={(e) => {
              draggingRef.current = true
              setLookbackDraft(clampSharedMemoryLookbackMonths(Number(e.target.value)))
            }}
            onPointerUp={() => commitLookback()}
            onMouseUp={() => commitLookback()}
            onTouchEnd={() => commitLookback()}
            onKeyUp={(e) => {
              if (
                e.key === 'ArrowLeft' ||
                e.key === 'ArrowRight' ||
                e.key === 'Home' ||
                e.key === 'End' ||
                e.key === 'PageUp' ||
                e.key === 'PageDown'
              ) {
                commitLookback()
              }
            }}
            className="sm-slider"
            style={{ backgroundSize: `${sliderPct}% 100%` }}
          />
        </div>
      </div>

      <SharedMemoryCopyPreviewBar
        preview={copyPreview}
        loading={copyPreviewLoading}
        onOpenDetails={() => setDetailsOpen(true)}
      />

      <button
        type="button"
        className="sm-btn"
        onClick={() => void handleCopyPress()}
        disabled={copying}
      >
        {copying ? (
          <Loader2 size={16} className="sm-previewSpinner" aria-hidden="true" />
        ) : (
          <Copy size={16} aria-hidden="true" />
        )}
        {t('summary.copy_memories', '复制共同回忆')}
      </button>

      <SharedMemoryCopyDetailsModal
        isOpen={detailsOpen}
        onClose={() => setDetailsOpen(false)}
        lookbackMonths={lookbackMonths}
        preview={copyPreview ?? null}
      />
    </div>
  )
}
