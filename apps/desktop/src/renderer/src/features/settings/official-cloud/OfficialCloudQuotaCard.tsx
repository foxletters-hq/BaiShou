import React from 'react'
import { useTranslation } from 'react-i18next'
import {
  resolveBaiShouCloudDownloadQuotaState,
  resolveIndependentAddonLifecycleKind,
  type BaiShouCloudAccountOverviewDto,
  type BaiShouCloudPlanSpecDto
} from '@baishou/shared'
import { HelpTooltip } from '@baishou/ui'
import { calcUsagePercent, formatCloudBytes, formatCloudDate } from './official-cloud-format.util'
import pane from '../components/GeneralSettingsPane.module.css'
import graceStyles from './OfficialCloudAddonGrace.module.css'
import layerStyles from './OfficialCloudLayers.module.css'
import styles from './OfficialCloudSync.module.css'

export interface OfficialCloudQuotaCardProps {
  overview: BaiShouCloudAccountOverviewDto | null
  plans: BaiShouCloudPlanSpecDto[]
  embedded?: boolean
  nowMs?: number
}

function getProgressToneClass(pct: number): string {
  if (pct >= 90) return ` ${styles.progressFillDanger}`
  if (pct >= 75) return ` ${styles.progressFillWarn}`
  return ''
}

export const OfficialCloudQuotaCard: React.FC<OfficialCloudQuotaCardProps> = ({
  overview,
  plans,
  embedded = false,
  nowMs
}) => {
  const { t } = useTranslation()
  const sub = overview?.subscription ?? null
  if (!sub || sub.status === 'inactive' || sub.status === 'expired_purged') {
    return null
  }

  const primaryPct = calcUsagePercent(sub.storageUsedBytes ?? 0, sub.storageQuotaBytes ?? 0)
  const historyPct = calcUsagePercent(sub.historyUsedBytes ?? 0, sub.historyQuotaBytes ?? 0)
  const downloadPct = calcUsagePercent(
    sub.monthlyDownloadUsedBytes ?? 0,
    sub.monthlyDownloadQuotaBytes ?? 0
  )

  const {
    hasIndependentAddon,
    addonQuotaBytes,
    addonUsedBytes,
    addonRemainingBytes,
    addonExpiresAt,
    legacyExtraAddonBytes
  } = resolveBaiShouCloudDownloadQuotaState(sub, plans)

  const rawMonthlyTotal = sub.monthlyDownloadQuotaBytes ?? 0
  const rawMonthlyUsed = sub.monthlyDownloadUsedBytes ?? 0
  const baseTotalBytes = Math.max(0, rawMonthlyTotal - legacyExtraAddonBytes)
  const baseUsedBytes =
    legacyExtraAddonBytes > 0 ? Math.min(rawMonthlyUsed, baseTotalBytes) : rawMonthlyUsed

  const addonLifecycle = resolveIndependentAddonLifecycleKind({
    sub,
    quotaState: { hasIndependentAddon, addonExpiresAt },
    ...(nowMs !== undefined ? { nowMs } : {})
  })
  const formattedAddonExpiresAt = formatCloudDate(addonExpiresAt, t)
  const formattedReadonlyDeadline = formatCloudDate(sub.readonlyPeriodEnd, t)

  const addonDetailLine = hasIndependentAddon
    ? addonLifecycle === 'frozen_paused'
      ? t(
          'official_cloud.quota_download_addon_frozen_paused',
          '独立流量加油包：已随只读宽限期结束暂停使用（{{addonExpiresAt}} 前续费会员可恢复剩余 {{remaining}}）',
          {
            addonExpiresAt: formattedAddonExpiresAt,
            remaining: formatCloudBytes(addonRemainingBytes)
          }
        )
      : addonLifecycle === 'readonly_capped'
        ? t(
            'official_cloud.quota_download_addon_readonly_detail',
            '独立流量加油包：已用 {{used}} / {{total}}（剩余 {{remaining}}；当前可下载至 {{readonlyDeadline}}，加油包账面有效期至 {{addonExpiresAt}}，续费会员可继续使用）',
            {
              used: formatCloudBytes(addonUsedBytes),
              total: formatCloudBytes(addonQuotaBytes),
              remaining: formatCloudBytes(addonRemainingBytes),
              readonlyDeadline: formattedReadonlyDeadline,
              addonExpiresAt: formattedAddonExpiresAt
            }
          )
        : t(
            'official_cloud.quota_download_addon_independent_detail',
            '独立流量加油包：已用 {{used}} / {{total}}（剩余 {{remaining}}，有效期至 {{date}}）',
            {
              used: formatCloudBytes(addonUsedBytes),
              total: formatCloudBytes(addonQuotaBytes),
              remaining: formatCloudBytes(addonRemainingBytes),
              date: formattedAddonExpiresAt
            }
          )
    : legacyExtraAddonBytes > 0
      ? t(
          'official_cloud.quota_download_addon_legacy_detail',
          '叠加流量加油包：含额外 {{size}} 加油包额度',
          { size: formatCloudBytes(legacyExtraAddonBytes) }
        )
      : t(
          'official_cloud.quota_download_addon_none',
          '流量加油包：当前未叠加加油包（可在订阅方案页按需加购）'
        )

  const inlineAddonRiskNotice =
    addonLifecycle === 'frozen_paused'
      ? {
          tone: 'frozen' as const,
          text: t(
            'official_cloud.quota_download_addon_frozen_paused',
            '独立流量加油包：已随只读宽限期结束暂停使用（{{addonExpiresAt}} 前续费会员可恢复剩余 {{remaining}}）',
            {
              addonExpiresAt: formattedAddonExpiresAt,
              remaining: formatCloudBytes(addonRemainingBytes)
            }
          )
        }
      : addonLifecycle === 'readonly_capped'
        ? {
            tone: 'readonly' as const,
            text: t(
              'official_cloud.quota_download_addon_readonly_inline',
              '加油包当前可下载至 {{readonlyDeadline}}（账面有效期至 {{addonExpiresAt}}，续费会员可继续使用）',
              {
                readonlyDeadline: formattedReadonlyDeadline,
                addonExpiresAt: formattedAddonExpiresAt
              }
            )
          }
        : null

  const downloadHelpContent = (
    <div className={layerStyles.quotaHelpBody}>
      <div className={layerStyles.quotaHelpTitle}>
        {t('official_cloud.quota_download_help_title', '下载流量构成说明')}
      </div>
      <div className={layerStyles.quotaHelpLine}>
        {t('official_cloud.quota_download_base_line', '当月套餐流量：已用 {{used}} / {{total}}', {
          used: formatCloudBytes(baseUsedBytes),
          total: formatCloudBytes(baseTotalBytes)
        })}
      </div>
      {sub.downloadQuotaResetAt ? (
        <div className={layerStyles.quotaHelpLine}>
          {t('official_cloud.quota_download_reset_line', '月度重置时间：{{date}}', {
            date: formatCloudDate(sub.downloadQuotaResetAt, t)
          })}
        </div>
      ) : null}
      <div className={layerStyles.quotaHelpLine}>{addonDetailLine}</div>
      <div className={layerStyles.quotaHelpRule}>
        {t(
          'official_cloud.quota_download_rule_hint',
          '扣减规则：下载文件与解密恢复历史快照时优先扣减当月套餐流量；套餐流量用尽后自动扣减有效期内的加油包额度。'
        )}
      </div>
    </div>
  )

  const content = (
    <div className={embedded ? layerStyles.sectionDivider : undefined}>
      <div className={layerStyles.quotaCardsGrid}>
        <div className={layerStyles.quotaMiniCard}>
          <div className={layerStyles.quotaMiniTop}>
            <span className={layerStyles.quotaMiniTitle}>
              {t('official_cloud.quota_primary_label', '云端加密存储空间')}
            </span>
          </div>
          <div className={styles.progressTrack}>
            <div
              className={`${styles.progressFill}${getProgressToneClass(primaryPct)}`}
              style={{ width: `${primaryPct}%` }}
            />
          </div>
          <div className={layerStyles.quotaMiniStats}>
            <span>
              {formatCloudBytes(sub.storageUsedBytes ?? 0)} /{' '}
              {formatCloudBytes(sub.storageQuotaBytes ?? 0)}
            </span>
            <span>{primaryPct}%</span>
          </div>
        </div>

        <div className={layerStyles.quotaMiniCard}>
          <div className={layerStyles.quotaMiniTop}>
            <span className={layerStyles.quotaMiniTitle}>
              {t('official_cloud.quota_history_plain_label', '历史版本空间')}
            </span>
          </div>
          <div className={styles.progressTrack}>
            <div
              className={`${styles.progressFill}${getProgressToneClass(historyPct)}`}
              style={{ width: `${historyPct}%` }}
            />
          </div>
          <div className={layerStyles.quotaMiniStats}>
            <span>
              {formatCloudBytes(sub.historyUsedBytes ?? 0)} /{' '}
              {formatCloudBytes(sub.historyQuotaBytes ?? 0)}
            </span>
            <span>{historyPct}%</span>
          </div>
        </div>

        <div className={layerStyles.quotaMiniCard}>
          <div className={layerStyles.quotaMiniTop}>
            <span className={layerStyles.quotaTitleWithHelp}>
              <span className={layerStyles.quotaMiniTitle}>
                {t('official_cloud.quota_download_label', '当月下载流量')}
              </span>
              <HelpTooltip
                aria-label={t('official_cloud.quota_download_help_title', '下载流量构成说明')}
                tooltipClassName={layerStyles.quotaHelpPopup}
                content={downloadHelpContent}
              />
            </span>
          </div>
          <div className={styles.progressTrack}>
            <div
              className={`${styles.progressFill}${getProgressToneClass(downloadPct)}`}
              style={{ width: `${downloadPct}%` }}
            />
          </div>
          <div className={layerStyles.quotaMiniStats}>
            <span>
              {formatCloudBytes(sub.monthlyDownloadUsedBytes ?? 0)} /{' '}
              {formatCloudBytes(sub.monthlyDownloadQuotaBytes ?? 0)}
            </span>
            <span>{downloadPct}%</span>
          </div>
          {inlineAddonRiskNotice ? (
            <div
              data-testid={
                inlineAddonRiskNotice.tone === 'frozen'
                  ? 'quota-addon-frozen-paused-note'
                  : 'quota-addon-readonly-capped-note'
              }
              className={`${graceStyles.quotaAddonInlineNote} ${
                inlineAddonRiskNotice.tone === 'frozen'
                  ? graceStyles.quotaAddonInlineFrozen
                  : graceStyles.quotaAddonInlineReadonly
              }`}
            >
              {inlineAddonRiskNotice.text}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )

  if (embedded) {
    return content
  }

  return (
    <div className={pane.stackGroup}>
      <div className={pane.sectionLabelRow}>
        <h3 className={pane.sectionLabel}>
          {t('official_cloud.quota_section_title', '云端存储与流量额度')}
        </h3>
      </div>

      <section className={pane.cardSection}>
        <div className={styles.sectionBody}>{content}</div>
      </section>
    </div>
  )
}
