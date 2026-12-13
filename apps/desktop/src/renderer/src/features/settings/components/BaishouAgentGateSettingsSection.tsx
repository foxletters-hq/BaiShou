import React from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentGateConfigScope, AgentToolScene } from '@baishou/shared'
import { AgentGateCompanionForm } from './AgentGateCompanionForm'
import { useBaishouAgentGateSettings } from './useBaishouAgentGateSettings'
import pane from './GeneralSettingsPane.module.css'
import styles from './AgentGateSettings.module.css'

export interface BaishouAgentGateSettingsSectionProps {
  scene?: AgentToolScene
  scope?: AgentGateConfigScope
  onSubpageActiveChange?: (active: boolean) => void
}

export const BaishouAgentGateSettingsSection: React.FC<BaishouAgentGateSettingsSectionProps> = ({
  scene = 'companion',
  scope = { kind: 'companion' }
}) => {
  const { t } = useTranslation()
  const {
    config,
    loading,
    saving,
    notificationPrefs,
    patchConfig,
    saveCapabilityState,
    updateNotificationPrefs
  } = useBaishouAgentGateSettings(scope, scene)

  if (loading && !config) {
    return (
      <div className={pane.stack}>
        <div className={pane.stackGroup}>
          <div className={pane.sectionLabelRow}>
            <h3 className={pane.sectionLabel}>
              {t('settings.agent_gate_title', 'Companion Gate')}
            </h3>
          </div>
          <section className={pane.cardSection}>
            <div className={`${pane.cardBody} ${styles.paddedBody}`}>
              <p className={styles.emptyHint}>{t('common.loading', 'Loading...')}</p>
            </div>
          </section>
        </div>
      </div>
    )
  }

  if (!config) return null

  return (
    <AgentGateCompanionForm
      scene={scene}
      config={config}
      saving={saving}
      notificationPrefs={notificationPrefs}
      onSaveCapability={saveCapabilityState}
      onPatchConfig={patchConfig}
      onUpdateNotificationPrefs={updateNotificationPrefs}
    />
  )
}
