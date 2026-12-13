import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  CheckCircle2,
  ChevronRight,
  CircleHelp,
  PackagePlus,
  ReceiptText,
  X
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  BAISHOU_CLOUD_FALLBACK_PLANS,
  canPurchaseBaiShouCloudAddon,
  resolveBaiShouCloudReadonlyGraceState,
  type BaiShouCloudAccountOverviewDto,
  type BaiShouCloudPlanSpecDto
} from '@baishou/shared'
import { Button, Modal, SegmentedControl } from '@baishou/ui'
import {
  OfficialCloudCelebrationModal,
  type CelebrationPayload
} from './OfficialCloudCelebrationModal'
import { OfficialCloudCheckoutModal, OfficialCloudOrdersModal } from './OfficialCloudCheckoutModal'
import { OfficialCloudPlanRolloverNotice } from './OfficialCloudPlanRolloverNotice'
import { OfficialCloudPlansFaqModal } from './OfficialCloudPlansFaqModal'
import { OfficialCloudRedeemForm, resolveYearlySavePercent } from './OfficialCloudRedeemForm'
import {
  isGlobalDesktopCelebrationHostMounted,
  setDesktopCloudLocalCelebrationVisible,
  subscribeDesktopCloudOrderLifecycle
} from './desktop-official-cloud-order-poller'
import {
  formatCloudBytes,
  formatCloudDate,
  formatPriceYuan,
  formatTierBadgeLabel,
  resolvePlanCardActionKind,
  resolveTierFromPlanId,
  resolveTierHumanCapacityHint,
  type PlanCardActionKind
} from './official-cloud-format.util'
import modalStyles from './OfficialCloudModals.module.css'
import styles from './OfficialCloudSync.module.css'

export { resolveYearlySavePercent } from './OfficialCloudRedeemForm'

type CycleFilter = 'monthly' | 'quarterly' | 'yearly'

export interface OfficialCloudPlansSectionProps {
  isOpen?: boolean
  onClose?: () => void
  plans: BaiShouCloudPlanSpecDto[]
  overview?: BaiShouCloudAccountOverviewDto | null
  isKeyUnlocked?: boolean
  onSubscriptionUpdated: () => void
}

export const OfficialCloudPlansSection: React.FC<OfficialCloudPlansSectionProps> = ({
  isOpen = false,
  onClose,
  plans,
  overview,
  isKeyUnlocked = false,
  onSubscriptionUpdated
}) => {
  const { t } = useTranslation()
  const [cycle, setCycle] = useState<CycleFilter>('monthly')
  const [redeeming, setRedeeming] = useState(false)
  const [selectedCheckout, setSelectedCheckout] = useState<{
    plan: BaiShouCloudPlanSpecDto
    actionKind: PlanCardActionKind
  } | null>(null)
  const [ordersOpen, setOrdersOpen] = useState(false)
  const [faqOpen, setFaqOpen] = useState(false)
  const [celebration, setCelebration] = useState<CelebrationPayload | null>(null)

  const catalog = useMemo(() => (plans.length > 0 ? plans : BAISHOU_CLOUD_FALLBACK_PLANS), [plans])
  const seasonalPlans = useMemo(
    () => catalog.filter((p) => p.tier !== 'addon' && p.billingCycle === cycle),
    [catalog, cycle]
  )
  const addonPlan = useMemo(() => catalog.find((p) => p.tier === 'addon') ?? null, [catalog])
  const sub = overview?.subscription ?? null
  const graceState = useMemo(() => resolveBaiShouCloudReadonlyGraceState(sub), [sub])
  const hasActiveSub = graceState.effectiveStatus === 'active'
  const canPurchaseAddon = useMemo(() => canPurchaseBaiShouCloudAddon(sub), [sub])
  const activeTier = useMemo(
    () => (sub && sub.status !== 'inactive' ? resolveTierFromPlanId(sub.planId, catalog) : null),
    [sub, catalog]
  )

  const cycleUnit =
    cycle === 'monthly'
      ? t('official_cloud.cycle_unit_month', '/ 月')
      : cycle === 'quarterly'
        ? t('official_cloud.cycle_unit_quarter', '/ 季')
        : t('official_cloud.cycle_unit_year', '/ 年')

  const triggerCelebrationAfterRefresh = async (
    kind: CelebrationPayload['kind'],
    fallbackTier?: CelebrationPayload['tier'],
    fallbackExpiresAt?: string | null,
    fallbackReadonlyDeadline?: string | null
  ) => {
    onClose?.()
    onSubscriptionUpdated()
    const isAddon = kind === 'addon'
    try {
      const freshOv = await window.api.baishouCloud.getAccountOverview()
      const freshSub = freshOv?.subscription
      const freshGrace = isAddon ? resolveBaiShouCloudReadonlyGraceState(freshSub) : null
      const resolvedTier = isAddon
        ? 'addon'
        : (resolveTierFromPlanId(freshSub?.planId, catalog) ?? fallbackTier ?? null)
      setCelebration({
        kind,
        tier: resolvedTier,
        expiresAt: isAddon
          ? (freshSub?.addonDownloadExpiresAt ?? fallbackExpiresAt ?? null)
          : (freshSub?.currentPeriodEnd ?? fallbackExpiresAt ?? null),
        readonlyDeadline:
          isAddon && freshGrace?.isReadonlyGrace
            ? (freshGrace.readonlyPeriodEnd ?? fallbackReadonlyDeadline ?? null)
            : null
      })
    } catch {
      const fallbackGrace = isAddon ? resolveBaiShouCloudReadonlyGraceState(sub) : null
      setCelebration({
        kind,
        tier: isAddon ? 'addon' : (fallbackTier ?? activeTier ?? 'sakura'),
        expiresAt: isAddon
          ? (fallbackExpiresAt ?? sub?.addonDownloadExpiresAt ?? null)
          : (fallbackExpiresAt ?? sub?.currentPeriodEnd ?? null),
        readonlyDeadline: isAddon
          ? (fallbackReadonlyDeadline ??
            (fallbackGrace?.isReadonlyGrace ? fallbackGrace.readonlyPeriodEnd : null))
          : null
      })
    }
  }

  const handleCheckoutPaid = (paidPlan: BaiShouCloudPlanSpecDto) => {
    setSelectedCheckout(null)
    if (isGlobalDesktopCelebrationHostMounted()) {
      onClose?.()
      onSubscriptionUpdated()
      return
    }
    const kind: CelebrationPayload['kind'] =
      paidPlan.tier === 'addon'
        ? 'addon'
        : hasActiveSub && activeTier === paidPlan.tier
          ? 'renewed'
          : 'activated'
    void triggerCelebrationAfterRefresh(kind, paidPlan.tier)
  }

  useEffect(() => {
    setDesktopCloudLocalCelebrationVisible(celebration !== null)
    return () => {
      setDesktopCloudLocalCelebrationVisible(false)
    }
  }, [celebration])

  useEffect(() => {
    return subscribeDesktopCloudOrderLifecycle((event) => {
      if (event.type !== 'paid') return
      setSelectedCheckout(null)
      onCloseRef.current?.()
    })
  }, [])

  const showPlansModal = Boolean(isOpen && !selectedCheckout && !ordersOpen && !celebration)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    if (!showPlansModal || faqOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !redeeming) {
        e.preventDefault()
        onCloseRef.current?.()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [showPlansModal, faqOpen, redeeming])

  return (
    <>
      <Modal
        isOpen={showPlansModal}
        onClose={() => onClose?.()}
        className={modalStyles.modalShell}
        title={
          <div className={modalStyles.modalTitleRow}>
            <span>{t('official_cloud.plans_section_title', '订阅方案与兑换码核销')}</span>
            <button
              type="button"
              className={modalStyles.modalCloseIconBtn}
              onClick={() => onClose?.()}
              aria-label={t('common.close', '关闭')}
              title={t('common.close', '关闭')}
            >
              <X size={16} />
            </button>
          </div>
        }
        animation="fade"
      >
        <div className={modalStyles.plansModalStack}>
          <div className={styles.headerRow}>
            <SegmentedControl<CycleFilter>
              value={cycle}
              onChange={setCycle}
              className={styles.cycleSegmented}
              options={[
                { value: 'monthly', label: t('official_cloud.cycle_monthly', '按月订阅') },
                { value: 'quarterly', label: t('official_cloud.cycle_quarterly', '按季订阅') },
                { value: 'yearly', label: t('official_cloud.cycle_yearly', '按年特惠') }
              ]}
            />

            <Button
              type="button"
              variant="outlined"
              size="small"
              onClick={() => setOrdersOpen(true)}
            >
              <ReceiptText size={13} />
              {t('official_cloud.btn_order_history', '订单记录')}
            </Button>
          </div>

          {hasActiveSub && activeTier ? <OfficialCloudPlanRolloverNotice isActive /> : null}

          <div className={styles.plansGrid}>
            {seasonalPlans.map((item) => {
              const actionKind = resolvePlanCardActionKind(item.tier, activeTier, hasActiveSub)
              const isCurrent = actionKind === 'renew'
              const isDowngradeDisabled = actionKind === 'switch'
              const savePercent = cycle === 'yearly' ? resolveYearlySavePercent(item, catalog) : 0
              const humanHint = resolveTierHumanCapacityHint(item.tier, t)

              const actionBtnLabel =
                actionKind === 'renew'
                  ? t('official_cloud.btn_renew_plan', '立即续费')
                  : actionKind === 'upgrade'
                    ? t('official_cloud.btn_upgrade_plan', '升级方案')
                    : isDowngradeDisabled
                      ? t('official_cloud.btn_downgrade_disabled', '当前周期不可降级')
                      : t('official_cloud.btn_subscribe_plan', '立即开通')

              return (
                <div
                  key={item.planId}
                  className={`${styles.planCard}${isCurrent ? ` ${styles.planCardCurrent}` : ''}`}
                >
                  <div className={styles.planCardBody}>
                    <div className={styles.headerRow}>
                      <div className={modalStyles.planTitleGroup}>
                        <span className={styles.alertTitle}>
                          {formatTierBadgeLabel(item.tier, t)}
                        </span>
                        {savePercent > 0 ? (
                          <span className={modalStyles.yearlyBonusBadge}>
                            {t('official_cloud.plan_yearly_save_badge', '节省 {{percent}}%', {
                              percent: savePercent
                            })}
                          </span>
                        ) : null}
                      </div>
                      {isCurrent ? (
                        <span className={styles.currentPlanBadge}>
                          <CheckCircle2 size={11} />
                          {t('official_cloud.plan_current_badge', '当前使用中')}
                        </span>
                      ) : null}
                    </div>
                    <div className={styles.planPriceRow}>
                      <span className={styles.planPrice}>{formatPriceYuan(item.priceCents)}</span>
                      <span className={styles.planPriceUnit}>{cycleUnit}</span>
                    </div>
                    {humanHint ? <p className={modalStyles.planHumanHint}>{humanHint}</p> : null}
                    <ul className={styles.specList}>
                      <li>
                        {t(
                          'official_cloud.plan_spec_storage_pair',
                          '{{primary}} 存储空间 + {{history}} 历史空间',
                          {
                            primary: formatCloudBytes(item.storageQuotaBytes),
                            history: formatCloudBytes(item.historyQuotaBytes)
                          }
                        )}
                      </li>
                      <li>
                        {t('official_cloud.plan_spec_download', '每月 {{size}} 下载流量', {
                          size: formatCloudBytes(item.monthlyDownloadQuotaBytes)
                        })}
                      </li>
                      <li>
                        {t('official_cloud.plan_spec_devices', '支持 {{count}} 台设备同步', {
                          count: item.maxDevices
                        })}
                      </li>
                    </ul>
                    <div className={modalStyles.planBenefitsDivider}>
                      <div className={modalStyles.planBenefitRow}>
                        <Check size={13} className={modalStyles.planBenefitIcon} />
                        <span>
                          {t(
                            'official_cloud.plan_card_benefit_e2ee_sync',
                            '端到端加密自动同步 · 上传不限流量'
                          )}
                        </span>
                      </div>
                      <div className={modalStyles.planBenefitRow}>
                        <Check size={13} className={modalStyles.planBenefitIcon} />
                        <span>
                          {t(
                            'official_cloud.plan_card_benefit_history_30d',
                            '30 天历史版本回退 · 独立历史空间'
                          )}
                        </span>
                      </div>
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant={isDowngradeDisabled ? 'outlined' : 'elevated'}
                    size="small"
                    disabled={isDowngradeDisabled}
                    className={
                      isDowngradeDisabled
                        ? styles.planActionBtn
                        : `${styles.planActionBtn} ${styles.primaryBtn}`
                    }
                    onClick={() => {
                      if (!isDowngradeDisabled) {
                        setSelectedCheckout({ plan: item, actionKind })
                      }
                    }}
                  >
                    {actionBtnLabel}
                  </Button>
                </div>
              )
            })}
          </div>

          {addonPlan && (
            <div className={styles.listItem}>
              <div className={styles.accountIdentity}>
                <span className={styles.alertTitle}>
                  <PackagePlus size={15} className={styles.addonTitleIcon} />
                  {t('official_cloud.addon_card_title', '下载流量加油包 · 10GB')}
                </span>
                <span className={styles.metaText}>
                  {graceState.isReadonlyGrace && graceState.readonlyPeriodEnd
                    ? t(
                        'official_cloud.addon_card_desc_readonly',
                        '不延长只读宽限期（当前可下载至 {{deadline}}）；账面额度 30 天内跨月不清零，续费会员可继续使用剩余额度。',
                        { deadline: formatCloudDate(graceState.readonlyPeriodEnd, t) }
                      )
                    : t(
                        'official_cloud.addon_card_desc',
                        '购买后 30 天有效，额度独立计算且跨月不清零，不延长订阅有效期。'
                      )}
                </span>
              </div>
              <Button
                type="button"
                variant="outlined"
                size="small"
                disabled={!canPurchaseAddon}
                onClick={() => setSelectedCheckout({ plan: addonPlan, actionKind: 'subscribe' })}
              >
                {canPurchaseAddon
                  ? t('official_cloud.btn_buy_addon', '¥5.00 购买加油包')
                  : t('official_cloud.btn_addon_requires_membership', '需先开通/续费会员')}
              </Button>
            </div>
          )}

          <OfficialCloudRedeemForm
            catalog={catalog}
            hasActiveSub={hasActiveSub}
            activeTier={activeTier}
            onRedeemingChange={setRedeeming}
            onRedeemed={triggerCelebrationAfterRefresh}
          />

          {!hasActiveSub || !activeTier ? (
            <OfficialCloudPlanRolloverNotice isActive={false} />
          ) : null}

          <div className={modalStyles.plansFaqFooterRow}>
            <button
              type="button"
              className={modalStyles.plansFaqFooterBtn}
              onClick={() => setFaqOpen(true)}
            >
              <CircleHelp size={14} className={modalStyles.plansFaqFooterIcon} />
              <span>{t('official_cloud.plans_faq_trigger', '定价理念与计费问答')}</span>
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      </Modal>

      <OfficialCloudPlansFaqModal isOpen={faqOpen} onClose={() => setFaqOpen(false)} />

      <OfficialCloudCheckoutModal
        plan={selectedCheckout?.plan ?? null}
        actionKind={selectedCheckout?.actionKind}
        subscription={sub}
        onClose={() => setSelectedCheckout(null)}
        onPaid={handleCheckoutPaid}
      />
      <OfficialCloudOrdersModal isOpen={ordersOpen} onClose={() => setOrdersOpen(false)} />
      <OfficialCloudCelebrationModal
        celebration={celebration}
        isKeyUnlocked={isKeyUnlocked}
        onClose={() => setCelebration(null)}
      />
    </>
  )
}
