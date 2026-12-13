import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { ChevronRight, CircleHelp } from 'lucide-react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTranslation } from 'react-i18next'
import {
  BAISHOU_CLOUD_FALLBACK_PLANS,
  canPurchaseBaiShouCloudAddon,
  DEFAULT_BAISHOU_CLOUD_API_URL,
  normalizeBaiShouCloudClientErrorMessage,
  resolveBaiShouCloudReadonlyGraceState,
  type BaiShouCloudAccountOverviewDto,
  type BaiShouCloudPlanSpecDto,
  type BaiShouCloudPlanTier,
  type BaiShouCloudSessionStateDto
} from '@baishou/shared'
import {
  Button,
  Input,
  KeyboardAwareScrollView,
  SegmentedControl,
  scrollIndicatorStyle,
  useNativeTheme,
  useNativeToast
} from '@baishou/ui/native'
import { sharedTokens } from '@baishou/ui/theme/tokens'
import { StackScreenLayout } from '../../components/StackScreenLayout'
import { getStackScreenChrome } from '../../components/stackScreenChrome'
import {
  isGlobalMobileCelebrationHostMounted,
  setMobileCloudLocalCelebrationVisible,
  subscribeMobileCloudOrderLifecycle
} from '../../services/mobile-baishou-cloud-order-poller.service'
import {
  emitMobileCloudAutoSyncTrigger,
  mobileBaiShouCloudSessionStore
} from '../../services/mobile-baishou-cloud-session.store'
import { OfficialCloudMobileCelebrationModal } from './OfficialCloudMobileCelebrationModal'
import { OfficialCloudMobileCheckoutModal } from './OfficialCloudMobileCheckoutModal'
import { OfficialCloudMobileOrdersModal } from './OfficialCloudMobileOrdersModal'
import { OfficialCloudMobilePlansCard } from './OfficialCloudMobilePlansCard'
import { OfficialCloudMobilePlansFaqModal } from './OfficialCloudMobilePlansFaqModal'
import {
  formatOfficialCloudTierLabel,
  resolveOfficialCloudTierFromPlanId,
  resolvePlanActionKind
} from './official-cloud-mobile.utils'
import { officialCloudPlansStyles as styles } from './official-cloud-plans.styles'
import type { BillingCycleTab } from './official-cloud-quota-help.util'

export const OfficialCloudPlansScreen: React.FC = () => {
  const { t } = useTranslation()
  const { colors, isDark } = useNativeTheme()
  const insets = useSafeAreaInsets()
  const toast = useNativeToast()

  const mountedRef = useRef(true)
  const initialSession = mobileBaiShouCloudSessionStore.peekSessionState()
  const [session, setSession] = useState<BaiShouCloudSessionStateDto | null>(initialSession)
  const [overview, setOverview] = useState<BaiShouCloudAccountOverviewDto | null>(null)
  const [plans, setPlans] = useState<BaiShouCloudPlanSpecDto[]>(BAISHOU_CLOUD_FALLBACK_PLANS)

  const [cycle, setCycle] = useState<BillingCycleTab>('monthly')
  const [redeemCode, setRedeemCode] = useState('')
  const [redeeming, setRedeeming] = useState(false)
  const [selectedPlan, setSelectedPlan] = useState<BaiShouCloudPlanSpecDto | null>(null)
  const [ordersVisible, setOrdersVisible] = useState(false)
  const [faqVisible, setFaqVisible] = useState(false)
  const [celebration, setCelebration] = useState<{
    visible: boolean
    planTitle: string
    tier: BaiShouCloudPlanTier | null
    expiresAt: string | null
    readonlyDeadline: string | null
    isRenewal: boolean
  }>({
    visible: false,
    planTitle: '',
    tier: null,
    expiresAt: null,
    readonlyDeadline: null,
    isRenewal: false
  })

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const refreshPlansAndOverview = useCallback(async () => {
    try {
      const currentSession = await mobileBaiShouCloudSessionStore.getSessionState()
      if (!mountedRef.current) return null
      setSession(currentSession)
      if (!currentSession.loggedIn) return null

      const client = mobileBaiShouCloudSessionStore.createApiClient(currentSession.apiBaseUrl)
      const [accRes, plansRes] = await Promise.allSettled([
        client.getAccountOverview(),
        client.getPlans()
      ])
      if (!mountedRef.current) return null

      let nextOverview: BaiShouCloudAccountOverviewDto | null = null
      if (accRes.status === 'fulfilled') {
        nextOverview = accRes.value
        setOverview(nextOverview)
        await mobileBaiShouCloudSessionStore.updateCachedUser({
          ...nextOverview.user,
          equippedTitle: nextOverview.user.equippedTitle ?? null
        })
        await mobileBaiShouCloudSessionStore.setSubscriptionStatus(
          nextOverview.subscription?.status ?? 'inactive'
        )
      }
      if (plansRes.status === 'fulfilled' && plansRes.value.plans.length > 0) {
        setPlans(plansRes.value.plans)
      }
      const postSession = await mobileBaiShouCloudSessionStore.getSessionState()
      if (mountedRef.current) setSession(postSession)
      return nextOverview
    } catch {
      return null
    }
  }, [])

  useEffect(() => {
    void refreshPlansAndOverview()
  }, [refreshPlansAndOverview])

  useEffect(() => {
    setMobileCloudLocalCelebrationVisible(celebration.visible)
    return () => {
      setMobileCloudLocalCelebrationVisible(false)
    }
  }, [celebration.visible])

  useEffect(() => {
    return subscribeMobileCloudOrderLifecycle((event) => {
      if (event.type !== 'paid') return
      setSelectedPlan(null)
      void refreshPlansAndOverview()
    })
  }, [refreshPlansAndOverview])

  const apiBaseUrl = session?.apiBaseUrl || DEFAULT_BAISHOU_CLOUD_API_URL
  const isKeyUnlocked = Boolean(session?.unlocked)
  const catalog = useMemo(() => (plans.length > 0 ? plans : BAISHOU_CLOUD_FALLBACK_PLANS), [plans])
  const sub = overview?.subscription ?? null
  const graceState = useMemo(
    () => resolveBaiShouCloudReadonlyGraceState(sub, session?.subscriptionStatus),
    [session?.subscriptionStatus, sub]
  )
  const isSubActive = graceState.effectiveStatus === 'active'
  const canPurchaseAddon = useMemo(
    () => canPurchaseBaiShouCloudAddon(sub, session?.subscriptionStatus),
    [session?.subscriptionStatus, sub]
  )

  const activeTier: BaiShouCloudPlanTier | null = useMemo(() => {
    if (!sub || sub.status === 'inactive' || sub.status === 'expired_purged' || !sub.planId) {
      return null
    }
    return resolveOfficialCloudTierFromPlanId(sub.planId, catalog)
  }, [catalog, sub])

  const openCelebrationWithFreshExpiry = async (
    paidTier: BaiShouCloudPlanTier | null,
    paidTitle: string,
    wasRenewal: boolean,
    fallbackExpiry?: string | null,
    fallbackReadonlyDeadline?: string | null
  ) => {
    emitMobileCloudAutoSyncTrigger('subscription-renewed')
    const isAddon = paidTier === 'addon'
    let freshExpiry =
      fallbackExpiry ??
      (isAddon ? (sub?.addonDownloadExpiresAt ?? null) : (sub?.currentPeriodEnd ?? null))
    let readonlyDeadline =
      isAddon && graceState.isReadonlyGrace
        ? (fallbackReadonlyDeadline ?? graceState.readonlyPeriodEnd)
        : (fallbackReadonlyDeadline ?? null)

    const freshOverview = await refreshPlansAndOverview()
    if (freshOverview) {
      freshExpiry = isAddon
        ? (freshOverview.subscription?.addonDownloadExpiresAt ?? freshExpiry)
        : (freshOverview.subscription?.currentPeriodEnd ?? freshExpiry)
      if (isAddon) {
        const freshGrace = resolveBaiShouCloudReadonlyGraceState(freshOverview.subscription)
        readonlyDeadline = freshGrace.isReadonlyGrace ? freshGrace.readonlyPeriodEnd : null
      }
    }

    if (!mountedRef.current) return
    setCelebration({
      visible: true,
      planTitle: paidTitle,
      tier: paidTier,
      expiresAt: freshExpiry,
      readonlyDeadline: isAddon ? readonlyDeadline : null,
      isRenewal: wasRenewal
    })
  }

  const handleRedeem = async () => {
    const clean = redeemCode.trim()
    if (!clean) {
      toast.showError(t('official_cloud.toast_redeem_empty', '请输入兑换码'))
      return
    }
    setRedeeming(true)
    try {
      const client = mobileBaiShouCloudSessionStore.createApiClient(apiBaseUrl)
      const res = await client.redeemCode(clean)
      const matchedPlan = catalog.find((p) => p.planId === res.planId) ?? null
      const redeemedTier =
        matchedPlan?.tier ?? resolveOfficialCloudTierFromPlanId(res.planId, catalog)
      const isAddonRedeem = redeemedTier === 'addon'
      const redeemedTitle = redeemedTier
        ? formatOfficialCloudTierLabel(redeemedTier, t)
        : t('official_cloud.default_redeem_plan_title', '官方云会员权益')
      const wasSameActive = Boolean(
        !isAddonRedeem && isSubActive && activeTier && redeemedTier === activeTier
      )
      const nowIso = new Date().toISOString()
      if (!isAddonRedeem) {
        await mobileBaiShouCloudSessionStore.setSubscriptionStatus('active')
      }
      await mobileBaiShouCloudSessionStore.upsertOrderRecord({
        outTradeNo: `REDEEM-${Date.now()}`,
        planId: res.planId,
        planName: matchedPlan?.name || redeemedTitle,
        channel: 'redeem_code',
        amountCents: 0,
        status: 'paid',
        createdAt: nowIso,
        paidAt: nowIso
      })
      const redeemGrace = isAddonRedeem ? resolveBaiShouCloudReadonlyGraceState(res) : null
      setRedeemCode('')
      toast.showSuccess(t('official_cloud.toast_redeem_success', '兑换成功！会员额度已实时更新'))
      await openCelebrationWithFreshExpiry(
        redeemedTier,
        redeemedTitle,
        wasSameActive,
        isAddonRedeem ? (res.addonDownloadExpiresAt ?? null) : res.currentPeriodEnd,
        redeemGrace?.isReadonlyGrace ? redeemGrace.readonlyPeriodEnd : null
      )
    } catch (err: unknown) {
      toast.showError(
        normalizeBaiShouCloudClientErrorMessage(
          err,
          t('official_cloud.toast_redeem_failed', '兑换失败，请检查兑换码是否有效')
        )
      )
    } finally {
      if (mountedRef.current) setRedeeming(false)
    }
  }

  const seasonalPlans = useMemo(
    () => catalog.filter((p) => p.tier !== 'addon' && p.billingCycle === cycle),
    [catalog, cycle]
  )
  const addonPlan = useMemo(() => catalog.find((p) => p.tier === 'addon') ?? null, [catalog])
  const chrome = getStackScreenChrome(colors)

  return (
    <StackScreenLayout
      title={t('official_cloud.plans_page_title', '管理方案')}
      {...chrome}
      rightAction={
        <Button variant="outline" size="sm" onPress={() => setOrdersVisible(true)}>
          {t('official_cloud.btn_order_history', '订单记录')}
        </Button>
      }
    >
      <KeyboardAwareScrollView
        style={styles.flex1}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: insets.bottom + sharedTokens.spacing.xl }
        ]}
        indicatorStyle={scrollIndicatorStyle(isDark)}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.introGroup}>
          <SegmentedControl<BillingCycleTab>
            value={cycle}
            onChange={setCycle}
            options={[
              { value: 'monthly', label: t('official_cloud.cycle_monthly', '按月订阅') },
              { value: 'quarterly', label: t('official_cloud.cycle_quarterly', '按季订阅') },
              { value: 'yearly', label: t('official_cloud.cycle_yearly', '按年特惠') }
            ]}
          />
        </View>

        <OfficialCloudMobilePlansCard
          cycle={cycle}
          seasonalPlans={seasonalPlans}
          addonPlan={addonPlan}
          sub={sub}
          activeTier={activeTier}
          isSubActive={isSubActive}
          canPurchaseAddon={canPurchaseAddon}
          colors={colors}
          onSelectPlan={setSelectedPlan}
        />

        <View
          style={[
            styles.redeemCard,
            { backgroundColor: colors.bgSurface, borderColor: colors.borderCard }
          ]}
        >
          <View style={styles.redeemHeader}>
            <Text style={[styles.redeemTitle, { color: colors.textPrimary }]}>
              {t('official_cloud.redeem_card_title', '兑换码核销')}
            </Text>
            <Text style={[styles.redeemDesc, { color: colors.textSecondary }]}>
              {t(
                'official_cloud.redeem_card_desc',
                '输入官方活动或赠礼兑换码，核销后对应会员方案或流量加油包额度将立即生效。'
              )}
            </Text>
          </View>

          <View style={styles.redeemFormRow}>
            <View style={styles.flex1}>
              <Input
                value={redeemCode}
                onChangeText={setRedeemCode}
                placeholder={t('official_cloud.redeem_placeholder', '输入兑换码')}
                autoCapitalize="characters"
              />
            </View>
            <Button
              variant="primary"
              size="md"
              onPress={() => void handleRedeem()}
              isLoading={redeeming}
              isDisabled={redeeming}
            >
              {t('official_cloud.btn_redeem', '立即核销')}
            </Button>
          </View>
        </View>

        <View style={styles.faqFooterWrap}>
          <Pressable
            onPress={() => setFaqVisible(true)}
            accessibilityRole="button"
            accessibilityLabel={t('official_cloud.plans_faq_trigger', '定价理念与计费问答')}
            style={({ pressed }) => [
              styles.faqFooterBtn,
              {
                backgroundColor: colors.bgSurface,
                borderColor: colors.borderControl,
                opacity: pressed ? 0.72 : 1
              }
            ]}
          >
            <CircleHelp size={15} color={colors.primary} strokeWidth={2} />
            <Text style={[styles.faqFooterText, { color: colors.textSecondary }]}>
              {t('official_cloud.plans_faq_trigger', '定价理念与计费问答')}
            </Text>
            <ChevronRight size={14} color={colors.textTertiary} strokeWidth={2} />
          </Pressable>
        </View>
      </KeyboardAwareScrollView>

      <OfficialCloudMobilePlansFaqModal visible={faqVisible} onClose={() => setFaqVisible(false)} />

      <OfficialCloudMobileCheckoutModal
        apiBaseUrl={apiBaseUrl}
        selectedPlan={selectedPlan}
        subscription={sub}
        actionKind={
          selectedPlan
            ? resolvePlanActionKind(selectedPlan.tier, activeTier, isSubActive)
            : 'subscribe'
        }
        colors={colors}
        onClose={() => setSelectedPlan(null)}
        onPaid={(paidPlan) => {
          setSelectedPlan(null)
          if (isGlobalMobileCelebrationHostMounted()) {
            void refreshPlansAndOverview()
            return
          }
          const wasRenewal = Boolean(isSubActive && activeTier && paidPlan.tier === activeTier)
          const paidTitle = formatOfficialCloudTierLabel(paidPlan.tier, t)
          void openCelebrationWithFreshExpiry(paidPlan.tier, paidTitle, wasRenewal)
        }}
      />

      <OfficialCloudMobileCelebrationModal
        visible={celebration.visible}
        planTitle={celebration.planTitle}
        tier={celebration.tier}
        expiresAt={celebration.expiresAt}
        readonlyDeadline={celebration.readonlyDeadline}
        isRenewal={celebration.isRenewal}
        isKeyUnlocked={isKeyUnlocked}
        colors={colors}
        onClose={() => setCelebration((prev) => ({ ...prev, visible: false }))}
      />

      <OfficialCloudMobileOrdersModal
        visible={ordersVisible}
        apiBaseUrl={apiBaseUrl}
        plans={catalog}
        colors={colors}
        onClose={() => setOrdersVisible(false)}
        onReconciledPaid={() => void refreshPlansAndOverview()}
      />
    </StackScreenLayout>
  )
}
