import React from 'react'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import { readLocaleCatalog, TEST_LOCALE_CODES } from '@baishou/shared/testing'
import { useUserProfileStore } from '@baishou/store'
import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('@baishou/ui', () => ({
  resolveDesktopAssistantAvatarSrc: (avatarPath?: string | null) =>
    avatarPath || 'default-assistant-avatar.png',
  AssistantKindBadge: () => null,
  Input: () => null,
  uiTypography: {}
}))

import {
  AgentChatEmptyBelow,
  AgentChatEmptyState,
  selectQuickResumeSessions
} from '../AgentChatEmptyState'
import { AgentChatChrome } from '../components/AgentChatChrome'
import { formatCompactReasoningChipLabel } from '../format-reasoning-control-preview'

const here = dirname(fileURLToPath(import.meta.url))
const emptyStateSrc = readFileSync(join(here, '../AgentChatEmptyState.tsx'), 'utf8')
const screenCss = readFileSync(join(here, '../AgentScreen.module.css'), 'utf8')

beforeAll(async () => {
  i18n.use(initReactI18next)
  const zhCatalog = readLocaleCatalog('', 'zh')
  if (!i18n.isInitialized) {
    await i18n.init({
      lng: 'zh',
      fallbackLng: 'zh',
      resources: { zh: { translation: zhCatalog } }
    })
  } else {
    i18n.addResourceBundle('zh', 'translation', zhCatalog, true, true)
    await i18n.changeLanguage('zh')
  }
  useUserProfileStore.setState({
    profile: { nickname: 'DemoUser' } as never
  })
})

describe('Partner chat empty-state, composer width, chip & sub-header UX', () => {
  it('renders pure centered greeting + dynamic partner subtitle with zero chibi or app icon above greeting', () => {
    expect(emptyStateSrc).not.toContain('partner-welcome')
    expect(emptyStateSrc).not.toContain('partnerAvatarBadge')
    const { container } = render(
      <AgentChatEmptyState
        currentAssistant={{ id: 'latte', name: '拉提', avatarPath: 'preset:latte' }}
      />
    )
    expect(container.querySelectorAll('img')).toHaveLength(0)
    expect(screen.getByText(/拉提 一直在听/)).toBeInTheDocument()
    expect(screen.getByText(/DemoUser/)).toBeInTheDocument()
  })

  it('widens the desktop empty-state composer container to 720px max-width', () => {
    expect(screenCss).toMatch(/\.emptyComposer\s*\{[^}]*720px/s)
  })

  it('stacks .inputFooter above .messageViewport so skill/file pickers are never hidden beneath message bubbles', () => {
    const viewportMatch = screenCss.match(/\.messageViewport\s*\{[^}]*z-index:\s*(\d+)/s)
    const footerMatch = screenCss.match(/\.inputFooter\s*\{[^}]*z-index:\s*(\d+)/s)
    expect(viewportMatch).not.toBeNull()
    expect(footerMatch).not.toBeNull()
    expect(Number(footerMatch?.[1])).toBeGreaterThan(Number(viewportMatch?.[1]))
  })

  it('renders 3 gentle starter pills and invokes onSelectStarter on click', () => {
    const onSelectStarter = vi.fn()
    const onResumeSession = vi.fn()
    render(
      <AgentChatEmptyBelow
        sessions={[]}
        onSelectStarter={onSelectStarter}
        onResumeSession={onResumeSession}
      />
    )

    const pill = screen.getByRole('button', { name: '聊聊今天发生的事' })
    expect(screen.getByRole('button', { name: '梳理一下此刻的心情' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '回顾最近几天的日记' })).toBeInTheDocument()
    expect(screen.queryByText('继续上次对话')).not.toBeInTheDocument()

    fireEvent.click(pill)
    expect(onSelectStarter).toHaveBeenCalledWith('聊聊今天发生的事')
  })

  it('shows up to 3 non-draft recent sessions sorted by updatedAt desc and resumes on click', () => {
    const sessions = [
      { id: 'new-1731400000', title: '草稿', updatedAt: '2026-11-12T12:00:00Z' },
      { id: 's-old', title: '最早的对话', updatedAt: '2026-11-08T10:00:00Z' },
      { id: 's-mid', title: '昨晚散步聊的事', updatedAt: '2026-11-11T10:00:00Z' },
      { id: 's-latest', title: '今天中午的咖啡', updatedAt: '2026-11-12T10:00:00Z' },
      { id: 's-third', title: '周末骑行计划', updatedAt: '2026-11-10T10:00:00Z' }
    ] as never[]

    const picked = selectQuickResumeSessions(sessions)
    expect(picked.map((s) => s.id)).toEqual(['s-latest', 's-mid', 's-third'])

    const onResumeSession = vi.fn()
    const onOpenSessions = vi.fn()
    render(
      <AgentChatEmptyBelow
        sessions={sessions}
        onSelectStarter={vi.fn()}
        onResumeSession={onResumeSession}
        onOpenSessions={onOpenSessions}
      />
    )

    expect(screen.getByText('继续上次对话')).toBeInTheDocument()
    expect(screen.queryByText('最早的对话')).not.toBeInTheDocument()
    expect(screen.queryByText('草稿')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /今天中午的咖啡/ }))
    expect(onResumeSession).toHaveBeenCalledWith('s-latest')

    fireEvent.click(screen.getByRole('button', { name: '全部历史' }))
    expect(onOpenSessions).toHaveBeenCalledTimes(1)
  })

  it('hides redundant Default reasoning label in compact chip while keeping custom presets', () => {
    expect(formatCompactReasoningChipLabel('Default')).toBe('')
    expect(formatCompactReasoningChipLabel('default')).toBe('')
    expect(formatCompactReasoningChipLabel('默认', '默认')).toBe('')
    expect(formatCompactReasoningChipLabel('預設', '預設')).toBe('')
    expect(formatCompactReasoningChipLabel('High', '默认')).toBe('High')
    expect(formatCompactReasoningChipLabel('Medium')).toBe('Medium')
  })

  it('renders ghost pill history button with text and marks + 新对话 as current on empty session', () => {
    const onOpenSessions = vi.fn()
    const onNewSession = vi.fn()
    const { rerender } = render(
      <MemoryRouter>
        <AgentChatChrome
          onAssistantSwitched={vi.fn()}
          onNewSession={onNewSession}
          onOpenSessions={onOpenSessions}
          isNewEmptySession={true}
        />
      </MemoryRouter>
    )

    const historyBtn = screen.getByRole('button', { name: '历史记录' })
    expect(historyBtn).toHaveTextContent('历史记录')
    expect(historyBtn).toHaveAttribute('title', '历史记录')

    const newBtn = screen.getByRole('button', { name: '新对话' })
    expect(newBtn).toHaveAttribute('aria-current', 'page')

    rerender(
      <MemoryRouter>
        <AgentChatChrome
          onAssistantSwitched={vi.fn()}
          onNewSession={onNewSession}
          onOpenSessions={onOpenSessions}
          isNewEmptySession={false}
        />
      </MemoryRouter>
    )
    expect(screen.getByRole('button', { name: '新对话' })).not.toHaveAttribute('aria-current')
  })

  it('defines all new agent.chat keys across zh, zh-TW, en, and ja locales', () => {
    const requiredKeys = [
      'history_button',
      'empty_partner_presence',
      'empty_partner_presence_generic',
      'starter_today',
      'starter_mood',
      'starter_diary',
      'quick_resume_title',
      'view_all_sessions'
    ]
    for (const locale of TEST_LOCALE_CODES) {
      const catalog = readLocaleCatalog('', locale)
      for (const key of requiredKeys) {
        expect(typeof catalog?.agent?.chat?.[key], `${locale}: agent.chat.${key}`).toBe('string')
        expect(catalog.agent.chat[key].trim().length).toBeGreaterThan(0)
      }
    }
  })
})
