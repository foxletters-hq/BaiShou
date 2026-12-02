import type { TFunction } from 'i18next'
import {
  buildQrCodeSvgData,
  logger,
  normalizeBaiShouCloudClientErrorMessage,
  renderQrPngDataUrl,
  type BaiShouCloudCheckoutResultDto,
  type BaiShouCloudOrderRecordDto,
  type BaiShouCloudOrderStatusDto,
  type BaiShouCloudPayChannel,
  type BaiShouCloudPlanSpecDto
} from '@baishou/shared'

const ORDER_CACHE_TTL_MS = 10 * 60 * 1000
const ORDER_EXPIRY_SAFETY_MS = 30 * 1000
const WECHAT_ANDROID_PACKAGE = 'com.tencent.mm'
const ALIPAY_ANDROID_PACKAGE = 'com.eg.android.AlipayGphone'

export interface UnifiedMobileOrderSession {
  planId: string
  outTradeNo: string
  amountCents: number
  expiresAt: string
  validUntilMs: number
  channelPayUrls: Partial<Record<BaiShouCloudPayChannel, string>>
}

export type MobileCheckoutLaunchMode =
  | 'alipay_app'
  | 'wechat_app'
  | 'wechat_qr_saved'
  | 'wechat_qr_saved_launch_failed'
  | 'wechat_qr_save_failed'
  | 'browser_h5'

export interface MobileCheckoutLaunchResult {
  mode: MobileCheckoutLaunchMode
  savedToGallery: boolean
  saveErrorMessage?: string
}

export interface MobileCheckoutLinkingLike {
  canOpenURL: (url: string) => Promise<boolean>
  openURL: (url: string) => Promise<unknown>
}

export interface LaunchMobileCheckoutOptions {
  linking?: MobileCheckoutLinkingLike
  saveImageToGallery?: (uriOrData: string) => Promise<void>
  launchAppPackage?: (packageName: string) => boolean
}

export function computeOrderValidUntilMs(res: BaiShouCloudCheckoutResultDto): number {
  const parsedExpiry = res.expiresAt ? Date.parse(res.expiresAt) : NaN
  if (Number.isFinite(parsedExpiry) && parsedExpiry > Date.now() + ORDER_EXPIRY_SAFETY_MS) {
    return parsedExpiry - ORDER_EXPIRY_SAFETY_MS
  }
  return Date.now() + ORDER_CACHE_TTL_MS
}

export function mergeChannelUrls(
  existing: Partial<Record<BaiShouCloudPayChannel, string>>,
  res: BaiShouCloudCheckoutResultDto,
  fallbackChannel?: BaiShouCloudPayChannel
): Partial<Record<BaiShouCloudPayChannel, string>> {
  const next: Partial<Record<BaiShouCloudPayChannel, string>> = {
    ...existing,
    ...(res.channelPayUrls ?? {})
  }
  const ch = res.requestedChannel ?? res.channel ?? fallbackChannel
  if ((ch === 'wechat' || ch === 'alipay') && res.payUrlOrQrCode) {
    next[ch] = res.payUrlOrQrCode
  }
  return next
}

export function isWeChatNativePayQrUrl(payUrl: string): boolean {
  return /^(?:weixin:\/\/wxpay\/|wxp:\/\/)/i.test(payUrl.trim())
}

export function buildAlipayDeepLink(payUrl: string): string | null {
  const trimmed = payUrl.trim()
  if (!trimmed) return null
  if (/^alipays?:\/\//i.test(trimmed)) return trimmed
  if (/^https?:\/\/(qr|ur)\.alipay\.com\//i.test(trimmed)) {
    return `alipays://platformapi/startapp?saId=10000007&qrcode=${encodeURIComponent(trimmed)}`
  }
  if (/^https?:\/\/([^/]+\.)?alipay\.com\//i.test(trimmed)) {
    return `alipays://platformapi/startapp?saId=20000067&url=${encodeURIComponent(trimmed)}`
  }
  return null
}

type PackageLauncherFn = (packageName: string) => boolean

async function tryOpenWeChatApp(
  linking: MobileCheckoutLinkingLike,
  launchPkg: () => Promise<PackageLauncherFn>
): Promise<boolean> {
  try {
    await linking.openURL('weixin://')
    return true
  } catch {
    const fn = await launchPkg()
    return fn(WECHAT_ANDROID_PACKAGE)
  }
}

/**
 * 拉起移动端收银台或支付客户端：
 * - 支付宝：直接尝试 alipays:// 唤端（绕过 Android 11+ 无 queries 时 canOpenURL 恒 false 的限制），失败再回退浏览器；
 * - 微信 Native Pay 二维码（weixin://wxpay/...）：微信限制外部 ACTION_VIEW 直付，自动保存高对比 PNG 到系统相册并打开微信；
 * - 其他 weixin:// / https:// 链接直接唤起。
 */
export async function launchMobileCheckoutPayUrl(
  payUrl: string,
  channel: BaiShouCloudPayChannel,
  optionsOrLinking?: LaunchMobileCheckoutOptions | MobileCheckoutLinkingLike
): Promise<MobileCheckoutLaunchResult> {
  const trimmed = payUrl.trim()
  if (!trimmed) {
    throw new Error('EMPTY_PAY_URL')
  }

  const opts: LaunchMobileCheckoutOptions =
    optionsOrLinking && 'openURL' in optionsOrLinking
      ? { linking: optionsOrLinking }
      : (optionsOrLinking ?? {})

  const linking = opts.linking ?? (await import('react-native')).Linking
  const getLaunchPkg = async (): Promise<PackageLauncherFn> => {
    if (opts.launchAppPackage) return opts.launchAppPackage
    const mod = await import('expo-baishou-server')
    return mod.launchAppPackage
  }

  if (channel === 'alipay' || /^alipays?:\/\//i.test(trimmed)) {
    const deepLink = buildAlipayDeepLink(trimmed)
    if (deepLink) {
      try {
        await linking.openURL(deepLink)
        return { mode: 'alipay_app', savedToGallery: false }
      } catch {
        if (/^alipays?:\/\//i.test(trimmed)) {
          const launchPkg = await getLaunchPkg()
          if (launchPkg(ALIPAY_ANDROID_PACKAGE)) {
            return { mode: 'alipay_app', savedToGallery: false }
          }
          throw new Error('ALIPAY_UNAVAILABLE')
        }
      }
    }
    await linking.openURL(trimmed)
    return { mode: 'browser_h5', savedToGallery: false }
  }

  if (isWeChatNativePayQrUrl(trimmed)) {
    let savedToGallery = false
    let saveError: unknown = null
    try {
      const pngDataUrl = renderQrPngDataUrl(trimmed, { margin: 4, scale: 8 })
      const saveGallery =
        opts.saveImageToGallery ??
        (await import('../../services/mobile-save-image-to-gallery')).saveMobileImageToGallery
      await saveGallery(pngDataUrl)
      savedToGallery = true
    } catch (err) {
      saveError = err
      logger.warn('[OfficialCloudCheckout] Failed to save WeChat QR code to gallery', {
        error: err instanceof Error ? err.message : String(err)
      })
    }

    const openedWeChat = await tryOpenWeChatApp(linking, getLaunchPkg)
    if (savedToGallery) {
      return {
        mode: openedWeChat ? 'wechat_qr_saved' : 'wechat_qr_saved_launch_failed',
        savedToGallery: true
      }
    }
    const saveErrorMessage = normalizeBaiShouCloudClientErrorMessage(saveError, '')
    if (openedWeChat) {
      return {
        mode: 'wechat_qr_save_failed',
        savedToGallery: false,
        ...(saveErrorMessage ? { saveErrorMessage } : {})
      }
    }
    throw saveError instanceof Error ? saveError : new Error('WECHAT_UNAVAILABLE')
  }

  if (channel === 'wechat' || /^weixin:\/\//i.test(trimmed)) {
    try {
      await linking.openURL(trimmed)
      return {
        mode: /^weixin:\/\//i.test(trimmed) ? 'wechat_app' : 'browser_h5',
        savedToGallery: false
      }
    } catch (err) {
      if (/^weixin:\/\//i.test(trimmed) && (await tryOpenWeChatApp(linking, getLaunchPkg))) {
        return { mode: 'wechat_app', savedToGallery: false }
      }
      throw err
    }
  }

  await linking.openURL(trimmed)
  return { mode: 'browser_h5', savedToGallery: false }
}

export function resolveMobileCheckoutLaunchButtonLabel(
  payUrl: string,
  channel: BaiShouCloudPayChannel,
  t: TFunction
): string {
  if (channel === 'alipay' || /^alipays?:\/\//i.test(payUrl.trim())) {
    return t('official_cloud.checkout_open_alipay_app', '拉起支付宝')
  }
  if (channel === 'wechat' && isWeChatNativePayQrUrl(payUrl)) {
    return t('official_cloud.checkout_open_wechat_qr', '保存并打开微信')
  }
  return t('official_cloud.checkout_open_browser', '打开收银台链接')
}

export function resolveMobileCheckoutModalTitle(
  selectedPlan: BaiShouCloudPlanSpecDto | null,
  actionKind: 'renew' | 'upgrade' | 'switch' | 'subscribe',
  t: TFunction
): string {
  if (selectedPlan?.tier === 'addon') {
    return t('official_cloud.checkout_modal_title_addon', '扫码购买流量加油包')
  }
  if (actionKind === 'renew') {
    return t('official_cloud.checkout_modal_title_renew', '扫码续费订阅')
  }
  if (actionKind === 'upgrade') {
    return t('official_cloud.checkout_modal_title_upgrade', '扫码升级订阅方案')
  }
  return t('official_cloud.checkout_modal_title', '扫码开通订阅')
}

export function buildSafeCheckoutQrSvg(payUrl: string) {
  if (!payUrl) return null
  try {
    return buildQrCodeSvgData(payUrl, { pixelSize: 176 })
  } catch {
    return null
  }
}

export function resolveMobileCheckoutLaunchError(err: unknown, t: TFunction): string {
  const fallback = t('official_cloud.checkout_open_failed', '无法拉起支付页面，请使用扫码完成支付')
  return err instanceof Error && err.message === 'EMPTY_PAY_URL'
    ? fallback
    : normalizeBaiShouCloudClientErrorMessage(err, fallback)
}

export function resolveMobileCheckoutLaunchNotice(
  result: MobileCheckoutLaunchResult,
  channel: BaiShouCloudPayChannel,
  t: TFunction
): string | null {
  if (result.mode === 'wechat_qr_saved') {
    return t(
      'official_cloud.checkout_wechat_qr_saved_notice',
      '已将付款二维码保存至系统相册并打开微信，请在微信「扫一扫 → 相册」选择该二维码完成支付'
    )
  }
  if (result.mode === 'wechat_qr_saved_launch_failed') {
    return t(
      'official_cloud.checkout_wechat_qr_saved_manual_notice',
      '已将付款二维码保存至系统相册，未能自动拉起微信，请手动打开微信使用「扫一扫 → 相册」选择该二维码支付'
    )
  }
  if (result.mode === 'wechat_qr_save_failed') {
    if (result.saveErrorMessage) {
      return t(
        'official_cloud.checkout_wechat_qr_save_failed_with_reason_notice',
        '未能将付款二维码保存至系统相册（{{reason}}），请直接截屏后在微信「扫一扫 → 相册」选择截图支付',
        { reason: result.saveErrorMessage }
      )
    }
    return t(
      'official_cloud.checkout_wechat_qr_save_failed_notice',
      '未能将付款二维码保存至系统相册，请直接截屏后在微信「扫一扫 → 相册」选择截图支付'
    )
  }
  if (result.mode === 'browser_h5' && channel === 'alipay') {
    return t(
      'official_cloud.checkout_alipay_h5_fallback_notice',
      '未检测到可直接拉起的支付宝客户端，若浏览器收银台无法打开，请使用支付宝扫描上方二维码'
    )
  }
  return null
}

export function buildPendingCheckoutOrderRecord(params: {
  outTradeNo: string
  plan: BaiShouCloudPlanSpecDto
  amountCents: number
  channel: BaiShouCloudOrderRecordDto['channel']
  requestedChannel: BaiShouCloudPayChannel | null
  existing?: BaiShouCloudOrderRecordDto
}): BaiShouCloudOrderRecordDto {
  const { outTradeNo, plan, amountCents, channel, requestedChannel, existing } = params
  return {
    outTradeNo,
    planId: plan.planId,
    planName: plan.name,
    channel: channel ?? existing?.channel ?? null,
    requestedChannel,
    amountCents,
    status: existing?.status === 'paid' ? ('paid' as const) : ('pending' as const),
    createdAt: existing?.createdAt ?? new Date().toISOString(),
    paidAt: existing?.paidAt ?? null
  }
}

export function formatCheckoutOrderNoLine(
  activeOutTradeNo: string,
  createError: string | null,
  creatingOrder: boolean,
  t: TFunction
): string {
  if (activeOutTradeNo) {
    return t('official_cloud.checkout_unified_order_no', '订单号：{{no}}', { no: activeOutTradeNo })
  }
  if (createError && !creatingOrder) {
    return t('official_cloud.checkout_order_no_unavailable', '暂未生成订单')
  }
  return t('official_cloud.checkout_generating_order_no', '正在生成统一订单号…')
}

export function formatCheckoutScanHint(
  orderClosed: boolean,
  channel: BaiShouCloudPayChannel,
  t: TFunction
): string {
  if (orderClosed) {
    return t(
      'official_cloud.checkout_order_closed',
      '当前支付二维码已超时关闭，点击下方按钮可重新获取二维码'
    )
  }
  const channelLabel =
    channel === 'wechat'
      ? t('official_cloud.checkout_channel_wechat', '微信支付')
      : t('official_cloud.checkout_channel_alipay', '支付宝')
  return t(
    'official_cloud.checkout_scan_hint',
    '请使用{{channel}}扫描上方二维码完成支付，页面每 3 秒自动检测支付结果',
    { channel: channelLabel }
  )
}

export function buildSettledCheckoutOrderRecord(
  outTradeNo: string,
  plan: BaiShouCloudPlanSpecDto,
  st: Pick<BaiShouCloudOrderStatusDto, 'channel' | 'requestedChannel' | 'amountCents'> & {
    paidAt?: string | null
  },
  fallbackChannel: BaiShouCloudPayChannel,
  settledStatus: 'paid' | 'closed'
): BaiShouCloudOrderRecordDto {
  const nowIso =
    settledStatus === 'paid' ? (st.paidAt ?? new Date().toISOString()) : new Date().toISOString()
  return {
    outTradeNo,
    planId: plan.planId,
    planName: plan.name,
    channel: settledStatus === 'paid' ? (st.channel ?? null) : null,
    ...(settledStatus === 'paid'
      ? { requestedChannel: st.requestedChannel ?? fallbackChannel }
      : {}),
    amountCents: st.amountCents || plan.priceCents,
    status: settledStatus,
    createdAt: nowIso,
    paidAt: settledStatus === 'paid' ? nowIso : null
  }
}
