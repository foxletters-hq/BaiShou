import React from 'react'
import { CalendarClock } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { isBaiShouCloudAddonPlanId, type BaiShouCloudPlanSpecDto } from '@baishou/shared'
import type { PlanCardActionKind } from './official-cloud-format.util'
import rolloverStyles from './OfficialCloudPlanRolloverNotice.module.css'

export interface OfficialCloudPlanRolloverNoticeProps {
  isActive: boolean
}

export const OfficialCloudPlanRolloverNotice: React.FC<OfficialCloudPlanRolloverNoticeProps> = ({
  isActive
}) => {
  const { t } = useTranslation()

  const title = isActive
    ? t('official_cloud.plan_rollover_active_title', '当前会员续费顺延与升级折算说明')
    : t('official_cloud.plan_rollover_general_title', '续费顺延与升级折算说明')

  return (
    <div
      data-testid="official-cloud-plan-rollover-notice"
      data-active={isActive ? 'true' : 'false'}
      className={`${rolloverStyles.noticeBox}${isActive ? ` ${rolloverStyles.noticeBoxActive}` : ''}`}
    >
      <div className={rolloverStyles.noticeHeader}>
        <CalendarClock size={14} className={rolloverStyles.noticeIcon} aria-hidden="true" />
        <span className={rolloverStyles.noticeTitle}>{title}</span>
      </div>
      <ul className={rolloverStyles.ruleList}>
        <li className={rolloverStyles.ruleItem}>
          <span className={rolloverStyles.ruleDot} aria-hidden="true" />
          <span>
            {t(
              'official_cloud.plan_rollover_renew_rule',
              '同档续费（含切换月/季/年周期）：新购时长在原到期时间基础上直接往后顺延；'
            )}
          </span>
        </li>
        <li className={rolloverStyles.ruleItem}>
          <span className={rolloverStyles.ruleDot} aria-hidden="true" />
          <span>
            {t(
              'official_cloud.plan_rollover_upgrade_rule',
              '升级更高方案：之前已充值、尚未用完的剩余会员额度/时长不会作废，系统会自动按档位价格比例将其等值折算为新方案的有效时长并往后延续累加，新空间与设备配额立即生效。'
            )}
          </span>
        </li>
      </ul>
    </div>
  )
}

export interface OfficialCloudCheckoutRolloverNoteProps {
  plan: BaiShouCloudPlanSpecDto | null
  actionKind?: PlanCardActionKind
}

export const OfficialCloudCheckoutRolloverNote: React.FC<
  OfficialCloudCheckoutRolloverNoteProps
> = ({ plan, actionKind }) => {
  const { t } = useTranslation()

  if (!plan || plan.tier === 'addon' || isBaiShouCloudAddonPlanId(plan.planId)) {
    return null
  }
  if (actionKind !== 'upgrade' && actionKind !== 'renew') {
    return null
  }

  const message =
    actionKind === 'upgrade'
      ? t(
          'official_cloud.checkout_upgrade_rollover_notice',
          '升级无损折算：当前尚未用完的剩余会员额度/时长不会作废，支付后将自动按比例等值折算为新方案时长并往后延续累加，新空间与设备配额立即生效。'
        )
      : t(
          'official_cloud.checkout_renew_rollover_notice',
          '同档续费顺延：支付后新购时长将在当前到期时间基础上直接往后顺延累加。'
        )

  return (
    <div
      data-testid="official-cloud-checkout-rollover-notice"
      data-rollover-kind={actionKind}
      className={rolloverStyles.checkoutNote}
    >
      <CalendarClock size={15} className={rolloverStyles.checkoutNoteIcon} aria-hidden="true" />
      <p className={rolloverStyles.checkoutNoteText}>{message}</p>
    </div>
  )
}
