import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  clearCachedKeepsakes,
  type BaiShouCloudAccountKeepsakesDto,
  type BaiShouCloudSessionStateDto,
  type BaiShouCloudUserTitleDto
} from '@baishou/shared'

const mockT = (_key: string, fallback?: string, opts?: Record<string, unknown>) => {
  let out = fallback ?? _key
  if (opts) {
    for (const [k, v] of Object.entries(opts)) {
      out = out.replaceAll(`{{${k}}}`, String(v))
    }
  }
  return out
}

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: mockT
    })
  }
})

vi.mock('@baishou/ui', () => ({
  useToast: () => ({
    showSuccess: vi.fn(),
    showError: vi.fn(),
    showInfo: vi.fn(),
    showWarning: vi.fn()
  }),
  Button: ({
    children,
    isLoading,
    disabled,
    ...rest
  }: React.ButtonHTMLAttributes<HTMLButtonElement> & {
    isLoading?: boolean
    variant?: string
    size?: string
  }) => (
    <button {...rest} disabled={Boolean(disabled || isLoading)}>
      {children}
    </button>
  ),
  Input: React.forwardRef<
    HTMLInputElement,
    React.InputHTMLAttributes<HTMLInputElement> & { fieldSize?: string }
  >(function MockInput({ fieldSize: _fieldSize, ...rest }, ref) {
    return <input ref={ref} {...rest} />
  }),
  Modal: ({
    isOpen,
    title,
    children
  }: {
    isOpen?: boolean
    title?: React.ReactNode
    children?: React.ReactNode
  }) =>
    isOpen ? (
      <div role="dialog">
        <div>{title}</div>
        <div>{children}</div>
      </div>
    ) : null,
  SegmentedControl: <T extends string>({
    value,
    options,
    onChange
  }: {
    value: T
    options: ReadonlyArray<{ value: T; label: React.ReactNode }>
    onChange: (next: T) => void
  }) => (
    <div>
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          aria-pressed={opt.value === value}
          onClick={() => onChange(opt.value)}
        >
          {opt.label}
        </button>
      ))}
    </div>
  )
}))

import { OfficialCloudAccountHeader } from '../OfficialCloudAccountHeader'
import { OfficialCloudKeepsakeModal } from '../OfficialCloudKeepsakeModal'

const here = dirname(fileURLToPath(import.meta.url))
const officialCloudDir = join(here, '..')

describe('Desktop Official Cloud Keepsake Book v2 (Ex Libris, Stamp, SWR 0ms Cache & Pagination)', () => {
  afterEach(() => {
    clearCachedKeepsakes()
    cleanup()
    vi.restoreAllMocks()
  })

  it('shows leather-brown Keepsake button for free logged-in accounts and displays pure_white_promise badge beside nickname', () => {
    const freeSession: BaiShouCloudSessionStateDto = {
      apiBaseUrl: 'https://sync.foxletters.com',
      loggedIn: true,
      unlocked: false,
      deviceId: 'desktop-dev-1',
      subscriptionStatus: 'inactive',
      user: {
        id: 'free-user-1',
        email: 'free@example.com',
        nickname: 'FreeUser',
        avatarUrl: null,
        hasE2eeMasterKey: false,
        equippedTitle: {
          id: 't-pure',
          label: '纯白的约定',
          stylePreset: 'pure',
          description: '守护初见时那份纯白无瑕的约定',
          grantedAt: '2026-12-01T00:00:00.000Z',
          i18nKey: 'pure_white_promise'
        }
      }
    }

    render(
      <OfficialCloudAccountHeader
        session={freeSession}
        overview={null}
        keyStatus={null}
        refreshing={false}
        onRefreshAll={vi.fn()}
        onLoggedOut={vi.fn()}
      />
    )

    expect(screen.getByTestId('official-cloud-keepsake-btn')).toBeTruthy()
    const headerBadge = screen.getByTestId('official-cloud-header-title-badge')
    expect(headerBadge.textContent).toContain('纯白的约定')
    expect(headerBadge.getAttribute('data-style-preset')).toBe('pure')
  })

  it('renders Ex Libris bookplate, commemorative postmark stamps, redeem vs order labels, pagination, and 0ms SWR cache hit on reopen', async () => {
    const sampleTitle: BaiShouCloudUserTitleDto = {
      id: 'title-pure-1',
      label: '纯白的约定',
      stylePreset: 'pure',
      description: '守护初见时那份纯白无瑕的约定',
      grantedAt: '2026-12-02T00:00:00.000Z',
      i18nKey: 'pure_white_promise'
    }
    const page1Payload: BaiShouCloudAccountKeepsakesDto = {
      equippedTitleId: null,
      titles: [sampleTitle],
      redeemedTickets: [
        {
          id: 'tk-1',
          codeMasked: 'BS-9ZTJ-****-AJC5',
          plainCode: 'BS-9ZTJ-FULL-AJC5',
          planId: 'sakura_yearly',
          durationDays: 365,
          adminMessage: '愿岁岁常欢愉',
          userNote: null,
          redeemedAt: '2026-12-02T10:00:00.000Z',
          ticketKind: 'redeem_code'
        },
        {
          id: 'order:ord-wechat-1',
          codeMasked: 'ORDER-ABCD1234',
          plainCode: 'BS20261202ABCD1234',
          planId: 'serene_monthly',
          durationDays: 31,
          adminMessage: null,
          userNote: '微信直购纪念',
          redeemedAt: '2026-12-02T11:00:00.000Z',
          ticketKind: 'payment_order'
        }
      ],
      ticketsPagination: {
        page: 1,
        pageSize: 10,
        total: 12,
        totalPages: 2
      }
    }
    const page2Payload: BaiShouCloudAccountKeepsakesDto = {
      equippedTitleId: null,
      titles: [sampleTitle],
      redeemedTickets: [
        {
          id: 'tk-page2',
          codeMasked: 'BS-P222-****-9999',
          plainCode: 'BS-P222-FULL-9999',
          planId: 'breeze_monthly',
          durationDays: 31,
          adminMessage: null,
          userNote: '第二页珍藏',
          redeemedAt: '2026-11-20T10:00:00.000Z',
          ticketKind: 'redeem_code'
        }
      ],
      ticketsPagination: {
        page: 2,
        pageSize: 10,
        total: 12,
        totalPages: 2
      }
    }

    let resolveBackgroundRevalidate: ((val: BaiShouCloudAccountKeepsakesDto) => void) | null = null
    const getKeepsakes = vi
      .fn()
      .mockResolvedValueOnce(page1Payload)
      .mockResolvedValueOnce(page2Payload)
      .mockImplementationOnce(
        () =>
          new Promise<BaiShouCloudAccountKeepsakesDto>((resolve) => {
            resolveBackgroundRevalidate = resolve
          })
      )
    const updateKeepsakeTicketNote = vi.fn().mockResolvedValue({
      id: 'tk-1',
      userNote: '纪念我们的第一个冬天'
    })
    const equipTitle = vi
      .fn()
      .mockResolvedValueOnce({ equippedTitleId: 'title-pure-1', equippedTitle: sampleTitle })
      .mockResolvedValueOnce({ equippedTitleId: null, equippedTitle: null })

    ;(window as unknown as { api: unknown }).api = {
      baishouCloud: {
        getKeepsakes,
        updateKeepsakeTicketNote,
        equipTitle
      }
    }

    const onEquippedChanged = vi.fn()
    const { rerender } = render(
      <OfficialCloudKeepsakeModal
        isOpen
        userId="user-1"
        accountNickname="Alice"
        createdAt="2026-10-04T12:00:00.000Z"
        onClose={vi.fn()}
        onEquippedChanged={onEquippedChanged}
      />
    )

    await waitFor(() => {
      expect(screen.getByTestId('keepsake-ticket-tk-1')).toBeTruthy()
    })
    expect(screen.queryByText('我的纪念册')).toBeNull()
    expect(getKeepsakes).toHaveBeenCalledWith({ page: 1, pageSize: 10 })

    // Ex Libris bookplate displays inscription, nickname, first-met date & total counts
    const exLibris = screen.getByTestId('keepsake-ex-libris')
    expect(exLibris.textContent).toContain('EX LIBRIS · KEEPSAKE')
    expect(exLibris.textContent).toContain('Alice 的纪念册')
    expect(exLibris.textContent).toMatch(/初见于 2026\.10\.0[345]/)
    expect(exLibris.textContent).toContain('已珍藏 12 张票根 · 1 枚称号')

    // Commemorative stamps & redeem_code vs payment_order distinction
    expect(screen.getByTestId('keepsake-ticket-stamp-tk-1').textContent).toContain('纪念核销')
    expect(screen.getByTestId('keepsake-ticket-stamp-order:ord-wechat-1').textContent).toContain(
      '订阅纪念'
    )
    expect(screen.getByText('礼赠兑换')).toBeTruthy()
    expect(screen.getByText('订阅订单')).toBeTruthy()

    // Masked by default; click eye icon to reveal plainCode
    expect(screen.getByTestId('keepsake-ticket-code-tk-1').textContent).toBe('BS-9ZTJ-****-AJC5')
    fireEvent.click(screen.getByTestId('keepsake-ticket-toggle-tk-1'))
    expect(screen.getByTestId('keepsake-ticket-code-tk-1').textContent).toBe('BS-9ZTJ-FULL-AJC5')

    // Add and save personal note (updates SWR cache too)
    fireEvent.click(screen.getByTestId('keepsake-ticket-note-add-tk-1'))
    fireEvent.change(screen.getByTestId('keepsake-ticket-note-input-tk-1'), {
      target: { value: '纪念我们的第一个冬天' }
    })
    fireEvent.click(screen.getByTestId('keepsake-ticket-note-save-tk-1'))

    await waitFor(() => {
      expect(updateKeepsakeTicketNote).toHaveBeenCalledWith({
        ticketId: 'tk-1',
        userNote: '纪念我们的第一个冬天'
      })
      expect(screen.getByText('纪念我们的第一个冬天')).toBeTruthy()
    })

    // Pagination to page 2
    expect(screen.getByTestId('keepsake-pagination').textContent).toContain(
      '第 1 / 2 页（共 12 张）'
    )
    fireEvent.click(screen.getByTestId('keepsake-page-next'))
    await waitFor(() => {
      expect(getKeepsakes).toHaveBeenCalledWith({ page: 2, pageSize: 10 })
      expect(screen.getByTestId('keepsake-ticket-tk-page2')).toBeTruthy()
    })

    // Switch to Permanent Titles showcase tab and equip -> unequip
    fireEvent.click(screen.getByText('永久称号 (1)'))
    expect(screen.getByTestId('keepsake-title-pedestal-title-pure-1')).toBeTruthy()
    expect(screen.getByText('守护初见时那份纯白无瑕的约定')).toBeTruthy()

    fireEvent.click(screen.getByTestId('keepsake-title-equip-title-pure-1'))
    await waitFor(() => {
      expect(equipTitle).toHaveBeenCalledWith({ titleId: 'title-pure-1' })
      expect(onEquippedChanged).toHaveBeenCalledWith(sampleTitle)
    })
    expect(screen.queryByTestId('keepsake-ex-libris-badge')).toBeNull()

    fireEvent.click(screen.getByTestId('keepsake-title-equip-title-pure-1'))
    await waitFor(() => {
      expect(equipTitle).toHaveBeenCalledWith({ titleId: null })
      expect(onEquippedChanged).toHaveBeenCalledWith(null)
    })

    // Close modal -> Reopen modal on page 1: must render cached data on frame 0 with ZERO loading flash!
    rerender(
      <OfficialCloudKeepsakeModal
        isOpen={false}
        userId="user-1"
        accountNickname="Alice"
        createdAt="2026-10-04T12:00:00.000Z"
        onClose={vi.fn()}
      />
    )
    fireEvent.click(document.body)

    rerender(
      <OfficialCloudKeepsakeModal
        isOpen
        userId="user-1"
        accountNickname="Alice"
        createdAt="2026-10-04T12:00:00.000Z"
        onClose={vi.fn()}
      />
    )
    // Switch back to tickets tab if still on titles tab
    fireEvent.click(screen.getByText('纪念票根 (12)'))
    // Must immediately render cached ticket & saved note while background revalidate promise is still pending!
    expect(screen.queryByTestId('keepsake-loading-state')).toBeNull()
    expect(screen.getByText('纪念我们的第一个冬天')).toBeTruthy()

    resolveBackgroundRevalidate?.(page1Payload)
    await waitFor(() => {
      expect(getKeepsakes).toHaveBeenCalledTimes(3)
    })
  })

  it('uses @baishou/ui Button without raw <button> or sakura pink in keepsake book components', () => {
    const files = [
      'OfficialCloudKeepsakeModal.tsx',
      'OfficialCloudKeepsakeTicketCard.tsx',
      'KeepsakeExLibrisCard.tsx',
      'KeepsakeTitleShowcaseCard.tsx'
    ]
    for (const name of files) {
      const src = readFileSync(join(officialCloudDir, name), 'utf8')
      expect(src, `${name} must not use raw <button>`).not.toContain('<button')
      expect(src, `${name} must not import Flower2`).not.toContain('Flower2')
    }
    const modalCss = readFileSync(
      join(officialCloudDir, 'OfficialCloudKeepsakeModal.module.css'),
      'utf8'
    )
    expect(modalCss).toContain('--keepsake-bookplate-bg')
    expect(modalCss).toContain('--keepsake-leather-accent')
    expect(modalCss).not.toContain('--season-sakura-icon')
    const cardsCss = readFileSync(
      join(officialCloudDir, 'OfficialCloudKeepsakeCards.module.css'),
      'utf8'
    )
    const titleShowcaseCss = readFileSync(
      join(officialCloudDir, 'KeepsakeTitleShowcaseCard.module.css'),
      'utf8'
    )
    expect(cardsCss).toMatch(/\.ticketCard\s*\{[^}]*flex-shrink:\s*0;/s)
    expect(cardsCss).toMatch(/\.noteTextarea\s*\{[^}]*box-sizing:\s*border-box;/s)
    expect(modalCss).toMatch(/\.exLibrisCard\s*\{[^}]*flex-shrink:\s*0;/s)
    expect(modalCss).toMatch(/\.tabRow\s*\{[^}]*flex-shrink:\s*0;/s)
    expect(titleShowcaseCss).toMatch(/\.titleShowcaseCard\s*\{[^}]*flex-shrink:\s*0;/s)
    expect(cardsCss).toMatch(
      /\.adminQuoteText\s*\{[^}]*font-style:\s*italic;[^}]*color:\s*var\(--text-secondary\);/s
    )
    expect(titleShowcaseCss).toMatch(
      /\.titleDesc\s*\{[^}]*font-style:\s*italic;[^}]*color:\s*var\(--text-secondary\);/s
    )
  })

  it('optimistically updates OfficialCloudAccountHeader badge while overview refresh is still in-flight and renders updated empty ticket hint', async () => {
    const pureTitle: BaiShouCloudUserTitleDto = {
      id: 't-pure-opt',
      label: '纯白的约定',
      stylePreset: 'pure',
      description: '守护初见时那份纯白无瑕的约定',
      grantedAt: '2026-12-01T00:00:00.000Z',
      i18nKey: 'pure_white_promise'
    }
    const emptyTicketKeepsakes: BaiShouCloudAccountKeepsakesDto = {
      equippedTitleId: null,
      titles: [pureTitle],
      redeemedTickets: []
    }
    ;(window as unknown as { api: unknown }).api = {
      baishouCloud: {
        getKeepsakes: vi.fn().mockResolvedValue(emptyTicketKeepsakes),
        equipTitle: vi.fn().mockResolvedValue({
          equippedTitleId: pureTitle.id,
          equippedTitle: pureTitle
        })
      }
    }

    const session: BaiShouCloudSessionStateDto = {
      apiBaseUrl: 'https://sync.foxletters.com',
      loggedIn: true,
      unlocked: true,
      deviceId: 'desktop-dev-opt',
      user: {
        id: 'u-opt',
        email: 'alice@example.com',
        nickname: 'Alice',
        avatarUrl: 'data:image/webp;base64,AAAA',
        hasE2eeMasterKey: true,
        equippedTitle: null
      }
    }
    const staleOverview = {
      user: {
        id: 'u-opt',
        email: 'alice@example.com',
        nickname: 'Alice',
        avatarUrl: 'data:image/webp;base64,AAAA',
        hasE2eeMasterKey: true,
        createdAt: '2026-12-01T00:00:00.000Z',
        equippedTitle: null
      },
      subscription: null,
      activeDeviceCount: 1
    }
    const onRefreshAll = vi.fn()

    const { rerender } = render(
      <OfficialCloudAccountHeader
        session={session}
        overview={staleOverview}
        keyStatus={null}
        refreshing={false}
        onRefreshAll={onRefreshAll}
        onLoggedOut={vi.fn()}
      />
    )

    expect(screen.queryByTestId('official-cloud-header-title-badge')).toBeNull()
    fireEvent.click(screen.getByTestId('official-cloud-keepsake-btn'))

    await waitFor(() => {
      expect(screen.getByTestId('keepsake-tickets-empty').textContent).toContain(
        '每一张票根都会自动印上日期纪念章，并可随时添加你的私人备注'
      )
    })

    fireEvent.click(screen.getByText('永久称号 (1)'))
    fireEvent.click(screen.getByTestId('keepsake-title-equip-t-pure-opt'))

    await waitFor(() => {
      expect(onRefreshAll).toHaveBeenCalledTimes(1)
      // Even before staleOverview finishes refreshing from server, header badge responds optimistically!
      expect(screen.getByTestId('official-cloud-header-title-badge').textContent).toContain(
        '纯白的约定'
      )
    })

    // Once server overview arrives, header stays seamlessly aligned with server truth
    rerender(
      <OfficialCloudAccountHeader
        session={{ ...session, user: { ...session.user!, equippedTitle: pureTitle } }}
        overview={{
          ...staleOverview,
          user: { ...staleOverview.user, equippedTitle: pureTitle }
        }}
        keyStatus={null}
        refreshing={false}
        onRefreshAll={onRefreshAll}
        onLoggedOut={vi.fn()}
      />
    )
    expect(screen.getByTestId('official-cloud-header-title-badge').textContent).toContain(
      '纯白的约定'
    )
  })
})
