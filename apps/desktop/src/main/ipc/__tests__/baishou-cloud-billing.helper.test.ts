import { beforeEach, describe, expect, it, vi } from 'vitest'

const { storeMock, refreshSyncMock } = vi.hoisted(() => ({
  storeMock: {
    createApiClient: vi.fn(),
    listOrderRecords: vi.fn(() => []),
    upsertOrderRecord: vi.fn(),
    setSubscriptionStatus: vi.fn()
  },
  refreshSyncMock: vi.fn().mockResolvedValue(undefined)
}))

vi.mock('../../services/baishou-cloud-session.store', () => ({
  baishouCloudSessionStore: storeMock
}))

vi.mock('../incremental-sync-service.factory', () => ({
  refreshActiveBaiShouCloudSyncServiceIfNeeded: refreshSyncMock
}))

import {
  createDesktopCloudCheckout,
  getDesktopCloudOrderStatus,
  redeemDesktopCloudCode
} from '../baishou-cloud-billing.helper'

describe('createDesktopCloudCheckout idempotent already-paid handling', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    storeMock.listOrderRecords.mockReturnValue([])
  })

  it('activates subscription, refreshes sync service, and persists paid order when backend checkout returns status=paid', async () => {
    const createCheckout = vi.fn().mockResolvedValue({
      outTradeNo: 'BS-PAID-IDEMP-01',
      planId: 'amber_monthly',
      channel: 'alipay',
      requestedChannel: 'wechat',
      amountCents: 1800,
      currency: 'CNY',
      status: 'paid',
      payUrlOrQrCode: null,
      channelPayUrls: {},
      expiresAt: '2026-11-23T14:00:00.000Z'
    })
    storeMock.createApiClient.mockReturnValue({ createCheckout })

    const res = await createDesktopCloudCheckout({
      planId: 'amber_monthly',
      idempotencyKey: 'ck_amber_monthly_demo123456'
    })

    expect(res.status).toBe('paid')
    expect(storeMock.setSubscriptionStatus).toHaveBeenCalledWith('active')
    expect(refreshSyncMock).toHaveBeenCalledTimes(1)
    expect(storeMock.upsertOrderRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        outTradeNo: 'BS-PAID-IDEMP-01',
        planId: 'amber_monthly',
        channel: 'alipay',
        status: 'paid',
        paidAt: expect.any(String)
      })
    )
  })

  it('persists pending status without activating subscription when checkout is still pending', async () => {
    const createCheckout = vi.fn().mockResolvedValue({
      outTradeNo: 'BS-PEND-01',
      planId: 'sakura_monthly',
      channel: null,
      requestedChannel: null,
      amountCents: 520,
      currency: 'CNY',
      status: 'pending',
      payUrlOrQrCode: null,
      channelPayUrls: {},
      expiresAt: '2026-11-23T14:00:00.000Z'
    })
    storeMock.createApiClient.mockReturnValue({ createCheckout })

    await createDesktopCloudCheckout({ planId: 'sakura_monthly' })

    expect(storeMock.setSubscriptionStatus).not.toHaveBeenCalled()
    expect(refreshSyncMock).not.toHaveBeenCalled()
    expect(storeMock.upsertOrderRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        outTradeNo: 'BS-PEND-01',
        status: 'pending',
        paidAt: null
      })
    )
  })

  it('does not overwrite subscription status to active when an addon_download_10gb order is paid during readonly grace', async () => {
    const createCheckout = vi.fn().mockResolvedValue({
      outTradeNo: 'BS-ADDON-PAID-01',
      planId: 'addon_download_10gb',
      channel: 'wechat',
      requestedChannel: 'wechat',
      amountCents: 500,
      currency: 'CNY',
      status: 'paid',
      payUrlOrQrCode: null,
      channelPayUrls: {},
      expiresAt: '2026-11-23T14:00:00.000Z'
    })
    const getOrderStatus = vi.fn().mockResolvedValue({
      outTradeNo: 'BS-ADDON-PAID-02',
      planId: 'addon_download_10gb',
      channel: 'alipay',
      requestedChannel: 'alipay',
      amountCents: 500,
      status: 'paid',
      paidAt: '2026-11-23T13:55:00.000Z',
      createdAt: '2026-11-23T13:50:00.000Z'
    })
    storeMock.createApiClient.mockReturnValue({ createCheckout, getOrderStatus })

    await createDesktopCloudCheckout({ planId: 'addon_download_10gb' })
    await getDesktopCloudOrderStatus('BS-ADDON-PAID-02', 'alipay')

    expect(storeMock.setSubscriptionStatus).not.toHaveBeenCalled()
    expect(refreshSyncMock).toHaveBeenCalledTimes(2)
  })

  it('preserves local expired_readonly status when redeeming addon_download_10gb even if server returns raw status=active, while updating status for membership codes', async () => {
    const redeemCode = vi
      .fn()
      .mockResolvedValueOnce({
        planId: 'addon_download_10gb',
        status: 'active',
        currentPeriodEnd: '2026-11-01T00:00:00.000Z',
        storageQuotaBytes: 1024,
        historyQuotaBytes: 1024,
        monthlyDownloadQuotaBytes: 2048,
        addonDownloadQuotaBytes: 10 * 1024 * 1024 * 1024,
        addonDownloadExpiresAt: '2026-12-26T00:00:00.000Z',
        maxDevices: 2
      })
      .mockResolvedValueOnce({
        planId: 'breeze_monthly',
        status: 'active',
        currentPeriodEnd: '2026-12-27T00:00:00.000Z',
        storageQuotaBytes: 2 * 1024 * 1024 * 1024,
        historyQuotaBytes: 2 * 1024 * 1024 * 1024,
        monthlyDownloadQuotaBytes: 5 * 1024 * 1024 * 1024,
        maxDevices: 4
      })
    storeMock.createApiClient.mockReturnValue({ redeemCode })

    await redeemDesktopCloudCode('BS-ADDON-DEMO-0001')
    expect(storeMock.setSubscriptionStatus).not.toHaveBeenCalled()
    expect(refreshSyncMock).toHaveBeenCalledTimes(1)

    await redeemDesktopCloudCode('BS-BREEZE-DEMO-0002')
    expect(storeMock.setSubscriptionStatus).toHaveBeenCalledWith('active')
    expect(refreshSyncMock).toHaveBeenCalledTimes(2)
  })
})
