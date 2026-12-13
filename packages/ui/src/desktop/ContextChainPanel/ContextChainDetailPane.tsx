import i18n from 'i18next'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import type { CallChainFlatEntry } from './useContextChainView'
import { AgentMarkdownRenderer } from '../AgentMarkdown'
import { ContextChainRecompressBar } from './ContextChainRecompressBar'
import { CompressionActivityBar } from '../CompressionActivityBar'
import { ContextChainAttachments } from './ContextChainAttachments'
import panelStyles from './ContextChainPanel.module.css'

type ChainView = ReturnType<typeof import('./useContextChainView').useContextChainView>

export function ContextChainDetailPane(props: {
  view: ChainView
  compressionSelected: boolean
  effectiveCompressionSummary: string
  effectiveCompressionReasoning: string
  flatEntries: CallChainFlatEntry[]
  sessionId?: string
  recompressBusy: boolean
  recompressError?: string | null
  recompressStreamText: string
  recompressStreamReasoning: string
  onRecompress?: () => void
  onRecompressDismissError?: () => void
  detailContentRef: React.RefObject<HTMLDivElement | null>
}) {
  const { view } = props
  const [copied, setCopied] = useState(false)
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const copyableText = props.compressionSelected
    ? (props.recompressBusy ? props.recompressStreamText : props.effectiveCompressionSummary).trim()
    : (view.selected?.content ?? '').trim()

  useEffect(() => {
    setCopied(false)
    if (copiedTimerRef.current) {
      clearTimeout(copiedTimerRef.current)
      copiedTimerRef.current = null
    }
  }, [props.compressionSelected, view.selectedMessageKey])

  useEffect(
    () => () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current)
    },
    []
  )

  const handleCopy = useCallback(() => {
    if (!copyableText || !navigator?.clipboard?.writeText) return
    void navigator.clipboard
      .writeText(copyableText)
      .then(() => {
        setCopied(true)
        if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current)
        copiedTimerRef.current = setTimeout(() => setCopied(false), 2000)
      })
      .catch(() => {})
  }, [copyableText])

  const copyButton = copyableText ? (
    <button
      type="button"
      className={`${panelStyles.copyBtn} ${copied ? panelStyles.copyBtnCopied : ''}`}
      onClick={handleCopy}
      title={copied ? view.t('common.copied', '已复制') : view.t('common.copy', '复制')}
      aria-label={copied ? view.t('common.copied', '已复制') : view.t('common.copy', '复制')}
    >
      {copied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
      <span>{copied ? view.t('common.copied', '已复制') : view.t('common.copy', '复制')}</span>
    </button>
  ) : null

  return (
    <div className={panelStyles.detailPane}>
      {props.compressionSelected ? (
        <>
          <div className={panelStyles.detailHeader}>
            <div className={panelStyles.detailHeaderRow}>
              <span className={`${panelStyles.msgRole} ${panelStyles.roleCompaction}`}>
                {view.t('agent.chat.compaction_summary', '对话压缩')}
              </span>
              {props.sessionId && props.onRecompress && (
                <ContextChainRecompressBar
                  busy={props.recompressBusy}
                  error={props.recompressError}
                  onRecompress={props.onRecompress}
                  onDismissError={props.onRecompressDismissError}
                />
              )}
            </div>
            {copyButton ? (
              <div className={panelStyles.detailHeaderActions}>{copyButton}</div>
            ) : null}
          </div>
          <div className={panelStyles.detailContent} ref={props.detailContentRef}>
            {props.recompressBusy ? (
              <CompressionActivityBar
                phase="manual"
                embedded
                summary={props.recompressStreamText}
                reasoning={props.recompressStreamReasoning}
                isActive
              />
            ) : (
              <CompressionActivityBar
                phase="auto"
                embedded
                summary={props.effectiveCompressionSummary}
                reasoning={props.effectiveCompressionReasoning}
                isActive={false}
                thoughtDurationMs={
                  props.flatEntries.find((e) => e.kind === 'compression-summary')?.thoughtDurationMs
                }
                summaryDurationMs={
                  props.flatEntries.find((e) => e.kind === 'compression-summary')?.summaryDurationMs
                }
              />
            )}
          </div>
        </>
      ) : view.selected ? (
        <>
          <div className={panelStyles.detailHeader}>
            <span
              className={`${panelStyles.msgRole} ${view.getLabelBadgeClass(view.selected.label)}`}
            >
              {view.getMessageLabel(view.selected)}
            </span>
            {copyButton ? (
              <div className={panelStyles.detailHeaderActions}>{copyButton}</div>
            ) : null}
          </div>
          <div className={panelStyles.detailContent} ref={props.detailContentRef}>
            {view.selected.attachments && view.selected.attachments.length > 0 && (
              <ContextChainAttachments attachments={view.selected.attachments} />
            )}
            {view.selected.content ? (
              <AgentMarkdownRenderer
                content={view.selected.content}
                plainText={
                  view.selected.label ===
                  i18n.t(
                    'auto.packages.ui.src.desktop.ContextChainPanel.ContextChainPanel.L448',
                    '系统提示词'
                  )
                }
              />
            ) : !view.selected.attachments?.length ? (
              view.t('agent.chat.no_content', '[无内容]')
            ) : null}
          </div>
        </>
      ) : (
        <div className={panelStyles.detailPlaceholder}>
          {view.t('agent.chat.select_chain_item', '在左侧选择一条消息，查看发送给 AI 的完整内容')}
        </div>
      )}
    </div>
  )
}
