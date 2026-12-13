import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  BAISHOU_CLOUD_FALLBACK_PLANS,
  type BaiShouCloudAccountOverviewDto,
  type BaiShouCloudSubscriptionDto
} from '@baishou/shared'

const toastSpies = vi.hoisted(() => ({
  showSuccess: vi.fn(),
  showError: vi.fn(),
  showInfo: vi.fn()
}))

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (
        key: string,
        defaultValue?: string | Record<string, unknown>,
        opts?: Record<string, unknown>
      ) => {
        const base = typeof defaultValue === 'string' ? defaultValue : key
        const params =
          typeof defaultValue === 'object' && defaultValue !== null ? defaultValue : opts
        if (!params) return base
        return base.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(params[k] ?? ''))
      }
    })
  }
})

vi.mock('@baishou/ui', () => ({
  useToast: () => toastSpies,
  HelpTooltip: ({
    content,
    tooltipClassName: _tooltipClassName,
    ...rest
  }: React.HTMLAttributes<HTMLSpanElement> & {
    content?: React.ReactNode
    tooltipClassName?: string
  }) => (
    <span data-testid="quota-help-tooltip" {...rest}>
      {content}
    </span>
  ),
  Button: ({
    children,
    isLoading,
    disabled,
    ...rest
  }: React.ButtonHTMLAttributes<HTMLButtonElement> & { isLoading?: boolean }) => (
    <button {...rest} disabled={Boolean(disabled || isLoading)}>
      {children}
    </button>
  ),
  Input: (props: React.InputHTMLAttributes<HTMLInputElement> & { fieldSize?: string }) => {
    const { fieldSize: _fieldSize, ...rest } = props
    return <input {...rest} />
  },
  Modal: ({
    isOpen,
    onClose,
    title,
    children
  }: {
    isOpen: boolean
    onClose: () => void
    title?: React.ReactNode
    className?: string
    animation?: string
    children: React.ReactNode
  }) =>
    isOpen ? (
      <div role="dialog">
        <button type="button" data-testid="mock-modal-close" onClick={onClose}>
          close
        </button>
        <div>{title}</div>
        <div>{children}</div>
      </div>
    ) : null,
  SegmentedControl: ({
    value: _value,
    onChange,
    options
  }: {
    value: string
    onChange: (val: string) => void
    options: Array<{ value: string; label: React.ReactNode }>
    stretch?: boolean
    className?: string
  }) => (
    <div>
      {options.map((opt) => (
        <button key={opt.value} type="button" onClick={() => onChange(opt.value)}>
          {opt.label}
        </button>
      ))}
    </div>
  )
}))

import { OfficialCloudCelebrationModal } from '../official-cloud/OfficialCloudCelebrationModal'
import { OfficialCloudCheckoutModal } from '../official-cloud/OfficialCloudCheckoutModal'
import { OfficialCloudPlansSection } from '../official-cloud/OfficialCloudPlansSection'
import { OfficialCloudQuotaCard } from '../official-cloud/OfficialCloudQuotaCard'
import { resetDesktopCloudOrderPollerForTesting } from '../official-cloud/desktop-official-cloud-order-poller'

const ADDON_PLAN = BAISHOU_CLOUD_FALLBACK_PLANS.find((p) => p.planId === 'addon_download_10gb')!
const GB = 1024 * 1024 * 1024

function makeOverview(
  subOverrides: Partial<BaiShouCloudSubscriptionDto>
): BaiShouCloudAccountOverviewDto {
  return {
    user: {
      id: 'user-grace',
      email: 'grace@example.com',
      nickname: 'GraceUser',
      avatarUrl: null,
      hasE2eeMasterKey: true,
      createdAt: '2026-01-01T00:00:00.000Z'
    },
    activeDeviceCount: 1,
    subscription: {
      planId: 'sakura_monthly',
      status: 'expired_readonly',
      storageQuotaBytes: 100 * 1024 * 1024,
      storageUsedBytes: 20 * 1024 * 1024,
      historyQuotaBytes: 100 * 1024 * 1024,
      historyUsedBytes: 5 * 1024 * 1024,
      historyRetentionDays: 30,
      monthlyDownloadQuotaBytes: 1 * GB,
      monthlyDownloadUsedBytes: 1 * GB,
      maxDevices: 2,
      maxSingleFileSizeBytes: 50 * 1024 * 1024,
      headRevision: 9,
      currentPeriodEnd: '2026-11-01T00:00:00.000Z',
      readonlyPeriodEnd: '2026-12-01T00:00:00.000Z',
      frozenPeriodEnd: '2026-12-08T00:00:00.000Z',
      ...subOverrides
    }
  }
}

describe('Desktop Official Cloud Addon Readonly Grace Warnings & Quota Transparency', () => {
  const openExternalMock = vi.fn().mockResolvedValue(undefined)
  const createOrderMock = vi.fn()

  beforeEach(() => {
    resetDesktopCloudOrderPollerForTesting()
    openExternalMock.mockClear()
    createOrderMock.mockReset()
    createOrderMock.mockResolvedValue({
      outTradeNo: 'BS_ADDON_GRACE_01',
      planId: 'addon_download_10gb',
      channel: 'wechat',
      amountCents: 500,
      status: 'pending',
      payUrlOrQrCode: 'https://pay.foxletters.com/qr/BS_ADDON_GRACE_01',
      channelPayUrls: {
        wechat: 'https://pay.foxletters.com/qr/BS_ADDON_GRACE_01',
        alipay: 'https://pay.foxletters.com/alipay/BS_ADDON_GRACE_01'
      },
      expiresAt: '2099-01-01T00:00:00.000Z'
    })

    Object.defineProperty(window, 'api', {
      configurable: true,
      writable: true,
      value: {
        baishouCloud: {
          createOrder: createOrderMock,
          getOrderStatus: vi.fn().mockResolvedValue({ status: 'pending' }),
          getAccountOverview: vi.fn().mockResolvedValue(makeOverview({})),
          getSessionState: vi.fn().mockResolvedValue({ loggedIn: true, user: { id: 'user-grace' } })
        },
        shell: { openExternal: openExternalMock }
      }
    })
  })

  afterEach(() => {
    cleanup()
  })

  it('renders <24h critical red alert and keeps purchase/cashier button clickable even when <1h remains', async () => {
    const now45mLeft = Date.parse('2026-11-30T23:15:00.000Z')
    const sub45m = makeOverview({
      status: 'expired_readonly',
      readonlyPeriodEnd: '2026-12-01T00:00:00.000Z'
    }).subscription!

    const { rerender } = render(
      <OfficialCloudCheckoutModal
        plan={ADDON_PLAN}
        subscription={sub45m}
        nowMs={now45mLeft}
        onClose={vi.fn()}
        onPaid={vi.fn()}
      />
    )

    const alertEl = screen.getByRole('alert')
    expect(alertEl.getAttribute('data-alert-level')).toBe('critical')
    expect(alertEl.textContent).toContain('紧急提示')
    expect(alertEl.textContent).toContain('仅剩 45 分钟')
    expect(alertEl.textContent).toContain('不会延长只读宽限期')

    const openCashierBtn = await waitFor(() =>
      screen.getByRole('button', { name: '打开收银台链接' })
    )
    expect((openCashierBtn as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(openCashierBtn)
    await waitFor(() => expect(openExternalMock).toHaveBeenCalledTimes(1))

    // 切换为剩余 6 天（> 24h）时展示琥珀色警告
    rerender(
      <OfficialCloudCheckoutModal
        plan={ADDON_PLAN}
        subscription={sub45m}
        nowMs={Date.parse('2026-11-25T00:00:00.000Z')}
        onClose={vi.fn()}
        onPaid={vi.fn()}
      />
    )
    const warnEl = screen.getByRole('alert')
    expect(warnEl.getAttribute('data-alert-level')).toBe('warning')
    expect(warnEl.textContent).toContain('温馨提示')
    expect(warnEl.textContent).toContain('剩余约 6 天')
  })

  it('updates PlansSection addon card copy in readonly grace and keeps buy button enabled at <1h', () => {
    const futureDeadline = new Date(Date.now() + 25 * 60 * 1000).toISOString()
    const overview = makeOverview({
      status: 'expired_readonly',
      currentPeriodEnd: new Date(Date.now() - 29 * 86_400_000).toISOString(),
      readonlyPeriodEnd: futureDeadline
    })

    render(
      <OfficialCloudPlansSection
        isOpen
        plans={BAISHOU_CLOUD_FALLBACK_PLANS}
        overview={overview}
        onSubscriptionUpdated={vi.fn()}
      />
    )

    expect(screen.getByText(/不延长只读宽限期（当前可下载至/)).toBeTruthy()
    const buyBtn = screen.getByRole('button', { name: '¥5.00 购买加油包' }) as HTMLButtonElement
    expect(buyBtn.disabled).toBe(false)
  })

  it('renders readonly deadline instead of 30-day misleading text in CelebrationModal and shows paused state in QuotaCard when expired_frozen', () => {
    render(
      <OfficialCloudCelebrationModal
        celebration={{
          kind: 'addon',
          tier: 'addon',
          expiresAt: '2026-12-29T00:00:00.000Z',
          readonlyDeadline: '2026-12-01T00:00:00.000Z'
        }}
        isKeyUnlocked
        onClose={vi.fn()}
      />
    )
    expect(screen.queryByText(/购买日起 30 天有效/)).toBeNull()
    expect(screen.getByText(/当前处于只读宽限期/)).toBeTruthy()
    expect(screen.getByText(/当前可下载至.*不延长宽限期/)).toBeTruthy()
    cleanup()

    const frozenOverview = makeOverview({
      status: 'expired_frozen',
      readonlyPeriodEnd: '2026-11-28T00:00:00.000Z',
      frozenPeriodEnd: '2026-12-05T00:00:00.000Z',
      addonDownloadQuotaBytes: 10 * GB,
      addonDownloadUsedBytes: 2 * GB,
      addonDownloadRemainingBytes: 8 * GB,
      addonDownloadExpiresAt: '2026-12-20T00:00:00.000Z'
    })
    const { rerender } = render(
      <OfficialCloudQuotaCard
        overview={frozenOverview}
        plans={BAISHOU_CLOUD_FALLBACK_PLANS}
        nowMs={Date.parse('2026-11-30T00:00:00.000Z')}
      />
    )

    expect(screen.getByTestId('quota-addon-frozen-paused-note').textContent).toContain(
      '已随只读宽限期结束暂停使用'
    )
    expect(screen.getByTestId('quota-addon-frozen-paused-note').textContent).toContain(
      '恢复剩余 8 GB'
    )

    const readonlyOverview = makeOverview({
      status: 'expired_readonly',
      readonlyPeriodEnd: '2026-12-02T00:00:00.000Z',
      addonDownloadQuotaBytes: 10 * GB,
      addonDownloadUsedBytes: 2 * GB,
      addonDownloadRemainingBytes: 8 * GB,
      addonDownloadExpiresAt: '2026-12-25T00:00:00.000Z'
    })
    rerender(
      <OfficialCloudQuotaCard
        overview={readonlyOverview}
        plans={BAISHOU_CLOUD_FALLBACK_PLANS}
        nowMs={Date.parse('2026-11-30T00:00:00.000Z')}
      />
    )
    expect(screen.getByTestId('quota-addon-readonly-capped-note').textContent).toContain(
      '加油包当前可下载至'
    )
  })
})
