import React, { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight } from 'lucide-react'
import type { SessionData } from '@baishou/ui'
import { useAgentIdleGreeting } from './utils/agent-idle-greeting'
import { isDraftChatSessionId } from './utils/draft-chat-session.util'
import styles from './AgentChatEmptyState.module.css'

export interface EmptyStateAssistantInfo {
  id?: string
  name?: string
  avatarPath?: string | null
}

export interface AgentChatEmptyStateProps {
  currentAssistant?: EmptyStateAssistantInfo | null
}

const MAX_QUICK_RESUME_SESSIONS = 3

function parseTimestampMs(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = new Date(raw).getTime()
    return Number.isNaN(parsed) ? 0 : parsed
  }
  if (raw instanceof Date) {
    const ms = raw.getTime()
    return Number.isNaN(ms) ? 0 : ms
  }
  return 0
}

/** 筛选当前伙伴最近可续聊的最多 3 条真实会话（按更新时间倒序） */
export function selectQuickResumeSessions(sessions: SessionData[] | undefined): SessionData[] {
  if (!Array.isArray(sessions) || sessions.length === 0) return []
  return sessions
    .filter((item) => Boolean(item?.id) && !isDraftChatSessionId(item.id))
    .slice()
    .sort((a, b) => parseTimestampMs(b.updatedAt) - parseTimestampMs(a.updatedAt))
    .slice(0, MAX_QUICK_RESUME_SESSIONS)
}

export function formatRelativeSessionTime(
  rawUpdatedAt: unknown,
  t: (key: string, fallback: string) => string
): string {
  const ts = parseTimestampMs(rawUpdatedAt)
  if (!ts) return ''
  const now = Date.now()
  const diff = Math.max(0, now - ts)
  const mins = Math.floor(diff / 60_000)
  if (mins < 1) return t('common.justNow', '刚刚')
  if (mins < 60) return `${mins} ${t('common.minutes_ago', '分钟前')}`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours} ${t('common.hours_ago', '小时前')}`

  const date = new Date(ts)
  const todayStart = new Date()
  todayStart.setHours(0, 0, 0, 0)
  const yesterdayStart = new Date(todayStart)
  yesterdayStart.setDate(yesterdayStart.getDate() - 1)
  if (ts >= yesterdayStart.getTime() && ts < todayStart.getTime()) {
    return t('common.yesterday', '昨天')
  }
  if (date.getFullYear() === todayStart.getFullYear()) {
    return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  }
  return date.toLocaleDateString()
}

export function AgentChatEmptyState({ currentAssistant }: AgentChatEmptyStateProps) {
  const { t } = useTranslation()
  const idleGreeting = useAgentIdleGreeting()
  const assistantName = currentAssistant?.name?.trim()
  const subtitle = assistantName
    ? t('agent.chat.empty_partner_presence', {
        name: assistantName,
        defaultValue: '{{name}} 一直在听，随时可以从任何小事聊起'
      })
    : t('agent.chat.empty_partner_presence_generic', '一直在听，随时可以从任何小事聊起')

  return (
    <div className={styles.emptyHero}>
      <div className={styles.greetingBlock}>
        <p className={styles.emptyGreeting}>{idleGreeting}</p>
        <p className={styles.emptySubtitle}>{subtitle}</p>
      </div>
    </div>
  )
}

export interface AgentChatEmptyBelowProps {
  sessions?: SessionData[]
  onSelectStarter: (prompt: string) => void
  onResumeSession: (sessionId: string) => void
  onOpenSessions?: () => void
}

export function AgentChatEmptyBelow({
  sessions,
  onSelectStarter,
  onResumeSession,
  onOpenSessions
}: AgentChatEmptyBelowProps) {
  const { t } = useTranslation()

  const starters = useMemo(
    () => [
      t('agent.chat.starter_today', '聊聊今天发生的事'),
      t('agent.chat.starter_mood', '梳理一下此刻的心情'),
      t('agent.chat.starter_diary', '回顾最近几天的日记')
    ],
    [t]
  )

  const recentSessions = useMemo(() => selectQuickResumeSessions(sessions), [sessions])
  const hasMoreHistory =
    Array.isArray(sessions) &&
    sessions.filter((item) => Boolean(item?.id) && !isDraftChatSessionId(item.id)).length >
      MAX_QUICK_RESUME_SESSIONS

  return (
    <div className={styles.emptyBelow}>
      <div className={styles.starterRow}>
        {starters.map((prompt) => (
          <button
            key={prompt}
            type="button"
            className={styles.starterPill}
            onClick={() => onSelectStarter(prompt)}
          >
            {prompt}
          </button>
        ))}
      </div>

      {recentSessions.length > 0 ? (
        <section
          className={styles.recentSection}
          aria-label={t('agent.chat.quick_resume_title', '继续上次对话')}
        >
          <div className={styles.recentHeader}>
            <span className={styles.recentTitle}>
              {t('agent.chat.quick_resume_title', '继续上次对话')}
            </span>
            {hasMoreHistory && onOpenSessions ? (
              <button type="button" className={styles.recentViewAllBtn} onClick={onOpenSessions}>
                {t('agent.chat.view_all_sessions', '全部历史')}
              </button>
            ) : null}
          </div>
          <div className={styles.recentList}>
            {recentSessions.map((session) => {
              const title =
                session.title?.trim() || t('agent.sessions.unnamed_session', '未命名会话')
              const timeText = formatRelativeSessionTime(session.updatedAt, (key, fallback) =>
                String(t(key, fallback))
              )
              return (
                <button
                  key={session.id}
                  type="button"
                  className={styles.recentItem}
                  onClick={() => onResumeSession(session.id)}
                >
                  <span className={styles.recentItemTitle}>{title}</span>
                  <span className={styles.recentItemMeta}>
                    {timeText ? <span className={styles.recentItemTime}>{timeText}</span> : null}
                    <span className={styles.recentItemArrow} aria-hidden>
                      <ChevronRight size={14} strokeWidth={2} />
                    </span>
                  </span>
                </button>
              )
            })}
          </div>
        </section>
      ) : null}
    </div>
  )
}
