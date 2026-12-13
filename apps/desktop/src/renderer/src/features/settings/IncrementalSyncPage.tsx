import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckCircle2 } from 'lucide-react'
import { isIncrementalSyncReady, type S3SyncConfig } from '@baishou/shared'
import {
  Button,
  HelpTooltip,
  formatSyncProgressStatus,
  SettingsPageChrome,
  SyncModeComparisonHelp
} from '@baishou/ui'
import { SyncConfigForm } from './components/sync/SyncConfigForm'
import { OfficialCloudScopePanel } from './official-cloud/OfficialCloudScopePanel'
import { useOrchestratedSync } from '../../hooks/useOrchestratedSync'
import { INCREMENTAL_SYNC_CONFIG_CHANGED_EVENT } from '../../lib/incremental-sync-config-events'
import styles from './IncrementalSyncPage.module.css'
import pane from './components/GeneralSettingsPane.module.css'

export const IncrementalSyncPage: React.FC = () => {
  const { t } = useTranslation()
  const { isSyncing, isPlanning, syncResult, progress, progressPercent, startSync } =
    useOrchestratedSync()
  const [syncReady, setSyncReady] = useState(false)
  const [formSyncReady, setFormSyncReady] = useState<boolean | null>(null)
  const flushBeforeSyncRef = useRef<(() => Promise<boolean>) | null>(null)

  useEffect(() => {
    let cancelled = false

    const refreshSyncReady = async () => {
      try {
        const cfg = (await window.api.incrementalSync.getConfig()) as Partial<S3SyncConfig> | null
        if (!cancelled) {
          setSyncReady(cfg?.target !== 'baishou-cloud' && isIncrementalSyncReady(cfg))
        }
      } catch {
        if (!cancelled) setSyncReady(false)
      }
    }

    void refreshSyncReady()
    window.addEventListener(INCREMENTAL_SYNC_CONFIG_CHANGED_EVENT, refreshSyncReady)
    return () => {
      cancelled = true
      window.removeEventListener(INCREMENTAL_SYNC_CONFIG_CHANGED_EVENT, refreshSyncReady)
    }
  }, [])

  const handleSelfHostedSyncBridge = useCallback(
    (bridge: { ready: boolean; flushBeforeSync: () => Promise<boolean> }) => {
      flushBeforeSyncRef.current = bridge.flushBeforeSync
      setFormSyncReady(bridge.ready)
    },
    []
  )

  const effectiveSyncReady = formSyncReady ?? syncReady

  const handleStartSync = useCallback(async () => {
    if (flushBeforeSyncRef.current) {
      const saved = await flushBeforeSyncRef.current()
      if (!saved) return
    }
    await startSync()
  }, [startSync])

  const selfHostedSyncing = effectiveSyncReady && isSyncing
  const selfHostedPlanning = effectiveSyncReady && isPlanning

  const syncButton = (
    <Button
      type="button"
      variant="outlined"
      size="small"
      onClick={() => void handleStartSync()}
      disabled={!effectiveSyncReady}
      isLoading={selfHostedSyncing || selfHostedPlanning}
      title={
        effectiveSyncReady
          ? t('data_sync.sync_now', 'Sync')
          : t('data_sync.error_sync_disabled', '请先在上方开启「文件同步」开关后再同步')
      }
    >
      {selfHostedPlanning
        ? t('data_sync.planning', 'Analyzing sync changes…')
        : t('data_sync.sync_now', 'Sync')}
    </Button>
  )

  const progressPct =
    selfHostedSyncing && typeof progressPercent === 'number' && Number.isFinite(progressPercent)
      ? Math.min(99, Math.max(1, Math.round(progressPercent)))
      : 0
  const hasActiveProgress = Boolean(selfHostedSyncing && progress && progressPct > 0)

  const syncStatusSlot = !effectiveSyncReady ? null : hasActiveProgress ? (
    <div className={styles.progressMeta}>
      {progressPct}%{progress!.total > 0 ? ` · ${progress!.current}/${progress!.total}` : ''}
      {(() => {
        const line = formatSyncProgressStatus(progress!, t)
        return line ? ` · ${line}` : ''
      })()}
    </div>
  ) : !selfHostedSyncing && syncResult ? (
    <div className={styles.syncCompletedNote}>
      <CheckCircle2 size={14} className={styles.syncCompletedIcon} />
      <span>
        {t('data_sync.sync_completed_inline', '最近一次同步已完成（耗时 {{duration}} 秒）', {
          duration: ((syncResult.duration || 0) / 1000).toFixed(1)
        })}
      </span>
    </div>
  ) : null

  const syncProgressSlot = hasActiveProgress ? (
    <div className={styles.syncStatusBlock}>
      <div className={styles.progressTrack}>
        <div className={styles.progressFill} style={{ width: `${progressPct}%` }} />
      </div>
    </div>
  ) : null

  return (
    <SettingsPageChrome
      title={t('data_sync.incremental_sync', '增量同步')}
      titleAccessory={<HelpTooltip content={t('data_sync.incremental_sync_tooltip')} size={16} />}
    >
      <div className={pane.stack}>
        <div className={pane.stackGroup}>
          <div className={pane.sectionLabelRow}>
            <h3 className={pane.sectionLabel}>{t('data_sync.sync_config_section', '同步配置')}</h3>
          </div>
          <section className={pane.cardSection}>
            <div className={styles.sectionBody}>
              <SyncConfigForm
                afterTestAction={syncButton}
                syncStatusSlot={syncStatusSlot}
                syncProgressSlot={syncProgressSlot}
                onSelfHostedSyncBridge={handleSelfHostedSyncBridge}
              />
            </div>
          </section>
        </div>

        <div className={pane.stackGroup}>
          <div className={pane.sectionLabelRow}>
            <h3 className={pane.sectionLabel}>{t('data_sync.sync_scope_section', '同步范围')}</h3>
            <SyncModeComparisonHelp context="incremental" />
          </div>
          <OfficialCloudScopePanel mode="self-hosted" />
        </div>
      </div>
    </SettingsPageChrome>
  )
}
