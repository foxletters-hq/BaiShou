import React, { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Wrench, X } from 'lucide-react'
import { HelpTooltip } from '../HelpTooltip'
import { AgentToolsBuiltInList } from './AgentToolsBuiltInList'
import type { AgentToolsViewProps } from './agent-tools.types'
import { useAgentToolsView } from './useAgentToolsView'
import styles from './AgentToolsView.module.css'

export type { ToolManagementConfig, AgentToolsViewProps } from './agent-tools.types'

export const AgentToolsView: React.FC<AgentToolsViewProps> = ({
  config,
  onChange,
  scene = 'companion',
  presentation = 'page',
  onClose,
  onSubpageActiveChange
}) => {
  const { t } = useTranslation()
  const toolCatalog = useAgentToolsView({ config, onChange, scene })
  const isDialogMode = presentation === 'dialog'

  const rootClassName = isDialogMode
    ? `${styles.container} ${styles.containerDialog}`
    : styles.container
  const headerClassName = isDialogMode ? `${styles.header} ${styles.headerDialog}` : styles.header
  const bodyScrollClassName = isDialogMode
    ? `${styles.scrollArea} ${styles.scrollAreaDialog}`
    : styles.scrollArea

  useEffect(() => {
    onSubpageActiveChange?.(false)
    return () => onSubpageActiveChange?.(false)
  }, [onSubpageActiveChange])

  return (
    <div className={rootClassName}>
      {isDialogMode ? (
        <div className={headerClassName}>
          <div className={styles.headerMain}>
            <div className={styles.titleRow}>
              <span className={styles.titleIcon}>
                <Wrench size={20} />
              </span>
              <div className={styles.titleBlock}>
                <h3 className={styles.title}>{t('settings.agent_tools_title', '工具管理')}</h3>
                <HelpTooltip
                  size={14}
                  content={t(
                    'settings.agent_tools_desc',
                    '管理伙伴可使用的工具，开关或配置工具参数'
                  )}
                />
              </div>
            </div>
          </div>
          {onClose ? (
            <button
              type="button"
              className={styles.dialogCloseBtn}
              onClick={onClose}
              aria-label={t('common.close', '关闭')}
            >
              <X size={18} />
            </button>
          ) : null}
        </div>
      ) : null}

      <div className={bodyScrollClassName}>
        <AgentToolsBuiltInList
          config={config}
          onConfigChange={onChange}
          categoryMeta={toolCatalog.categoryMeta}
          categoryOrder={toolCatalog.categoryOrder}
          groupedTools={toolCatalog.groupedTools}
          onToggleTool={toolCatalog.toggleTool}
          getToolParam={toolCatalog.getToolParam}
          setToolParam={toolCatalog.setToolParam}
          showEmojiTools={toolCatalog.showEmojiTools}
        />
      </div>
    </div>
  )
}
