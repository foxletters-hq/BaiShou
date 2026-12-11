import React from 'react'
import { useTranslation } from 'react-i18next'
import {
  resolveCloudUserTitleDescription,
  resolveCloudUserTitlePreset,
  resolveKeepsakeSeasonName,
  resolveUserTitleVisualConfig,
  type BaiShouCloudTitleStylePreset,
  type BaiShouCloudUserTitleDto
} from '@baishou/shared'
import { Button } from '@baishou/ui'
import { CloudUserTitleBadge } from '@baishou/ui/desktop/CloudUserTitleBadge'
import { CrystalGlobeKeepsake } from '@baishou/ui/desktop/CrystalGlobeKeepsake'
import { formatCloudDate } from './official-cloud-format.util'
import styles from './OfficialCloudSync.module.css'
import cardStyles from './KeepsakeTitleShowcaseCard.module.css'

function resolveTitleShowcasePresetClass(preset: BaiShouCloudTitleStylePreset): string {
  switch (preset) {
    case 'pure':
      return cardStyles.titlePure
    case 'sakura':
      return cardStyles.titleSakura
    case 'breeze':
      return cardStyles.titleBreeze
    case 'serene':
      return cardStyles.titleSerene
    case 'amber':
    default:
      return cardStyles.titleAmber
  }
}

export interface KeepsakeTitleShowcaseCardProps {
  item: BaiShouCloudUserTitleDto
  isEquipped: boolean
  isBusy: boolean
  onToggleEquip: (item: BaiShouCloudUserTitleDto) => void
}

export const KeepsakeTitleShowcaseCard: React.FC<KeepsakeTitleShowcaseCardProps> = ({
  item,
  isEquipped,
  isBusy,
  onToggleEquip
}) => {
  const { t } = useTranslation()
  const preset = resolveCloudUserTitlePreset(item)
  const resolvedDesc = resolveCloudUserTitleDescription(item, t)
  const globeConfig = resolveUserTitleVisualConfig(item)
  const seriesLabel = globeConfig
    ? t('official_cloud.keepsake_crystal_globe_tag', '水晶球信物')
    : resolveKeepsakeSeasonName(preset, t)

  const globeThemeStyle = globeConfig
    ? ({
        '--globe-fg': globeConfig.foregroundColor,
        '--globe-bg': globeConfig.backgroundColor
      } as React.CSSProperties)
    : undefined

  return (
    <article
      className={`${cardStyles.titleShowcaseCard} ${resolveTitleShowcasePresetClass(preset)}${
        globeConfig ? ` ${cardStyles.titleCrystalGlobe}` : ''
      }${isEquipped ? ` ${cardStyles.titleShowcaseEquipped}` : ''}`}
      style={globeThemeStyle}
      data-testid={`keepsake-title-card-${item.id}`}
      data-style-preset={preset}
      data-template-type={globeConfig ? 'crystal_globe' : 'classic'}
    >
      <div className={cardStyles.titleCardTopRow}>
        <div className={cardStyles.titleSeriesGroup}>
          <span className={cardStyles.titleSeriesLabel}>{seriesLabel}</span>
          {isEquipped ? (
            <span className={cardStyles.equippedStatusPill}>
              <span className={cardStyles.equippedStatusDot} aria-hidden />
              {t('official_cloud.keepsake_title_equipped_status', '当前佩戴中')}
            </span>
          ) : null}
        </div>
        <span className={cardStyles.permanentTag}>
          {t('official_cloud.keepsake_title_permanent_tag', '永久珍藏')}
        </span>
      </div>

      {globeConfig ? (
        <div
          className={cardStyles.globeShowcaseStage}
          data-testid={`keepsake-title-globe-stage-${item.id}`}
        >
          <CrystalGlobeKeepsake
            config={globeConfig}
            size={164}
            showShakeHint
            data-testid={`keepsake-title-globe-${item.id}`}
          />
          <div className={cardStyles.globeCaptionRow}>
            <CloudUserTitleBadge title={item} size="md" />
            {globeConfig.innerContent.plaqueText ? (
              <span
                className={cardStyles.globePlaqueChip}
                data-testid={`keepsake-title-plaque-${item.id}`}
              >
                <span className={cardStyles.globePlaqueLabel}>
                  {t('official_cloud.keepsake_crystal_globe_plaque_label', '铭牌镌刻')}
                </span>
                <span className={cardStyles.globePlaqueValue}>
                  {globeConfig.innerContent.plaqueText}
                </span>
              </span>
            ) : null}
          </div>
        </div>
      ) : (
        <div
          className={cardStyles.titlePedestal}
          data-testid={`keepsake-title-pedestal-${item.id}`}
        >
          <CloudUserTitleBadge title={item} size="md" />
        </div>
      )}

      {resolvedDesc ? <p className={cardStyles.titleDesc}>{resolvedDesc}</p> : null}

      <div className={cardStyles.titleCardFooterRow}>
        <span className={cardStyles.titleMeta}>
          {t('official_cloud.keepsake_title_granted_at', '获得于 {{date}}', {
            date: formatCloudDate(item.grantedAt, t)
          })}
        </span>

        <Button
          type="button"
          variant={isEquipped ? 'outlined' : 'elevated'}
          size="small"
          className={isEquipped ? undefined : styles.primaryBtn}
          isLoading={isBusy}
          onClick={() => onToggleEquip(item)}
          data-testid={`keepsake-title-equip-${item.id}`}
        >
          {isEquipped
            ? t('official_cloud.keepsake_title_equipped_unequip_btn', '已佩戴（点击卸下）')
            : t('official_cloud.keepsake_title_equip_btn', '佩戴')}
        </Button>
      </div>
    </article>
  )
}
