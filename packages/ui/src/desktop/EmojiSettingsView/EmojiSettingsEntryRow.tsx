import React, { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Settings } from 'lucide-react'
import { normalizeEmojiToolConfig, type EmojiToolConfig } from '@baishou/shared'
import { Switch } from '../Switch/Switch'
import { HelpTooltip } from '../HelpTooltip'
import styles from '../AgentToolsView/AgentToolsStickerShared.module.css'

export interface EmojiSettingsEntryRowProps {
  config: EmojiToolConfig
  onChange: (config: EmojiToolConfig) => void
  onPress: () => void
}

/**
 * 伙伴工具列表中的表情包总开关与分组设置入口行。
 */
export const EmojiSettingsEntryRow: React.FC<EmojiSettingsEntryRowProps> = ({
  config,
  onChange,
  onPress
}) => {
  const { t } = useTranslation()
  const normalizedConfig = useMemo(() => normalizeEmojiToolConfig(config), [config])
  const toolActive = normalizedConfig.enabled === true

  const { totalGroups, totalStickers } = useMemo(() => {
    let count = 0
    for (const grp of normalizedConfig.groups) {
      count += grp.emojis?.length ?? 0
    }
    return {
      totalGroups: normalizedConfig.groups.length,
      totalStickers: count
    }
  }, [normalizedConfig.groups])

  const onSwitchToggle = () => {
    onChange({ ...normalizedConfig, enabled: !toolActive })
  }

  return (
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
        </div>

        <button
          type="button"
          className={styles.stickerEntryAction}
          onClick={onPress}
          title={t('agent.tools.emoji_settings', '表情包设置')}
          aria-label={t('agent.tools.emoji_settings', '表情包设置')}
        >
          <Settings size={13} />
        </button>

        <Switch checked={toolActive} onChange={onSwitchToggle} />
      </div>

      {toolActive ? (
        <div className={styles.paramsWrapper}>
          <div className={styles.paramsDivider} />
          <div className={styles.paramsConfigArea}>
            <span className={styles.toolMeta}>
              {t('agent.tools.emoji_entry_meta', '{{groups}} 组 · {{stickers}} 个表情', {
                groups: totalGroups,
                stickers: totalStickers
              })}
            </span>
          </div>
        </div>
      ) : null}
    </div>
  )
}
