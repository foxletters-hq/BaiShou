import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readLocaleCatalog } from '@baishou/shared/testing'
import { ALL_SIDEBAR_NAV_IDS, getDefaultHiddenNavIds } from '../sidebar-nav-catalog'
import { SidebarManageModal } from '../SidebarManageModal'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = join(here, '../../../../../../../..')

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (_key: string, fallback?: string) => fallback ?? _key
    })
  }
})

describe('SidebarManageModal tactile surface & interactions', () => {
  afterEach(() => {
    cleanup()
  })

  it('renders nothing when closed and renders header, grouped tactile cards, and footer actions when open', () => {
    const onClose = vi.fn()
    const onToggle = vi.fn()
    const onRestoreDefaults = vi.fn()
    const defaultHidden = getDefaultHiddenNavIds()

    const { rerender } = render(
      <SidebarManageModal
        isOpen={false}
        hiddenItems={defaultHidden}
        onClose={onClose}
        onToggle={onToggle}
        onRestoreDefaults={onRestoreDefaults}
      />
    )
    expect(screen.queryByRole('dialog')).toBeNull()

    rerender(
      <SidebarManageModal
        isOpen
        hiddenItems={defaultHidden}
        onClose={onClose}
        onToggle={onToggle}
        onRestoreDefaults={onRestoreDefaults}
      />
    )

    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByRole('heading', { name: '自定义侧边栏' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: '日记与回忆' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: '常规' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'AI 与模型' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: '同步与数据' })).toBeTruthy()

    const checkboxes = screen.getAllByRole('checkbox')
    expect(checkboxes.length).toBe(ALL_SIDEBAR_NAV_IDS.length)

    const diaryBtn = screen.getByRole('checkbox', { name: '日记' })
    const mcpBtn = screen.getByRole('checkbox', { name: 'MCP 服务' })
    const cloudBtn = screen.getByRole('checkbox', { name: '官方云同步' })
    expect(diaryBtn.getAttribute('aria-checked')).toBe('true')
    expect(mcpBtn.getAttribute('aria-checked')).toBe('false')
    expect(cloudBtn.getAttribute('aria-checked')).toBe('false')

    fireEvent.click(mcpBtn)
    expect(onToggle).toHaveBeenCalledWith('mcp')

    fireEvent.click(screen.getByRole('button', { name: '恢复默认' }))
    expect(onRestoreDefaults).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    expect(onClose).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: '完成' }))
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('provides localized sidebar.restore_defaults across all 4 locales', () => {
    const i18nRoot = join(repoRoot, 'packages/shared/src/i18n')
    const expected: Record<'zh' | 'zh-TW' | 'en' | 'ja', string> = {
      zh: '恢复默认',
      'zh-TW': '恢復預設值',
      en: 'Restore Defaults',
      ja: 'デフォルトに戻す'
    }

    for (const locale of ['zh', 'zh-TW', 'en', 'ja'] as const) {
      const catalog = readLocaleCatalog(i18nRoot, locale) as {
        sidebar: { restore_defaults?: string }
      }
      expect(catalog.sidebar.restore_defaults).toBe(expected[locale])
    }
  })

  it('uses neutral --bg-app modal inset ground, pure-paper shell, delicate color-mix active states, and primary done button in CSS', () => {
    const css = readFileSync(join(here, '../SidebarManageModal.module.css'), 'utf8')
    expect(css).toContain('var(--bg-surface-paper)')
    expect(css).toContain('var(--bg-app)')
    expect(css).not.toContain('var(--bg-canvas-mist)')
    expect(css).toContain('var(--border-paper-hairline)')
    expect(css).toContain('min-height: 44px;')
    expect(css).toContain('color-mix(in srgb, var(--color-primary) 32%, var(--border-subtle))')
    expect(css).toContain('color-mix(in srgb, var(--color-primary) 6%, var(--bg-surface))')
    expect(css).toContain('background-color: var(--color-primary);')
    expect(css).toContain('color: var(--text-on-primary);')
    expect(css).not.toContain('[data-theme=')
    expect(css).not.toContain(':checked')
  })
})
