import React from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight, IdCard } from 'lucide-react'
import type { IdentitySettingsCardProps } from './identity-settings.types'
import { IdentityCardHelpTooltip } from './IdentityCardHelpTooltip'
import {
  isSettingsInlineHelpTarget,
  settingsInlineHelpHostProps
} from '../shared/settingsInlineHelpBlock'
import '../shared/SettingsListTile.css'
import styles from './IdentitySettingsCard.module.css'

export type { UserProfileConfig, IdentitySettingsCardProps } from './identity-settings.types'
export { IdentityCardHelpTooltip } from './IdentityCardHelpTooltip'
export type { IdentityCardHelpTooltipProps } from './IdentityCardHelpTooltip'

export const IdentitySettingsCard: React.FC<IdentitySettingsCardProps> = ({
  profile,
  embedded = false,
  onManageIdentity
}) => {
  const { t } = useTranslation()
  const activeId = profile.activePersonaId || ''
  const disabled = !onManageIdentity

  return (
    <div
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-disabled={disabled || undefined}
      className={`settings-list-tile ${embedded ? styles.embeddedNav : ''} ${disabled ? styles.tileDisabled : ''}`.trim()}
      onClick={(e) => {
        if (disabled || isSettingsInlineHelpTarget(e.target)) return
        onManageIdentity?.()
      }}
      onKeyDown={(e) => {
        if (disabled || (e.key !== 'Enter' && e.key !== ' ')) return
        if (isSettingsInlineHelpTarget(e.target)) return
        e.preventDefault()
        onManageIdentity?.()
      }}
    >
      <div className="settings-list-tile-leading">
        <IdCard size={20} />
      </div>
      <div className="settings-list-tile-content">
        <span className="settings-list-tile-title settings-list-tile-title-row">
          {t('settings.identity_card')}
          <span {...settingsInlineHelpHostProps}>
            <IdentityCardHelpTooltip />
          </span>
        </span>
        <span className="settings-list-tile-subtitle">
          {t('settings.identity_current_named', { name: activeId })}
        </span>
      </div>
      <ChevronRight size={22} className="settings-list-tile-trailing" />
    </div>
  )
}
