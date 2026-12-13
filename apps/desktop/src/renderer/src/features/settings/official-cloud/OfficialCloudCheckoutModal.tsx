import React, { useCallback, useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  createBillingIdempotencyKey,
  normalizeBaiShouCloudClientErrorMessage,
  type BaiShouCloudCheckoutResultDto,
  type BaiShouCloudPayChannel,
  type BaiShouCloudPlanSpecDto,
  type BaiShouCloudSubscriptionDto
} from '@baishou/shared'
import { Button, Modal, SegmentedControl, useToast } from '@baishou/ui'
import { OfficialCloudAddonGraceAlert } from './OfficialCloudAddonGraceAlert'
import { OfficialCloudCheckoutQrBox } from './OfficialCloudCheckoutQrBox'
import { OfficialCloudCheckoutRolloverNote } from './OfficialCloudPlanRolloverNotice'
import {
  hasDesktopCloudOrderLaunched,
  isGlobalDesktopCelebrationHostMounted,
  markDesktopCloudOrderLaunched,
  registerDesktopCloudPendingOrder,
  settleDesktopCloudPaidOrder,
  subscribeDesktopCloudOrderLifecycle
} from './desktop-official-cloud-order-poller'
import { formatPriceYuan, type PlanCardActionKind } from './official-cloud-format.util'
import styles from './OfficialCloudSync.module.css'
import modalStyles from './OfficialCloudModals.module.css'

export { OfficialCloudOrdersModal } from './OfficialCloudOrdersModal'

export interface OfficialCloudCheckoutModalProps {
  plan: BaiShouCloudPlanSpecDto | null
  actionKind?: PlanCardActionKind
  subscription?: BaiShouCloudSubscriptionDto | null
  nowMs?: number
  onClose: () => void
  onPaid: (paidPlan: BaiShouCloudPlanSpecDto) => void
}

interface UnifiedOrderSessionCacheEntry {
  outTradeNo: string
  planId: BaiShouCloudPlanSpecDto['planId']
  amountCents: number
  expiresAt: string
  channelPayUrls: Partial<Record<BaiShouCloudPayChannel, string>>
}

const ORDER_CACHE_MIN_REMAINING_MS = 15_000

function isUnifiedOrderReusable(item: UnifiedOrderSessionCacheEntry | undefined): boolean {
  if (!item || !item.outTradeNo) return false
  if (!item.expiresAt) return true
  const expMs = Date.parse(item.expiresAt)
  return !Number.isFinite(expMs) || expMs - Date.now() > ORDER_CACHE_MIN_REMAINING_MS
}

function mergeChannelPayUrls(
  prev: Partial<Record<BaiShouCloudPayChannel, string>>,
  res: BaiShouCloudCheckoutResultDto,
  requestedChannel?: BaiShouCloudPayChannel
): Partial<Record<BaiShouCloudPayChannel, string>> {
  const next: Partial<Record<BaiShouCloudPayChannel, string>> = {
    ...prev,
    ...(res.channelPayUrls ?? {})
  }
  const effectiveChannel =
    res.channel === 'wechat' || res.channel === 'alipay'
      ? res.channel
      : (res.requestedChannel ?? requestedChannel)
  if (effectiveChannel && res.payUrlOrQrCode) next[effectiveChannel] = res.payUrlOrQrCode
  return next
}

export const OfficialCloudCheckoutModal: React.FC<OfficialCloudCheckoutModalProps> = ({
  plan,
  actionKind = 'subscribe',
  subscription,
  nowMs,
  onClose,
  onPaid
}) => {
  const { t } = useTranslation()
  const toast = useToast()
  const [channel, setChannel] = useState<BaiShouCloudPayChannel>('wechat')
  const [unifiedOrder, setUnifiedOrder] = useState<UnifiedOrderSessionCacheEntry | null>(null)
  const [creating, setCreating] = useState(false)
  const [openingBrowser, setOpeningBrowser] = useState(false)
  const [orderClosed, setOrderClosed] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  const orderReqSeqRef = useRef(0)
  const unifiedOrderCacheRef = useRef<Map<string, UnifiedOrderSessionCacheEntry>>(new Map())
  const idempotencyKeyRef = useRef<{ planId: string; key: string } | null>(null)
  const hasLaunchedBrowserRef = useRef<string | null>(null)
  const actionKindRef = useRef(actionKind)
  const onCloseRef = useRef(onClose)
  const onPaidRef = useRef(onPaid)
  const tRef = useRef(t)
  const toastRef = useRef(toast)
  actionKindRef.current = actionKind
  onCloseRef.current = onClose
  onPaidRef.current = onPaid
  tRef.current = t
  toastRef.current = toast

  const ensureUnifiedOrderAndChannelQr = useCallback(
    async (
      targetPlan: BaiShouCloudPlanSpecDto,
      payChannel: BaiShouCloudPayChannel,
      forceFreshOrder = false
    ): Promise<{ outTradeNo: string; payUrl: string | null } | null> => {
      const planKey = targetPlan.planId
      let currentEntry = !forceFreshOrder ? unifiedOrderCacheRef.current.get(planKey) : undefined
      if (!isUnifiedOrderReusable(currentEntry)) currentEntry = undefined

      if (currentEntry && currentEntry.channelPayUrls[payChannel]) {
        setCreating(false)
        setOrderClosed(false)
        setCreateError(null)
        setUnifiedOrder({ ...currentEntry })
        registerDesktopCloudPendingOrder({
          outTradeNo: currentEntry.outTradeNo,
          plan: targetPlan,
          channel: payChannel,
          isRenewal: actionKindRef.current === 'renew',
          expiresAt: currentEntry.expiresAt
        })
        return {
          outTradeNo: currentEntry.outTradeNo,
          payUrl: currentEntry.channelPayUrls[payChannel] ?? null
        }
      }

      const reqSeq = ++orderReqSeqRef.current
      if (
        forceFreshOrder ||
        !idempotencyKeyRef.current ||
        idempotencyKeyRef.current.planId !== targetPlan.planId
      ) {
        idempotencyKeyRef.current = {
          planId: targetPlan.planId,
          key: createBillingIdempotencyKey(targetPlan.planId)
        }
      }
      if (forceFreshOrder) {
        unifiedOrderCacheRef.current.delete(planKey)
        hasLaunchedBrowserRef.current = null
      }
      const idempotencyKey = idempotencyKeyRef.current.key

      setCreating(true)
      setOrderClosed(false)
      setCreateError(null)
      setUnifiedOrder(currentEntry ? { ...currentEntry } : null)

      const settleAlreadyPaid = async (paidOutTradeNo: string) => {
        unifiedOrderCacheRef.current.clear()
        idempotencyKeyRef.current = null
        hasLaunchedBrowserRef.current = null
        const newlySettled = await settleDesktopCloudPaidOrder({
          outTradeNo: paidOutTradeNo,
          plan: targetPlan,
          channel: payChannel,
          isRenewal: actionKindRef.current === 'renew'
        })
        if (reqSeq !== orderReqSeqRef.current) return
        if (newlySettled && !isGlobalDesktopCelebrationHostMounted()) {
          toastRef.current.showSuccess(tRef.current('official_cloud.checkout_paid_toast'))
        }
        onPaidRef.current(targetPlan)
        onCloseRef.current()
      }

      try {
        if (!currentEntry) {
          const baseRes = await window.api.baishouCloud.createOrder({
            planId: targetPlan.planId,
            idempotencyKey
          })
          if (reqSeq !== orderReqSeqRef.current) return null
          if (baseRes.status === 'paid') {
            await settleAlreadyPaid(baseRes.outTradeNo)
            return null
          }
          currentEntry = {
            outTradeNo: baseRes.outTradeNo,
            planId: baseRes.planId,
            amountCents: baseRes.amountCents,
            expiresAt: baseRes.expiresAt,
            channelPayUrls: mergeChannelPayUrls({}, baseRes)
          }
          unifiedOrderCacheRef.current.set(planKey, currentEntry)
          setUnifiedOrder({ ...currentEntry })
          registerDesktopCloudPendingOrder({
            outTradeNo: currentEntry.outTradeNo,
            plan: targetPlan,
            channel: payChannel,
            isRenewal: actionKindRef.current === 'renew',
            expiresAt: currentEntry.expiresAt
          })
        }

        if (!currentEntry.channelPayUrls[payChannel]) {
          const channelRes = await window.api.baishouCloud.createOrder({
            planId: targetPlan.planId,
            channel: payChannel,
            outTradeNo: currentEntry.outTradeNo
          })
          if (reqSeq !== orderReqSeqRef.current) return null
          if (channelRes.status === 'paid') {
            await settleAlreadyPaid(channelRes.outTradeNo || currentEntry.outTradeNo)
            return null
          }
          currentEntry = {
            outTradeNo: channelRes.outTradeNo || currentEntry.outTradeNo,
            planId: channelRes.planId || currentEntry.planId,
            amountCents: channelRes.amountCents ?? currentEntry.amountCents,
            expiresAt: channelRes.expiresAt || currentEntry.expiresAt,
            channelPayUrls: mergeChannelPayUrls(currentEntry.channelPayUrls, channelRes, payChannel)
          }
          unifiedOrderCacheRef.current.set(planKey, currentEntry)
          setUnifiedOrder({ ...currentEntry })
          registerDesktopCloudPendingOrder({
            outTradeNo: currentEntry.outTradeNo,
            plan: targetPlan,
            channel: payChannel,
            isRenewal: actionKindRef.current === 'renew',
            expiresAt: currentEntry.expiresAt
          })
        }
        return {
          outTradeNo: currentEntry.outTradeNo,
          payUrl: currentEntry.channelPayUrls[payChannel] ?? null
        }
      } catch (err: unknown) {
        if (reqSeq !== orderReqSeqRef.current) return null
        const msg = normalizeBaiShouCloudClientErrorMessage(
          err,
          tRef.current('official_cloud.checkout_create_failed')
        )
        setCreateError(msg)
        toastRef.current.showError(msg)
        if (!currentEntry) {
          onCloseRef.current()
        }
        return null
      } finally {
        if (reqSeq === orderReqSeqRef.current) setCreating(false)
      }
    },
    []
  )

  useEffect(() => {
    if (!plan) {
      orderReqSeqRef.current += 1
      unifiedOrderCacheRef.current.clear()
      idempotencyKeyRef.current = null
      hasLaunchedBrowserRef.current = null
      setCreating(false)
      setOrderClosed(false)
      setCreateError(null)
      setUnifiedOrder(null)
      return
    }
    void ensureUnifiedOrderAndChannelQr(plan, channel)
  }, [plan, channel, ensureUnifiedOrderAndChannelQr])

  useEffect(() => {
    if (!plan) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onCloseRef.current()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [plan])

  const activeOutTradeNo = unifiedOrder?.outTradeNo ?? null

  useEffect(() => {
    if (!plan || !activeOutTradeNo || orderClosed) return
    return subscribeDesktopCloudOrderLifecycle((event) => {
      if (event.type === 'paid') {
        unifiedOrderCacheRef.current.clear()
        hasLaunchedBrowserRef.current = null
        if (!isGlobalDesktopCelebrationHostMounted()) {
          toastRef.current.showSuccess(tRef.current('official_cloud.checkout_paid_toast'))
        }
        onPaidRef.current(event.plan)
        onCloseRef.current()
        return
      }
      if (event.type === 'closed' && event.outTradeNo === activeOutTradeNo) {
        unifiedOrderCacheRef.current.delete(plan.planId)
        hasLaunchedBrowserRef.current = null
        setOrderClosed(true)
      }
    })
  }, [plan, activeOutTradeNo, orderClosed])

  const activePayUrl = unifiedOrder?.channelPayUrls[channel] ?? null

  const handleOpenExternalPayUrl = async () => {
    if (!plan || !activePayUrl?.startsWith('http') || openingBrowser) return
    setOpeningBrowser(true)
    try {
      let targetOutTradeNo = activeOutTradeNo ?? ''
      let targetUrl = activePayUrl
      const alreadyOpened =
        Boolean(targetOutTradeNo) &&
        (hasLaunchedBrowserRef.current === targetOutTradeNo ||
          hasDesktopCloudOrderLaunched(targetOutTradeNo))

      if (alreadyOpened && targetOutTradeNo && channel === 'alipay') {
        try {
          const st = await window.api.baishouCloud.getOrderStatus(targetOutTradeNo, channel)
          if (st.status === 'paid') {
            unifiedOrderCacheRef.current.clear()
            hasLaunchedBrowserRef.current = null
            const newlySettled = await settleDesktopCloudPaidOrder({
              outTradeNo: targetOutTradeNo,
              plan,
              channel,
              isRenewal: actionKindRef.current === 'renew'
            })
            if (newlySettled && !isGlobalDesktopCelebrationHostMounted()) {
              toastRef.current.showSuccess(tRef.current('official_cloud.checkout_paid_toast'))
            }
            onPaidRef.current(plan)
            onCloseRef.current()
            return
          }
        } catch {
          // ignore transient status check failure before refreshing
        }
        const refreshed = await ensureUnifiedOrderAndChannelQr(plan, channel, true)
        if (!refreshed?.payUrl?.startsWith('http')) return
        targetOutTradeNo = refreshed.outTradeNo
        targetUrl = refreshed.payUrl
      }

      if (targetOutTradeNo) {
        hasLaunchedBrowserRef.current = targetOutTradeNo
        markDesktopCloudOrderLaunched(targetOutTradeNo)
      }
      await window.api.shell.openExternal(targetUrl)
    } finally {
      setOpeningBrowser(false)
    }
  }

  const channelLabel =
    channel === 'wechat'
      ? t('official_cloud.checkout_channel_wechat', '微信支付')
      : t('official_cloud.checkout_channel_alipay', '支付宝')

  const modalTitle =
    plan?.tier === 'addon'
      ? t('official_cloud.checkout_modal_title_addon', '扫码购买流量加油包')
      : actionKind === 'renew'
        ? t('official_cloud.checkout_modal_title_renew', '扫码续费订阅')
        : actionKind === 'upgrade'
          ? t('official_cloud.checkout_modal_title_upgrade', '扫码升级订阅方案')
          : t('official_cloud.checkout_modal_title', '扫码开通订阅')

  return (
    <Modal
      isOpen={plan !== null}
      onClose={onClose}
      className={modalStyles.modalShell}
      title={
        <div className={modalStyles.modalTitleRow}>
          <span>{modalTitle}</span>
          <button
            type="button"
            className={modalStyles.modalCloseIconBtn}
            onClick={onClose}
            aria-label={t('common.close', '关闭')}
            title={t('common.close', '关闭')}
          >
            <X size={16} />
          </button>
        </div>
      }
      animation="fade"
    >
      <div className={modalStyles.modalBodyStack}>
        {plan && (
          <div className={modalStyles.checkoutOrderCard}>
            <div className={styles.headerRow}>
              <span className={styles.alertTitle}>{plan.name}</span>
              <span className={styles.planPrice}>
                {formatPriceYuan(unifiedOrder?.amountCents ?? plan.priceCents)}
              </span>
            </div>
            <div className={modalStyles.checkoutOrderNoLine}>
              <span>
                {activeOutTradeNo
                  ? t('official_cloud.checkout_order_no', '订单号：{{no}}', {
                      no: activeOutTradeNo
                    })
                  : createError && !creating
                    ? t('official_cloud.checkout_order_no_unavailable', '暂未生成订单')
                    : t('official_cloud.checkout_creating_order_no', '正在生成统一订单号…')}
              </span>
            </div>
          </div>
        )}

        <OfficialCloudCheckoutRolloverNote plan={plan} actionKind={actionKind} />

        <OfficialCloudAddonGraceAlert plan={plan} subscription={subscription} nowMs={nowMs} />

        <SegmentedControl<BaiShouCloudPayChannel>
          stretch
          value={channel}
          onChange={setChannel}
          className={modalStyles.modalSegmented}
          options={[
            { value: 'wechat', label: t('official_cloud.checkout_channel_wechat', '微信支付') },
            { value: 'alipay', label: t('official_cloud.checkout_channel_alipay', '支付宝') }
          ]}
        />

        <OfficialCloudCheckoutQrBox
          plan={plan}
          activePayUrl={activePayUrl}
          channelLabel={channelLabel}
          creating={creating}
          orderClosed={orderClosed}
          createError={createError}
          onRefreshOrder={() => {
            if (plan) {
              void ensureUnifiedOrderAndChannelQr(plan, channel, true)
            }
          }}
        />

        <p className={styles.metaText} data-testid="official-cloud-checkout-refund-notice">
          {t(
            'official_cloud.checkout_refund_policy_notice',
            '云同步存储属于即时生效的数字化服务，开通后不适用七日无理由退款；如遇重复扣款或权益异常请联系官方渠道人工核实处理'
          )}
        </p>

        <div className={modalStyles.modalFooter}>
          <Button type="button" variant="outlined" size="small" onClick={onClose}>
            {t('common.close', '关闭')}
          </Button>
          {!orderClosed && !creating && activePayUrl?.startsWith('http') ? (
            <Button
              type="button"
              variant="elevated"
              size="small"
              isLoading={openingBrowser}
              disabled={openingBrowser}
              className={styles.primaryBtn}
              onClick={() => void handleOpenExternalPayUrl()}
            >
              {t('official_cloud.checkout_open_browser', '打开收银台链接')}
            </Button>
          ) : null}
        </div>
      </div>
    </Modal>
  )
}
