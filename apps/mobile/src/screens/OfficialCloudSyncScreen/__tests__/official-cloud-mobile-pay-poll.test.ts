import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const storageBacking = new Map<string, string>()
const appStateListeners = new Set<(state: string) => void>()
const mockAppState = vi.hoisted(() => ({
  currentState: 'active' as string
}))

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
  },
  AppState: {
    get currentState() {
      return mockAppState.currentState
    },
    addEventListener: vi.fn((_type: string, handler: (state: string) => void) => {
      appStateListeners.add(handler)
      return {
        remove: () => {
          appStateListeners.delete(handler)
        }
      }
    })
  }
}))

import { BAISHOU_CLOUD_FALLBACK_PLANS } from '@baishou/shared'
import {
  dismissActiveMobileCloudCelebration,
  getActiveMobileCloudCelebration,
  getTrackedMobileCloudOrderCount,
  hasMobileCloudOrderLaunched,
  markMobileCloudOrderLaunched,
  registerMobileCloudPendingOrder,
  resetMobileCloudOrderPollerForTesting,
  setMobileCloudLocalCelebrationVisible,
  settleMobileCloudPaidOrder
} from '../../../services/mobile-baishou-cloud-order-poller.service'
import {
  mobileBaiShouCloudSessionStore,
  subscribeMobileCloudAutoSyncTrigger
} from '../../../services/mobile-baishou-cloud-session.store'

const here = dirname(fileURLToPath(import.meta.url))
const screenDir = join(here, '..')
const mobileRootDir = join(screenDir, '../../..')

function emitAppState(next: 'active' | 'background' | 'inactive'): void {
  mockAppState.currentState = next
  for (const fn of Array.from(appStateListeners)) {
    fn(next)
  }
}

describe('Mobile Official Cloud Background Order Poller, Global Celebration & Alipay Re-Launch', () => {
  const breezePlan = BAISHOU_CLOUD_FALLBACK_PLANS.find((p) => p.planId === 'breeze_monthly')!

  beforeEach(async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-28T09:00:00.000Z'))
    storageBacking.clear()
    appStateListeners.clear()
    mockAppState.currentState = 'active'
    mobileBaiShouCloudSessionStore.resetCacheForTesting()
    resetMobileCloudOrderPollerForTesting()

    await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'acc_tok_poll_1',
      refreshToken: 'ref_tok_poll_1',
      user: {
        id: 'user_poll_1',
        email: 'user@example.com',
        nickname: 'Alice',
        avatarUrl: null,
        hasE2eeMasterKey: true,
        createdAt: '2026-01-01T00:00:00.000Z'
      }
    })
  })

  afterEach(() => {
    resetMobileCloudOrderPollerForTesting()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('right-aligns the celebration confirm button in OfficialCloudMobileCelebrationModal and mounts global host in root _layout.tsx', () => {
    const celebrateSrc = readFileSync(
      join(screenDir, 'OfficialCloudMobileCelebrationModal.tsx'),
      'utf8'
    )
    expect(celebrateSrc).toContain('style={[modalActionsStyle, styles.footerActions]}')
    expect(celebrateSrc).toContain("justifyContent: 'flex-end'")
    expect(celebrateSrc).toContain("flexDirection: 'row'")
    expect(celebrateSrc).not.toContain('style={styles.confirmBtn}')

    const rootLayoutSrc = readFileSync(join(mobileRootDir, 'app', '_layout.tsx'), 'utf8')
    expect(rootLayoutSrc).toContain('<OfficialCloudMobileGlobalCelebrationHost />')
  })

  it('continues polling after checkout modal closes, settles once per outTradeNo, updates quota expiry, and coordinates celebration mutex', async () => {
    let statusPolls = 0
    const getOrderStatusMock = vi.fn(async (outTradeNo: string) => {
      statusPolls += 1
      if (statusPolls === 1) {
        return {
          outTradeNo,
          planId: 'breeze_monthly' as const,
          channel: null,
          amountCents: 1200,
          status: 'pending' as const,
          paidAt: null,
          createdAt: '2026-11-28T09:00:00.000Z'
        }
      }
      return {
        outTradeNo,
        planId: 'breeze_monthly' as const,
        channel: 'alipay' as const,
        amountCents: 1200,
        status: 'paid' as const,
        paidAt: '2026-11-28T09:00:05.000Z',
        createdAt: '2026-11-28T09:00:00.000Z'
      }
    })
    const getAccountOverviewMock = vi.fn(async () => ({
      user: {
        id: 'user_poll_1',
        email: 'user@example.com',
        nickname: 'Alice',
        avatarUrl: null,
        hasE2eeMasterKey: true,
        createdAt: '2026-01-01T00:00:00.000Z'
      },
      activeDeviceCount: 1,
      subscription: {
        planId: 'breeze_monthly',
        status: 'active' as const,
        storageQuotaBytes: 2 * 1024 ** 3,
        storageUsedBytes: 0,
        historyQuotaBytes: 2 * 1024 ** 3,
        historyUsedBytes: 0,
        historyRetentionDays: 30,
        monthlyDownloadQuotaBytes: 5 * 1024 ** 3,
        monthlyDownloadUsedBytes: 0,
        maxDevices: 4,
        maxSingleFileSizeBytes: 100 * 1024 ** 2,
        headRevision: 1,
        currentPeriodEnd: '2026-12-29T09:00:05.000Z',
        readonlyPeriodEnd: null,
        frozenPeriodEnd: null
      }
    }))

    vi.spyOn(mobileBaiShouCloudSessionStore, 'createApiClient').mockReturnValue({
      getOrderStatus: getOrderStatusMock,
      getAccountOverview: getAccountOverviewMock
    } as unknown as ReturnType<typeof mobileBaiShouCloudSessionStore.createApiClient>)

    const autoSyncReasons: string[] = []
    const unsubAutoSync = subscribeMobileCloudAutoSyncTrigger((r) => autoSyncReasons.push(r))

    try {
      // 用户打开收银台注册了待支付单，随后直接关掉弹窗退回其他页面
      registerMobileCloudPendingOrder({
        outTradeNo: 'BS-BG-POLL-001',
        apiBaseUrl: 'https://sync.foxletters.com',
        plan: breezePlan,
        channel: 'alipay',
        isRenewal: false,
        expiresAt: '2026-11-28T09:30:00.000Z'
      })
      expect(getTrackedMobileCloudOrderCount()).toBe(1)

      // 第 1 次定时轮询（3s）：仍为 pending
      await vi.advanceTimersByTimeAsync(3_100)
      expect(getOrderStatusMock).toHaveBeenCalledTimes(1)
      expect(getActiveMobileCloudCelebration()).toBeNull()

      // 假设页面本地兑换码庆祝正在显示：开启互斥锁
      setMobileCloudLocalCelebrationVisible(true)

      // 用户从支付宝切回前台（background -> active）：立即触发第 2 次查单，检测到 paid！
      emitAppState('background')
      emitAppState('active')
      await vi.advanceTimersByTimeAsync(50)

      expect(getOrderStatusMock).toHaveBeenCalledTimes(2)
      expect(getTrackedMobileCloudOrderCount()).toBe(0)
      expect(mobileBaiShouCloudSessionStore.getSubscriptionStatus()).toBe('active')
      expect(autoSyncReasons).toEqual(['subscription-renewed'])

      // 本地弹窗关闭前，全局宿主暂不抢占重叠弹出
      expect(getActiveMobileCloudCelebration()).toBeNull()
      setMobileCloudLocalCelebrationVisible(false)

      // 本地弹窗关闭后立即弹出该笔到账庆祝，且带有最新 currentPeriodEnd
      const celebration = getActiveMobileCloudCelebration()
      expect(celebration).toMatchObject({
        id: 'BS-BG-POLL-001',
        planId: 'breeze_monthly',
        tier: 'breeze',
        expiresAt: '2026-12-29T09:00:05.000Z',
        isRenewal: false,
        source: 'payment'
      })

      dismissActiveMobileCloudCelebration()
      expect(getActiveMobileCloudCelebration()).toBeNull()

      // 重复调用同一笔 outTradeNo 结算：严格幂等返回 false，绝不二次弹窗或二次发事件
      const duplicateSettled = await settleMobileCloudPaidOrder({
        outTradeNo: 'BS-BG-POLL-001',
        apiBaseUrl: 'https://sync.foxletters.com',
        plan: breezePlan,
        channel: 'alipay'
      })
      expect(duplicateSettled).toBe(false)
      expect(getActiveMobileCloudCelebration()).toBeNull()
      expect(autoSyncReasons).toHaveLength(1)
    } finally {
      unsubAutoSync()
    }
  })

  it('retains previously launched order when superseded by a fresh re-launch order and rescues late payment on the old order', async () => {
    const getOrderStatusMock = vi.fn(async (outTradeNo: string) => {
      if (outTradeNo === 'BS-LAUNCHED-OLD') {
        return {
          outTradeNo,
          planId: 'breeze_monthly' as const,
          channel: 'alipay' as const,
          amountCents: 1200,
          status: 'paid' as const,
          paidAt: '2026-11-28T09:00:12.000Z',
          createdAt: '2026-11-28T09:00:00.000Z'
        }
      }
      return {
        outTradeNo,
        planId: 'breeze_monthly' as const,
        channel: null,
        amountCents: 1200,
        status: 'pending' as const,
        paidAt: null,
        createdAt: '2026-11-28T09:00:06.000Z'
      }
    })

    vi.spyOn(mobileBaiShouCloudSessionStore, 'createApiClient').mockReturnValue({
      getOrderStatus: getOrderStatusMock,
      getAccountOverview: vi.fn().mockResolvedValue({
        user: {
          id: 'user_poll_1',
          email: 'user@example.com',
          nickname: 'Alice',
          avatarUrl: null,
          hasE2eeMasterKey: true,
          createdAt: '2026-01-01T00:00:00.000Z'
        },
        activeDeviceCount: 1,
        subscription: {
          planId: 'breeze_monthly',
          status: 'active',
          currentPeriodEnd: '2026-12-29T09:00:12.000Z'
        }
      })
    } as unknown as ReturnType<typeof mobileBaiShouCloudSessionStore.createApiClient>)

    // 1) 未拉起过外部支付的旧单被新单替换时直接移除
    registerMobileCloudPendingOrder({
      outTradeNo: 'BS-UNLAUNCHED-OLD',
      apiBaseUrl: 'https://sync.foxletters.com',
      plan: breezePlan,
      channel: 'alipay'
    })
    registerMobileCloudPendingOrder({
      outTradeNo: 'BS-LAUNCHED-OLD',
      apiBaseUrl: 'https://sync.foxletters.com',
      plan: breezePlan,
      channel: 'alipay'
    })
    expect(getTrackedMobileCloudOrderCount()).toBe(1)

    // 2) 标记 BS-LAUNCHED-OLD 已拉起过支付宝，随后二次点击换出新单 BS-FRESH-NEW：两单同时保留跟踪！
    markMobileCloudOrderLaunched('BS-LAUNCHED-OLD')
    expect(hasMobileCloudOrderLaunched('BS-LAUNCHED-OLD')).toBe(true)

    registerMobileCloudPendingOrder({
      outTradeNo: 'BS-FRESH-NEW',
      apiBaseUrl: 'https://sync.foxletters.com',
      plan: breezePlan,
      channel: 'alipay'
    })
    expect(getTrackedMobileCloudOrderCount()).toBe(2)

    // 推进 6.1s：旧单迟到实付被捕获，自动结算并清理同套餐待付单
    await vi.advanceTimersByTimeAsync(6_100)
    expect(getActiveMobileCloudCelebration()?.id).toBe('BS-LAUNCHED-OLD')
    expect(getTrackedMobileCloudOrderCount()).toBe(0)

    // 同时静态核验 OfficialCloudMobileCheckoutModal 二次点击先查单、未付自动换新单实现
    const checkoutSrc = readFileSync(
      join(screenDir, 'OfficialCloudMobileCheckoutModal.tsx'),
      'utf8'
    )
    expect(checkoutSrc).toContain('hasLaunchedExternalPayRef')
    expect(checkoutSrc).toContain('alreadyLaunchedCurrent')
    expect(checkoutSrc).toContain('ensureUnifiedOrderAndChannelQr(selectedPlan, channel, true)')
  })
})
