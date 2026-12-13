import React from 'react'
import { useTranslation } from 'react-i18next'
import { type BaiShouCloudTitleStylePreset, type BaiShouCloudUserTitleDto } from '@baishou/shared'
import {
  resolveCloudUserTitleDescription,
  resolveCloudUserTitleLabel,
  resolveCloudUserTitlePreset
} from '../../shared/keepsake-season-palette'
import styles from './CloudUserTitleBadge.module.css'

export interface CloudUserTitleBadgeProps {
  title?:
    | (Pick<BaiShouCloudUserTitleDto, 'label' | 'stylePreset' | 'i18nKey'> & {
        description?: string | null
      })
    | null
  label?: string | null
  description?: string | null
  i18nKey?: string | null
  stylePreset?: BaiShouCloudTitleStylePreset | string | null
  size?: 'sm' | 'md'
  className?: string
  'data-testid'?: string
}

export const CloudUserTitleBadge: React.FC<CloudUserTitleBadgeProps> = ({
  title,
  label,
  description,
  i18nKey,
  stylePreset,
  size = 'sm',
  className,
  'data-testid': testId = 'cloud-user-title-badge'
}) => {
  const { t } = useTranslation()
  const effectiveI18nKey = title?.i18nKey ?? i18nKey
  const resolvedLabel = resolveCloudUserTitleLabel(
    {
      label: title?.label ?? label,
      i18nKey: effectiveI18nKey
    },
    t
  )
  if (!resolvedLabel) return null

  const resolvedDesc = resolveCloudUserTitleDescription(
    {
      description: title?.description ?? description,
      i18nKey: effectiveI18nKey
    },
    t
  )
  const hoverTooltip = resolvedDesc ? `${resolvedLabel} — ${resolvedDesc}` : resolvedLabel

  const preset = resolveCloudUserTitlePreset({
    stylePreset: title?.stylePreset ?? stylePreset,
    i18nKey: effectiveI18nKey
  })

  const classes = [
    styles.badge,
    styles[preset],
    size === 'md' ? styles.badgeMd : '',
    className ?? ''
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <span className={classes} title={hoverTooltip} data-testid={testId} data-style-preset={preset}>
      <span className={styles.gem} aria-hidden />
      <span className={styles.label}>{resolvedLabel}</span>
    </span>
  )
}
