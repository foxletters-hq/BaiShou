import React, { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight, Plus, Trash2 } from 'lucide-react'
import {
  createEmojiGroup,
  isEmojiGroupNameTaken,
  normalizeEmojiToolConfig,
  removeEmojiGroup,
  upsertEmojiGroup,
  type EmojiToolConfig
} from '@baishou/shared'
import { Switch } from '../Switch/Switch'
import { HelpTooltip } from '../HelpTooltip'
import { useDialog } from '../Dialog'
import { toast } from '../Toast/useToast'
import styles from '../AgentToolsView/AgentToolsStickerShared.module.css'

export interface EmojiSettingsGroupsViewProps {
  config: EmojiToolConfig
  onChange: (config: EmojiToolConfig) => void
  onOpenGroup: (groupId: string) => void
}

/**
 * 桌面端表情包全局启用开关与分组目录管理视图。
 */
export const EmojiSettingsGroupsView: React.FC<EmojiSettingsGroupsViewProps> = ({
  config,
  onChange,
  onOpenGroup
}) => {
  const { t } = useTranslation()
  const dialog = useDialog()
  const normalizedConfig = useMemo(() => normalizeEmojiToolConfig(config), [config])
  const toolActive = normalizedConfig.enabled === true

  const onToggleMasterSwitch = () => {
    onChange({ ...normalizedConfig, enabled: !toolActive })
  }

  const onCreateGroupClick = async () => {
    const initialTitle = t('agent.tools.emoji_group_default_name', '新表情包组')
    const rawInput = await dialog.prompt(
      t('agent.tools.emoji_group_name_prompt', '请输入表情包组名称'),
      initialTitle,
      t('agent.tools.emoji_group_add', '新建组')
    )
    if (rawInput == null) return
    const groupTitle = rawInput.trim()
    if (!groupTitle) return

    if (isEmojiGroupNameTaken(normalizedConfig, groupTitle)) {
      toast.showError(
        t('agent.tools.emoji_group_name_conflict', '已存在名为「{{name}}」的组', {
          name: groupTitle
        })
      )
      return
    }
    onChange(upsertEmojiGroup(normalizedConfig, createEmojiGroup(groupTitle)))
  }

  const onRemoveGroupClick = async (groupId: string, groupTitle: string) => {
    const confirmed = await dialog.confirm(
      t(
        'agent.tools.emoji_group_delete_confirm',
        '确定删除表情包组「{{name}}」吗？此操作不可撤销。',
        { name: groupTitle }
      ),
      t('agent.tools.emoji_group_delete_title', '删除表情包组')
    )
    if (!confirmed) return
    onChange(removeEmojiGroup(normalizedConfig, groupId))
  }

  return (
    <div className={styles.emojiSettingsPage}>
      <div className={`${styles.toolCard} ${toolActive ? styles.enabled : styles.disabled}`}>
        <div className={styles.cardMain}>
          <div className={styles.toolInfo}>
            <div className={styles.toolNameRow}>
              <span className={styles.toolName}>{t('agent.tools.emoji_send', '表情包')}</span>
              <HelpTooltip
                content={t(
                  'agent.tools.emoji_settings_help',
                  '开启后，伙伴可在对话中根据语境发送你上传的表情包。先在下方创建表情包组并上传图片，再到伙伴编辑页为每个伙伴开启并选择可用的组。'
                )}
              />
            </div>
            <span className={styles.toolMeta}>
              {t('agent.tools.emoji_groups_hint', '为不同伙伴配置独立的表情包组')}
            </span>
          </div>
          <Switch checked={toolActive} onChange={onToggleMasterSwitch} />
        </div>
      </div>

      {toolActive ? (
        <div className={styles.categoryList}>
          <button
            type="button"
            className={styles.emojiGroupAddRow}
            onClick={() => void onCreateGroupClick()}
          >
            <span className={styles.emojiGroupAddIcon} aria-hidden>
              <Plus size={18} strokeWidth={2} />
            </span>
            <span className={styles.toolName}>{t('agent.tools.emoji_group_add', '新建组')}</span>
          </button>

          {normalizedConfig.groups.map((grp) => {
            const initialGlyph =
              grp.name.trim().slice(0, 1) || t('agent.tools.emoji_group_badge_fallback', '组')
            return (
              <div key={grp.id} className={`${styles.toolCard} ${styles.enabled}`}>
                <div className={styles.cardMain}>
                  <div className={styles.emojiGroupTile} aria-hidden>
                    {initialGlyph}
                  </div>
                  <div className={styles.toolInfo}>
                    <div className={styles.toolNameRow}>
                      <span className={styles.toolName}>{grp.name}</span>
                    </div>
                    <span className={styles.toolMeta}>
                      {t('agent.tools.emoji_group_count', '{{count}} 个表情', {
                        count: grp.emojis?.length ?? 0
                      })}
                    </span>
                  </div>
                  <button
                    type="button"
                    className={styles.emojiGroupDeleteBtn}
                    onClick={() => void onRemoveGroupClick(grp.id, grp.name)}
                    aria-label={t('common.delete')}
                  >
                    <Trash2 size={16} />
                  </button>
                  <button
                    type="button"
                    className={styles.stickerEntryAction}
                    onClick={() => onOpenGroup(grp.id)}
                    title={t('agent.tools.emoji_group_detail', '表情包组')}
                  >
                    <ChevronRight size={16} />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}
