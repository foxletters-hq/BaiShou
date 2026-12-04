import React from 'react'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BAISHOU_CLOUD_FALLBACK_PLANS, type BaiShouCloudAccountOverviewDto } from '@baishou/shared'

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, defaultValue?: string, opts?: Record<string, unknown>) => {
        const base = defaultValue ?? key
        if (!opts) return base
        return base.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => String(opts[k] ?? ''))
      }
    })
  }
})

vi.mock('@baishou/ui', () => ({
  useToast: () => ({
    showSuccess: vi.fn(),
    showError: vi.fn(),
    showInfo: vi.fn()
  }),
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
    isOpen: boolean
    onClose: () => void
    title?: React.ReactNode
    className?: string
    animation?: string
    zIndex?: number
    children: React.ReactNode
  }) =>
    isOpen ? (
      <div role="dialog">
        <div>{title}</div>
        <div>{children}</div>
      </div>
    ) : null,
  SegmentedControl: ({
    value,
    onChange,
    options
  }: {
    value: string
    onChange: (val: string) => void
    stretch?: boolean
    className?: string
    options: Array<{ value: string; label: React.ReactNode }>
  }) => (
    <div role="group">
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          aria-pressed={value === opt.value}
          onClick={() => onChange(opt.value)}
        >
          {opt.label}
        </button>
      ))}
    </div>
  )
}))

import { OfficialCloudCheckoutModal } from '../official-cloud/OfficialCloudCheckoutModal'
import { OfficialCloudCheckoutRolloverNote } from '../official-cloud/OfficialCloudPlanRolloverNotice'
import { OfficialCloudPlansSection } from '../official-cloud/OfficialCloudPlansSection'
import { resetDesktopCloudOrderPollerForTesting } from '../official-cloud/desktop-official-cloud-order-poller'

const here = dirname(fileURLToPath(import.meta.url))
const localesRoot = resolve(here, '../../../../../../../../packages/shared/src/i18n/locales')

function makeActiveOverview(planId = 'sakura_monthly'): BaiShouCloudAccountOverviewDto {
  return {
    user: {
      id: 'user_rollover_1',
      email: 'user@example.com',
      nickname: 'Alice',
      avatarUrl: null,
      hasE2eeMasterKey: true,
      createdAt: '2026-01-01T00:00:00.000Z'
    },
    subscription: {
      planId,
      status: 'active',
      storageQuotaBytes: 100 * 1024 * 1024,
      storageUsedBytes: 1024,
      historyQuotaBytes: 100 * 1024 * 1024,
      historyUsedBytes: 0,
      historyRetentionDays: 30,
      monthlyDownloadQuotaBytes: 1024 ** 3,
      monthlyDownloadUsedBytes: 0,
      maxDevices: 2,
      maxSingleFileSizeBytes: 50 * 1024 * 1024,
      headRevision: 1,
      currentPeriodEnd: '2099-12-31T00:00:00.000Z',
      readonlyPeriodEnd: null,
      frozenPeriodEnd: null
    },
    activeDeviceCount: 1
  }
}

describe('Desktop Official Cloud plan renewal extension & upgrade proration copy', () => {
  beforeEach(() => {
    resetDesktopCloudOrderPollerForTesting()
    Object.defineProperty(window, 'api', {
      configurable: true,
      writable: true,
      value: {
        baishouCloud: {
          getAccountOverview: vi.fn().mockResolvedValue(makeActiveOverview()),
          listOrders: vi.fn().mockResolvedValue({ orders: [] }),
          createOrder: vi.fn().mockResolvedValue({
            outTradeNo: 'BS_UPGRADE_TEST_01',
            planId: 'breeze_monthly',
            channel: 'wechat',
            amountCents: 1200,
            status: 'pending',
            payUrlOrQrCode: 'https://pay.foxletters.com/qr/BS_UPGRADE_TEST_01',
            channelPayUrls: {
              wechat: 'https://pay.foxletters.com/qr/BS_UPGRADE_TEST_01',
              alipay: 'https://pay.foxletters.com/alipay/BS_UPGRADE_TEST_01'
            },
            expiresAt: '2099-01-01T00:00:00.000Z'
          }),
          getOrderStatus: vi.fn().mockResolvedValue({ status: 'pending' }),
          redeemCode: vi.fn()
        },
        shell: { openExternal: vi.fn().mockResolvedValue(undefined) }
      }
    })
  })

  afterEach(() => {
    cleanup()
  })

  it('renders active rollover & upgrade proration notice above plan cards when user has an active subscription, and shows matching notice in checkout modal', async () => {
    render(
      <OfficialCloudPlansSection
        isOpen
        plans={BAISHOU_CLOUD_FALLBACK_PLANS}
        overview={makeActiveOverview('sakura_monthly')}
        onSubscriptionUpdated={vi.fn()}
      />
    )

    const notice = screen.getByTestId('official-cloud-plan-rollover-notice')
    expect(notice.getAttribute('data-active')).toBe('true')
    expect(notice.textContent).toContain('当前会员续费顺延与升级折算说明')
    expect(notice.textContent).toContain('原到期时间基础上直接往后顺延')
    expect(notice.textContent).toContain('剩余会员额度/时长不会作废')
    expect(notice.textContent).toContain('等值折算为新方案的有效时长并往后延续累加')

    // 位于第一张套餐卡上方，升级前一眼可见
    const firstPlanTitle = screen.getByText('🌸 春樱 · Sakura')
    expect(
      Boolean(notice.compareDocumentPosition(firstPlanTitle) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true)

    // 点击「升级方案」进入收银台时展示升级无损折算提示
    const upgradeButtons = screen.getAllByRole('button', { name: '升级方案' })
    fireEvent.click(upgradeButtons[0]!)

    const checkoutNotice = await waitFor(() =>
      screen.getByTestId('official-cloud-checkout-rollover-notice')
    )
    expect(checkoutNotice.getAttribute('data-rollover-kind')).toBe('upgrade')
    expect(checkoutNotice.textContent).toContain('剩余会员额度/时长不会作废')
    expect(checkoutNotice.textContent).toContain('等值折算为新方案时长并往后延续累加')
  })

  it('renders renew rollover notice on same-tier renewal checkout, and omits checkout rollover notice for new subscriptions or add-on packs', async () => {
    const breezePlan = BAISHOU_CLOUD_FALLBACK_PLANS.find((p) => p.planId === 'breeze_monthly')!
    const addonPlan = BAISHOU_CLOUD_FALLBACK_PLANS.find((p) => p.planId === 'addon_download_10gb')!

    render(
      <OfficialCloudCheckoutModal
        plan={breezePlan}
        actionKind="renew"
        subscription={null}
        onClose={vi.fn()}
        onPaid={vi.fn()}
      />
    )
    await waitFor(() => expect(screen.getByText('订单号：BS_UPGRADE_TEST_01')).toBeTruthy())
    const renewNote = screen.getByTestId('official-cloud-checkout-rollover-notice')
    expect(renewNote.getAttribute('data-rollover-kind')).toBe('renew')
    expect(renewNote.textContent).toContain('同档续费顺延')
    cleanup()

    const { rerender } = render(
      <OfficialCloudCheckoutRolloverNote plan={breezePlan} actionKind="subscribe" />
    )
    expect(screen.queryByTestId('official-cloud-checkout-rollover-notice')).toBeNull()

    rerender(<OfficialCloudCheckoutRolloverNote plan={addonPlan} actionKind="upgrade" />)
    expect(screen.queryByTestId('official-cloud-checkout-rollover-notice')).toBeNull()
  })

  it('places general rollover notice in bottom rule section when unsubscribed and syncs FAQ Q2 explanation', () => {
    render(
      <OfficialCloudPlansSection
        isOpen
        plans={BAISHOU_CLOUD_FALLBACK_PLANS}
        overview={null}
        onSubscriptionUpdated={vi.fn()}
      />
    )

    const notice = screen.getByTestId('official-cloud-plan-rollover-notice')
    expect(notice.getAttribute('data-active')).toBe('false')
    expect(notice.textContent).toContain('续费顺延与升级折算说明')

    const redeemBtn = screen.getByRole('button', { name: '立即核销' })
    const faqBtn = screen.getByRole('button', { name: '定价理念与计费问答' })
    expect(
      Boolean(redeemBtn.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true)
    expect(Boolean(notice.compareDocumentPosition(faqBtn) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(
      true
    )

    fireEvent.click(faqBtn)
    expect(
      screen.getByText(/剩余会员额度\/时长不会作废.*等值折算为新方案时长并往后延续累加/)
    ).toBeTruthy()
  })

  it('defines complete, natural 4-locale i18n keys (zh / zh-TW / en / ja) for rollover & upgrade proration', () => {
    const requiredKeys = [
      'plan_rollover_active_title',
      'plan_rollover_general_title',
      'plan_rollover_renew_rule',
      'plan_rollover_upgrade_rule',
      'checkout_upgrade_rollover_notice',
      'checkout_renew_rollover_notice',
      'plans_faq_q2_body'
    ]

    for (const locale of ['zh', 'zh-TW', 'en', 'ja']) {
      const jsonPath = join(localesRoot, locale, 'official-cloud-extra.json')
      const parsed = JSON.parse(readFileSync(jsonPath, 'utf8')) as {
        official_cloud: Record<string, string>
      }
      for (const key of requiredKeys) {
        const val = parsed.official_cloud[key]
        expect(typeof val, `${locale}.${key} should exist`).toBe('string')
        expect(val!.trim().length, `${locale}.${key} should be non-empty`).toBeGreaterThan(10)
        expect(val).not.toMatch(/廉价|廉價|cheap|安価/i)
      }
    }
  })
})
