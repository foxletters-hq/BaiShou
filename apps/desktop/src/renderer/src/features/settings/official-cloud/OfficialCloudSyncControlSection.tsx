import React, { useCallback, useEffect, useRef, useState } from 'react'
import { History, KeyRound, Laptop, Lock, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  formatBaiShouCloudOperationError,
  isIncrementalSyncReady,
  normalizeBaiShouCloudClientErrorMessage,
  type BaiShouCloudKeyEnvelopeStatusDto,
  type BaiShouCloudSessionStateDto,
  type BaiShouCloudSubscriptionStatus,
  type IncrementalSyncResult,
  type S3SyncConfig
} from '@baishou/shared'
import {
  Button,
  formatSyncProgressStatus,
  SettingsHelpIconButton,
  Switch,
  useToast
} from '@baishou/ui'
import {
  emitDesktopCloudAutoSyncTrigger,
  useOrchestratedSync
} from '../../../hooks/useOrchestratedSync'
import {
  INCREMENTAL_SYNC_CONFIG_CHANGED_EVENT,
  notifyIncrementalSyncConfigChanged
} from '../../../lib/incremental-sync-config-events'
import { buildOfficialCloudSyncConfigPayload } from './official-cloud-format.util'
import { invokeBaiShouCloudIpc } from './official-cloud-ipc.util'
import { OfficialCloudDevicesModal } from './OfficialCloudDevicesModal'
import {
  OfficialCloudCapabilitiesHelpModal,
  OfficialCloudE2eeHelpModal
} from './OfficialCloudHelpModals'
import { OfficialCloudKeyModal, type OfficialCloudKeyModalMode } from './OfficialCloudKeyModal'
import { OfficialCloudScopePanel } from './OfficialCloudScopePanel'
import { OfficialCloudVersionsModal } from './OfficialCloudVersionsModal'
import pane from '../components/GeneralSettingsPane.module.css'
import layerStyles from './OfficialCloudLayers.module.css'
import styles from './OfficialCloudSync.module.css'

export interface OfficialCloudSyncControlSectionProps {
  session: BaiShouCloudSessionStateDto
  subscriptionStatus?: BaiShouCloudSubscriptionStatus | null
  keyStatus?: BaiShouCloudKeyEnvelopeStatusDto | null
  isKeyUnlocked: boolean
  onCurrentDeviceRevoked: () => void
  onAfterSyncCompleted: () => void
}

// Note: compressImagesOnInsert moved to standalone diary-editor settings page.
export const OfficialCloudSyncControlSection: React.FC<OfficialCloudSyncControlSectionProps> = ({
  session,
  subscriptionStatus,
  keyStatus,
  isKeyUnlocked,
  onCurrentDeviceRevoked,
  onAfterSyncCompleted
}) => {
  const { t } = useTranslation()
  const toast = useToast()
  const {
    isSyncing,
    isPlanning,
    syncResult,
    progress,
    progressPercent,
    startSync,
    runBackgroundOfficialCloudSync
  } = useOrchestratedSync()

  const [syncConfig, setSyncConfig] = useState<S3SyncConfig | null>(null)
  const [testingConn, setTestingConn] = useState(false)
  const [devicesOpen, setDevicesOpen] = useState(false)
  const [versionsOpen, setVersionsOpen] = useState(false)
  const [capabilitiesHelpOpen, setCapabilitiesHelpOpen] = useState(false)
  const [e2eeHelpOpen, setE2eeHelpOpen] = useState(false)
  const [keyModalMode, setKeyModalMode] = useState<OfficialCloudKeyModalMode | null>(null)
  const [keyModalChangeTab, setKeyModalChangeTab] = useState<'password' | 'recovery'>('password')

  const onAfterSyncCompletedRef = useRef(onAfterSyncCompleted)
  onAfterSyncCompletedRef.current = onAfterSyncCompleted
  const lastConsumedSyncResultRef = useRef<IncrementalSyncResult | null>(syncResult)

  const loadSyncConfig = useCallback(async () => {
    try {
      const cfg = (await window.api.incrementalSync.getConfig()) as S3SyncConfig | null
      setSyncConfig(cfg)
    } catch {
      setSyncConfig(null)
    }
  }, [])

  useEffect(() => {
    void loadSyncConfig()
    window.addEventListener(INCREMENTAL_SYNC_CONFIG_CHANGED_EVENT, loadSyncConfig)
    return () => {
      window.removeEventListener(INCREMENTAL_SYNC_CONFIG_CHANGED_EVENT, loadSyncConfig)
    }
  }, [loadSyncConfig])

  useEffect(() => {
    if (!syncResult) {
      lastConsumedSyncResultRef.current = null
      return
    }
    if (syncResult !== lastConsumedSyncResultRef.current) {
      lastConsumedSyncResultRef.current = syncResult
      onAfterSyncCompletedRef.current()
    }
  }, [syncResult])

  const hasRemoteEnvelope = Boolean(keyStatus?.hasRemoteEnvelope || session.user?.hasE2eeMasterKey)
  const isCloudSwitchOn = Boolean(
    syncConfig?.target === 'baishou-cloud' && syncConfig?.enabled === true
  )
  const syncReady = Boolean(isCloudSwitchOn && isKeyUnlocked && isIncrementalSyncReady(syncConfig))

  const handleToggleCloudSync = async (checked: boolean) => {
    if (checked && !isKeyUnlocked) {
      setKeyModalMode(hasRemoteEnvelope ? 'unlock' : 'setup')
      return
    }

    try {
      await invokeBaiShouCloudIpc(
        'setUserExplicitlyDisabledSync',
        'baishouCloud:setUserExplicitlyDisabledSync',
        !checked
      ).catch(() => {})
      const latestCfg = (await window.api.incrementalSync
        .getConfig()
        .catch(() => syncConfig)) as Partial<S3SyncConfig> | null
      const payload = buildOfficialCloudSyncConfigPayload(
        latestCfg,
        checked,
        session.apiBaseUrl,
        session.user?.id
      )
      await window.api.incrementalSync.updateConfig(payload)
      notifyIncrementalSyncConfigChanged()
      await loadSyncConfig()
      if (checked) {
        emitDesktopCloudAutoSyncTrigger('cloud-sync-enabled')
      }
      toast.showSuccess(
        checked
          ? t('official_cloud.toast_sync_enabled', '已开启官方无感自动云同步')
          : t('official_cloud.toast_sync_disabled', '已暂停官方自动云同步')
      )
    } catch (err: unknown) {
      const msg = normalizeBaiShouCloudClientErrorMessage(err)
      toast.showError(msg || t('data_sync.save_failed', '保存失败'))
    }
  }

  const handleTestConnection = async () => {
    setTestingConn(true)
    try {
      const payload = buildOfficialCloudSyncConfigPayload(
        syncConfig,
        true,
        session.apiBaseUrl,
        session.user?.id
      )
      await window.api.incrementalSync.testConnection(payload)
      toast.showSuccess(t('official_cloud.toast_conn_ok', '白守官方云端到端加密通道连接正常'))
    } catch (err: unknown) {
      const msg = formatBaiShouCloudOperationError(err, t, t('official_cloud.time_unknown', '未知'))
      toast.showError(
        t('official_cloud.toast_conn_fail', '连接测试失败：{{error}}', {
          error: msg
        })
      )
    } finally {
      setTestingConn(false)
    }
  }

  const effectiveSubStatus = subscriptionStatus ?? session.subscriptionStatus ?? null
  const isSubActive = effectiveSubStatus === 'active'
  const canAccessCloudVersions =
    effectiveSubStatus === 'active' || effectiveSubStatus === 'expired_readonly'
  const isSubExpired =
    effectiveSubStatus === 'expired_readonly' ||
    effectiveSubStatus === 'expired_frozen' ||
    effectiveSubStatus === 'expired_purged'

  const progressPct =
    isSyncing && typeof progressPercent === 'number' && Number.isFinite(progressPercent)
      ? Math.min(99, Math.max(1, Math.round(progressPercent)))
      : 0

  return (
    <div className={layerStyles.controlSectionStack}>
      {/* End-to-End Encryption Protection Card */}
      <div className={layerStyles.layerBlock}>
        <div className={pane.sectionLabelRow}>
          <h3 className={pane.sectionLabel}>
            {t('official_cloud.e2ee_section_title', '端到端加密保护')}
          </h3>
          <SettingsHelpIconButton
            aria-label={t('official_cloud.e2ee_help_aria', '查看端到端加密保护说明')}
            onActivate={() => setE2eeHelpOpen(true)}
          />
        </div>

        <section className={pane.cardSection}>
          <div className={styles.sectionBody}>
            {!isKeyUnlocked ? (
              <div className={styles.alertBox}>
                <div className={styles.alertTextCol}>
                  <div className={styles.alertTitle}>
                    <ShieldAlert size={14} />
                    {!hasRemoteEnvelope
                      ? t('official_cloud.e2ee_setup_title', '首次开启：请设置「云同步加密密码」')
                      : t(
                          'official_cloud.e2ee_unlock_title',
                          '新设备验证：请输入「云同步加密密码」验证本机'
                        )}
                  </div>
                  <div className={styles.metaText}>
                    {!hasRemoteEnvelope
                      ? t(
                          'official_cloud.e2ee_setup_short_hint',
                          '首次开启请设置独立的云同步加密密码，完成后即可启用自动同步。'
                        )
                      : t(
                          'official_cloud.e2ee_unlock_short_hint',
                          '请输入云同步加密密码或 64 位应急恢复码验证本机。'
                        )}
                  </div>
                </div>
                <Button
                  type="button"
                  variant="elevated"
                  size="small"
                  className={styles.primaryBtn}
                  onClick={() => setKeyModalMode(!hasRemoteEnvelope ? 'setup' : 'unlock')}
                >
                  {!hasRemoteEnvelope
                    ? t('official_cloud.btn_setup_e2ee', '设置云同步加密密码')
                    : t('official_cloud.btn_unlock_e2ee', '输入加密密码验证')}
                </Button>
              </div>
            ) : (
              <>
                <div className={layerStyles.e2eeStatusRow}>
                  <div className={layerStyles.e2eeTitleCluster}>
                    <span className={layerStyles.e2eeIconBadge}>
                      <ShieldCheck size={16} />
                    </span>
                    <span className={layerStyles.e2eeStatusTitle}>
                      {t('official_cloud.e2ee_ready_badge', '端到端加密保护已就绪')}
                    </span>
                  </div>
                </div>

                <div className={layerStyles.equalButtonRow}>
                  <Button
                    type="button"
                    variant="outlined"
                    size="small"
                    className={layerStyles.equalFlexBtn}
                    onClick={() => setKeyModalMode('recovery')}
                  >
                    <KeyRound size={13} />
                    {t('official_cloud.btn_view_recovery_key', '查看应急恢复码')}
                  </Button>
                  <Button
                    type="button"
                    variant="outlined"
                    size="small"
                    className={layerStyles.equalFlexBtn}
                    onClick={() => {
                      setKeyModalChangeTab('password')
                      setKeyModalMode('change')
                    }}
                  >
                    <Lock size={13} />
                    {t('official_cloud.btn_change_master_pwd', '修改加密密码')}
                  </Button>
                </div>
              </>
            )}
          </div>
        </section>
      </div>

      {/* Seamless Auto-Sync Control Card */}
      <div className={layerStyles.layerBlock}>
        <div className={pane.sectionLabelRow}>
          <h3 className={pane.sectionLabel}>
            {t('official_cloud.sync_section_title', '无感自动云同步与守护能力')}
          </h3>
          <SettingsHelpIconButton
            aria-label={t('official_cloud.capabilities_help_aria', '查看官方云核心守护能力说明')}
            onActivate={() => setCapabilitiesHelpOpen(true)}
          />
        </div>

        <section className={pane.cardSection}>
          <div className={styles.sectionBody}>
            <div className={layerStyles.controlSwitchRow}>
              <div className={styles.accountIdentity}>
                <div className={styles.emailRow}>
                  <span>{t('official_cloud.auto_sync_switch_title', '开启无感自动云同步')}</span>
                  <span
                    className={`${styles.statusPill} ${
                      isCloudSwitchOn && isSubActive
                        ? styles.statusPillSuccess
                        : isSubExpired
                          ? styles.statusPillWarn
                          : ''
                    }`}
                  >
                    {isCloudSwitchOn && isSubActive
                      ? t('official_cloud.auto_sync_badge_on', '后台无感守护中')
                      : isSubExpired
                        ? t('official_cloud.auto_sync_badge_expired', '会员已到期 · 自动同步已暂停')
                        : !isSubActive
                          ? t('official_cloud.auto_sync_badge_unsubscribed', '未开通订阅')
                          : t('official_cloud.auto_sync_badge_off', '已暂停自动同步')}
                  </span>
                </div>
              </div>

              <Switch
                checked={isCloudSwitchOn}
                onChange={(e) => void handleToggleCloudSync(e.target.checked)}
              />
            </div>

            <div className={layerStyles.controlPrimaryBar}>
              <div className={styles.actionRow}>
                <Button
                  type="button"
                  variant="outlined"
                  size="small"
                  disabled={!isKeyUnlocked || testingConn}
                  isLoading={testingConn}
                  onClick={() => void handleTestConnection()}
                >
                  {!testingConn ? <ShieldCheck size={13} /> : null}
                  {testingConn
                    ? t('official_cloud.btn_testing_conn', '检测中…')
                    : t('official_cloud.btn_test_conn', '测试连接')}
                </Button>

                <Button
                  type="button"
                  variant="elevated"
                  size="small"
                  className={styles.primaryBtn}
                  disabled={!syncReady}
                  isLoading={isSyncing || isPlanning}
                  onClick={() => void startSync()}
                >
                  {!(isSyncing || isPlanning) ? <RefreshCw size={13} /> : null}
                  {isSyncing || isPlanning
                    ? t('official_cloud.btn_syncing', '同步中…')
                    : t('official_cloud.btn_sync_now', '立即同步')}
                </Button>
              </div>

              <div className={styles.actionRow}>
                <Button
                  type="button"
                  variant="outlined"
                  size="small"
                  onClick={() => {
                    if (!canAccessCloudVersions && isKeyUnlocked) {
                      toast.showInfo(
                        t(
                          'official_cloud.err_versions_subscription_locked',
                          '当前云同步会员未开通或已超过 30 天宽限期，暂无法查看云端历史版本；请先开通或续费会员。'
                        )
                      )
                    }
                    setVersionsOpen(true)
                  }}
                >
                  <History size={13} />
                  {t('official_cloud.versions_page_title', '历史版本时光机')}
                </Button>

                <Button
                  type="button"
                  variant="outlined"
                  size="small"
                  onClick={() => setDevicesOpen(true)}
                >
                  <Laptop size={13} />
                  {t('official_cloud.btn_open_devices', '已绑设备管理')}
                </Button>
              </div>
            </div>

            {isSyncing && progress && progressPct > 0 && (
              <div className={styles.quotaRow}>
                <div className={styles.progressTrack}>
                  <div className={styles.progressFill} style={{ width: `${progressPct}%` }} />
                </div>
                <div className={`${styles.metaText} ${styles.tabularNums}`}>
                  {progressPct}%
                  {progress.total > 0 ? ` · ${progress.current}/${progress.total}` : ''}
                  {(() => {
                    const line = formatSyncProgressStatus(progress, t)
                    return line ? ` · ${line}` : ''
                  })()}
                </div>
              </div>
            )}
          </div>
        </section>

        <OfficialCloudScopePanel />
      </div>

      <OfficialCloudCapabilitiesHelpModal
        isOpen={capabilitiesHelpOpen}
        onClose={() => setCapabilitiesHelpOpen(false)}
      />

      <OfficialCloudE2eeHelpModal isOpen={e2eeHelpOpen} onClose={() => setE2eeHelpOpen(false)} />

      <OfficialCloudKeyModal
        mode={keyModalMode}
        userEmail={session.user?.email ?? ''}
        apiBaseUrl={session.apiBaseUrl}
        initialChangeTab={keyModalChangeTab}
        onSwitchToResetWithRecovery={() => {
          setKeyModalChangeTab('recovery')
          setKeyModalMode('change')
        }}
        onClose={() => setKeyModalMode(null)}
        onCompleted={onAfterSyncCompleted}
      />

      <OfficialCloudDevicesModal
        isOpen={devicesOpen}
        onClose={() => setDevicesOpen(false)}
        onCurrentDeviceRevoked={onCurrentDeviceRevoked}
      />

      <OfficialCloudVersionsModal
        isOpen={versionsOpen}
        canAccessVersions={canAccessCloudVersions}
        onClose={() => setVersionsOpen(false)}
        onVersionRestored={() => {
          if (syncReady && typeof runBackgroundOfficialCloudSync === 'function') {
            void runBackgroundOfficialCloudSync('local-mutation')
          }
        }}
      />
    </div>
  )
}
