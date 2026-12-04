import React from 'react'
import { AgentToolCard } from './AgentToolCard'
import { AgentToolsCommunityTab } from './AgentToolsCommunityTab'
import type {
  AgentToolDef,
  AgentToolsConfig,
  ToolConfigParam,
  ToolManagementConfig
} from './agent-tools.types'
import stack from '../shared/SettingsStack.module.css'
import styles from './AgentToolsView.module.css'

export interface AgentToolsBuiltInListProps {
  config: AgentToolsConfig
  categoryMeta: Record<string, { label: string; icon: React.ReactNode }>
  categoryOrder: readonly string[]
  groupedTools: Record<string, AgentToolDef[]>
  onToggleTool: (toolId: string) => void
  getToolParam: (toolId: string, param: ToolConfigParam) => unknown
  setToolParam: (toolId: string, key: string, value: unknown) => void
  onConfigChange: (nextConfig: AgentToolsConfig) => void
  onOpenEmojiSettings?: () => void
  showEmojiTools?: boolean
}

export const AgentToolsBuiltInList: React.FC<AgentToolsBuiltInListProps> = ({
  config,
  categoryMeta,
  categoryOrder,
  groupedTools,
  onToggleTool,
  getToolParam,
  setToolParam,
  onConfigChange,
  showEmojiTools = true
}) => {
  return (
    <div className={`${styles.contentArea} ${stack.stack}`}>
      {categoryOrder.map((categoryKey) => {
        const toolsInGroup = groupedTools[categoryKey]
        if (!toolsInGroup || toolsInGroup.length === 0) return null
        const headerMeta = categoryMeta[categoryKey]
        if (!headerMeta) return null

        return (
          <div key={categoryKey} className={stack.stackGroup}>
            <div className={stack.sectionLabelRow}>
              <span className={styles.categoryIcon}>{headerMeta.icon}</span>
              <h3 className={stack.sectionLabel}>{headerMeta.label}</h3>
            </div>
            <section className={stack.cardSection}>
              <div className={styles.categoryListPadded}>
                {toolsInGroup.map((toolItem) => (
                  <AgentToolCard
                    key={toolItem.id}
                    tool={toolItem}
                    config={config}
                    onToggle={onToggleTool}
                    getToolParam={getToolParam}
                    setToolParam={setToolParam}
                  />
                ))}
              </div>
            </section>
          </div>
        )
      })}

      {showEmojiTools ? (
        <AgentToolsCommunityTab
          config={config as ToolManagementConfig}
          onConfigChange={(nextCfg) => onConfigChange(nextCfg)}
        />
      ) : null}
    </div>
  )
}
