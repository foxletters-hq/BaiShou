import { createRequire } from 'node:module'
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

import { BAISHOU_CLOUD_FALLBACK_PLANS } from '@baishou/shared'
import { APP_VERSION_NUMBER } from '../../../app-version'
import { listAndReconcileMobileCloudOrders } from '../../../services/mobile-baishou-cloud-billing.helper'
import {
  mobileBaiShouCloudSessionStore,
  subscribeMobileCloudAutoSyncTrigger
} from '../../../services/mobile-baishou-cloud-session.store'
import { buildSettledCheckoutOrderRecord } from '../official-cloud-checkout.util'
import {
  buildAlipayDeepLink,
  isWeChatNativePayQrUrl,
  launchMobileCheckoutPayUrl,
  resolveMobileCheckoutLaunchButtonLabel,
  resolveMobileCheckoutLaunchNotice,
  resolveOfficialCloudTierFromPlanId
} from '../official-cloud-mobile.utils'

const here = dirname(fileURLToPath(import.meta.url))
const screenDir = join(here, '..')
const readScreenFile = (name: string) => readFileSync(join(screenDir, name), 'utf8')

describe('OfficialCloudSyncScreen v2.0 Desktop Parity', () => {
  beforeEach(() => {
    storageBacking.clear()
    mobileBaiShouCloudSessionStore.resetCacheForTesting()
  })

  it('resolves seasonal tier from catalog planId and prefix fallback (including half-year redeem codes)', () => {
    expect(resolveOfficialCloudTierFromPlanId('breeze_monthly', BAISHOU_CLOUD_FALLBACK_PLANS)).toBe(
      'breeze'
    )
    expect(
      resolveOfficialCloudTierFromPlanId('breeze_semiannual', BAISHOU_CLOUD_FALLBACK_PLANS)
    ).toBe('breeze')
    expect(
      resolveOfficialCloudTierFromPlanId('amber-gift-180d', BAISHOU_CLOUD_FALLBACK_PLANS)
    ).toBe('amber')
    expect(resolveOfficialCloudTierFromPlanId('sakura_trial', BAISHOU_CLOUD_FALLBACK_PLANS)).toBe(
      'sakura'
    )
    expect(resolveOfficialCloudTierFromPlanId('serene_yearly', BAISHOU_CLOUD_FALLBACK_PLANS)).toBe(
      'serene'
    )
    expect(resolveOfficialCloudTierFromPlanId('addon_10g', BAISHOU_CLOUD_FALLBACK_PLANS)).toBe(
      'addon'
    )
    expect(
      resolveOfficialCloudTierFromPlanId('unknown_plan', BAISHOU_CLOUD_FALLBACK_PLANS)
    ).toBeNull()
  })

  it('launches Alipay via alipays:// even when Android 11+ canOpenURL returns false, and falls back to H5 when alipays:// fails', async () => {
    // 场景 1：Android 11+ 无 <queries> 时 canOpenURL 返回 false，仍应直接尝试拉起 alipays://
    const androidOpened: string[] = []
    const resAndroid = await launchMobileCheckoutPayUrl(
      'https://qr.alipay.com/bax0987654321',
      'alipay',
      {
        linking: {
          canOpenURL: async () => false,
          openURL: async (url) => {
            androidOpened.push(url)
          }
        }
      }
    )
    expect(resAndroid).toEqual({ mode: 'alipay_app', savedToGallery: false })
    expect(androidOpened).toEqual([
      `alipays://platformapi/startapp?saId=10000007&qrcode=${encodeURIComponent('https://qr.alipay.com/bax0987654321')}`
    ])

    // 场景 2：ur.alipay.com 与非 qr 的 alipay.com H5 链接也能转为对应 alipays:// 协议
    expect(buildAlipayDeepLink('https://ur.alipay.com/demo123')).toContain('saId=10000007&qrcode=')
    expect(buildAlipayDeepLink('https://render.alipay.com/p/cashier?t=1')).toContain(
      'saId=20000067&url='
    )

    // 场景 3：真正未安装支付宝（openURL(alipays://...) 抛错）时才回退至浏览器 H5 链接
    const fallbackOpened: string[] = []
    const resFallback = await launchMobileCheckoutPayUrl(
      'https://qr.alipay.com/bax0987654321',
      'alipay',
      {
        linking: {
          canOpenURL: async () => false,
          openURL: async (url) => {
            if (url.startsWith('alipays://')) {
              throw new Error('ActivityNotFoundException')
            }
            fallbackOpened.push(url)
          }
        }
      }
    )
    expect(resFallback).toEqual({ mode: 'browser_h5', savedToGallery: false })
    expect(fallbackOpened).toEqual(['https://qr.alipay.com/bax0987654321'])

    await expect(
      launchMobileCheckoutPayUrl('   ', 'alipay', {
        canOpenURL: async () => false,
        openURL: async () => {}
      })
    ).rejects.toThrow()
  })

  it('saves WeChat Native Pay QR PNG to gallery and launches WeChat cleanly instead of broken bizpayurl intent', async () => {
    const savedImages: string[] = []
    const openedUrls: string[] = []
    const wechatNativeUrl = 'weixin://wxpay/bizpayurl?pr=demo20261118'

    expect(isWeChatNativePayQrUrl(wechatNativeUrl)).toBe(true)

    const res = await launchMobileCheckoutPayUrl(wechatNativeUrl, 'wechat', {
      linking: {
        canOpenURL: async () => false,
        openURL: async (url) => {
          openedUrls.push(url)
        }
      },
      saveImageToGallery: async (uri) => {
        savedImages.push(uri)
      }
    })
    expect(res).toEqual({ mode: 'wechat_qr_saved', savedToGallery: true })
    expect(savedImages).toHaveLength(1)
    expect(savedImages[0]!.startsWith('data:image/png;base64,')).toBe(true)
    expect(openedUrls).toEqual(['weixin://'])

    // 当 weixin:// openURL 受阻但原生包名启动成功时，仍返回 wechat_qr_saved
    const nativeLaunchedPkgs: string[] = []
    const resPkg = await launchMobileCheckoutPayUrl(wechatNativeUrl, 'wechat', {
      linking: {
        canOpenURL: async () => false,
        openURL: async () => {
          throw new Error('blocked')
        }
      },
      saveImageToGallery: async () => {},
      launchAppPackage: (pkg) => {
        nativeLaunchedPkgs.push(pkg)
        return true
      }
    })
    expect(nativeLaunchedPkgs).toEqual(['com.tencent.mm'])
    expect(resPkg).toEqual({ mode: 'wechat_qr_saved', savedToGallery: true })

    // 当图片已保存至相册但未能自动打开微信时，降级返回手动扫码指引
    const resManual = await launchMobileCheckoutPayUrl(wechatNativeUrl, 'wechat', {
      linking: {
        canOpenURL: async () => false,
        openURL: async () => {
          throw new Error('not installed')
        }
      },
      saveImageToGallery: async () => {},
      launchAppPackage: () => false
    })
    expect(resManual).toEqual({ mode: 'wechat_qr_saved_launch_failed', savedToGallery: true })

    // 保存收款码失败但微信拉起成功时，绝不静默返回 wechat_app，而是返回 wechat_qr_save_failed 与可读原因
    const resSaveFailed = await launchMobileCheckoutPayUrl(wechatNativeUrl, 'wechat', {
      linking: {
        canOpenURL: async () => false,
        openURL: async () => {}
      },
      saveImageToGallery: async () => {
        throw new Error('Failed to create MediaStore entry')
      }
    })
    expect(resSaveFailed).toEqual({
      mode: 'wechat_qr_save_failed',
      savedToGallery: false,
      saveErrorMessage: 'Failed to create MediaStore entry'
    })
    const saveFailedNotice = resolveMobileCheckoutLaunchNotice(resSaveFailed, 'wechat', ((
      _k: string,
      fallback: string,
      vars?: Record<string, string>
    ) => (vars?.reason ? fallback.replace('{{reason}}', vars.reason) : fallback)) as never)
    expect(saveFailedNotice).toContain('Failed to create MediaStore entry')
    expect(saveFailedNotice).toContain('截屏')

    // wxp:// 微信收款码协议同样走保存并打开微信流程
    expect(isWeChatNativePayQrUrl('wxp://f2f0demo20261123')).toBe(true)

    // 非 Native Pay 的 weixin://wap/pay 链接直接调用 openURL
    const directOpened: string[] = []
    const resDirect = await launchMobileCheckoutPayUrl(
      'weixin://wap/pay?prepayid=demo123',
      'wechat',
      {
        linking: {
          canOpenURL: async () => false,
          openURL: async (url) => {
            directOpened.push(url)
          }
        }
      }
    )
    expect(directOpened).toEqual(['weixin://wap/pay?prepayid=demo123'])
    expect(resDirect).toEqual({ mode: 'wechat_app', savedToGallery: false })

    const identityT = ((_k: string, fallback: string) => fallback) as unknown as (
      k: string,
      f: string
    ) => string
    expect(
      resolveMobileCheckoutLaunchButtonLabel(wechatNativeUrl, 'wechat', identityT as never)
    ).toBe('保存并打开微信')
    expect(resolveMobileCheckoutLaunchNotice(res, 'wechat', identityT as never)).toContain('扫一扫')
  })

  it('places mobile checkout launch button inside modalActionsStyle footer alongside 关闭 and declares Android payment queries', () => {
    const checkoutSrc = readScreenFile('OfficialCloudMobileCheckoutModal.tsx')
    const footerIdx = checkoutSrc.indexOf('style={modalActionsStyle}')
    expect(footerIdx).toBeGreaterThan(-1)
    const footerBlock = checkoutSrc.slice(footerIdx)
    expect(footerBlock).toContain('common.close')
    expect(footerBlock).toContain('canLaunchPayUrl')
    expect(footerBlock).toContain('handleOpenPayLink')
    expect(checkoutSrc.slice(0, footerIdx)).not.toContain('handleOpenPayLink()')
    expect(checkoutSrc).toContain("const channel: BaiShouCloudPayChannel = 'alipay'")
    expect(checkoutSrc).not.toContain('<SegmentedControl')
    expect(checkoutSrc).not.toContain('saveMobileImageToGallery')
    expect(checkoutSrc).toContain('checkout_mobile_wechat_desktop_hint')

    const req = createRequire(import.meta.url)
    const { ensurePaymentQueries } = req('../../../../plugins/withAndroidPaymentQueries.js')
    const manifest: { manifest: { queries: unknown[] } } = {
      manifest: {
        queries: [{ intent: [{ action: [{ $: { 'android:name': 'demo.action' } }] }] }]
      }
    }
    ensurePaymentQueries(manifest)
    const serialized = JSON.stringify(manifest.manifest.queries)
    expect(serialized).toContain('com.tencent.mm')
    expect(serialized).toContain('com.eg.android.AlipayGphone')
    expect(serialized).toContain('weixin')
    expect(serialized).toContain('alipays')
    expect(serialized).toContain('demo.action')
  })

  it('reports real APP_VERSION_NUMBER in mobile cloud device metadata instead of hardcoded 1.0.0', () => {
    const meta = mobileBaiShouCloudSessionStore.getDeviceMetadata()
    expect(meta.appVersion).toBe(APP_VERSION_NUMBER)
    expect(meta.appVersion).not.toBe('1.0.0')
  })

  it('reconciles pending orders against remote status, marks subscription active, and triggers auto-sync on paid', async () => {
    await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'acc_tok_1',
      refreshToken: 'ref_tok_1',
      user: {
        id: 'usr_1',
        email: 'demo@example.com',
        nickname: 'DemoUser',
        avatarUrl: null,
        hasE2eeMasterKey: true,
        createdAt: '2026-01-01T00:00:00.000Z'
      }
    })
    await mobileBaiShouCloudSessionStore.upsertOrderRecord({
      outTradeNo: 'ORD_PENDING_PAID',
      planId: 'breeze_monthly',
      amountCents: 600,
      channel: 'alipay',
      status: 'pending',
      createdAt: '2026-11-14T04:00:00.000Z',
      paidAt: null
    })
    await mobileBaiShouCloudSessionStore.upsertOrderRecord({
      outTradeNo: 'ORD_PENDING_CLOSED',
      planId: 'sakura_monthly',
      amountCents: 300,
      channel: null,
      requestedChannel: 'wechat',
      status: 'pending',
      createdAt: '2026-11-14T03:00:00.000Z',
      paidAt: null
    })

    const getOrderStatusMock = vi.fn(async (outTradeNo: string) => {
      if (outTradeNo === 'ORD_PENDING_PAID') {
        return {
          outTradeNo,
          planId: 'breeze_monthly',
          amountCents: 600,
          channel: 'alipay' as const,
          status: 'paid' as const,
          paidAt: '2026-11-14T04:01:12.000Z'
        }
      }
      return {
        outTradeNo,
        planId: 'sakura_monthly',
        amountCents: 300,
        channel: 'wechat' as const,
        status: 'closed' as const,
        paidAt: null
      }
    })

    const createClientSpy = vi
      .spyOn(mobileBaiShouCloudSessionStore, 'createApiClient')
      .mockReturnValue({
        getOrderStatus: getOrderStatusMock
      } as unknown as ReturnType<typeof mobileBaiShouCloudSessionStore.createApiClient>)

    const triggers: string[] = []
    const unsub = subscribeMobileCloudAutoSyncTrigger((reason) => triggers.push(reason))

    try {
      const res = await listAndReconcileMobileCloudOrders({
        apiBaseUrl: 'https://sync.foxletters.com'
      })
      expect(res.newlyPaidCount).toBe(1)
      expect(getOrderStatusMock).toHaveBeenCalledWith('ORD_PENDING_PAID', 'alipay')
      expect(getOrderStatusMock).toHaveBeenCalledWith('ORD_PENDING_CLOSED', 'wechat')
      const byNo = new Map(res.orders.map((o) => [o.outTradeNo, o]))
      expect(byNo.get('ORD_PENDING_PAID')?.status).toBe('paid')
      expect(byNo.get('ORD_PENDING_PAID')?.paidAt).toBe('2026-11-14T04:01:12.000Z')
      expect(byNo.get('ORD_PENDING_CLOSED')?.status).toBe('closed')
      expect(mobileBaiShouCloudSessionStore.getSubscriptionStatus()).toBe('active')
      expect(triggers).toContain('subscription-renewed')
    } finally {
      unsub()
      createClientSpy.mockRestore()
    }
  })

  it('wires 401 auth revocation listener, foreground checkout instant polling, redeem toast, and addon quota suffix in UI components', () => {
    const screenSrc = readScreenFile('OfficialCloudSyncScreen.tsx')
    expect(screenSrc).toContain('subscribeMobileCloudSessionChange')
    expect(screenSrc).toContain('updateCachedUser')
    const autoSyncSrc = readFileSync(
      join(screenDir, '../../providers/useOfficialCloudAutoSync.ts'),
      'utf8'
    )
    expect(autoSyncSrc).toContain('toast_auth_revoked')

    const checkoutSrc = readScreenFile('OfficialCloudMobileCheckoutModal.tsx')
    const checkoutUtilSrc = readScreenFile('official-cloud-checkout.util.ts')
    expect(checkoutSrc).toContain('AppState.addEventListener')
    expect(checkoutSrc).toContain('launchMobileCheckoutPayUrl')
    expect(checkoutUtilSrc).toContain('checkout_modal_title_addon')
    expect(checkoutSrc).toContain('createBillingIdempotencyKey')
    expect(checkoutSrc).toContain('getOrderStatus(activeOutTradeNo, channel)')

    const ordersSrc = readScreenFile('OfficialCloudMobileOrdersModal.tsx')
    expect(ordersSrc).toContain('listAndReconcileMobileCloudOrders')

    const plansSrc = `${readScreenFile('OfficialCloudPlansScreen.tsx')}\n${readScreenFile('OfficialCloudMobilePlansCard.tsx')}`
    expect(plansSrc).toContain('toast_redeem_success')
    expect(plansSrc).toContain('resolveOfficialCloudTierFromPlanId')

    const accountSrc = readScreenFile('OfficialCloudMobileAccountCard.tsx')
    const quotaHelpUtilSrc = readScreenFile('official-cloud-quota-help.util.ts')
    expect(accountSrc).toContain('buildDownloadQuotaHelpBreakdown')
    expect(accountSrc).toContain('<HelpTooltip')
    expect(accountSrc).not.toContain('quota_addon_suffix')
    expect(accountSrc).not.toContain('quota_addon_independent_line')
    expect(quotaHelpUtilSrc).toContain('resolveBaiShouCloudDownloadQuotaState')
    expect(quotaHelpUtilSrc).toContain('quota_download_addon_independent_detail')
    expect(accountSrc).toContain('清理队列中')

    expect(plansSrc).toContain('canPurchaseAddon')
    expect(plansSrc).toContain('isDisabled={!canPurchaseAddon}')
    expect(plansSrc).toContain('btn_addon_requires_membership')
    expect(plansSrc).toContain('addonDownloadExpiresAt')

    const celebrateSrc = readScreenFile('OfficialCloudMobileCelebrationModal.tsx')
    expect(celebrateSrc).toContain('{formattedExpiry ? (')

    const actionsSrc = readScreenFile('useOfficialCloudScreenActions.ts')
    expect(actionsSrc).toContain('err_versions_subscription_locked')

    const versionsSrc = readScreenFile('OfficialCloudVersionsScreen.tsx')
    expect(versionsSrc).toContain('canAccessVersions')
    expect(checkoutSrc).toContain("baseRes.status === 'paid'")
    expect(checkoutSrc).toContain("chRes.status === 'paid'")

    const breezePlan = BAISHOU_CLOUD_FALLBACK_PLANS.find((p) => p.planId === 'breeze_monthly')!
    const settledFromCheckout = buildSettledCheckoutOrderRecord(
      'BS-PAID-MOBILE-1',
      breezePlan,
      {
        channel: 'alipay',
        requestedChannel: 'wechat',
        amountCents: 1200
      },
      'wechat',
      'paid'
    )
    expect(settledFromCheckout).toMatchObject({
      outTradeNo: 'BS-PAID-MOBILE-1',
      planId: 'breeze_monthly',
      channel: 'alipay',
      status: 'paid'
    })
    expect(settledFromCheckout.paidAt).toBeTruthy()
  })
})
