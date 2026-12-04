import React, { useEffect, useState } from 'react'
import { AlertOctagon, AlertTriangle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  isBaiShouCloudAddonPlanId,
  resolveAddonCheckoutGraceAlert,
  type BaiShouCloudPlanSpecDto,
  type BaiShouCloudSubscriptionDto
} from '@baishou/shared'
import { formatCloudDate } from './official-cloud-format.util'
import graceStyles from './OfficialCloudAddonGrace.module.css'

export interface OfficialCloudAddonGraceAlertProps {
  plan: BaiShouCloudPlanSpecDto | null
  subscription?: BaiShouCloudSubscriptionDto | null
  nowMs?: number
}

export const OfficialCloudAddonGraceAlert: React.FC<OfficialCloudAddonGraceAlertProps> = ({
  plan,
  subscription,
  nowMs
}) => {
  const { t } = useTranslation()
  const [fetchedSub, setFetchedSub] = useState<BaiShouCloudSubscriptionDto | null>(null)

  const isTargetAddon = Boolean(
    plan && (plan.tier === 'addon' || isBaiShouCloudAddonPlanId(plan.planId))
  )

  useEffect(() => {
    if (!isTargetAddon || subscription !== undefined) {
      setFetchedSub(null)
      return
    }
    let cancelled = false
    void window.api?.baishouCloud
      ?.getAccountOverview?.()
      .then((ov) => {
        if (!cancelled) {
          setFetchedSub(ov?.subscription ?? null)
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [isTargetAddon, subscription])

  const effectiveSub = subscription !== undefined ? subscription : fetchedSub
  const alertModel = resolveAddonCheckoutGraceAlert({
    plan,
    sub: effectiveSub,
    t,
    formatDeadline: (iso) => formatCloudDate(iso, t),
    ...(nowMs !== undefined ? { nowMs } : {})
  })

  if (!alertModel) {
    return null
  }

  const isCritical = alertModel.level === 'critical'
  return (
    <div
      role="alert"
      data-testid="official-cloud-addon-grace-alert"
      data-alert-level={alertModel.level}
      className={`${graceStyles.graceAlertBox} ${
        isCritical ? graceStyles.graceAlertCritical : graceStyles.graceAlertWarning
      }`}
    >
      {isCritical ? (
        <AlertOctagon size={16} className={graceStyles.graceAlertIcon} aria-hidden="true" />
      ) : (
        <AlertTriangle size={16} className={graceStyles.graceAlertIcon} aria-hidden="true" />
      )}
      <p className={graceStyles.graceAlertText}>{alertModel.message}</p>
    </div>
  )
}
