import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readLocaleCatalog } from '@baishou/shared/testing'
import {
  WEB_APP_BRAND_ICON_SRC,
  resolveDesktopUserAvatarSrc
} from '@baishou/ui/desktop/user-avatar.util'
import { DESKTOP_BUILTIN_USER_AVATAR_URLS } from '@baishou/ui/desktop/builtin-user-avatar.sources'
import type { TFunction } from 'i18next'
import { buildSidebarNavItems } from '../sidebar-nav-catalog'
import { extractUserMonogram, resolveSidebarUserAvatar } from '../sidebar-user-avatar'
import { Sidebar } from '../index'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = join(here, '../../../../../../../..')

interface MockProfileState {
  nickname?: string
  avatarPath?: string | null
  avatarFileMissing?: boolean
}

let mockProfile: MockProfileState | null = {
  nickname: 'Demo',
  avatarPath: 'builtin-user:user-preset-6',
  avatarFileMissing: false
}
const mockLoadProfile = vi.fn()
const mockShowWarning = vi.fn()

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (_key: string, fallback?: string) => fallback ?? _key
    })
  }
})

vi.mock('@baishou/store', () => ({
  useUserProfileStore: (
    selector: (state: { profile: MockProfileState | null; loadProfile: () => void }) => unknown
  ) => selector({ profile: mockProfile, loadProfile: mockLoadProfile }),
  useSettingsStore: (
    selector: (state: { agentBehavior?: { restoreLastSessionOnReturn?: boolean } }) => unknown
  ) => selector({ agentBehavior: { restoreLastSessionOnReturn: true } })
}))

vi.mock('@baishou/ui', () => ({
  ImagePreview: ({ src, alt, className }: { src: string; alt: string; className?: string }) => (
    <img src={src} alt={alt} className={className} data-testid="sidebar-brand-logo" />
  ),
  useToast: () => ({
    showWarning: mockShowWarning,
    showSuccess: vi.fn(),
    showError: vi.fn(),
    showInfo: vi.fn()
  })
}))

vi.mock('../SidebarManageModal', () => ({
  SidebarManageModal: () => null
}))

describe('Sidebar unified local user avatar resolution', () => {
  beforeEach(() => {
    localStorage.clear()
    mockLoadProfile.mockClear()
    mockShowWarning.mockClear()
    mockProfile = {
      nickname: 'Demo',
      avatarPath: 'builtin-user:user-preset-6',
      avatarFileMissing: false
    }
  })

  afterEach(() => {
    cleanup()
  })

  it('extracts clean user monograms across English, CJK, emoji, and empty nicknames', () => {
    expect(extractUserMonogram('Demo', '我')).toBe('D')
    expect(extractUserMonogram('  demo  ', '我')).toBe('D')
    expect(extractUserMonogram('小满', '我')).toBe('小')
    expect(extractUserMonogram('🦊Fox', '我')).toBe('🦊')
    expect(extractUserMonogram('   ', '我')).toBe('我')
    expect(extractUserMonogram(null, 'U')).toBe('U')
  })

  it('always resolves sidebar user avatar identically to ProfileSettingsCard (default, builtin presets, custom, data/https, and missing file fallback)', () => {
    for (const defaultLike of [null, undefined, '', 'default']) {
      expect(resolveSidebarUserAvatar({ avatarPath: defaultLike })).toEqual({
        src: WEB_APP_BRAND_ICON_SRC,
        fallbackSrc: WEB_APP_BRAND_ICON_SRC
      })
    }

    expect(resolveSidebarUserAvatar({ avatarPath: 'builtin-user:user-preset-6' })).toEqual({
      src: DESKTOP_BUILTIN_USER_AVATAR_URLS['user-preset-6'],
      fallbackSrc: WEB_APP_BRAND_ICON_SRC
    })

    expect(
      resolveSidebarUserAvatar({ avatarPath: 'builtin-assistant:assistant-preset-6' })
    ).toEqual({
      src: DESKTOP_BUILTIN_USER_AVATAR_URLS['user-preset-6'],
      fallbackSrc: WEB_APP_BRAND_ICON_SRC
    })

    for (const custom of [
      'avatars/custom-user.png',
      'local:///Users/Demo/avatars/user_avatar_1.png',
      'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
      'https://cloud.baishou.ai/avatars/u1.webp'
    ]) {
      expect(resolveSidebarUserAvatar({ avatarPath: custom })).toEqual({
        src: resolveDesktopUserAvatarSrc(custom),
        fallbackSrc: WEB_APP_BRAND_ICON_SRC
      })
    }

    expect(
      resolveSidebarUserAvatar({
        avatarPath: 'avatars/custom-user.png',
        avatarFileMissing: true
      })
    ).toEqual({
      src: WEB_APP_BRAND_ICON_SRC,
      fallbackSrc: WEB_APP_BRAND_ICON_SRC
    })
  })

  it('renders local user avatar image directly in Sidebar and falls back to WEB_APP_BRAND_ICON_SRC on error', () => {
    const { rerender } = render(
      <MemoryRouter initialEntries={['/chat']}>
        <Sidebar />
      </MemoryRouter>
    )

    const initialImg = screen.getByTestId('sidebar-user-avatar-img') as HTMLImageElement
    expect(initialImg.getAttribute('src')).toBe(DESKTOP_BUILTIN_USER_AVATAR_URLS['user-preset-6'])
    expect(initialImg.getAttribute('alt')).toBe('Demo')

    mockProfile = {
      nickname: 'Demo',
      avatarPath: 'avatars/demo-custom.png',
      avatarFileMissing: false
    }
    rerender(
      <MemoryRouter initialEntries={['/chat']}>
        <Sidebar />
      </MemoryRouter>
    )

    const customImg = screen.getByTestId('sidebar-user-avatar-img') as HTMLImageElement
    expect(customImg.getAttribute('src')).toBe('local://avatars/demo-custom.png')

    fireEvent.error(customImg)
    expect(customImg.getAttribute('src')).toBe(WEB_APP_BRAND_ICON_SRC)
  })
})

describe('Sidebar navigation semantic clarity & surface elevation', () => {
  afterEach(() => {
    cleanup()
    localStorage.clear()
  })

  it('disambiguates periodic summaries and AI memory across all 4 locales', () => {
    const i18nRoot = join(repoRoot, 'packages/shared/src/i18n')
    const expected: Record<
      'zh' | 'zh-TW' | 'en' | 'ja',
      { summary: string; memory: string; fallback: string }
    > = {
      zh: { summary: '周期总结', memory: 'AI 记忆', fallback: '我' },
      'zh-TW': { summary: '週期總結', memory: 'AI 記憶', fallback: '我' },
      en: { summary: 'Summaries', memory: 'AI Memory', fallback: 'U' },
      ja: { summary: '定期まとめ', memory: 'AI メモリ', fallback: '私' }
    }

    for (const locale of ['zh', 'zh-TW', 'en', 'ja'] as const) {
      const catalog = readLocaleCatalog(i18nRoot, locale) as {
        nav: { summary: string; memory: string }
        sidebar: { user_monogram_fallback: string }
      }
      expect(catalog.nav.summary).toBe(expected[locale].summary)
      expect(catalog.nav.memory).toBe(expected[locale].memory)
      expect(catalog.sidebar.user_monogram_fallback).toBe(expected[locale].fallback)

      const items = buildSidebarNavItems(((key: string, fallback?: string) => {
        if (key === 'nav.summary') return catalog.nav.summary
        if (key === 'nav.memory') return catalog.nav.memory
        return fallback ?? key
      }) as unknown as TFunction)
      expect(items.summary.label).toBe(expected[locale].summary)
      expect(items.memory.label).toBe(expected[locale].memory)
    }

    render(
      <MemoryRouter initialEntries={['/chat']}>
        <Sidebar />
      </MemoryRouter>
    )
    expect(screen.getByText('周期总结')).toBeTruthy()
    expect(screen.getByText('AI 记忆')).toBeTruthy()
    expect(screen.queryByText('回忆')).toBeNull()
  })

  it('defines unified stone-paper sidebar ground, seamless transparent user capsule, and 240px width parity with settings sidebar', () => {
    const css = readFileSync(join(here, '../Sidebar.module.css'), 'utf8')
    const settingsCss = readFileSync(
      join(here, '../../../features/settings/SettingsPage.css'),
      'utf8'
    )
    expect(css).toContain('--sidebar-bg: var(--bg-canvas-mist);')
    expect(css).toContain('width: var(--app-sidebar-width);')
    expect(settingsCss).toMatch(/\.settings-sidebar\s*\{[^}]*width:\s*var\(--app-sidebar-width\);/s)
    expect(settingsCss).toMatch(/\.settings-sidebar\s*\{[^}]*box-sizing:\s*border-box;/s)
    expect(css).toContain('--sidebar-border: var(--border-paper-hairline);')
    expect(css).toContain('--sidebar-hover-bg: var(--bg-sidebar-hover);')
    expect(css).toContain('--sidebar-footer-bg: transparent;')
    expect(css).not.toContain('color-mix(in srgb, var(--color-primary) 9%')
    expect(css).not.toContain('color-mix(in srgb, var(--bg-surface-paper) 42%')
    expect(css).toContain('--sidebar-active-bg: var(--bg-surface-paper);')
    expect(css).toContain('--sidebar-active-hover-bg: var(--bg-surface-raised);')
    expect(css).toContain('--sidebar-active-shadow: var(--shadow-sm);')
    const userCardBlock = css.match(/\.userCard\s*\{[^}]*\}/s)?.[0] ?? ''
    expect(userCardBlock).toContain('background-color: transparent;')
    expect(userCardBlock).toContain('border-radius: var(--radius-control);')
    expect(userCardBlock).not.toContain('border-top:')
    expect(css).not.toContain("[data-theme='dark']")
    expect(css).toContain('.avatarCustom')
  })
})
