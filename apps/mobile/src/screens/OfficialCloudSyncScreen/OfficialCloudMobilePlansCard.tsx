import React from 'react'
import { Text, View } from 'react-native'
import { Check, PackagePlus } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import {
  resolveBaiShouCloudReadonlyGraceState,
  type BaiShouCloudPlanSpecDto,
  type BaiShouCloudPlanTier,
  type BaiShouCloudSubscriptionDto
} from '@baishou/shared'
import { Button, type useNativeTheme } from '@baishou/ui/native'
import {
  formatOfficialCloudBytes,
  formatOfficialCloudLocalDateTime,
  formatOfficialCloudTierLabel,
  resolveMobileTierCapacityHint,
  resolvePlanActionKind
} from './official-cloud-mobile.utils'
import { officialCloudPlansStyles as styles } from './official-cloud-plans.styles'
import { OfficialCloudMobilePlanRolloverNotice } from './OfficialCloudMobilePlanRolloverNotice'
import { resolveCyclePriceUnitLabel, type BillingCycleTab } from './official-cloud-quota-help.util'

type ThemeColors = ReturnType<typeof useNativeTheme>['colors']

const DEFAULT_YEARLY_SAVE_PERCENT = 16

export function resolveYearlySavePercent(
  plan: Pick<BaiShouCloudPlanSpecDto, 'tier' | 'billingCycle' | 'priceCents'> & {
    monthlyAnchorCents?: number | null
  },
  allPlans?: readonly Pick<BaiShouCloudPlanSpecDto, 'tier' | 'billingCycle' | 'priceCents'>[]
): number {
  if (plan.tier === 'addon' || plan.billingCycle !== 'yearly') return 0
  const anchorCents =
    typeof plan.monthlyAnchorCents === 'number' &&
    Number.isFinite(plan.monthlyAnchorCents) &&
    plan.monthlyAnchorCents > 0
      ? plan.monthlyAnchorCents
      : (allPlans?.find(
          (item) =>
            item.tier === plan.tier &&
            item.billingCycle === 'monthly' &&
            Number.isFinite(item.priceCents) &&
            item.priceCents > 0
        )?.priceCents ?? null)
  if (anchorCents === null) return DEFAULT_YEARLY_SAVE_PERCENT
  const fullCents = anchorCents * 12
  if (!Number.isFinite(plan.priceCents) || plan.priceCents <= 0 || plan.priceCents >= fullCents) {
    return 0
  }
  return Math.max(0, Math.floor(((fullCents - plan.priceCents) * 100) / fullCents))
}

export interface OfficialCloudMobilePlansCardProps {
  cycle: BillingCycleTab
  seasonalPlans: readonly BaiShouCloudPlanSpecDto[]
  addonPlan: BaiShouCloudPlanSpecDto | null
  sub: BaiShouCloudSubscriptionDto | null
  activeTier: BaiShouCloudPlanTier | null
  isSubActive: boolean
  canPurchaseAddon: boolean
  colors: ThemeColors
  onSelectPlan: (plan: BaiShouCloudPlanSpecDto) => void
}

export const OfficialCloudMobilePlansCard: React.FC<OfficialCloudMobilePlansCardProps> = ({
  cycle,
  seasonalPlans,
  addonPlan,
  sub,
  activeTier,
  isSubActive,
  canPurchaseAddon,
  colors,
  onSelectPlan
}) => {
  const { t } = useTranslation()
  const cycleUnit = resolveCyclePriceUnitLabel(cycle, t)
  const graceState = resolveBaiShouCloudReadonlyGraceState(sub)
  const showActiveRolloverTop = Boolean(isSubActive && activeTier)

  return (
    <View style={styles.cardsStack}>
      {showActiveRolloverTop ? (
        <OfficialCloudMobilePlanRolloverNotice isActive colors={colors} />
      ) : null}

      {seasonalPlans.map((p) => {
        const isCurrentTier = Boolean(
          activeTier && p.tier === activeTier && sub?.status !== 'inactive'
        )
        const actionKind = resolvePlanActionKind(p.tier, activeTier, isSubActive)
        const isDowngradeDisabled = actionKind === 'switch'
        const capacityHint = resolveMobileTierCapacityHint(p.tier, t)
        const savePercent = cycle === 'yearly' ? resolveYearlySavePercent(p) : 0

        const btnLabel =
          actionKind === 'renew'
            ? t('official_cloud.btn_renew_plan', '立即续费')
            : actionKind === 'upgrade'
              ? t('official_cloud.btn_upgrade_plan', '升级方案')
              : isDowngradeDisabled
                ? t('official_cloud.btn_downgrade_disabled', '当前周期不可降级')
                : t('official_cloud.btn_subscribe_plan', '立即开通')

        return (
          <View
            key={p.planId}
            style={[
              styles.planCard,
              {
                backgroundColor: colors.bgSurface,
                borderColor: isCurrentTier ? colors.primary : colors.borderCard
              }
            ]}
          >
            <View style={styles.planTopRow}>
              <View style={styles.planTitleWrap}>
                <Text style={[styles.planName, { color: colors.textPrimary }]}>
                  {formatOfficialCloudTierLabel(p.tier, t)}
                </Text>
                {savePercent > 0 ? (
                  <View
                    style={[
                      styles.yearlyBonusPill,
                      {
                        backgroundColor: colors.primaryLight,
                        borderColor: colors.primary
                      }
                    ]}
                  >
                    <Text style={[styles.yearlyBonusPillText, { color: colors.primary }]}>
                      {t('official_cloud.plan_yearly_save_badge', '节省 {{percent}}%', {
                        percent: savePercent
                      })}
                    </Text>
                  </View>
                ) : null}
                {isCurrentTier ? (
                  <View style={[styles.currentPill, { backgroundColor: colors.primary }]}>
                    <Text style={[styles.currentPillText, { color: colors.textOnPrimary }]}>
                      {t('official_cloud.plan_current_in_use_tag', '当前使用中')}
                    </Text>
                  </View>
                ) : null}
              </View>

              <View style={styles.priceWrap}>
                <Text style={[styles.priceValue, { color: colors.textPrimary }]}>
                  {`¥${(p.priceCents / 100).toFixed(2)}`}
                </Text>
                <Text style={[styles.priceUnit, { color: colors.textSecondary }]}>{cycleUnit}</Text>
              </View>
            </View>

            <Text style={[styles.storagePairText, { color: colors.textSecondary }]}>
              {t(
                'official_cloud.plan_spec_storage_pair',
                '{{primary}} 存储空间 + {{history}} 历史空间',
                {
                  primary: formatOfficialCloudBytes(p.storageQuotaBytes),
                  history: formatOfficialCloudBytes(p.historyQuotaBytes)
                }
              )}
            </Text>

            {capacityHint ? (
              <Text style={[styles.humanHint, { color: colors.textSecondary }]}>
                {capacityHint}
              </Text>
            ) : null}

            <View
              style={[
                styles.metricsStrip,
                {
                  borderTopColor: colors.borderSubtle,
                  borderBottomColor: colors.borderSubtle
                }
              ]}
            >
              <View style={styles.metricCol}>
                <Text style={[styles.metricLabel, { color: colors.textTertiary }]}>
                  {t('official_cloud.plan_metric_storage_label', '加密空间')}
                </Text>
                <Text style={[styles.metricValue, { color: colors.textPrimary }]} numberOfLines={1}>
                  {formatOfficialCloudBytes(p.storageQuotaBytes)}
                </Text>
              </View>

              <View style={styles.metricCol}>
                <Text style={[styles.metricLabel, { color: colors.textTertiary }]}>
                  {t('official_cloud.plan_metric_download_label', '下载流量')}
                </Text>
                <Text style={[styles.metricValue, { color: colors.textPrimary }]} numberOfLines={1}>
                  {formatOfficialCloudBytes(p.monthlyDownloadQuotaBytes)}
                </Text>
              </View>

              <View style={styles.metricCol}>
                <Text style={[styles.metricLabel, { color: colors.textTertiary }]}>
                  {t('official_cloud.plan_metric_devices_label', '同时在线')}
                </Text>
                <Text style={[styles.metricValue, { color: colors.textPrimary }]} numberOfLines={1}>
                  {t('official_cloud.plan_metric_devices_value', '最多 {{count}} 台', {
                    count: p.maxDevices
                  })}
                </Text>
              </View>
            </View>

            <View style={styles.planBenefitsWrap}>
              <View style={styles.planBenefitRow}>
                <Check size={13} color={colors.primary} strokeWidth={2.2} />
                <Text style={[styles.planBenefitText, { color: colors.textSecondary }]}>
                  {t(
                    'official_cloud.plan_card_benefit_e2ee_sync',
                    '端到端加密自动同步 · 上传不限流量'
                  )}
                </Text>
              </View>
              <View style={styles.planBenefitRow}>
                <Check size={13} color={colors.primary} strokeWidth={2.2} />
                <Text style={[styles.planBenefitText, { color: colors.textSecondary }]}>
                  {t(
                    'official_cloud.plan_card_benefit_history_30d',
                    '30 天历史版本回退 · 独立历史空间'
                  )}
                </Text>
              </View>
            </View>

            <View style={styles.cardFooterRow}>
              {isDowngradeDisabled ? (
                <Button variant="outline" size="sm" isDisabled>
                  {btnLabel}
                </Button>
              ) : (
                <Button variant="primary" size="sm" onPress={() => onSelectPlan(p)}>
                  {btnLabel}
                </Button>
              )}
            </View>
          </View>
        )
      })}

      {addonPlan ? (
        <View
          style={[
            styles.planCard,
            { backgroundColor: colors.bgSurface, borderColor: colors.borderCard }
          ]}
        >
          <View style={styles.planTopRow}>
            <View style={styles.addonTitleWrap}>
              <PackagePlus size={16} color={colors.primary} strokeWidth={2} />
              <Text style={[styles.planName, { color: colors.textPrimary }]}>
                {t('official_cloud.addon_card_title', '下载流量加油包 · 10GB')}
              </Text>
            </View>
            <View style={styles.priceWrap}>
              <Text style={[styles.priceValue, { color: colors.textPrimary }]}>
                {`¥${(addonPlan.priceCents / 100).toFixed(2)}`}
              </Text>
            </View>
          </View>

          <Text style={[styles.addonDesc, { color: colors.textSecondary }]}>
            {graceState.isReadonlyGrace && graceState.readonlyPeriodEnd
              ? t(
                  'official_cloud.addon_card_desc_readonly',
                  '不延长只读宽限期（当前可下载至 {{deadline}}）；账面额度 30 天内跨月不清零，续费会员可继续使用剩余额度。',
                  {
                    deadline: formatOfficialCloudLocalDateTime(graceState.readonlyPeriodEnd, false)
                  }
                )
              : t(
                  'official_cloud.addon_card_desc',
                  '购买后 30 天有效，额度独立计算且跨月不清零，不延长订阅有效期。'
                )}
          </Text>

          <View style={styles.cardFooterRow}>
            <Button
              variant="outline"
              size="sm"
              isDisabled={!canPurchaseAddon}
              onPress={() => onSelectPlan(addonPlan)}
            >
              {canPurchaseAddon
                ? t('official_cloud.btn_buy_addon', '¥5.00 购买加油包')
                : t('official_cloud.btn_addon_requires_membership', '需先开通/续费会员')}
            </Button>
          </View>
        </View>
      ) : null}

      {!showActiveRolloverTop ? (
        <OfficialCloudMobilePlanRolloverNotice isActive={false} colors={colors} />
      ) : null}
    </View>
  )
}
