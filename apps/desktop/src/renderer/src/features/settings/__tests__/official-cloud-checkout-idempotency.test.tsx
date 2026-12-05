import React from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  BAISHOU_CLOUD_FALLBACK_PLANS,
  type BaiShouCloudAccountOverviewDto,
  type BaiShouCloudSessionStateDto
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
      t: (key: string, defaultValue?: string, opts?: Record<string, unknown>) => {
        const base = defaultValue ?? key
        if (!opts) return base
        return base.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(opts[k] ?? ''))
      }
    })
  }
})

vi.mock('@baishou/ui', () => ({
  useToast: () => toastSpies,
  Button: ({
    children,
    isLoading,
    disabled,
    ...rest
  }: React.ButtonHTMLAttributes<HTMLButtonElement> & { isLoading?: boolean }) => (
    <button {...rest} disabled={Boolean(disabled || isLoading)} data-loading={Boolean(isLoading)}>
      {children}
    </button>
  ),
  Modal: ({
    isOpen,
    onClose,
    title,
    className,
    children
  }: {
    isOpen: boolean
    onClose: () => void
    title?: React.ReactNode
    className?: string
    children: React.ReactNode
  }) =>
    isOpen ? (
      <div role="dialog" data-modal-class={className ?? ''}>
        <div data-testid="modal-overlay" onClick={onClose} />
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
    options: Array<{ value: string; label: React.ReactNode }>
  }) => (
    <div>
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
import { resetDesktopCloudOrderPollerForTesting } from '../official-cloud/desktop-official-cloud-order-poller'

const MOCK_SESSION: BaiShouCloudSessionStateDto = {
  apiBaseUrl: 'https://sync.foxletters.com',
  loggedIn: true,
  unlocked: true,
  deviceId: 'desktop-win',
  user: {
    id: 'user-1',
    email: 'demo@example.com',
    nickname: 'DemoUser',
    avatarUrl: null,
    hasE2eeMasterKey: true,
    createdAt: '2026-01-01T00:00:00.000Z'
  },
  subscriptionStatus: 'active',
  userExplicitlyDisabledSync: false,
  lastSyncedAt: '2026-11-13T00:00:00.000Z'
}

const MOCK_OVERVIEW: BaiShouCloudAccountOverviewDto = {
  user: {
    ...MOCK_SESSION.user!,
    createdAt: '2026-01-01T00:00:00.000Z'
  },
  activeDeviceCount: 1,
  subscription: {
    planId: 'sakura_monthly',
    status: 'active',
    storageQuotaBytes: 100 * 1024 * 1024,
    storageUsedBytes: 12.5 * 1024 * 1024,
    historyQuotaBytes: 100 * 1024 * 1024,
    historyUsedBytes: 16 * 1024 * 1024,
    historyRetentionDays: 30,
    monthlyDownloadQuotaBytes: 1 * 1024 * 1024 * 1024,
    monthlyDownloadUsedBytes: 64 * 1024 * 1024,
    maxDevices: 2,
    maxSingleFileSizeBytes: 50 * 1024 * 1024,
    headRevision: 12,
    currentPeriodEnd: '2026-12-13T00:00:00.000Z',
    readonlyPeriodEnd: null,
    frozenPeriodEnd: null
  }
}

describe('Official Cloud Checkout Modal Idempotency & Immediate Paid Settlement', () => {
  const createOrderMock = vi.fn()

  beforeEach(() => {
    resetDesktopCloudOrderPollerForTesting()
    toastSpies.showSuccess.mockReset()
    toastSpies.showError.mockReset()
    toastSpies.showInfo.mockReset()
    createOrderMock.mockReset()

    Object.defineProperty(window, 'api', {
      configurable: true,
      writable: true,
      value: {
        baishouCloud: {
          getSessionState: vi.fn().mockResolvedValue(MOCK_SESSION),
          getAccountOverview: vi.fn().mockResolvedValue(MOCK_OVERVIEW),
          getKeyEnvelopeStatus: vi.fn().mockResolvedValue({
            hasRemoteEnvelope: true,
            unlocked: true
          }),
          createOrder: createOrderMock,
          getOrderStatus: vi.fn().mockResolvedValue({ status: 'pending' }),
          onAuthRevoked: vi.fn(() => () => {})
        },
        incrementalSync: {
          getConfig: vi.fn().mockResolvedValue({
            enabled: true,
            target: 'baishou-cloud',
            cloudApiBaseUrl: 'https://sync.foxletters.com'
          }),
          updateConfig: vi.fn().mockResolvedValue(undefined)
        },
        shell: { openExternal: vi.fn() }
      }
    })
  })

  it('sends stable idempotencyKey on unified order creation, regenerates on forceFreshOrder, and forwards active channel to getOrderStatus polling', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      createOrderMock
        .mockResolvedValueOnce({
          outTradeNo: 'BS-ORD-1',
          planId: 'breeze_monthly',
          channel: null,
          amountCents: 1200,
          payUrlOrQrCode: null,
          expiresAt: new Date(Date.now() + 600_000).toISOString()
        })
        .mockResolvedValueOnce({
          outTradeNo: 'BS-ORD-1',
          planId: 'breeze_monthly',
          channel: 'wechat',
          requestedChannel: 'wechat',
          amountCents: 1200,
          payUrlOrQrCode: 'weixin://wxpay/demo1',
          expiresAt: new Date(Date.now() + 600_000).toISOString()
        })
        .mockResolvedValueOnce({
          outTradeNo: 'BS-ORD-2',
          planId: 'breeze_monthly',
          channel: null,
          amountCents: 1200,
          payUrlOrQrCode: null,
          expiresAt: new Date(Date.now() + 600_000).toISOString()
        })
        .mockResolvedValueOnce({
          outTradeNo: 'BS-ORD-2',
          planId: 'breeze_monthly',
          channel: 'wechat',
          requestedChannel: 'wechat',
          amountCents: 1200,
          payUrlOrQrCode: 'weixin://wxpay/demo2',
          expiresAt: new Date(Date.now() + 600_000).toISOString()
        })

      const getOrderStatusMock = vi
        .fn()
        .mockResolvedValueOnce({
          outTradeNo: 'BS-ORD-1',
          planId: 'breeze_monthly',
          channel: null,
          amountCents: 1200,
          status: 'closed',
          paidAt: null,
          createdAt: new Date().toISOString()
        })
        .mockResolvedValue({
          outTradeNo: 'BS-ORD-2',
          planId: 'breeze_monthly',
          channel: null,
          amountCents: 1200,
          status: 'pending',
          paidAt: null,
          createdAt: new Date().toISOString()
        })
      window.api.baishouCloud.getOrderStatus = getOrderStatusMock

      const breezePlan = BAISHOU_CLOUD_FALLBACK_PLANS.find((p) => p.planId === 'breeze_monthly')!
      render(<OfficialCloudCheckoutModal plan={breezePlan} onClose={vi.fn()} onPaid={vi.fn()} />)

      await waitFor(() => {
        expect(createOrderMock).toHaveBeenCalledTimes(2)
      })
      const firstStep1 = createOrderMock.mock.calls[0]?.[0] as {
        planId: string
        idempotencyKey?: string
      }
      expect(firstStep1.planId).toBe('breeze_monthly')
      expect(firstStep1.idempotencyKey).toMatch(/^[A-Za-z0-9:._-]{16,64}$/)

      await act(async () => {
        await vi.advanceTimersByTimeAsync(3100)
      })
      await waitFor(() => {
        expect(getOrderStatusMock).toHaveBeenCalledWith('BS-ORD-1', 'wechat')
      })

      const refreshQrBtn = await screen.findByRole('button', { name: '重新获取二维码' })
      fireEvent.click(refreshQrBtn)

      await waitFor(() => {
        expect(createOrderMock).toHaveBeenCalledTimes(4)
      })
      const secondStep1 = createOrderMock.mock.calls[2]?.[0] as {
        planId: string
        idempotencyKey?: string
      }
      expect(secondStep1.idempotencyKey).toMatch(/^[A-Za-z0-9:._-]{16,64}$/)
      expect(secondStep1.idempotencyKey).not.toBe(firstStep1.idempotencyKey)
    } finally {
      vi.useRealTimers()
    }
  })

  it('settles checkout immediately when idempotent createOrder returns status=paid without firing Step 2 QR request', async () => {
    createOrderMock.mockResolvedValueOnce({
      outTradeNo: 'BS-ORD-PAID-1',
      planId: 'breeze_monthly',
      channel: 'wechat',
      requestedChannel: null,
      amountCents: 1200,
      currency: 'CNY',
      status: 'paid',
      payUrlOrQrCode: null,
      channelPayUrls: {},
      expiresAt: new Date(Date.now() + 600_000).toISOString()
    })

    const onClose = vi.fn()
    const onPaid = vi.fn()
    const breezePlan = BAISHOU_CLOUD_FALLBACK_PLANS.find((p) => p.planId === 'breeze_monthly')!
    render(<OfficialCloudCheckoutModal plan={breezePlan} onClose={onClose} onPaid={onPaid} />)

    await waitFor(() => {
      expect(onPaid).toHaveBeenCalledWith(breezePlan)
      expect(onClose).toHaveBeenCalledTimes(1)
    })
    expect(createOrderMock).toHaveBeenCalledTimes(1)
    expect(toastSpies.showSuccess).toHaveBeenCalledTimes(1)
  })

  it('settles checkout immediately when switching channel returns status=paid on the same outTradeNo', async () => {
    createOrderMock
      .mockResolvedValueOnce({
        outTradeNo: 'BS-ORD-PAID-2',
        planId: 'breeze_monthly',
        channel: null,
        requestedChannel: null,
        amountCents: 1200,
        currency: 'CNY',
        status: 'pending',
        payUrlOrQrCode: null,
        channelPayUrls: {},
        expiresAt: new Date(Date.now() + 600_000).toISOString()
      })
      .mockResolvedValueOnce({
        outTradeNo: 'BS-ORD-PAID-2',
        planId: 'breeze_monthly',
        channel: 'wechat',
        requestedChannel: 'wechat',
        amountCents: 1200,
        currency: 'CNY',
        status: 'paid',
        payUrlOrQrCode: null,
        channelPayUrls: {},
        expiresAt: new Date(Date.now() + 600_000).toISOString()
      })

    const onClose = vi.fn()
    const onPaid = vi.fn()
    const breezePlan = BAISHOU_CLOUD_FALLBACK_PLANS.find((p) => p.planId === 'breeze_monthly')!
    render(<OfficialCloudCheckoutModal plan={breezePlan} onClose={onClose} onPaid={onPaid} />)

    await waitFor(() => {
      expect(onPaid).toHaveBeenCalledWith(breezePlan)
      expect(onClose).toHaveBeenCalledTimes(1)
    })
    expect(createOrderMock).toHaveBeenCalledTimes(2)
  })
})
