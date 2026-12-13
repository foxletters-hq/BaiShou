import i18n from 'i18next'
import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  buildRagEntryListPreview,
  isGraphNodeRagEntry,
  splitGraphNodeCardText,
  isRagEntryEditable,
  ragVectorKindLabelKey,
  resolveRagMemoryEmptyCopy,
  resolveRagVectorKind,
  type RagVectorKind,
  type RagVectorKindFilter
} from '@baishou/shared'
import { RagEntry } from './index'
import { RagMemoryEntryPreviewModal } from './RagMemoryEntryPreviewModal'
import { RagMemoryHighlightedText } from './RagMemoryHighlightedText'
import styles from './RagMemoryView.module.css'
import { EllipsisVertical, Library } from 'lucide-react'

interface RagEmbeddedFilesTableProps {
  entries: RagEntry[]
  searchQuery: string
  sourceKind?: RagVectorKindFilter
  activeMenuId: string | null
  setActiveMenuId: (id: string | null) => void
  onEditEntry?: (entry: RagEntry) => void
  onDeleteEntry?: (id: string) => void
  formatDate: (entry: RagEntry) => string
}

const KIND_BADGE_CLASS: Record<RagVectorKind, string> = {
  diary: styles.kindBadgeDiary,
  partner: styles.kindBadgePartner,
  manual: styles.kindBadgeManual,
  graph_node: styles.kindBadgeGraph
}

const KIND_FALLBACK: Record<RagVectorKind, string> = {
  diary: i18n.t('auto.packages.ui.src.desktop.RagMemoryView.RagEmbeddedFilesTable.L38', '日记'),
  partner: i18n.t('auto.packages.ui.src.desktop.RagMemoryView.RagEmbeddedFilesTable.L39', '伙伴'),
  manual: i18n.t('auto.packages.ui.src.desktop.RagMemoryView.RagEmbeddedFilesTable.L40', '手动'),
  graph_node: i18n.t('auto.packages.ui.src.desktop.RagMemoryView.RagEmbeddedFilesTable.L41', '节点')
}

/**
 * 知识库已嵌入文档的表格列表/卡片瀑布流。
 */
export const RagEmbeddedFilesTable: React.FC<RagEmbeddedFilesTableProps> = ({
  entries,
  searchQuery,
  sourceKind = 'all',
  activeMenuId,
  setActiveMenuId,
  onEditEntry,
  onDeleteEntry,
  formatDate
}) => {
  const { t } = useTranslation()
  const [previewEntry, setPreviewEntry] = useState<RagEntry | null>(null)
  const keyword = searchQuery.trim()

  if (entries.length === 0) {
    const emptyCopy = resolveRagMemoryEmptyCopy({ searchQuery, sourceKind })
    return (
      <div className={styles.emptyStateContainer}>
        <div className={styles.emptyIconBig}>
          <Library size={48} />
        </div>
        <div className={styles.emptyTitleLarge}>
          {t(emptyCopy.titleKey, emptyCopy.titleFallback)}
        </div>
        <div className={styles.emptyDescSub}>{t(emptyCopy.descKey, emptyCopy.descFallback)}</div>
      </div>
    )
  }

  return (
    <div className={styles.entriesWaterfall}>
      {entries.map((e) => {
        const kind = resolveRagVectorKind(e)
        const isGraphNode = isGraphNodeRagEntry(e.sourceType)
        const { preview } = buildRagEntryListPreview(e.text, keyword || undefined)
        const nodeCard = isGraphNode ? splitGraphNodeCardText(e.text) : null
        const summaryText = (nodeCard ? nodeCard.name : preview).replace(/\s+/g, ' ').trim()
        const viewFullLabel = t('settings.rag_view_entry', '查看完整片段')
        const cardAriaLabel = summaryText
          ? `${summaryText.slice(0, 60)} · ${viewFullLabel}`
          : viewFullLabel
        const openCardPreview = () => {
          setActiveMenuId(null)
          setPreviewEntry(e)
        }
        return (
          <div
            key={e.embeddingId}
            role="button"
            tabIndex={0}
            aria-label={cardAriaLabel}
            className={styles.memoryEntryCard}
            onClick={openCardPreview}
            onKeyDown={(ev) => {
              if (ev.target !== ev.currentTarget) return
              if (ev.key === 'Enter' || ev.key === ' ') {
                ev.preventDefault()
                openCardPreview()
              }
            }}
          >
            <div className={styles.memoryEntryContentBlock}>
              {kind ? (
                <div className={styles.memoryEntryKindRow}>
                  <span className={`${styles.kindBadge} ${KIND_BADGE_CLASS[kind]}`}>
                    {t(ragVectorKindLabelKey(kind), KIND_FALLBACK[kind])}
                  </span>
                </div>
              ) : null}
              {nodeCard ? (
                <div className={styles.memoryEntryNodeFields}>
                  <span className={styles.memoryEntryNodeRow}>
                    <span className={styles.memoryEntryNodeLabel}>
                      {t('settings.rag_node_name', '节点名称')}
                    </span>
                    <span className={styles.memoryEntryNodeValue}>
                      <RagMemoryHighlightedText
                        text={nodeCard.name}
                        keyword={keyword || undefined}
                      />
                    </span>
                  </span>
                  <span className={styles.memoryEntryNodeRow}>
                    <span className={styles.memoryEntryNodeLabel}>
                      {t('settings.rag_node_summary', '摘要')}
                    </span>
                    <span
                      className={
                        nodeCard.summary
                          ? styles.memoryEntryNodeValue
                          : `${styles.memoryEntryNodeValue} ${styles.memoryEntryNodeValueMuted}`
                      }
                    >
                      <RagMemoryHighlightedText
                        text={nodeCard.summary || t('settings.rag_node_summary_empty', '无')}
                        keyword={keyword || undefined}
                      />
                    </span>
                  </span>
                </div>
              ) : (
                <div className={styles.memoryEntryText}>
                  <span className={styles.memoryEntryTextInner}>
                    <RagMemoryHighlightedText text={preview} keyword={keyword || undefined} />
                  </span>
                </div>
              )}
              <div className={styles.memoryEntryFooter}>
                {e.tags && e.tags.length > 0 && (
                  <span className={styles.memoryTags}>
                    {e.tags.map((tag) => (
                      <span key={tag} className={styles.memoryTag}>
                        {tag}
                      </span>
                    ))}
                  </span>
                )}
                <span>{formatDate(e)}</span>
                {e.memoryUpdatedAt != null && e.memoryUpdatedAt !== e.memoryCreatedAt && (
                  <>
                    <span className={styles.metaSep}>·</span>
                    <span>
                      {t('settings.rag_updated_at', '修改')}{' '}
                      {formatDate({ ...e, createdAt: e.memoryUpdatedAt })}
                    </span>
                  </>
                )}
                <span className={styles.metaSep}>·</span>
                <span className={styles.memoryEntryModel} title={e.modelId}>
                  {e.modelId}
                </span>
                {e.similarity !== undefined && (
                  <span className={styles.similarityTag}>
                    {t('recall.similarity', '相似度')} {Math.round(e.similarity * 100)}%
                  </span>
                )}
              </div>
            </div>
            <div
              className={styles.memoryEntryActionsBlock}
              onClick={(ev) => ev.stopPropagation()}
              onMouseDown={(ev) => ev.stopPropagation()}
              onKeyDown={(ev) => ev.stopPropagation()}
            >
              <button
                type="button"
                className={styles.memoryMoreBtn}
                aria-label={t('common.more', '更多')}
                aria-haspopup="menu"
                aria-expanded={activeMenuId === e.embeddingId}
                onClick={(ev) => {
                  ev.stopPropagation()
                  setActiveMenuId(activeMenuId === e.embeddingId ? null : e.embeddingId)
                }}
              >
                <EllipsisVertical size={16} />
              </button>
              {activeMenuId === e.embeddingId && (
                <>
                  <div
                    className={styles.entryMenuBackdrop}
                    onClick={(ev) => {
                      ev.stopPropagation()
                      setActiveMenuId(null)
                    }}
                  />
                  <div
                    role="menu"
                    className={styles.entryMenu}
                    onClick={(ev) => ev.stopPropagation()}
                  >
                    <button
                      type="button"
                      role="menuitem"
                      className={styles.entryMenuItem}
                      onClick={(ev) => {
                        ev.stopPropagation()
                        setActiveMenuId(null)
                        setPreviewEntry(e)
                      }}
                    >
                      {t('settings.rag_view_entry', '查看完整片段')}
                    </button>
                    {isRagEntryEditable(e.sourceType) && (
                      <button
                        type="button"
                        role="menuitem"
                        className={styles.entryMenuItem}
                        onClick={(ev) => {
                          ev.stopPropagation()
                          setActiveMenuId(null)
                          onEditEntry?.(e)
                        }}
                      >
                        {t('common.edit', '编辑片段')}
                      </button>
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      className={`${styles.entryMenuItem} ${styles.entryMenuItemDanger}`}
                      onClick={(ev) => {
                        ev.stopPropagation()
                        setActiveMenuId(null)
                        onDeleteEntry?.(e.embeddingId)
                      }}
                    >
                      {isGraphNode
                        ? t('settings.rag_clear_node_embed', '清除节点向量')
                        : t('common.delete', '删除片段')}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        )
      })}
      <RagMemoryEntryPreviewModal
        open={previewEntry != null}
        entry={previewEntry}
        text={previewEntry?.text ?? ''}
        keyword={keyword || undefined}
        onClose={() => setPreviewEntry(null)}
      />
    </div>
  )
}
