import React from 'react'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  clearCachedKeepsakes,
  getCachedKeepsakes,
  type BaiShouCloudAccountKeepsakesDto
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
  Modal: ({ isOpen, children }: { isOpen?: boolean; children?: React.ReactNode }) =>
    isOpen ? <div role="dialog">{children}</div> : null,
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

import { OfficialCloudKeepsakeModal } from '../OfficialCloudKeepsakeModal'

describe('Desktop Official Cloud Keepsake Ticket Note Save & SWR Race Protection', () => {
  afterEach(() => {
    clearCachedKeepsakes()
    cleanup()
    vi.restoreAllMocks()
  })

  it('saves paid-order and redeem ticket notes, surfaces inline save errors, and blocks stale in-flight SWR revalidation from reverting saved notes', async () => {
    const orderTicketId = 'order:00000000-0000-4000-8000-000000000401'
    const redeemTicketId = '00000000-0000-4000-8000-000000000301'
    const basePayload: BaiShouCloudAccountKeepsakesDto = {
      equippedTitleId: null,
      titles: [],
      redeemedTickets: [
        {
          id: orderTicketId,
          codeMasked: 'ORDER-8899ABCD',
          plainCode: 'BS202612038899ABCD',
          planId: 'amber_quarterly',
          durationDays: 93,
          adminMessage: null,
          userNote: null,
          redeemedAt: '2026-12-03T10:00:00.000Z',
          ticketKind: 'payment_order'
        },
        {
          id: redeemTicketId,
          codeMasked: 'BS-9ZTJ-****-AJC5',
          plainCode: 'BS-9ZTJ-FULL-AJC5',
          planId: 'sakura_yearly',
          durationDays: 365,
          adminMessage: '春樱纪念寄语',
          userNote: '旧批注',
          redeemedAt: '2026-12-02T10:00:00.000Z',
          ticketKind: 'redeem_code'
        }
      ],
      ticketsPagination: { page: 1, pageSize: 10, total: 2, totalPages: 1 }
    }

    let resolveStaleRevalidate: ((val: BaiShouCloudAccountKeepsakesDto) => void) | null = null
    const getKeepsakes = vi
      .fn()
      .mockResolvedValueOnce(basePayload)
      .mockImplementationOnce(
        () =>
          new Promise<BaiShouCloudAccountKeepsakesDto>((resolve) => {
            resolveStaleRevalidate = resolve
          })
      )
    const updateKeepsakeTicketNote = vi
      .fn()
      .mockRejectedValueOnce(new Error('网络连接超时'))
      .mockResolvedValueOnce({
        id: orderTicketId,
        userNote: '秋晓实付手账批注'
      })
      .mockResolvedValueOnce({
        id: redeemTicketId,
        userNote: null
      })

    ;(window as unknown as { api: unknown }).api = {
      baishouCloud: {
        getKeepsakes,
        updateKeepsakeTicketNote,
        equipTitle: vi.fn()
      }
    }

    const { rerender } = render(
      <OfficialCloudKeepsakeModal
        isOpen
        userId="u-race"
        accountNickname="Alice"
        onClose={vi.fn()}
      />
    )
    await waitFor(() => {
      expect(screen.getByTestId(`keepsake-ticket-${orderTicketId}`)).toBeTruthy()
    })

    // Close & reopen to trigger warm 0ms render + slow in-flight background getKeepsakes
    rerender(
      <OfficialCloudKeepsakeModal
        isOpen={false}
        userId="u-race"
        accountNickname="Alice"
        onClose={vi.fn()}
      />
    )
    rerender(
      <OfficialCloudKeepsakeModal
        isOpen
        userId="u-race"
        accountNickname="Alice"
        onClose={vi.fn()}
      />
    )

    // First save fails -> inline error shown & draft preserved
    fireEvent.click(screen.getByTestId(`keepsake-ticket-note-add-${orderTicketId}`))
    fireEvent.change(screen.getByTestId(`keepsake-ticket-note-input-${orderTicketId}`), {
      target: { value: '秋晓实付手账批注' }
    })
    fireEvent.click(screen.getByTestId(`keepsake-ticket-note-save-${orderTicketId}`))

    await waitFor(() => {
      expect(screen.getByTestId(`keepsake-ticket-note-error-${orderTicketId}`).textContent).toBe(
        '网络连接超时'
      )
    })

    // Retry save succeeds while stale background getKeepsakes is still pending
    fireEvent.click(screen.getByTestId(`keepsake-ticket-note-save-${orderTicketId}`))
    await waitFor(() => {
      expect(updateKeepsakeTicketNote).toHaveBeenLastCalledWith({
        ticketId: orderTicketId,
        userNote: '秋晓实付手账批注'
      })
      expect(screen.getByText('秋晓实付手账批注')).toBeTruthy()
    })

    // Stale background getKeepsakes resolves afterward with userNote: null -> MUST NOT revert saved note!
    await act(async () => {
      resolveStaleRevalidate?.(basePayload)
      await Promise.resolve()
    })
    expect(screen.getByText('秋晓实付手账批注')).toBeTruthy()
    expect(getCachedKeepsakes('u-race', 1)?.redeemedTickets[0]?.userNote).toBe('秋晓实付手账批注')

    // Clear existing redeem ticket note via whitespace -> sends userNote: null
    fireEvent.click(screen.getByTestId(`keepsake-ticket-note-edit-${redeemTicketId}`))
    fireEvent.change(screen.getByTestId(`keepsake-ticket-note-input-${redeemTicketId}`), {
      target: { value: '   ' }
    })
    fireEvent.click(screen.getByTestId(`keepsake-ticket-note-save-${redeemTicketId}`))
    await waitFor(() => {
      expect(updateKeepsakeTicketNote).toHaveBeenLastCalledWith({
        ticketId: redeemTicketId,
        userNote: null
      })
      expect(screen.getByTestId(`keepsake-ticket-note-add-${redeemTicketId}`)).toBeTruthy()
    })
  })

  it('handles 3 mixed tickets (redeem + WeChat + Alipay) with 200-char max, emoji/newlines, empty clear, and enforces non-shrinking ticketCard CSS layout constraints', async () => {
    const here = dirname(fileURLToPath(import.meta.url))
    const cardsCss = readFileSync(join(here, '../OfficialCloudKeepsakeCards.module.css'), 'utf8')
    const modalCss = readFileSync(join(here, '../OfficialCloudKeepsakeModal.module.css'), 'utf8')

    // Verify flexbox clipping regression fix in CSS rules
    expect(cardsCss).toMatch(/\.ticketCard\s*\{[^}]*flex-shrink:\s*0;/s)
    expect(modalCss).toMatch(
      /\.scrollArea\s*\{[^}]*flex:\s*1\s+1\s+auto;[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto;/s
    )
    expect(modalCss).toMatch(/\.exLibrisCard\s*\{[^}]*flex-shrink:\s*0;/s)
    expect(modalCss).toMatch(/\.tabRow\s*\{[^}]*flex-shrink:\s*0;/s)
    expect(modalCss).toMatch(/\.paginationBar\s*\{[^}]*flex-shrink:\s*0;/s)

    const redeemId = '00000000-0000-4000-8000-000000000501'
    const wechatOrderId = 'order:00000000-0000-4000-8000-000000000502'
    const alipayOrderId = 'order:00000000-0000-4000-8000-000000000503'
    const exact200Note = '春'.repeat(200)
    const emojiMultiLineNote = '支付宝实付手账 🎉🦊\n第一行纪念\n第二行祝福 ✨'

    const mixedPayload: BaiShouCloudAccountKeepsakesDto = {
      equippedTitleId: null,
      titles: [],
      redeemedTickets: [
        {
          id: redeemId,
          codeMasked: 'BS-AAAA-****-1111',
          plainCode: 'BS-AAAA-FULL-1111',
          planId: 'sakura_yearly',
          durationDays: 365,
          adminMessage: '礼赠寄语',
          userNote: null,
          redeemedAt: '2026-12-01T10:00:00.000Z',
          ticketKind: 'redeem_code'
        },
        {
          id: wechatOrderId,
          codeMasked: 'WX-88990011',
          plainCode: 'BSWX2026120288990011',
          planId: 'breeze_quarterly',
          durationDays: 93,
          adminMessage: null,
          userNote: '待清空的旧微信备注',
          redeemedAt: '2026-12-02T10:00:00.000Z',
          ticketKind: 'payment_order'
        },
        {
          id: alipayOrderId,
          codeMasked: 'ALI-77665544',
          plainCode: 'BSALI2026120377665544',
          planId: 'serene_yearly',
          durationDays: 365,
          adminMessage: null,
          userNote: null,
          redeemedAt: '2026-12-03T10:00:00.000Z',
          ticketKind: 'payment_order'
        }
      ],
      ticketsPagination: { page: 1, pageSize: 10, total: 3, totalPages: 1 }
    }

    const updateKeepsakeTicketNote = vi.fn(
      async (input: { ticketId: string; userNote: string | null }) => ({
        id: input.ticketId,
        userNote: input.userNote
      })
    )
    ;(window as unknown as { api: unknown }).api = {
      baishouCloud: {
        getKeepsakes: vi.fn().mockResolvedValue(mixedPayload),
        updateKeepsakeTicketNote,
        equipTitle: vi.fn()
      }
    }

    render(
      <OfficialCloudKeepsakeModal
        isOpen
        userId="u-mixed-3"
        accountNickname="Alice"
        onClose={vi.fn()}
      />
    )
    await waitFor(() => {
      expect(screen.getByTestId(`keepsake-ticket-${alipayOrderId}`)).toBeTruthy()
    })

    // 1) Redeem ticket: input 205 chars -> UI slices to exact 200 chars & saves cleanly
    fireEvent.click(screen.getByTestId(`keepsake-ticket-note-add-${redeemId}`))
    fireEvent.change(screen.getByTestId(`keepsake-ticket-note-input-${redeemId}`), {
      target: { value: `${exact200Note}多余五字!` }
    })
    fireEvent.click(screen.getByTestId(`keepsake-ticket-note-save-${redeemId}`))
    await waitFor(() => {
      expect(updateKeepsakeTicketNote).toHaveBeenCalledWith({
        ticketId: redeemId,
        userNote: exact200Note
      })
    })

    // 2) WeChat paid order: clear with empty string "" -> sends null
    fireEvent.click(screen.getByTestId(`keepsake-ticket-note-edit-${wechatOrderId}`))
    fireEvent.change(screen.getByTestId(`keepsake-ticket-note-input-${wechatOrderId}`), {
      target: { value: '' }
    })
    fireEvent.click(screen.getByTestId(`keepsake-ticket-note-save-${wechatOrderId}`))
    await waitFor(() => {
      expect(updateKeepsakeTicketNote).toHaveBeenCalledWith({
        ticketId: wechatOrderId,
        userNote: null
      })
    })

    // 3) Alipay paid order: Emoji + multi-line newlines preserved verbatim
    fireEvent.click(screen.getByTestId(`keepsake-ticket-note-add-${alipayOrderId}`))
    fireEvent.change(screen.getByTestId(`keepsake-ticket-note-input-${alipayOrderId}`), {
      target: { value: emojiMultiLineNote }
    })
    fireEvent.click(screen.getByTestId(`keepsake-ticket-note-save-${alipayOrderId}`))
    await waitFor(() => {
      expect(updateKeepsakeTicketNote).toHaveBeenCalledWith({
        ticketId: alipayOrderId,
        userNote: emojiMultiLineNote
      })
    })

    const cached = getCachedKeepsakes('u-mixed-3', 1)
    expect(cached?.redeemedTickets.map((tk) => tk.userNote)).toEqual([
      exact200Note,
      null,
      emojiMultiLineNote
    ])
  })
})
