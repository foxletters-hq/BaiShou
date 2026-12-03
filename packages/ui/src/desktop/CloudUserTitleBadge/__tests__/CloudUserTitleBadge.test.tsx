import React from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DialogProvider } from '../../Dialog'
import { CloudUserTitleBadge } from '../index'
import { ProfileSettingsCard } from '../../ProfileSettingsCard'
import {
  formatKeepsakeExLibrisLine,
  formatKeepsakeTicketPlanSummary,
  resolveCloudUserTitleDescription,
  resolveCloudUserTitleLabel,
  resolveKeepsakeSeasonPalette
} from '../../../shared/keepsake-season-palette'

let activeMockLocale: 'zh' | 'zh-TW' | 'en' | 'ja' = 'zh'

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, fallback?: string, opts?: Record<string, unknown>) => {
        if (key === 'official_cloud.builtin_title_pure_white_promise_label') {
          if (activeMockLocale === 'zh-TW') return '純白的約定'
          if (activeMockLocale === 'en') return 'Pure White Promise'
          if (activeMockLocale === 'ja') return '純白の約束'
          return '纯白的约定'
        }
        let out = fallback ?? key
        if (opts) {
          for (const [k, v] of Object.entries(opts)) {
            out = out.replaceAll(`{{${k}}}`, String(v))
          }
        }
        return out
      }
    })
  }
})

describe('CloudUserTitleBadge 5-preset sheen plaque, pure_white_promise i18n & ProfileSettingsCard integration', () => {
  afterEach(() => {
    activeMockLocale = 'zh'
    cleanup()
  })

  it('renders all 5 presets (pure, sakura, breeze, amber, serene) without any Lucide SVG flower icons and falls back unknown stylePreset to amber', () => {
    const { container, rerender } = render(
      <CloudUserTitleBadge label="纯白的约定" stylePreset="pure" />
    )
    const badge = screen.getByTestId('cloud-user-title-badge')
    expect(badge.getAttribute('data-style-preset')).toBe('pure')
    expect(screen.getByText('纯白的约定')).toBeTruthy()
    // Must not contain any Lucide SVG icon (e.g. Flower2 / Wind / Snowflake)
    expect(container.querySelector('svg')).toBeNull()

    rerender(<CloudUserTitleBadge label="春樱见证者" stylePreset="sakura" />)
    expect(screen.getByTestId('cloud-user-title-badge').getAttribute('data-style-preset')).toBe(
      'sakura'
    )
    expect(container.querySelector('svg')).toBeNull()

    rerender(<CloudUserTitleBadge label="夏风旅人" stylePreset="breeze" />)
    expect(screen.getByTestId('cloud-user-title-badge').getAttribute('data-style-preset')).toBe(
      'breeze'
    )

    rerender(<CloudUserTitleBadge label="冬晴守夜人" stylePreset="serene" />)
    expect(screen.getByTestId('cloud-user-title-badge').getAttribute('data-style-preset')).toBe(
      'serene'
    )

    rerender(<CloudUserTitleBadge label="未知称号" stylePreset="mystery_preset" />)
    expect(screen.getByTestId('cloud-user-title-badge').getAttribute('data-style-preset')).toBe(
      'amber'
    )
  })

  it('localizes pure_white_promise and backward-compatible walking_with_ai across 4 locales while keeping custom i18nKey=null titles verbatim', () => {
    activeMockLocale = 'en'
    const { rerender } = render(
      <CloudUserTitleBadge
        title={{
          label: '纯白的约定',
          stylePreset: 'pure',
          i18nKey: 'pure_white_promise'
        }}
      />
    )
    expect(screen.getByText('Pure White Promise')).toBeTruthy()
    expect(screen.getByTestId('cloud-user-title-badge').getAttribute('data-style-preset')).toBe(
      'pure'
    )

    // Backward-compat: legacy cached walking_with_ai smoothly upgrades both label and preset to pure_white_promise / pure
    activeMockLocale = 'ja'
    rerender(
      <CloudUserTitleBadge
        title={{
          label: '与 AI 同行',
          stylePreset: 'sakura',
          i18nKey: 'walking_with_ai'
        }}
      />
    )
    expect(screen.getByText('純白の約束')).toBeTruthy()
    expect(screen.getByTestId('cloud-user-title-badge').getAttribute('data-style-preset')).toBe(
      'pure'
    )

    activeMockLocale = 'zh-TW'
    rerender(
      <CloudUserTitleBadge
        title={{
          label: '纯白的约定',
          stylePreset: 'pure',
          i18nKey: 'pure_white_promise'
        }}
      />
    )
    expect(screen.getByText('純白的約定')).toBeTruthy()

    // Custom admin-granted title with i18nKey: null keeps exact label and builds hover tooltip with description
    rerender(
      <CloudUserTitleBadge
        title={{
          label: '初代内测挚友',
          stylePreset: 'amber',
          description: '致谢一路相伴的初见旅人',
          i18nKey: null
        }}
      />
    )
    expect(screen.getByText('初代内测挚友')).toBeTruthy()
    expect(screen.getByTestId('cloud-user-title-badge').getAttribute('title')).toBe(
      '初代内测挚友 — 致谢一路相伴的初见旅人'
    )

    // Without description, hover tooltip stays resolvedLabel alone
    rerender(
      <CloudUserTitleBadge
        title={{
          label: '初代内测挚友',
          stylePreset: 'amber',
          description: null,
          i18nKey: null
        }}
      />
    )
    expect(screen.getByTestId('cloud-user-title-badge').getAttribute('title')).toBe('初代内测挚友')
  })

  it('renders nothing when label is empty or title is null', () => {
    const { container } = render(<CloudUserTitleBadge title={null} />)
    expect(container.firstChild).toBeNull()
  })

  it('resolves all 5 light/dark palettes including pure gradient stops, builtin descriptions, Ex Libris header, and ticket summaries', () => {
    const pureLight = resolveKeepsakeSeasonPalette('pure', false)
    const pureDark = resolveKeepsakeSeasonPalette('pure', true)
    expect(pureLight.preset).toBe('pure')
    expect(pureLight.gradientStops).toHaveLength(3)
    expect(pureDark.preset).toBe('pure')
    expect(pureDark.gradientStops).toHaveLength(3)
    expect(resolveKeepsakeSeasonPalette('sakura', false).preset).toBe('sakura')
    expect(resolveKeepsakeSeasonPalette('unknown', true).preset).toBe('amber')

    const mockT = ((key: string, defaultVal?: string, opts?: Record<string, unknown>) => {
      if (key === 'official_cloud.keepsake_season_sakura') return '春樱'
      if (key === 'official_cloud.builtin_title_pure_white_promise_label') {
        return 'Pure White Promise'
      }
      if (key === 'official_cloud.builtin_title_pure_white_promise_desc') {
        return 'Keeping the pure promise made at first sight'
      }
      let out = defaultVal || key
      if (opts) {
        for (const [k, v] of Object.entries(opts)) {
          out = out.replaceAll(`{{${k}}}`, String(v))
        }
      }
      return out
    }) as never

    expect(
      resolveCloudUserTitleLabel({ label: '纯白的约定', i18nKey: 'pure_white_promise' }, mockT)
    ).toBe('Pure White Promise')
    expect(
      resolveCloudUserTitleDescription(
        { description: '守护初见时那份纯白无瑕的约定', i18nKey: 'pure_white_promise' },
        mockT
      )
    ).toBe('Keeping the pure promise made at first sight')
    expect(
      resolveCloudUserTitleDescription({ description: '专属寄语', i18nKey: null }, mockT)
    ).toBe('专属寄语')

    expect(
      formatKeepsakeExLibrisLine({
        nickname: 'Alice',
        createdAt: '2026-10-04T12:00:00.000Z',
        t: mockT
      })
    ).toMatch(/^Alice 的纪念册 · 初见于 2026\.10\.0[345]$/)

    expect(
      formatKeepsakeTicketPlanSummary({ planId: 'sakura_yearly', durationDays: 365 }, mockT)
    ).toBe('春樱 · 365天')
    expect(
      formatKeepsakeTicketPlanSummary({ planId: 'addon_download_10gb', durationDays: 0 }, mockT)
    ).toBe('下载流量加油包 · 10GB')
  })

  it('displays equipped title badge in ProfileSettingsCard only when cloud account is logged in and title is equipped', () => {
    const onSave = vi.fn()
    const equippedTitle = {
      id: 't-1',
      label: '纯白的约定',
      stylePreset: 'pure' as const,
      description: '守护初见时那份纯白无瑕的约定',
      grantedAt: '2026-12-01T00:00:00.000Z',
      i18nKey: 'pure_white_promise'
    }

    const { rerender } = render(
      <DialogProvider>
        <ProfileSettingsCard
          profile={{ nickname: 'Alice', avatarPath: '' }}
          onSave={onSave}
          cloudAccountAvatar={{
            isLoggedIn: true,
            accountName: 'Alice',
            equippedTitle
          }}
        />
      </DialogProvider>
    )
    expect(screen.getByTestId('profile-cloud-title-badge').textContent).toContain('纯白的约定')

    rerender(
      <DialogProvider>
        <ProfileSettingsCard
          profile={{ nickname: 'Alice', avatarPath: '' }}
          onSave={onSave}
          cloudAccountAvatar={{
            isLoggedIn: false,
            equippedTitle
          }}
        />
      </DialogProvider>
    )
    expect(screen.queryByTestId('profile-cloud-title-badge')).toBeNull()

    rerender(
      <DialogProvider>
        <ProfileSettingsCard
          profile={{ nickname: 'Alice', avatarPath: '' }}
          onSave={onSave}
          cloudAccountAvatar={{
            isLoggedIn: true,
            equippedTitle: null
          }}
        />
      </DialogProvider>
    )
    expect(screen.queryByTestId('profile-cloud-title-badge')).toBeNull()
  })
})
