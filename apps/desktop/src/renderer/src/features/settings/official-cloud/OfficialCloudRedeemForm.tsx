import React, { useState } from 'react'
import { Ticket } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  normalizeBaiShouCloudClientErrorMessage,
  resolveBaiShouCloudReadonlyGraceState,
  type BaiShouCloudPlanSpecDto
} from '@baishou/shared'
import { Button, Input, useToast } from '@baishou/ui'
import type { CelebrationPayload } from './OfficialCloudCelebrationModal'
import { resolveTierFromPlanId } from './official-cloud-format.util'
import styles from './OfficialCloudSync.module.css'

export function resolveYearlySavePercent(
  plan: Pick<BaiShouCloudPlanSpecDto, 'tier' | 'billingCycle' | 'priceCents'> & {
    monthlyAnchorCents?: number | null
  },
  allPlans?: readonly Pick<BaiShouCloudPlanSpecDto, 'tier' | 'billingCycle' | 'priceCents'>[]
): number {
  if (plan.tier === 'addon' || plan.billingCycle !== 'yearly') return 0
  const anchorCents =
    typeof plan.monthlyAnchorCents === 'number' && plan.monthlyAnchorCents > 0
      ? plan.monthlyAnchorCents
      : (allPlans?.find(
          (p) => p.tier === plan.tier && p.billingCycle === 'monthly' && p.priceCents > 0
        )?.priceCents ?? null)
  if (anchorCents === null) return 16
  const fullCents = anchorCents * 12
  if (!Number.isFinite(plan.priceCents) || plan.priceCents <= 0 || plan.priceCents >= fullCents)
    return 0
  return Math.max(0, Math.floor(((fullCents - plan.priceCents) * 100) / fullCents))
}

export interface OfficialCloudRedeemFormProps {
  catalog: BaiShouCloudPlanSpecDto[]
  hasActiveSub: boolean
  activeTier: CelebrationPayload['tier']
  onRedeemingChange?: (busy: boolean) => void
  onRedeemed: (
    kind: CelebrationPayload['kind'],
    tier: CelebrationPayload['tier'],
    expiresAt: string | null,
    readonlyDeadline?: string | null
  ) => Promise<void>
}

export const OfficialCloudRedeemForm: React.FC<OfficialCloudRedeemFormProps> = ({
  catalog,
  hasActiveSub,
  activeTier,
  onRedeemingChange,
  onRedeemed
}) => {
  const { t } = useTranslation()
  const toast = useToast()
  const [redeemCode, setRedeemCode] = useState('')
  const [redeeming, setRedeeming] = useState(false)

  const updateRedeeming = (busy: boolean) => {
    setRedeeming(busy)
    onRedeemingChange?.(busy)
  }

  const handleRedeem = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = redeemCode.trim()
    if (!trimmed) {
      toast.showError(t('official_cloud.toast_redeem_empty', '请输入兑换码'))
      return
    }
    updateRedeeming(true)
    try {
      const hadActiveBefore = hasActiveSub
      const res = await window.api.baishouCloud.redeemCode({ code: trimmed })
      const matchedRedeemed = catalog.find((p) => p.planId === res.planId) ?? null
      const redeemedTier =
        matchedRedeemed?.tier ?? resolveTierFromPlanId(res.planId, catalog) ?? activeTier
      const isAddonRedeem = redeemedTier === 'addon'
      const redeemGrace = isAddonRedeem ? resolveBaiShouCloudReadonlyGraceState(res) : null
      setRedeemCode('')
      toast.showSuccess(t('official_cloud.toast_redeem_success', '兑换成功！会员额度已实时更新'))
      await onRedeemed(
        isAddonRedeem ? 'addon' : hadActiveBefore ? 'renewed' : 'activated',
        redeemedTier,
        isAddonRedeem ? (res.addonDownloadExpiresAt ?? null) : res.currentPeriodEnd,
        redeemGrace?.isReadonlyGrace ? redeemGrace.readonlyPeriodEnd : null
      )
    } catch (err: unknown) {
      const msg = normalizeBaiShouCloudClientErrorMessage(err)
      toast.showError(
        msg || t('official_cloud.toast_redeem_failed', '兑换失败，请检查兑换码是否有效')
      )
    } finally {
      updateRedeeming(false)
    }
  }

  return (
    <form className={styles.fieldGroup} onSubmit={handleRedeem}>
      <label className={styles.fieldLabel}>
        <Ticket size={13} />
        {t('official_cloud.redeem_label', '兑换码核销')}
      </label>
      <div className={styles.inlineRow}>
        <div className={styles.flex1}>
          <Input
            fieldSize="small"
            value={redeemCode}
            onChange={(e) => setRedeemCode(e.target.value)}
            placeholder={t('official_cloud.redeem_placeholder', '输入兑换码')}
          />
        </div>
        <Button type="submit" variant="outlined" size="small" isLoading={redeeming}>
          {redeeming
            ? t('official_cloud.btn_redeeming', '核销中…')
            : t('official_cloud.btn_redeem', '立即核销')}
        </Button>
      </div>
    </form>
  )
}
