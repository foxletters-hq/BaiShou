import React, { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  asGraphTranslateFn,
  parseGraphNodeEmbeddingId,
  ragVectorKindLabelKey,
  translateGraphNodeType,
  type RagVectorKind
} from '@baishou/shared'
import { Check, Copy, X } from 'lucide-react'
import {
  deriveRagEntryPreviewMeta,
  parseGraphPreviewAliases,
  type RagEntryPreviewSource
} from '../../shared/rag-entry-preview.util'
import { Button } from '../Button/Button'
import { Modal } from '../Modal/Modal'
import { RagMemoryHighlightedText } from './RagMemoryHighlightedText'
import styles from './RagMemoryEntryPreviewModal.module.css'

const KIND_BADGE_CLASS: Record<RagVectorKind, string> = {
  diary: styles.kindBadgeDiary,
  partner: styles.kindBadgePartner,
  manual: styles.kindBadgeManual,
  graph_node: styles.kindBadgeGraph
}

interface LiveGraphNodeDetail {
  nodeType?: string
  mentionCount?: number
  aliases: string[]
}

export function RagMemoryEntryPreviewModal({
  open,
  entry,
  text,
  keyword,
  onClose
}: {
  open: boolean
  entry?: RagEntryPreviewSource | null
  text?: string
  keyword?: string
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  const [liveNode, setLiveNode] = useState<LiveGraphNodeDetail | null>(null)

  const meta = useMemo(() => deriveRagEntryPreviewMeta(entry, text ?? ''), [entry, text])

  useEffect(() => {
    if (!open) {
      setCopied(false)
      setLiveNode(null)
      return undefined
    }
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open, onClose])

  useEffect(() => {
    if (!open || !meta.isGraphNode) {
      setLiveNode(null)
      return undefined
    }
    const rawId =
      entry?.sourceId ||
      (entry?.embeddingId
        ? (parseGraphNodeEmbeddingId(entry.embeddingId) ??
          entry.embeddingId.replace(/^graph-node:/, ''))
        : undefined)
    const getNode = (window as { api?: { graph?: { getNode?: (id: string) => Promise<unknown> } } })
      ?.api?.graph?.getNode
    if (!rawId || typeof getNode !== 'function') {
      setLiveNode(null)
      return undefined
    }
    let cancelled = false
    void getNode(rawId)
      .then((res) => {
        if (cancelled || !res || typeof res !== 'object') return
        const record = res as {
          nodeType?: string
          mentionCount?: number
          aliases?: unknown
        }
        setLiveNode({
          nodeType: typeof record.nodeType === 'string' ? record.nodeType : undefined,
          mentionCount:
            typeof record.mentionCount === 'number' && record.mentionCount > 0
              ? record.mentionCount
              : undefined,
          aliases: parseGraphPreviewAliases(record.aliases)
        })
      })
      .catch(() => {
        if (!cancelled) setLiveNode(null)
      })
    return () => {
      cancelled = true
    }
  }, [open, meta.isGraphNode, entry?.sourceId, entry?.embeddingId])

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(meta.fullText)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      setCopied(false)
    }
  }

  const kindLabel = useMemo(() => {
    if (!meta.kind) return null
    const fallbacks: Record<RagVectorKind, string> = {
      diary: t('settings.rag_kind_diary', '日记'),
      partner: t('settings.rag_kind_partner', '伙伴'),
      manual: t('settings.rag_kind_manual', '手动'),
      graph_node: t('settings.rag_kind_graph_node', '节点')
    }
    return t(ragVectorKindLabelKey(meta.kind), fallbacks[meta.kind])
  }, [meta.kind, t])

  const nodeCategoryLabel = liveNode?.nodeType
    ? translateGraphNodeType(asGraphTranslateFn(t), liveNode.nodeType)
    : null

  const headerNode = (
    <div className={styles.headerRow}>
      <div className={styles.headerLead}>
        {meta.kind && kindLabel ? (
          <span className={`${styles.kindBadge} ${KIND_BADGE_CLASS[meta.kind]}`}>{kindLabel}</span>
        ) : null}
        <div className={styles.headerTitleGroup}>
          {meta.headline ? (
            <>
              <span className={styles.headerPrimary}>{meta.headline}</span>
              <span className={styles.headerSep}>·</span>
              <span className={styles.headerSecondary}>
                {t('settings.rag_view_entry_title', '记忆片段')}
              </span>
            </>
          ) : (
            <span className={styles.headerPrimary}>
              {t('settings.rag_view_entry_title', '记忆片段')}
            </span>
          )}
        </div>
      </div>
      <button
        type="button"
        className={styles.closeIconBtn}
        aria-label={t('common.close', '关闭')}
        onClick={onClose}
      >
        <X size={16} />
      </button>
    </div>
  )

  return (
    <Modal
      isOpen={open}
      onClose={onClose}
      closeOnOverlayClick
      animation="fade"
      zIndex={3200}
      className={styles.entryPreviewModal}
      title={headerNode}
    >
      <div className={styles.metaSection}>
        <div className={styles.metaChipRow}>
          {meta.diaryDate ? (
            <span className={styles.metaChip}>
              <span className={styles.metaChipLabel}>
                {t('memory.entry_source_date', '来源日期')}
              </span>
              <span className={styles.metaChipValue}>{meta.diaryDate}</span>
            </span>
          ) : null}
          {meta.recordedAtText ? (
            <span className={styles.metaChip}>
              <span className={styles.metaChipLabel}>
                {t('memory.entry_embedded_at', '记录时间')}
              </span>
              <span className={styles.metaChipValue}>{meta.recordedAtText}</span>
            </span>
          ) : null}
          {meta.updatedAtText ? (
            <span className={styles.metaChip}>
              <span className={styles.metaChipLabel}>
                {t('memory.entry_updated_at', '更新时间')}
              </span>
              <span className={styles.metaChipValue}>{meta.updatedAtText}</span>
            </span>
          ) : null}
          {nodeCategoryLabel ? (
            <span className={styles.metaChip}>
              <span className={styles.metaChipLabel}>
                {t('memory.entry_node_category', '节点分类')}
              </span>
              <span className={styles.metaChipValue}>{nodeCategoryLabel}</span>
            </span>
          ) : null}
          {liveNode?.mentionCount ? (
            <span className={styles.metaChip}>
              <span className={styles.metaChipLabel}>
                {t('memory.entry_node_weight', '提及权重')}
              </span>
              <span className={styles.metaChipValue}>
                {t('memory.entry_node_mentions_value', '{{count}} 次', {
                  count: liveNode.mentionCount
                })}
              </span>
            </span>
          ) : null}
          {meta.modelId ? (
            <span className={styles.metaChip} title={meta.modelId}>
              <span className={styles.metaChipLabel}>
                {t('memory.entry_embed_model', '嵌入模型')}
              </span>
              <span className={styles.metaChipValue}>{meta.modelId}</span>
            </span>
          ) : null}
          {meta.sourceRefText ? (
            <span className={styles.metaChip} title={entry?.sourceId || entry?.embeddingId}>
              <span className={styles.metaChipLabel}>
                {t('memory.entry_source_ref', '关联标识')}
              </span>
              <span className={styles.metaChipValue}>{meta.sourceRefText}</span>
            </span>
          ) : null}
          <span className={styles.metaChip}>
            <span className={styles.metaChipValue}>
              {t('memory.entry_char_count', '{{count}} 字符', { count: meta.charCount })}
            </span>
          </span>
          {meta.similarityPct != null ? (
            <span className={`${styles.metaChip} ${styles.similarityChip}`}>
              {t('recall.similarity', '相似度')} {meta.similarityPct}%
            </span>
          ) : null}
        </div>
        {meta.tags.length > 0 || (liveNode && liveNode.aliases.length > 0) ? (
          <div className={styles.tagsRow}>
            {liveNode?.aliases.map((alias) => (
              <span key={`alias-${alias}`} className={styles.tagPill}>
                {t('memory.entry_node_aliases', '别名')} · {alias}
              </span>
            ))}
            {meta.tags.map((tag) => (
              <span key={`tag-${tag}`} className={styles.tagPill}>
                #{tag}
              </span>
            ))}
          </div>
        ) : null}
      </div>

      {meta.nodeCard ? (
        <div className={styles.nodeSummaryBox}>
          <div className={styles.nodeFieldRow}>
            <span className={styles.nodeFieldLabel}>{t('settings.rag_node_name', '节点名称')}</span>
            <span className={styles.nodeFieldValue}>
              <RagMemoryHighlightedText text={meta.nodeCard.name} keyword={keyword} />
            </span>
          </div>
          <div className={styles.nodeFieldRow}>
            <span className={styles.nodeFieldLabel}>{t('settings.rag_node_summary', '摘要')}</span>
            <span
              className={
                meta.nodeCard.summary
                  ? styles.nodeFieldValue
                  : `${styles.nodeFieldValue} ${styles.nodeFieldMuted}`
              }
            >
              <RagMemoryHighlightedText
                text={meta.nodeCard.summary || t('settings.rag_node_summary_empty', '无')}
                keyword={keyword}
              />
            </span>
          </div>
        </div>
      ) : null}

      <div className={styles.bodySectionLabel}>
        {t('memory.entry_full_text_label', '完整片段内容')}
      </div>
      <div className={styles.entryPreviewBody}>
        <RagMemoryHighlightedText text={meta.fullText} keyword={keyword} />
      </div>

      <div className={styles.entryPreviewActions}>
        <Button type="button" variant="outlined" size="small" onClick={() => void handleCopy()}>
          <span className={styles.btnInner}>
            {copied ? <Check size={14} /> : <Copy size={14} />}
            <span>
              {copied ? t('settings.rag_copy_entry_done', '已复制') : t('common.copy', '复制')}
            </span>
          </span>
        </Button>
        <Button type="button" variant="outlined" size="small" onClick={onClose}>
          {t('common.close', '关闭')}
        </Button>
      </div>
    </Modal>
  )
}
