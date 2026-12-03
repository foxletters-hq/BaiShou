import React from 'react'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
        return base.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => String(opts[k] ?? ''))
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
    <button {...rest} disabled={Boolean(disabled || isLoading)}>
      {children}
    </button>
  ),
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
    className?: string
    stretch?: boolean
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

import { DesktopOfficialCloudCelebrationHost } from './DesktopOfficialCloudCelebrationHost'
import { OfficialCloudCheckoutModal } from './OfficialCloudCheckoutModal'
import {
  getTrackedDesktopCloudOrderCount,
  pollTrackedDesktopCloudOrdersNow,
  registerDesktopCloudPendingOrder,
  resetDesktopCloudOrderPollerForTesting,
  settleDesktopCloudPaidOrder
} from './desktop-official-cloud-order-poller'

const MOCK_SESSION: BaiShouCloudSessionStateDto = {
  apiBaseUrl: 'https://sync.foxletters.com',
  loggedIn: true,
  unlocked: true,
  deviceId: 'desktop-linux-1',
  user: {
    id: 'user-desk-1',
    email: 'user@example.com',
    nickname: 'Alice',
    avatarUrl: null,
    hasE2eeMasterKey: true,
    createdAt: '2026-01-01T00:00:00.000Z'
  },
  subscriptionStatus: 'active',
  userExplicitlyDisabledSync: false
}

const MOCK_OVERVIEW: BaiShouCloudAccountOverviewDto = {
  user: {
    id: 'user-desk-1',
    email: 'user@example.com',
    nickname: 'Alice',
    avatarUrl: null,
    hasE2eeMasterKey: true,
    createdAt: '2026-01-01T00:00:00.000Z'
  },
  activeDeviceCount: 1,
  subscription: {
    planId: 'amber_monthly',
    status: 'active',
    storageQuotaBytes: 6 * 1024 ** 3,
    storageUsedBytes: 0,
    historyQuotaBytes: 6 * 1024 ** 3,
    historyUsedBytes: 0,
    historyRetentionDays: 30,
    monthlyDownloadQuotaBytes: 15 * 1024 ** 3,
    monthlyDownloadUsedBytes: 0,
    maxDevices: 6,
    maxSingleFileSizeBytes: 200 * 1024 ** 2,
    headRevision: 1,
    currentPeriodEnd: '2026-12-29T10:00:00.000Z',
    readonlyPeriodEnd: null,
    frozenPeriodEnd: null
  }
}

describe('Desktop Official Cloud Background Polling After Modal Close & Single Celebration Guard', () => {
  const createOrderMock = vi.fn()
  const getOrderStatusMock = vi.fn()
  const openExternalMock = vi.fn()
  const amberPlan = BAISHOU_CLOUD_FALLBACK_PLANS.find((p) => p.planId === 'amber_monthly')!

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    resetDesktopCloudOrderPollerForTesting()
    toastSpies.showSuccess.mockReset()
    toastSpies.showError.mockReset()
    toastSpies.showInfo.mockReset()
    createOrderMock.mockReset()
    getOrderStatusMock.mockReset()
    openExternalMock.mockReset().mockResolvedValue(undefined)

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
          getOrderStatus: getOrderStatusMock,
          onAuthRevoked: vi.fn(() => () => {})
        },
        incrementalSync: {
          getConfig: vi.fn().mockResolvedValue({
            enabled: false,
            target: 'baishou-cloud',
            cloudApiBaseUrl: 'https://sync.foxletters.com'
          }),
          updateConfig: vi.fn().mockResolvedValue(undefined)
        },
        shell: { openExternal: openExternalMock }
      }
    })
  })

  afterEach(() => {
    resetDesktopCloudOrderPollerForTesting()
    vi.useRealTimers()
  })

  it('keeps celebration confirm button right-aligned in CSS and mounts DesktopOfficialCloudCelebrationHost in App.tsx', () => {
    const celebrateCss = fs.readFileSync(
      path.resolve(__dirname, './OfficialCloudCelebrationModal.module.css'),
      'utf8'
    )
    expect(celebrateCss).toContain('.celebrateFooter')
    expect(celebrateCss).toContain('justify-content: flex-end')

    const appSrc = fs.readFileSync(path.resolve(__dirname, '../../../App.tsx'), 'utf8')
    expect(appSrc).toContain('<DesktopOfficialCloudCelebrationHost />')
  })

  it('continues polling in background after user closes checkout modal and pops global celebration modal exactly once on paid', async () => {
    createOrderMock
      .mockResolvedValueOnce({
        outTradeNo: 'BS-DESK-BG-1',
        planId: 'amber_monthly',
        channel: null,
        amountCents: 1800,
        payUrlOrQrCode: null,
        expiresAt: new Date(Date.now() + 600_000).toISOString()
      })
      .mockResolvedValueOnce({
        outTradeNo: 'BS-DESK-BG-1',
        planId: 'amber_monthly',
        channel: null,
        requestedChannel: 'wechat',
        amountCents: 1800,
        payUrlOrQrCode: 'weixin://wxpay/bizpayurl?pr=DESKBG1',
        expiresAt: new Date(Date.now() + 600_000).toISOString()
      })

    getOrderStatusMock
      .mockResolvedValueOnce({
        outTradeNo: 'BS-DESK-BG-1',
        planId: 'amber_monthly',
        channel: null,
        amountCents: 1800,
        status: 'pending',
        paidAt: null,
        createdAt: new Date().toISOString()
      })
      .mockResolvedValue({
        outTradeNo: 'BS-DESK-BG-1',
        planId: 'amber_monthly',
        channel: 'wechat',
        amountCents: 1800,
        status: 'paid',
        paidAt: new Date().toISOString(),
        createdAt: new Date().toISOString()
      })

    const onPaid = vi.fn()
    const { rerender } = render(
      <>
        <DesktopOfficialCloudCelebrationHost />
        <OfficialCloudCheckoutModal plan={amberPlan} onClose={vi.fn()} onPaid={onPaid} />
      </>
    )

    await waitFor(() => {
      expect(createOrderMock).toHaveBeenCalledTimes(2)
    })

    // 用户手机扫码后直接关闭了桌面端二维码弹窗（plan 变为 null）
    rerender(
      <>
        <DesktopOfficialCloudCelebrationHost />
        <OfficialCloudCheckoutModal plan={null} onClose={vi.fn()} onPaid={onPaid} />
      </>
    )
    expect(screen.queryByText('扫码开通订阅')).toBeNull()

    // 第 1 次后台轮询（3s）：仍为 pending
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_100)
    })
    expect(getOrderStatusMock).toHaveBeenCalledWith('BS-DESK-BG-1', 'wechat')
    expect(screen.queryByText('云端守护已就绪')).toBeNull()

    // 第 2 次后台轮询（再过 3s）：手机端支付成功，桌面端自动弹出全局庆祝弹窗并自动启用无感云同步
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_100)
    })

    expect(await screen.findByText('云端守护已就绪')).toBeTruthy()
    expect(screen.getByRole('button', { name: '开始安心记录' })).toBeTruthy()
    expect(toastSpies.showSuccess).toHaveBeenCalledTimes(1)
    expect(window.api.incrementalSync.updateConfig).toHaveBeenCalledTimes(1)

    // 关闭庆祝弹窗后，对同一笔订单再次触发结算不会二次弹出
    fireEvent.click(screen.getByRole('button', { name: '开始安心记录' }))
    expect(screen.queryByText('云端守护已就绪')).toBeNull()

    const duplicate = await settleDesktopCloudPaidOrder({
      outTradeNo: 'BS-DESK-BG-1',
      plan: amberPlan,
      channel: 'wechat'
    })
    expect(duplicate).toBe(false)
    expect(toastSpies.showSuccess).toHaveBeenCalledTimes(1)
  })

  it('refreshes to a brand-new order with fresh idempotencyKey when clicking Alipay browser link a second time after unpaid return', async () => {
    createOrderMock
      .mockResolvedValueOnce({
        outTradeNo: 'BS-DESK-ALI-1',
        planId: 'amber_monthly',
        channel: null,
        amountCents: 1800,
        payUrlOrQrCode: null,
        expiresAt: new Date(Date.now() + 600_000).toISOString()
      })
      .mockResolvedValueOnce({
        outTradeNo: 'BS-DESK-ALI-1',
        planId: 'amber_monthly',
        channel: null,
        requestedChannel: 'wechat',
        amountCents: 1800,
        payUrlOrQrCode: 'weixin://wxpay/bizpayurl?pr=ALI1',
        expiresAt: new Date(Date.now() + 600_000).toISOString()
      })
      .mockResolvedValueOnce({
        outTradeNo: 'BS-DESK-ALI-1',
        planId: 'amber_monthly',
        channel: null,
        requestedChannel: 'alipay',
        amountCents: 1800,
        payUrlOrQrCode: 'https://mclient.alipay.com/h5Continue.htm?h5_route_token=tok_1',
        expiresAt: new Date(Date.now() + 600_000).toISOString()
      })
      .mockResolvedValueOnce({
        outTradeNo: 'BS-DESK-ALI-2',
        planId: 'amber_monthly',
        channel: null,
        amountCents: 1800,
        payUrlOrQrCode: null,
        expiresAt: new Date(Date.now() + 600_000).toISOString()
      })
      .mockResolvedValueOnce({
        outTradeNo: 'BS-DESK-ALI-2',
        planId: 'amber_monthly',
        channel: null,
        requestedChannel: 'alipay',
        amountCents: 1800,
        payUrlOrQrCode: 'https://mclient.alipay.com/h5Continue.htm?h5_route_token=tok_2',
        expiresAt: new Date(Date.now() + 600_000).toISOString()
      })

    getOrderStatusMock.mockResolvedValue({
      outTradeNo: 'BS-DESK-ALI-1',
      planId: 'amber_monthly',
      channel: null,
      amountCents: 1800,
      status: 'pending',
      paidAt: null,
      createdAt: new Date().toISOString()
    })

    render(<OfficialCloudCheckoutModal plan={amberPlan} onClose={vi.fn()} onPaid={vi.fn()} />)
    await waitFor(() => expect(createOrderMock).toHaveBeenCalledTimes(2))

    // 切换到支付宝 Tab：复用同一单号拉取 tok_1
    fireEvent.click(screen.getByRole('button', { name: '支付宝' }))
    const openBtn = await screen.findByRole('button', { name: '打开收银台链接' })

    // 第 1 次点击打开外部浏览器：直接打开 tok_1
    fireEvent.click(openBtn)
    await waitFor(() => {
      expect(openExternalMock).toHaveBeenCalledWith(
        'https://mclient.alipay.com/h5Continue.htm?h5_route_token=tok_1'
      )
    })

    // 用户未支付关掉浏览器返回，第 2 次点击打开收银台链接：先查单发现未支付 -> 自动换新单 BS-DESK-ALI-2 并打开全新 tok_2！
    fireEvent.click(openBtn)
    await waitFor(() => {
      expect(openExternalMock).toHaveBeenCalledWith(
        'https://mclient.alipay.com/h5Continue.htm?h5_route_token=tok_2'
      )
    })

    const firstIdem = (createOrderMock.mock.calls[0]?.[0] as { idempotencyKey?: string })
      ?.idempotencyKey
    const secondIdem = (createOrderMock.mock.calls[3]?.[0] as { idempotencyKey?: string })
      ?.idempotencyKey
    expect(secondIdem).toBeTruthy()
    expect(secondIdem).not.toBe(firstIdem)
  })

  it('prunes tracked pending orders on account switch or 404 BILLING_ORDER_NOT_FOUND', async () => {
    registerDesktopCloudPendingOrder({
      outTradeNo: 'BS-DESK-USER-A',
      userId: 'user-desk-1',
      plan: amberPlan,
      channel: 'wechat'
    })
    expect(getTrackedDesktopCloudOrderCount()).toBe(1)

    // 切换账号后立即淘汰旧用户的待付订单，不跨账号误轮询
    ;(window.api.baishouCloud.getSessionState as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ...MOCK_SESSION,
      user: {
        ...MOCK_SESSION.user!,
        id: 'user-desk-2'
      }
    })
    await pollTrackedDesktopCloudOrdersNow()
    expect(getTrackedDesktopCloudOrderCount()).toBe(0)
    expect(getOrderStatusMock).not.toHaveBeenCalled()

    // 404 BILLING_ORDER_NOT_FOUND 时立即移除失效订单停止轮询
    registerDesktopCloudPendingOrder({
      outTradeNo: 'BS-DESK-404',
      userId: 'user-desk-1',
      plan: amberPlan,
      channel: 'wechat'
    })
    getOrderStatusMock.mockRejectedValueOnce(new Error('404 BILLING_ORDER_NOT_FOUND: 订单不存在'))
    await pollTrackedDesktopCloudOrdersNow()
    expect(getTrackedDesktopCloudOrderCount()).toBe(0)
  })
})
