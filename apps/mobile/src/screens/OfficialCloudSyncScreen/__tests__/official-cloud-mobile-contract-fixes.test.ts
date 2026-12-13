import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const storageBacking = new Map<string, string>()

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async (key: string) => storageBacking.get(key) ?? null),
    setItem: vi.fn(async (key: string, val: string) => {
      storageBacking.set(key, val)
    }),
    removeItem: vi.fn(async (key: string) => {
      storageBacking.delete(key)
    })
  }
}))

vi.mock('react-native', () => ({
  Platform: {
    OS: 'android',
    Version: 35
  }
}))

vi.mock('@baishou/ui/native', () => ({
  launchAvatarImageLibraryAsync: vi.fn(),
  requestAvatarLibraryPermission: vi.fn()
}))

import { listAndReconcileMobileCloudOrders } from '../../../services/mobile-baishou-cloud-billing.helper'
import { mobileBaiShouCloudSessionStore } from '../../../services/mobile-baishou-cloud-session.store'
import {
  formatOfficialCloudLocalDate,
  formatOfficialCloudLocalDateTime,
  resolveMobileMemberBannerDesc,
  resolveMobileMemberBannerTitle
} from '../official-cloud-mobile.utils'

const here = dirname(fileURLToPath(import.meta.url))
const screenDir = join(here, '..')

describe('OfficialCloudSyncScreen contract & status regressions', () => {
  beforeEach(() => {
    storageBacking.clear()
    mobileBaiShouCloudSessionStore.resetCacheForTesting()
  })

  it('preserves expired_readonly status when reconciling a paid addon_download_10gb order', async () => {
    await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'acc_tok_addon',
      refreshToken: 'ref_tok_addon',
      user: {
        id: 'usr_grace',
        email: 'user@example.com',
        nickname: 'Alice',
        avatarUrl: null,
        hasE2eeMasterKey: true,
        createdAt: '2026-01-01T00:00:00.000Z'
      }
    })
    await mobileBaiShouCloudSessionStore.setSubscriptionStatus('expired_readonly')
    await mobileBaiShouCloudSessionStore.upsertOrderRecord({
      outTradeNo: 'ORD_ADDON_PAID',
      planId: 'addon_download_10gb',
      amountCents: 500,
      channel: 'wechat',
      status: 'pending',
      createdAt: '2026-11-26T04:00:00.000Z',
      paidAt: null
    })

    const createClientSpy = vi
      .spyOn(mobileBaiShouCloudSessionStore, 'createApiClient')
      .mockReturnValue({
        getOrderStatus: vi.fn(async () => ({
          outTradeNo: 'ORD_ADDON_PAID',
          planId: 'addon_download_10gb',
          amountCents: 500,
          channel: 'wechat' as const,
          status: 'paid' as const,
          paidAt: '2026-11-26T04:01:00.000Z'
        }))
      } as unknown as ReturnType<typeof mobileBaiShouCloudSessionStore.createApiClient>)

    try {
      const res = await listAndReconcileMobileCloudOrders({
        apiBaseUrl: 'https://sync.foxletters.com'
      })
      expect(res.newlyPaidCount).toBe(1)
      expect(mobileBaiShouCloudSessionStore.getSubscriptionStatus()).toBe('expired_readonly')
    } finally {
      createClientSpy.mockRestore()
    }
  })

  it('formats local timestamps cleanly and resolves non-contradictory titles/banners across active, expired and purged states', () => {
    expect(formatOfficialCloudLocalDate(null, '未设置')).toBe('未设置')
    expect(formatOfficialCloudLocalDate('2026-11-26T12:00:00.000Z', '未设置')).toMatch(
      /^\d{4}-\d{2}-\d{2}$/
    )
    expect(formatOfficialCloudLocalDateTime('2026-11-26T12:34:56.000Z', false)).toMatch(
      /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/
    )
    expect(formatOfficialCloudLocalDateTime('2026-11-26T12:34:56.000Z', true)).toMatch(
      /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/
    )

    const identityT = ((_k: string, fallback: string) => fallback) as never
    const baseSub = {
      planId: 'amber_monthly',
      storageQuotaBytes: 0,
      storageUsedBytes: 0,
      historyQuotaBytes: 0,
      historyUsedBytes: 0,
      historyRetentionDays: 30,
      monthlyDownloadQuotaBytes: 0,
      monthlyDownloadUsedBytes: 0,
      maxDevices: 6,
      maxSingleFileSizeBytes: 0,
      headRevision: 0,
      currentPeriodEnd: null,
      readonlyPeriodEnd: null,
      frozenPeriodEnd: null
    }

    const purgedBanner = resolveMobileMemberBannerDesc({
      sub: { ...baseSub, status: 'expired_purged' },
      subStatus: 'expired_purged',
      refreshing: false,
      overviewError: null,
      formatShortDate: () => '-',
      t: identityT
    })
    expect(purgedBanner).toContain('清理完毕')

    expect(
      resolveMobileMemberBannerTitle({
        activeTier: null,
        sub: null,
        subStatus: 'expired_purged',
        t: identityT
      })
    ).toBe('原订阅已超期且云端数据已清理')
    expect(
      resolveMobileMemberBannerTitle({
        activeTier: null,
        sub: null,
        subStatus: 'expired_readonly',
        t: identityT
      })
    ).toBe('会员已到期 · 自动同步已暂停')
    expect(
      resolveMobileMemberBannerTitle({
        activeTier: null,
        sub: null,
        subStatus: 'expired_frozen',
        t: identityT
      })
    ).toBe('会员已到期 · 自动同步已暂停')
    expect(
      resolveMobileMemberBannerTitle({
        activeTier: null,
        sub: null,
        subStatus: 'active',
        t: identityT
      })
    ).toBe('官方云会员守护中')
    expect(
      resolveMobileMemberBannerTitle({
        activeTier: 'amber',
        sub: { ...baseSub, status: 'active' },
        subStatus: 'active',
        t: identityT
      })
    ).toContain('秋晓')

    const accountCardSrc = readFileSync(
      join(screenDir, 'OfficialCloudMobileAccountCard.tsx'),
      'utf8'
    )
    expect(accountCardSrc).toContain("sub.status !== 'expired_purged'")
    expect(accountCardSrc).toContain('resolveMobileMemberBannerTitle')
  })
})
