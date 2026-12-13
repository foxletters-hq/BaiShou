import React from 'react'
import { CheckCircle2, PackagePlus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { BaiShouCloudPlanTier } from '@baishou/shared'
import { Button, Modal } from '@baishou/ui'
import { formatCloudDate, resolveTierHeroDisplay } from './official-cloud-format.util'
import celebrateStyles from './OfficialCloudCelebrationModal.module.css'
import modalStyles from './OfficialCloudModals.module.css'
import styles from './OfficialCloudSync.module.css'

export interface CelebrationPayload {
  kind: 'activated' | 'renewed' | 'addon'
  tier?: BaiShouCloudPlanTier | null
  expiresAt?: string | null
  readonlyDeadline?: string | null
}

export interface OfficialCloudCelebrationModalProps {
  celebration: CelebrationPayload | null
  isKeyUnlocked: boolean
  onClose: () => void
}

const CONFETTI_SEEDS = [
  { left: '6%', delay: '0s', variant: 'primary' },
  { left: '14%', delay: '0.18s', variant: 'gold' },
  { left: '22%', delay: '0.08s', variant: 'alt' },
  { left: '31%', delay: '0.28s', variant: 'primary' },
  { left: '39%', delay: '0.14s', variant: 'gold' },
  { left: '48%', delay: '0.36s', variant: 'alt' },
  { left: '56%', delay: '0.06s', variant: 'primary' },
  { left: '65%', delay: '0.24s', variant: 'gold' },
  { left: '74%', delay: '0.12s', variant: 'alt' },
  { left: '82%', delay: '0.32s', variant: 'primary' },
  { left: '89%', delay: '0.2s', variant: 'gold' },
  { left: '94%', delay: '0.09s', variant: 'alt' }
] as const

export const OfficialCloudCelebrationModal: React.FC<OfficialCloudCelebrationModalProps> = ({
  celebration,
  isKeyUnlocked,
  onClose
}) => {
  const { t } = useTranslation()

  const effectiveTier: BaiShouCloudPlanTier =
    celebration?.kind === 'addon' ? 'addon' : (celebration?.tier ?? 'sakura')
  const heroMeta = resolveTierHeroDisplay(effectiveTier, t)
  const dateLabel = formatCloudDate(celebration?.expiresAt, t)
  const hasExpiry = Boolean(celebration?.expiresAt)
  const isReadonlyAddon =
    celebration?.kind === 'addon' && Boolean(celebration.readonlyDeadline?.trim())
  const readonlyDeadlineLabel = isReadonlyAddon
    ? formatCloudDate(celebration?.readonlyDeadline, t)
    : ''

  const statusLine =
    celebration?.kind === 'addon'
      ? isReadonlyAddon
        ? t(
            'official_cloud.celebrate_addon_readonly_desc',
            '已为你开通 10GB 独立高速下载流量加油包，额度已实时生效。当前处于只读宽限期（截止至 {{deadline}}，不延长宽限期，请及时下载备份；30 天内续费会员可继续使用剩余额度）。',
            { deadline: readonlyDeadlineLabel }
          )
        : t(
            'official_cloud.celebrate_addon_desc',
            '已为你开通 10GB 独立高速下载流量加油包（购买日起 30 天有效），额度已实时生效。'
          )
      : celebration?.kind === 'renewed'
        ? t('official_cloud.celebrate_renewed_line', '感谢你的支持，云端加密守护已成功续期')
        : t('official_cloud.celebrate_activated_line', '感谢你的支持，云端加密守护已正式开启')

  return (
    <Modal
      isOpen={celebration !== null}
      onClose={onClose}
      className={modalStyles.modalShell}
      title={t('official_cloud.celebrate_badge', '云端守护已就绪')}
      animation="fade"
    >
      <div className={celebrateStyles.celebrateBody}>
        <div className={celebrateStyles.celebrateConfettiLayer} aria-hidden="true">
          {CONFETTI_SEEDS.map((seed) => (
            <span
              key={seed.left}
              className={`${celebrateStyles.celebratePetal}${
                seed.variant === 'alt'
                  ? ` ${celebrateStyles.celebratePetalAlt}`
                  : seed.variant === 'gold'
                    ? ` ${celebrateStyles.celebratePetalGold}`
                    : ''
              }`}
              style={{ left: seed.left, animationDelay: seed.delay }}
            />
          ))}
        </div>

        <div className={celebrateStyles.celebrateHeroStage}>
          <div className={celebrateStyles.celebrateIconWrap}>
            <span className={celebrateStyles.celebrateGlowPulse} aria-hidden="true" />
            <span className={celebrateStyles.celebrateIconRing}>
              {heroMeta.emblem ? (
                <span className={celebrateStyles.celebrateEmblemEmoji}>{heroMeta.emblem}</span>
              ) : (
                <PackagePlus size={32} />
              )}
            </span>
          </div>

          <h3 className={celebrateStyles.celebratePlanHeroTitle}>{heroMeta.name}</h3>
        </div>

        <div className={celebrateStyles.celebrateDescGroup}>
          <p className={celebrateStyles.celebrateDesc}>{statusLine}</p>
          {(isReadonlyAddon || hasExpiry) && (
            <span className={celebrateStyles.celebrateExpiryPill}>
              <CheckCircle2 size={13} />
              {isReadonlyAddon
                ? t(
                    'official_cloud.celebrate_addon_readonly_pill',
                    '当前可下载至 {{deadline}}（不延长宽限期）',
                    { deadline: readonlyDeadlineLabel }
                  )
                : t('official_cloud.sub_expires_at', '有效期至 {{date}}', { date: dateLabel })}
            </span>
          )}
        </div>

        <div className={celebrateStyles.celebrateHintCard}>
          {isReadonlyAddon
            ? t(
                'official_cloud.celebrate_addon_readonly_hint',
                '当前支持拉取云端更新与下载历史备份，请在只读宽限期截止前完成本地导出；续费任意四季会员方案即可恢复双向自动云同步。'
              )
            : isKeyUnlocked
              ? t(
                  'official_cloud.celebrate_auto_sync_ready',
                  '后台无感自动云同步已就绪，你的每一篇日记与珍贵记忆都将在端到端加密下安心留存。'
                )
              : t(
                  'official_cloud.celebrate_need_key_hint',
                  '完成最后一步：设置「云同步加密密码」，即可自动开启后台无感云同步。'
                )}
        </div>

        <div className={`${modalStyles.modalFooter} ${celebrateStyles.celebrateFooter}`}>
          <Button
            type="button"
            variant="elevated"
            size="small"
            className={styles.primaryBtn}
            onClick={onClose}
          >
            {t('official_cloud.celebrate_done_btn', '开始安心记录')}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
