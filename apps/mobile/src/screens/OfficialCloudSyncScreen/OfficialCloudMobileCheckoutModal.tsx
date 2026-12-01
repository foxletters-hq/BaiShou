import React, { useCallback, useEffect, useRef, useState } from 'react'
import { AppState, type AppStateStatus, Linking, Text, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { launchAppPackage } from 'expo-baishou-server'
import {
  createBillingIdempotencyKey,
  normalizeBaiShouCloudClientErrorMessage,
  type BaiShouCloudCheckoutResultDto,
  type BaiShouCloudPayChannel,
  type BaiShouCloudPlanSpecDto,
  type BaiShouCloudSubscriptionDto
} from '@baishou/shared'
import {
  Button,
  Modal,
  modalActionsStyle,
  useNativeToast,
  type useNativeTheme
} from '@baishou/ui/native'
import {
  hasMobileCloudOrderLaunched,
  isGlobalMobileCelebrationHostMounted,
  markMobileCloudOrderLaunched,
  pollTrackedMobileCloudOrdersNow,
  registerMobileCloudPendingOrder,
  settleMobileCloudPaidOrder,
  subscribeMobileCloudOrderLifecycle
} from '../../services/mobile-baishou-cloud-order-poller.service'
import { mobileBaiShouCloudSessionStore } from '../../services/mobile-baishou-cloud-session.store'
import {
  OfficialCloudMobileAddonGraceAlert,
  OfficialCloudMobileOrderHeaderCard
} from './OfficialCloudMobileAddonGraceAlert'
import { OfficialCloudMobileCheckoutQrSection } from './OfficialCloudMobileCheckoutQrSection'
import {
  buildPendingCheckoutOrderRecord,
  buildSafeCheckoutQrSvg,
  buildSettledCheckoutOrderRecord,
  computeOrderValidUntilMs,
  launchMobileCheckoutPayUrl,
  mergeChannelUrls,
  resolveMobileCheckoutLaunchButtonLabel,
  resolveMobileCheckoutLaunchError,
  resolveMobileCheckoutLaunchNotice,
  resolveMobileCheckoutModalTitle,
  type UnifiedMobileOrderSession
} from './official-cloud-checkout.util'
import { styles } from './official-cloud-mobile-checkout.styles'

type ThemeColors = ReturnType<typeof useNativeTheme>['colors']

export interface OfficialCloudMobileCheckoutModalProps {
  apiBaseUrl: string
  selectedPlan: BaiShouCloudPlanSpecDto | null
  actionKind?: 'renew' | 'upgrade' | 'switch' | 'subscribe'
  subscription?: BaiShouCloudSubscriptionDto | null
  nowMs?: number
  colors: ThemeColors
  onClose: () => void
  onPaid: (paidPlan: BaiShouCloudPlanSpecDto) => void
}

export const OfficialCloudMobileCheckoutModal: React.FC<OfficialCloudMobileCheckoutModalProps> = ({
  apiBaseUrl,
  selectedPlan,
  actionKind = 'subscribe',
  subscription,
  nowMs,
  colors,
  onClose,
  onPaid
}) => {
  const { t } = useTranslation()
  const toast = useNativeToast()

  const channel: BaiShouCloudPayChannel = 'alipay'
  const [unifiedOrder, setUnifiedOrder] = useState<UnifiedMobileOrderSession | null>(null)
  const [activePayUrl, setActivePayUrl] = useState('')
  const [creatingOrder, setCreatingOrder] = useState(false)
  const [orderClosed, setOrderClosed] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)
  const [launchingPay, setLaunchingPay] = useState(false)
  const [launchNotice, setLaunchNotice] = useState<string | null>(null)
  const [launchError, setLaunchError] = useState<string | null>(null)
  const pollInFlightRef = useRef(false)
  const unifiedOrderRef = useRef<UnifiedMobileOrderSession | null>(null)
  const idempotencyKeyRef = useRef<{ planId: string; key: string } | null>(null)
  const hasLaunchedExternalPayRef = useRef<string | null>(null)
  const requestSeqRef = useRef(0)
  const actionKindRef = useRef(actionKind)
  const onCloseRef = useRef(onClose)
  const onPaidRef = useRef(onPaid)
  actionKindRef.current = actionKind
  onCloseRef.current = onClose
  onPaidRef.current = onPaid

  const ensureUnifiedOrderAndChannelQr = useCallback(
    async (
      plan: BaiShouCloudPlanSpecDto,
      ch: BaiShouCloudPayChannel,
      forceFresh = false
    ): Promise<{ outTradeNo: string; payUrl: string } | null> => {
      const seq = ++requestSeqRef.current
      const existing = !forceFresh ? unifiedOrderRef.current : null
      const hasValidSession =
        existing &&
        existing.planId === plan.planId &&
        existing.validUntilMs > Date.now() &&
        Boolean(existing.outTradeNo)

      if (hasValidSession && existing.channelPayUrls[ch]) {
        const cachedUrl = existing.channelPayUrls[ch]!
        setUnifiedOrder(existing)
        setActivePayUrl(cachedUrl)
        setOrderClosed(false)
        setCreateError(null)
        setLaunchNotice(null)
        setLaunchError(null)
        setCreatingOrder(false)
        registerMobileCloudPendingOrder({
          outTradeNo: existing.outTradeNo,
          apiBaseUrl,
          plan,
          channel: ch,
          isRenewal: actionKindRef.current === 'renew',
          expiresAt: existing.expiresAt
        })
        return { outTradeNo: existing.outTradeNo, payUrl: cachedUrl }
      }

      if (
        forceFresh ||
        !idempotencyKeyRef.current ||
        idempotencyKeyRef.current.planId !== plan.planId
      ) {
        idempotencyKeyRef.current = {
          planId: plan.planId,
          key: createBillingIdempotencyKey(plan.planId)
        }
      }
      const idempotencyKey = idempotencyKeyRef.current.key
      if (forceFresh) hasLaunchedExternalPayRef.current = null

      setCreatingOrder(true)
      setOrderClosed(false)
      setCreateError(null)
      setLaunchNotice(null)
      setLaunchError(null)
      setActivePayUrl('')

      const settleAlreadyPaid = async (res: BaiShouCloudCheckoutResultDto) => {
        unifiedOrderRef.current = null
        idempotencyKeyRef.current = null
        hasLaunchedExternalPayRef.current = null
        setUnifiedOrder(null)
        setActivePayUrl('')
        const newlySettled = await settleMobileCloudPaidOrder({
          outTradeNo: res.outTradeNo,
          apiBaseUrl,
          plan,
          channel: ch,
          isRenewal: actionKindRef.current === 'renew',
          orderStatus: {
            channel: res.channel ?? ch,
            requestedChannel: res.requestedChannel ?? ch,
            amountCents: res.amountCents ?? plan.priceCents
          }
        })
        if (seq !== requestSeqRef.current) return
        if (newlySettled && !isGlobalMobileCelebrationHostMounted()) {
          toast.showSuccess(
            t('official_cloud.checkout_paid_toast', '支付成功！云端会员与存储配额已生效')
          )
        }
        onPaidRef.current(plan)
      }

      try {
        const client = mobileBaiShouCloudSessionStore.createApiClient(apiBaseUrl)
        let baseSession = hasValidSession ? existing : null

        if (!baseSession) {
          const baseRes = await client.createCheckout({ planId: plan.planId, idempotencyKey })
          if (seq !== requestSeqRef.current) return null
          if (baseRes.status === 'paid') {
            await settleAlreadyPaid(baseRes)
            return null
          }
          const initialUrls = mergeChannelUrls({}, baseRes)
          baseSession = {
            planId: plan.planId,
            outTradeNo: baseRes.outTradeNo,
            amountCents: baseRes.amountCents ?? plan.priceCents,
            expiresAt: baseRes.expiresAt,
            validUntilMs: computeOrderValidUntilMs(baseRes),
            channelPayUrls: initialUrls
          }
          unifiedOrderRef.current = baseSession
          setUnifiedOrder(baseSession)
          registerMobileCloudPendingOrder({
            outTradeNo: baseRes.outTradeNo,
            apiBaseUrl,
            plan,
            channel: ch,
            isRenewal: actionKindRef.current === 'renew',
            expiresAt: baseRes.expiresAt
          })
          await mobileBaiShouCloudSessionStore.upsertOrderRecord(
            buildPendingCheckoutOrderRecord({
              outTradeNo: baseRes.outTradeNo,
              plan,
              amountCents: baseSession.amountCents,
              channel: null,
              requestedChannel: baseRes.requestedChannel ?? null
            })
          )
          if (initialUrls[ch]) {
            setActivePayUrl(initialUrls[ch]!)
            return { outTradeNo: baseRes.outTradeNo, payUrl: initialUrls[ch]! }
          }
        }

        const chRes = await client.createCheckout({
          planId: plan.planId,
          channel: ch,
          outTradeNo: baseSession.outTradeNo
        })
        if (seq !== requestSeqRef.current) return null
        if (chRes.status === 'paid') {
          await settleAlreadyPaid(chRes)
          return null
        }
        const nextUrls = mergeChannelUrls(baseSession.channelPayUrls, chRes, ch)
        const resolvedPayUrl = nextUrls[ch] || chRes.payUrlOrQrCode || ''
        const updatedSession: UnifiedMobileOrderSession = {
          ...baseSession,
          outTradeNo: chRes.outTradeNo || baseSession.outTradeNo,
          expiresAt: chRes.expiresAt || baseSession.expiresAt,
          validUntilMs: computeOrderValidUntilMs(chRes),
          channelPayUrls: nextUrls
        }
        unifiedOrderRef.current = updatedSession
        setUnifiedOrder(updatedSession)
        setActivePayUrl(resolvedPayUrl)
        registerMobileCloudPendingOrder({
          outTradeNo: updatedSession.outTradeNo,
          apiBaseUrl,
          plan,
          channel: ch,
          isRenewal: actionKindRef.current === 'renew',
          expiresAt: updatedSession.expiresAt
        })
        const existingOrderRecord = (await mobileBaiShouCloudSessionStore.listOrderRecords()).find(
          (o) => o.outTradeNo === updatedSession.outTradeNo
        )
        if (seq !== requestSeqRef.current) return null
        await mobileBaiShouCloudSessionStore.upsertOrderRecord(
          buildPendingCheckoutOrderRecord({
            outTradeNo: updatedSession.outTradeNo,
            plan,
            amountCents: updatedSession.amountCents,
            channel: chRes.channel ?? null,
            requestedChannel: chRes.requestedChannel ?? ch,
            existing: existingOrderRecord
          })
        )
        return resolvedPayUrl
          ? { outTradeNo: updatedSession.outTradeNo, payUrl: resolvedPayUrl }
          : null
      } catch (err: unknown) {
        if (seq !== requestSeqRef.current) return null
        const msg = normalizeBaiShouCloudClientErrorMessage(
          err,
          t('official_cloud.checkout_create_failed', '创建支付订单失败')
        )
        setCreateError(msg)
        toast.showError(msg)
        if (!unifiedOrderRef.current) onCloseRef.current()
        return null
      } finally {
        if (seq === requestSeqRef.current) setCreatingOrder(false)
      }
    },
    [apiBaseUrl, t, toast]
  )

  useEffect(() => {
    unifiedOrderRef.current = null
    idempotencyKeyRef.current = null
    hasLaunchedExternalPayRef.current = null
    setUnifiedOrder(null)
    setActivePayUrl('')
    setOrderClosed(false)
    setCreateError(null)
    if (!selectedPlan) {
      requestSeqRef.current += 1
      setCreatingOrder(false)
      return
    }
    void ensureUnifiedOrderAndChannelQr(selectedPlan, channel, true)
  }, [selectedPlan, channel, ensureUnifiedOrderAndChannelQr])

  const activeOutTradeNo = unifiedOrder?.outTradeNo ?? ''

  useEffect(() => {
    if (!selectedPlan || !activeOutTradeNo || orderClosed) return
    let appStatePrev: AppStateStatus = AppState.currentState
    const unsubLifecycle = subscribeMobileCloudOrderLifecycle((event) => {
      if (event.type === 'paid') {
        unifiedOrderRef.current = null
        hasLaunchedExternalPayRef.current = null
        onPaidRef.current(event.plan)
      } else if (event.type === 'closed' && event.outTradeNo === activeOutTradeNo) {
        unifiedOrderRef.current = null
        hasLaunchedExternalPayRef.current = null
        setOrderClosed(true)
        toast.showError(
          t('official_cloud.checkout_order_closed', '当前订单已关闭，可重新选择支付方式生成二维码')
        )
      }
    })
    const appStateSub = AppState.addEventListener('change', (nextState) => {
      const wasBackground = appStatePrev === 'background' || appStatePrev === 'inactive'
      appStatePrev = nextState
      if (wasBackground && nextState === 'active') void pollTrackedMobileCloudOrdersNow()
    })
    return () => {
      unsubLifecycle()
      appStateSub.remove()
    }
  }, [activeOutTradeNo, orderClosed, selectedPlan, t, toast])

  const handleOpenPayLink = async () => {
    if (launchingPay || !selectedPlan) return
    setLaunchingPay(true)
    setLaunchNotice(null)
    setLaunchError(null)
    try {
      let targetOutTradeNo = activeOutTradeNo
      let targetPayUrl = activePayUrl
      const alreadyLaunchedCurrent =
        Boolean(activeOutTradeNo) &&
        (hasLaunchedExternalPayRef.current === activeOutTradeNo ||
          hasMobileCloudOrderLaunched(activeOutTradeNo))

      if (alreadyLaunchedCurrent && activeOutTradeNo) {
        if (!pollInFlightRef.current) {
          pollInFlightRef.current = true
          try {
            const client = mobileBaiShouCloudSessionStore.createApiClient(apiBaseUrl)
            const st = await client.getOrderStatus(activeOutTradeNo, channel)
            if (st.status === 'paid') {
              unifiedOrderRef.current = null
              hasLaunchedExternalPayRef.current = null
              const newlySettled = await settleMobileCloudPaidOrder({
                outTradeNo: activeOutTradeNo,
                apiBaseUrl,
                plan: selectedPlan,
                channel,
                isRenewal: actionKindRef.current === 'renew',
                orderStatus: st
              })
              if (newlySettled && !isGlobalMobileCelebrationHostMounted()) {
                toast.showSuccess(
                  t('official_cloud.checkout_paid_toast', '支付成功！云端会员与存储配额已生效')
                )
              }
              onPaidRef.current(selectedPlan)
              return
            }
            if (st.status === 'closed') {
              await mobileBaiShouCloudSessionStore.upsertOrderRecord(
                buildSettledCheckoutOrderRecord(
                  activeOutTradeNo,
                  selectedPlan,
                  st,
                  channel,
                  'closed'
                )
              )
            }
          } catch {
            // 查单短暂异常不阻断后续重拉新单尝试
          } finally {
            pollInFlightRef.current = false
          }
        }
        const refreshed = await ensureUnifiedOrderAndChannelQr(selectedPlan, channel, true)
        if (!refreshed?.payUrl) return
        targetOutTradeNo = refreshed.outTradeNo
        targetPayUrl = refreshed.payUrl
      }

      hasLaunchedExternalPayRef.current = targetOutTradeNo
      markMobileCloudOrderLaunched(targetOutTradeNo)
      const result = await launchMobileCheckoutPayUrl(targetPayUrl, channel, {
        linking: Linking,
        launchAppPackage
      })
      const notice = resolveMobileCheckoutLaunchNotice(result, channel, t)
      if (notice) setLaunchNotice(notice)
    } catch (err: unknown) {
      const msg = resolveMobileCheckoutLaunchError(err, t)
      setLaunchError(msg)
      toast.showError(msg)
    } finally {
      setLaunchingPay(false)
    }
  }

  const qr = buildSafeCheckoutQrSvg(activePayUrl)
  const displayAmountCents = unifiedOrder?.amountCents ?? selectedPlan?.priceCents ?? 0
  const canLaunchPayUrl =
    !orderClosed && !creatingOrder && /^(https?|alipays?):\/\//i.test(activePayUrl)
  const launchButtonLabel = resolveMobileCheckoutLaunchButtonLabel(activePayUrl, channel, t)
  const feedbackBanner = launchError
    ? { text: launchError, isError: true }
    : launchNotice
      ? { text: launchNotice, isError: false }
      : null
  const modalTitle = resolveMobileCheckoutModalTitle(selectedPlan, actionKind, t)

  return (
    <Modal visible={selectedPlan !== null} title={modalTitle} onClose={onClose}>
      <View style={styles.modalStack}>
        {selectedPlan ? (
          <OfficialCloudMobileOrderHeaderCard
            selectedPlan={selectedPlan}
            actionKind={actionKind}
            displayAmountCents={displayAmountCents}
            activeOutTradeNo={activeOutTradeNo}
            createError={createError}
            creatingOrder={creatingOrder}
            colors={colors}
          />
        ) : null}
        <OfficialCloudMobileAddonGraceAlert
          selectedPlan={selectedPlan}
          subscription={subscription}
          colors={colors}
          nowMs={nowMs}
        />
        <OfficialCloudMobileCheckoutQrSection
          creatingOrder={creatingOrder}
          orderClosed={orderClosed}
          createError={createError}
          selectedPlan={selectedPlan}
          qr={qr}
          feedbackBanner={feedbackBanner}
          colors={colors}
          onRefreshOrder={() => {
            if (selectedPlan) void ensureUnifiedOrderAndChannelQr(selectedPlan, channel, true)
          }}
        />
        <Text
          style={[
            styles.desktopWechatHint,
            { color: colors.textSecondary, borderTopColor: colors.borderSubtle }
          ]}
        >
          {t(
            'official_cloud.checkout_mobile_wechat_desktop_hint',
            '如需使用微信支付，请前往白守桌面端扫码开通，同账号会员权益实时互通。'
          )}
        </Text>
        <Text style={[styles.refundPolicyHint, { color: colors.textTertiary }]}>
          {t(
            'official_cloud.checkout_refund_policy_notice',
            '云同步存储属于即时生效的数字化服务，开通后不适用七日无理由退款；如遇重复扣款或权益异常请联系官方渠道人工核实处理'
          )}
        </Text>
        <View style={modalActionsStyle}>
          <Button variant="outline" size="sm" onPress={onClose}>
            {t('common.close', '关闭')}
          </Button>
          {canLaunchPayUrl ? (
            <Button
              variant="primary"
              size="sm"
              isLoading={launchingPay}
              isDisabled={launchingPay}
              onPress={() => void handleOpenPayLink()}
            >
              {launchButtonLabel}
            </Button>
          ) : null}
        </View>
      </View>
    </Modal>
  )
}
