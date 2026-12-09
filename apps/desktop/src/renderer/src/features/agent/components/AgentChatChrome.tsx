import React from 'react'
import { useTranslation } from 'react-i18next'
import { History, Plus } from 'lucide-react'
import type { AgentAssistant } from './AgentSidebar'
import { CurrentAssistantSlot } from './AgentSidebarHeader'
import styles from './AgentChatChrome.module.css'

export interface AgentChatChromeProps {
  currentAssistant?: AgentAssistant
  onShowPicker?: () => void
  onAssistantSwitched: (assistant: AgentAssistant) => void
  onNewSession: () => void
  onOpenSessions?: () => void
  /** 当前已处于空白未保存新对话：弱化「+ 新对话」按钮的紧迫感 */
  isNewEmptySession?: boolean
  /** 模型切换、用量等（与会话按钮同一顶栏） */
  trailingControls?: React.ReactNode
  /**
   * full: 整条顶栏（含左侧伙伴与右侧会话控制操作组）
   * floatingActions: 悬浮兼容模式
   */
  variant?: 'full' | 'floatingActions'
}

export const AgentChatChrome: React.FC<AgentChatChromeProps> = React.memo(
  ({
    currentAssistant,
    onShowPicker,
    onAssistantSwitched,
    onNewSession,
    onOpenSessions,
    isNewEmptySession = false,
    trailingControls,
    variant = 'full'
  }) => {
    const { t } = useTranslation()
    const historyLabel = t('agent.chat.history_button', '历史记录')
    const newChatLabel = t('agent.sessions.new_chat', '新对话')

    const historyBtn = onOpenSessions ? (
      <button
        type="button"
        className={`${styles.iconBtn} ${styles.historyBtn}`}
        title={historyLabel}
        aria-label={historyLabel}
        onClick={onOpenSessions}
      >
        <History size={15} strokeWidth={2} />
        <span className={styles.historyText}>{historyLabel}</span>
      </button>
    ) : null

    const newSessionBtn = (
      <button
        type="button"
        className={`${styles.iconBtn} ${styles.newChatBtn}${isNewEmptySession ? ` ${styles.newChatBtnCurrent}` : ''}`}
        title={newChatLabel}
        aria-label={newChatLabel}
        aria-current={isNewEmptySession ? 'page' : undefined}
        onClick={onNewSession}
      >
        <Plus size={15} strokeWidth={2} />
        <span className={styles.newChatText}>{newChatLabel}</span>
      </button>
    )

    const actions = (
      <div className={styles.actionGroup}>
        {trailingControls}
        {historyBtn}
        {newSessionBtn}
      </div>
    )

    if (variant === 'floatingActions') {
      return <div className={styles.floatingActions}>{actions}</div>
    }

    return (
      <header className={styles.chrome}>
        <div className={styles.left}>
          <CurrentAssistantSlot
            currentAssistant={currentAssistant}
            onShowPicker={onShowPicker}
            onAssistantSwitched={onAssistantSwitched}
            wrapperClassName={styles.assistantSlot}
            compact
          />
        </div>

        <div className={styles.right}>{actions}</div>
      </header>
    )
  }
)

AgentChatChrome.displayName = 'AgentChatChrome'
