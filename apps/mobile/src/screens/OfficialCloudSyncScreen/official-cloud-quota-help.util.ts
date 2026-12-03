import type { TFunction } from 'i18next'
import {
  resolveBaiShouCloudDownloadQuotaState,
  resolveIndependentAddonLifecycleKind,
  type BaiShouCloudPlanSpecDto,
  type BaiShouCloudPlanTier,
  type BaiShouCloudSubscriptionDto
} from '@baishou/shared'
import {
  formatOfficialCloudBytes,
  formatOfficialCloudLocalDate
} from './official-cloud-mobile.utils'

export type BillingCycleTab = 'monthly' | 'quarterly' | 'yearly'

export type DownloadQuotaAddonTone = 'active' | 'warning' | 'paused' | 'none'

export interface DownloadQuotaHelpBreakdown {
  title: string
  baseLine: string
  resetLine: string | null
  addonLine: string
  hasActiveAddon: boolean
  addonTone: DownloadQuotaAddonTone
  inlineAddonRiskNote: string | null
  ruleHint: string
}

export function buildDownloadQuotaHelpBreakdown(params: {
  sub: BaiShouCloudSubscriptionDto | null | undefined
  plans: readonly BaiShouCloudPlanSpecDto[]
  activeTier: BaiShouCloudPlanTier | null
  t: TFunction
  nowMs?: number
}): DownloadQuotaHelpBreakdown {
  const { sub, plans, activeTier, t, nowMs } = params
  const quotaState = resolveBaiShouCloudDownloadQuotaState(sub, plans, activeTier)
  const addonLifecycle = resolveIndependentAddonLifecycleKind({
    sub,
    quotaState,
    ...(nowMs !== undefined ? { nowMs } : {})
  })
  const formatShortDate = (iso?: string | null) =>
    formatOfficialCloudLocalDate(iso, t('official_cloud.date_unset', '未设置'))

  const rawMonthlyTotal = sub?.monthlyDownloadQuotaBytes ?? 0
  const rawMonthlyUsed = sub?.monthlyDownloadUsedBytes ?? 0
  const baseTotalBytes = Math.max(0, rawMonthlyTotal - quotaState.legacyExtraAddonBytes)
  const baseUsedBytes =
    quotaState.legacyExtraAddonBytes > 0 ? Math.min(rawMonthlyUsed, baseTotalBytes) : rawMonthlyUsed

  const title = t('official_cloud.quota_download_help_title', '下载流量构成说明')
  const baseLine = t(
    'official_cloud.quota_download_base_line',
    '当月套餐流量：已用 {{used}} / {{total}}',
    {
      used: formatOfficialCloudBytes(baseUsedBytes),
      total: formatOfficialCloudBytes(baseTotalBytes)
    }
  )
  const resetLine = sub?.downloadQuotaResetAt
    ? t('official_cloud.quota_download_reset_line', '月度重置时间：{{date}}', {
        date: formatShortDate(sub.downloadQuotaResetAt)
      })
    : null

  let addonLine: string
  let hasActiveAddon = false
  let addonTone: DownloadQuotaAddonTone = 'none'
  let inlineAddonRiskNote: string | null = null
  const formattedAddonExpiresAt = formatShortDate(quotaState.addonExpiresAt)
  const formattedReadonlyDeadline = formatShortDate(sub?.readonlyPeriodEnd)

  if (quotaState.hasIndependentAddon) {
    if (addonLifecycle === 'frozen_paused') {
      hasActiveAddon = false
      addonTone = 'paused'
      addonLine = t(
        'official_cloud.quota_download_addon_frozen_paused',
        '独立流量加油包：已随只读宽限期结束暂停使用（{{addonExpiresAt}} 前续费会员可恢复剩余 {{remaining}}）',
        {
          addonExpiresAt: formattedAddonExpiresAt,
          remaining: formatOfficialCloudBytes(quotaState.addonRemainingBytes)
        }
      )
      inlineAddonRiskNote = addonLine
    } else if (addonLifecycle === 'readonly_capped') {
      hasActiveAddon = true
      addonTone = 'warning'
      addonLine = t(
        'official_cloud.quota_download_addon_readonly_detail',
        '独立流量加油包：已用 {{used}} / {{total}}（剩余 {{remaining}}；当前可下载至 {{readonlyDeadline}}，加油包账面有效期至 {{addonExpiresAt}}，续费会员可继续使用）',
        {
          used: formatOfficialCloudBytes(quotaState.addonUsedBytes),
          total: formatOfficialCloudBytes(quotaState.addonQuotaBytes),
          remaining: formatOfficialCloudBytes(quotaState.addonRemainingBytes),
          readonlyDeadline: formattedReadonlyDeadline,
          addonExpiresAt: formattedAddonExpiresAt
        }
      )
      inlineAddonRiskNote = t(
        'official_cloud.quota_download_addon_readonly_inline',
        '加油包当前可下载至 {{readonlyDeadline}}（账面有效期至 {{addonExpiresAt}}，续费会员可继续使用）',
        {
          readonlyDeadline: formattedReadonlyDeadline,
          addonExpiresAt: formattedAddonExpiresAt
        }
      )
    } else {
      hasActiveAddon = true
      addonTone = 'active'
      addonLine = t(
        'official_cloud.quota_download_addon_independent_detail',
        '独立流量加油包：已用 {{used}} / {{total}}（剩余 {{remaining}}，有效期至 {{date}}）',
        {
          used: formatOfficialCloudBytes(quotaState.addonUsedBytes),
          total: formatOfficialCloudBytes(quotaState.addonQuotaBytes),
          remaining: formatOfficialCloudBytes(quotaState.addonRemainingBytes),
          date: formattedAddonExpiresAt
        }
      )
    }
  } else if (quotaState.legacyExtraAddonBytes > 0) {
    hasActiveAddon = true
    addonTone = 'active'
    addonLine = t(
      'official_cloud.quota_download_addon_legacy_detail',
      '叠加流量加油包：含额外 {{size}} 加油包额度',
      {
        size: formatOfficialCloudBytes(quotaState.legacyExtraAddonBytes)
      }
    )
  } else {
    addonLine = t(
      'official_cloud.quota_download_addon_none',
      '流量加油包：当前未叠加加油包（可在订阅方案页按需加购）'
    )
  }

  const ruleHint = t(
    'official_cloud.quota_download_rule_hint',
    '扣减规则：下载文件与解密恢复历史快照时优先扣减当月套餐流量；套餐流量用尽后自动扣减有效期内的加油包额度。'
  )

  return {
    title,
    baseLine,
    resetLine,
    addonLine,
    hasActiveAddon,
    addonTone,
    inlineAddonRiskNote,
    ruleHint
  }
}

export function resolveCyclePriceUnitLabel(cycle: BillingCycleTab, t: TFunction): string {
  if (cycle === 'quarterly') {
    return t('official_cloud.plan_price_unit_quarterly', '/季')
  }
  if (cycle === 'yearly') {
    return t('official_cloud.plan_price_unit_yearly', '/年')
  }
  return t('official_cloud.plan_price_unit_monthly', '/月')
}
