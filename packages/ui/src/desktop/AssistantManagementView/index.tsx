import React from 'react'
import styles from './AssistantManagementView.module.css'
import { useTranslation } from 'react-i18next'
import { Button } from '../Button/Button'
import { useDialog } from '../Dialog'
import { resolveDesktopAssistantAvatarSrc } from '../assistant-avatar.util'
import { AssistantKindBadge } from '../AssistantKindBadge'
import { DEFAULT_ASSISTANT_COMPRESS_TOKEN_THRESHOLD } from '@baishou/shared'
import { GripVertical, PawPrint, Pin, Plus, Trash2 } from 'lucide-react'
export interface AgentAssistant {
  id: string
  name: string
  description: string
  systemPrompt: string
  avatarPath?: string | null
  emoji?: string | null
  contextWindow?: number
  compressTokenThreshold?: number
  modelId?: string | null
  assistantKind?: 'companion' | 'work'
}

function formatThresholdTokens(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  if (value >= 1_000) return `${Math.round(value / 1_000)}K`
  return String(value)
}

export interface AssistantManagementViewProps {
  assistants: AgentAssistant[]
  pinnedIds: string[]
  onCreate: () => void
  onEdit: (assistant: AgentAssistant) => void
  onTogglePin: (assistantId: string) => void
  onDelete: (assistant: AgentAssistant) => void
  onReorder?: (oldIndex: number, newIndex: number) => void
}

export const AssistantManagementView: React.FC<AssistantManagementViewProps> = ({
  assistants,
  pinnedIds,
  onCreate,
  onEdit,
  onTogglePin,
  onDelete,
  onReorder: _onReorder
}) => {
  const { t } = useTranslation()
  const dialog = useDialog()

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <h2 className={styles.title}>{t('agent.assistant.management_title', '伙伴管理')}</h2>
        <Button type="button" onClick={onCreate}>
          <Plus size={16} />
          {t('agent.assistant.create', '新建伙伴')}
        </Button>
      </div>

      {assistants.length === 0 ? (
        <div className={styles.emptyState}>
          <PawPrint className={styles.emptyIcon} />
          <div className={styles.emptyText}>
            {t('agent.assistant.empty_hint', '您还没有创建任何专属伙伴')}
          </div>
          <Button type="button" onClick={onCreate}>
            {t('agent.assistant.create_first', '创建第一个')}
          </Button>
        </div>
      ) : (
        <div className={styles.list}>
          {assistants.map((assistant) => {
            const isPinned = pinnedIds.includes(assistant.id)

            return (
              <div key={assistant.id} className={styles.card} onClick={() => onEdit(assistant)}>
                <div
                  className={styles.dragHandle}
                  onPointerDown={(e) => {
                    e.stopPropagation() /* drag logic */
                  }}
                >
                  <GripVertical size={20} />
                </div>

                <div className={styles.avatar}>
                  <img
                    src={resolveDesktopAssistantAvatarSrc(assistant.avatarPath)}
                    alt={assistant.name}
                    className={styles.avatarImg}
                  />
                </div>

                <div className={styles.contentRow}>
                  <div className={styles.nameRow}>
                    <span className={styles.nameText}>{assistant.name}</span>
                    <AssistantKindBadge kind={assistant.assistantKind} compact />
                  </div>
                  <div className={styles.descText}>
                    {assistant.description ||
                      assistant.systemPrompt ||
                      t('agent.assistant.no_prompt', '暂无系统提示词')}
                  </div>
                  <div className={styles.metaRow}>
                    <span>
                      {t('agent.assistant.compress_label', '自动压缩')}:{' '}
                      {formatThresholdTokens(
                        assistant.compressTokenThreshold && assistant.compressTokenThreshold > 0
                          ? assistant.compressTokenThreshold
                          : DEFAULT_ASSISTANT_COMPRESS_TOKEN_THRESHOLD
                      )}
                    </span>
                  </div>
                </div>

                <div className={styles.actions} onClick={(e) => e.stopPropagation()}>
                  <button
                    className={`${styles.actionBtn} ${isPinned ? styles.active : ''}`}
                    onClick={(e) => {
                      e.stopPropagation()
                      onTogglePin(assistant.id)
                    }}
                    title={
                      isPinned
                        ? t('agent.assistant.unpin_from_sidebar', '取消停靠侧栏')
                        : t('agent.assistant.pin_to_sidebar', '固定到侧栏')
                    }
                  >
                    {isPinned ? <Pin size={20} /> : <Pin size={20} />}
                  </button>
                  <button
                    className={styles.actionBtn}
                    onClick={(e) => {
                      e.stopPropagation()
                      void (async () => {
                        const confirmed = await dialog.confirm(
                          t(
                            'agent.assistant.delete_confirm_content',
                            '您确认要删除吗？该操作不可逆转！'
                          ),
                          { confirmText: t('common.delete', '删除'), destructive: true } as any
                        )
                        if (confirmed) onDelete(assistant)
                      })()
                    }}
                    title={t('common.delete', '删除')}
                    style={{ color: 'var(--color-error)' }}
                  >
                    <Trash2 size={20} />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
