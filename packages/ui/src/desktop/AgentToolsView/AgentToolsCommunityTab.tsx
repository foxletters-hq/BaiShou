import React from 'react'
import { useTranslation } from 'react-i18next'
import { normalizeEmojiToolConfig, publishPlayfulProcessStatus } from '@baishou/shared'
import { EmojiSettingsInlinePanel } from '../EmojiSettingsView'
import { HelpTooltip } from '../HelpTooltip'
import { Switch } from '../Switch/Switch'
import inlineStyles from '../EmojiSettingsView/EmojiSettingsInlinePanel.module.css'
import stack from '../shared/SettingsStack.module.css'
import type { ToolManagementConfig } from './agent-tools.types'

export interface CompanionInteractionToolsSectionProps {
  config: ToolManagementConfig
  onConfigChange: (nextConfig: ToolManagementConfig) => void
  /** @deprecated 贴纸分组已内嵌同页展示 */
  onOpenEmojiSettings?: () => void
}

/**
 * 白守原生伙伴互动能力分区（趣味思考状态与表情贴纸图库管理）
 */
export const AgentToolsCommunityTab: React.FC<CompanionInteractionToolsSectionProps> = ({
  config,
  onConfigChange
}) => {
  const { t } = useTranslation()
  const normalizedStickerConfig = normalizeEmojiToolConfig(config.emojiConfig)
  const isPlayfulStatusActive = config.playfulProcessStatus !== false

  const handleFlipPlayfulStatus = () => {
    const nextValue = !isPlayfulStatusActive
    publishPlayfulProcessStatus(nextValue)
    onConfigChange({
      ...config,
      playfulProcessStatus: nextValue
    })
  }

  return (
    <div className={stack.stackGroup}>
      <div className={stack.sectionLabelRow}>
        <h3 className={stack.sectionLabel}>
          {t('settings.agent_tools_category_interaction', '互动工具')}
        </h3>
      </div>

      <section className={stack.cardSection}>
        <div className={stack.cardBody}>
          <div className={inlineStyles.flatRow}>
            <div className={inlineStyles.rowInfo}>
              <div className={inlineStyles.rowTitleLine}>
                <span className={inlineStyles.rowTitle}>
                  {t('agent.tools.playful_process_status', '趣味思考状态')}
                </span>
                <HelpTooltip
                  content={t(
                    'agent.tools.playful_process_status_help',
                    '开启后，伙伴在思考与调用工具时，工作过程顶部将轮播「伙伴正在喝茶…」等趣味日常状态；关闭后恢复「深度思考中…」等经典提示。'
                  )}
                />
              </div>
              <span className={inlineStyles.rowDesc}>
                {t(
                  'agent.tools.playful_process_status_desc',
                  '在工作过程顶部展示伙伴的趣味日常动态'
                )}
              </span>
            </div>
            <Switch
              checked={isPlayfulStatusActive}
              aria-label={t('agent.tools.playful_process_status', '趣味思考状态')}
              onChange={handleFlipPlayfulStatus}
            />
          </div>

          <div className={stack.divider} />

          <EmojiSettingsInlinePanel
            config={normalizedStickerConfig}
            onChange={(updatedStickerConfig) =>
              onConfigChange({
                ...config,
                emojiConfig: updatedStickerConfig
              })
            }
          />
        </div>
      </section>
    </div>
  )
}
