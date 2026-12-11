import React, { useState, useEffect, useCallback, useRef } from 'react'
import { ArrowRight, Cloud, Globe } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  DEFAULT_BAISHOU_CLOUD_API_URL,
  SYNC_DIVERGENCE_THRESHOLD_OPTIONS,
  DEFAULT_INCREMENTAL_SYNC_CLOUD_PATH,
  isIncrementalSyncReady,
  type S3SyncConfig
} from '@baishou/shared'
import { Button, Switch, useDialog, Select, useToast, settingsTypography } from '@baishou/ui'
import { S3SyncForm } from './S3SyncForm'
import { WebDavSyncForm } from './WebDavSyncForm'
import {
  buildSelfHostedSyncConfigPayload,
  type SelfHostedSyncFormState,
  type SelfHostedSyncTarget
} from '../../official-cloud/official-cloud-format.util'
import { settingsPathForScope, settingsScopeFromPath } from '../../settings-route.util'
import {
  BAISHOU_CLOUD_STATUS_CHANGED_EVENT,
  INCREMENTAL_SYNC_CONFIG_CHANGED_EVENT,
  notifyIncrementalSyncConfigChanged
} from '../../../../lib/incremental-sync-config-events'
import styles from './SyncForms.module.css'
import { sharedTokens } from '@baishou/ui/theme/tokens'

export interface SyncConfigFormProps {
  /** 放在「测试连接」右侧，如同步按钮 */
  afterTestAction?: React.ReactNode
  /** 底部操作栏左侧的单行状态提示区 */
  syncStatusSlot?: React.ReactNode
  /** 底部操作栏下方独立全宽进度条区 */
  syncProgressSlot?: React.ReactNode
  /** 自建同步表单就绪态与点击「同步」前的自动保存钩子 */
  onSelfHostedSyncBridge?: (bridge: {
    ready: boolean
    flushBeforeSync: () => Promise<boolean>
  }) => void
}

export const SyncConfigForm: React.FC<SyncConfigFormProps> = ({
  afterTestAction,
  syncStatusSlot,
  syncProgressSlot,
  onSelfHostedSyncBridge
}) => {
  const { t } = useTranslation()
  const dialog = useDialog()
  const toast = useToast()
  const navigate = useNavigate()
  const location = useLocation()
  const [isTesting, setIsTesting] = useState(false)
  const [isOfficialCloudActive, setIsOfficialCloudActive] = useState(false)

  const [config, setConfig] = useState<SelfHostedSyncFormState>({
    enabled: false,
    target: 's3',
    cloudApiBaseUrl: DEFAULT_BAISHOU_CLOUD_API_URL,
    endpoint: '',
    region: '',
    bucket: '',
    s3AccessKey: '',
    s3SecretKey: '',
    s3Path: DEFAULT_INCREMENTAL_SYNC_CLOUD_PATH,
    webdavUrl: '',
    webdavUsername: '',
    webdavPassword: '',
    webdavPath: DEFAULT_INCREMENTAL_SYNC_CLOUD_PATH,
    fileConcurrency: 5,
    chunkConcurrency: 5,
    maxDivergencePercent: 100
  })

  const loadConfig = useCallback(async () => {
    try {
      const cfg = (await window.api?.incrementalSync?.getConfig()) as Partial<S3SyncConfig> | null
      if (cfg) {
        const usingOfficialCloud = cfg.target === 'baishou-cloud' && isIncrementalSyncReady(cfg)
        setIsOfficialCloudActive(usingOfficialCloud)
        const selfHostedTarget: SelfHostedSyncTarget =
          cfg.target === 'webdav'
            ? 'webdav'
            : cfg.target === 's3'
              ? 's3'
              : cfg.webdavUrl && !cfg.endpoint
                ? 'webdav'
                : 's3'

        const loadedS3AccessKey =
          cfg.s3AccessKey !== undefined ? cfg.s3AccessKey : cfg.target === 's3' ? cfg.accessKey : ''
        const loadedS3SecretKey =
          cfg.s3SecretKey !== undefined ? cfg.s3SecretKey : cfg.target === 's3' ? cfg.secretKey : ''
        const loadedS3Path =
          cfg.s3Path !== undefined
            ? cfg.s3Path
            : cfg.target === 's3'
              ? cfg.path
              : DEFAULT_INCREMENTAL_SYNC_CLOUD_PATH

        const loadedWebdavUsername =
          cfg.webdavUsername !== undefined
            ? cfg.webdavUsername
            : cfg.target === 'webdav'
              ? cfg.accessKey
              : ''
        const loadedWebdavPassword =
          cfg.webdavPassword !== undefined
            ? cfg.webdavPassword
            : cfg.target === 'webdav'
              ? cfg.secretKey
              : ''
        const loadedWebdavPath =
          cfg.webdavPath !== undefined
            ? cfg.webdavPath
            : cfg.target === 'webdav'
              ? cfg.path
              : DEFAULT_INCREMENTAL_SYNC_CLOUD_PATH

        setConfig({
          enabled: cfg.target !== 'baishou-cloud' && cfg.enabled === true,
          target: selfHostedTarget,
          cloudApiBaseUrl: cfg.cloudApiBaseUrl || DEFAULT_BAISHOU_CLOUD_API_URL,
          endpoint: cfg.endpoint || '',
          region: cfg.region || '',
          bucket: cfg.bucket || '',
          webdavUrl: cfg.webdavUrl || '',
          s3AccessKey: loadedS3AccessKey || '',
          s3SecretKey: loadedS3SecretKey || '',
          s3Path: loadedS3Path || DEFAULT_INCREMENTAL_SYNC_CLOUD_PATH,
          webdavUsername: loadedWebdavUsername || '',
          webdavPassword: loadedWebdavPassword || '',
          webdavPath: loadedWebdavPath || DEFAULT_INCREMENTAL_SYNC_CLOUD_PATH,
          chunkConcurrency: cfg.chunkConcurrency !== undefined ? cfg.chunkConcurrency : 5,
          fileConcurrency: cfg.fileConcurrency !== undefined ? cfg.fileConcurrency : 5,
          maxDivergencePercent:
            cfg.maxDivergencePercent === null || cfg.maxDivergencePercent === undefined
              ? 100
              : cfg.maxDivergencePercent
        })
      }
    } catch {
      // ignore load error
    }
  }, [])

  useEffect(() => {
    void loadConfig()
    window.addEventListener(INCREMENTAL_SYNC_CONFIG_CHANGED_EVENT, loadConfig)
    window.addEventListener(BAISHOU_CLOUD_STATUS_CHANGED_EVENT, loadConfig)
    const unsubSession = window.api?.baishouCloud?.onSessionUpdated?.(() => {
      void loadConfig()
    })
    const unsubRevoked = window.api?.baishouCloud?.onAuthRevoked?.(() => {
      void loadConfig()
    })
    return () => {
      window.removeEventListener(INCREMENTAL_SYNC_CONFIG_CHANGED_EVENT, loadConfig)
      window.removeEventListener(BAISHOU_CLOUD_STATUS_CHANGED_EVENT, loadConfig)
      unsubSession?.()
      unsubRevoked?.()
    }
  }, [loadConfig])

  const friendlyTestConnectionError = (msg: string): string => {
    if (!msg) return t('data_sync.connection_failed', 'Connection failed')
    let cleanMsg = msg.replace(/^Error:\s*/i, '')
    cleanMsg = cleanMsg.replace(/^Error invoking remote method '.*?':\s*/i, '')

    if (cleanMsg.includes('not initialized')) {
      return t(
        'data_sync.error_test_not_initialized',
        'Connection failed: sync service is not initialized. Please enter configuration first.'
      )
    }
    if (
      cleanMsg.includes('401') ||
      cleanMsg.includes('Unauthorized') ||
      cleanMsg.includes('access key') ||
      cleanMsg.includes('signature') ||
      cleanMsg.includes('AccessDenied') ||
      cleanMsg.includes('InvalidAccessKeyId')
    ) {
      return t(
        'data_sync.error_test_credentials',
        'Connection failed: invalid credentials. Please check username/password or Access/Secret Key.'
      )
    }
    if (cleanMsg.includes('ENOTFOUND') || cleanMsg.includes('getaddrinfo')) {
      return t(
        'data_sync.error_test_dns',
        'Connection failed: hostname resolution failed. Please check network and endpoint/URL.'
      )
    }
    if (cleanMsg.includes('ECONNREFUSED')) {
      return t(
        'data_sync.error_test_conn_refused',
        'Connection failed: connection refused. Please verify port and service availability.'
      )
    }
    return t('data_sync.error_connection_failed_with_msg', 'Connection failed: {{msg}}', {
      msg: cleanMsg
    })
  }

  const handleConfigChange = (updated: Partial<SelfHostedSyncFormState>) => {
    setConfig((prev) => ({ ...prev, ...updated }))
  }

  const applySavedPayloadToForm = (
    prev: SelfHostedSyncFormState,
    payload: Partial<S3SyncConfig>
  ): SelfHostedSyncFormState => ({
    ...prev,
    endpoint: payload.endpoint ?? prev.endpoint,
    region: payload.region ?? prev.region,
    bucket: payload.bucket ?? prev.bucket,
    webdavUrl: payload.webdavUrl ?? prev.webdavUrl,
    s3Path: payload.s3Path ?? prev.s3Path,
    webdavPath: payload.webdavPath ?? prev.webdavPath
  })

  const handleEnabledChange = async (enabled: boolean) => {
    if (enabled && isOfficialCloudActive) {
      const switchOk = await dialog.confirm(
        t(
          'official_cloud.self_hosted_switch_confirm_msg',
          '当前已开启「官方云同步」。启用自建 S3 / WebDAV 同步后，将自动暂停官方云同步（云端已有数据仍安全保留）。确定切换吗？'
        ),
        t('official_cloud.self_hosted_switch_confirm_title', '切换至自建存储同步？')
      )
      if (!switchOk) return
    } else if (enabled && !config.enabled) {
      const confirmed = await dialog.confirm(
        t('data_sync.incremental_sync_enable_warning'),
        t('data_sync.incremental_sync_enable_warning_title')
      )
      if (!confirmed) return
    }

    const prevEnabled = config.enabled
    const next: SelfHostedSyncFormState = { ...config, enabled }
    setConfig(next)

    try {
      const payload = buildSelfHostedSyncConfigPayload(next)
      await window.api?.incrementalSync?.updateConfig(payload)
      setConfig((current) => applySavedPayloadToForm(current, payload))
      if (enabled) setIsOfficialCloudActive(false)
      notifyIncrementalSyncConfigChanged()
      toast.showSuccess(t('data_sync.config_saved', '配置已保存'))
    } catch (e: unknown) {
      setConfig((current) => ({ ...current, enabled: prevEnabled }))
      const msg = e instanceof Error ? e.message : ''
      toast.showError(msg || t('data_sync.save_failed', '保存失败'))
    }
  }

  const configRef = useRef(config)
  configRef.current = config
  const officialCloudActiveRef = useRef(isOfficialCloudActive)
  officialCloudActiveRef.current = isOfficialCloudActive

  const flushBeforeSync = useCallback(async (): Promise<boolean> => {
    const current = configRef.current
    if (!current.enabled) return false
    try {
      const payload = buildSelfHostedSyncConfigPayload(current, {
        preserveOfficialCloudActive: officialCloudActiveRef.current && !current.enabled
      })
      await window.api?.incrementalSync?.updateConfig(payload)
      setConfig((prev) => applySavedPayloadToForm(prev, payload))
      notifyIncrementalSyncConfigChanged()
      return true
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : ''
      toast.showError(msg || t('data_sync.save_failed', '保存失败'))
      return false
    }
  }, [t, toast])

  useEffect(() => {
    if (!onSelfHostedSyncBridge) return
    const payload = buildSelfHostedSyncConfigPayload(config)
    const ready = config.enabled === true && isIncrementalSyncReady(payload)
    onSelfHostedSyncBridge({ ready, flushBeforeSync })
  }, [config, flushBeforeSync, onSelfHostedSyncBridge])

  const handleSaveConfig = async () => {
    try {
      const payload = buildSelfHostedSyncConfigPayload(config, {
        preserveOfficialCloudActive: isOfficialCloudActive && !config.enabled
      })
      await window.api?.incrementalSync?.updateConfig(payload)
      setConfig((prev) => applySavedPayloadToForm(prev, payload))
      notifyIncrementalSyncConfigChanged()
      toast.showSuccess(t('data_sync.config_saved', '配置已保存'))
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : ''
      toast.showError(msg || t('data_sync.save_failed', '保存失败'))
    }
  }

  const handleTestConnection = async () => {
    setIsTesting(true)
    try {
      const payload = buildSelfHostedSyncConfigPayload(config)
      const ok = await window.api?.incrementalSync?.testConnection(payload)
      if (ok) {
        toast.showSuccess(t('data_sync.connection_success', '连接成功'))
      } else {
        toast.showError(t('data_sync.connection_failed_check', '连接失败，请检查配置'))
      }
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : ''
      toast.showError(
        friendlyTestConnectionError(msg || t('data_sync.connection_failed', '连接失败'))
      )
    } finally {
      setIsTesting(false)
    }
  }

  const jumpToOfficialCloud = () => {
    const scope = settingsScopeFromPath(location.pathname)
    navigate(settingsPathForScope(scope, 'official-cloud'))
  }

  return (
    <div>
      {isOfficialCloudActive ? (
        <div className={styles.officialCloudBanner}>
          <div className={styles.officialCloudBannerText}>
            <span className={styles.officialCloudBannerTitle}>
              <Cloud size={14} />
              {t('official_cloud.self_hosted_cloud_active_title', '当前正在使用「官方云同步」')}
            </span>
            <span className={styles.officialCloudBannerDesc}>
              {t(
                'official_cloud.self_hosted_cloud_active_desc',
                '你的工作区目前由白守官方云提供端到端加密同步。若在此处保存并启用自建 S3 / WebDAV，将自动停用官方云同步。'
              )}
            </span>
          </div>
          <Button type="button" variant="outlined" size="small" onClick={jumpToOfficialCloud}>
            {t('official_cloud.self_hosted_jump_official_btn', '前往「官方云同步」')}
          </Button>
        </div>
      ) : (
        <div className={styles.officialCloudSubtleBar}>
          <span className={styles.officialCloudSubtleText}>
            <Cloud size={14} className={styles.officialCloudSubtleIcon} />
            <span>
              {t(
                'official_cloud.self_hosted_subtle_switch_hint',
                '也可使用白守官方端到端加密云同步（免自建服务器，自带 30 天版本控制）'
              )}
            </span>
          </span>
          <button
            type="button"
            className={styles.officialCloudSubtleLink}
            onClick={jumpToOfficialCloud}
          >
            <span>{t('official_cloud.self_hosted_subtle_switch_action', '前往官方云同步')}</span>
            <ArrowRight size={13} />
          </button>
        </div>
      )}

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: sharedTokens.spacing.md,
          gap: sharedTokens.spacing.mdTight
        }}
      >
        <span style={{ fontSize: settingsTypography.row.fontSize, fontWeight: 600 }}>
          {t('data_sync.file_sync_toggle', '文件同步')}
        </span>
        <Switch
          checked={config.enabled === true}
          onChange={(e) => void handleEnabledChange(e.target.checked)}
        />
      </div>

      <div style={{ marginBottom: sharedTokens.spacing.md }}>
        <label
          style={{
            fontSize: settingsTypography.meta.fontSize,
            color: 'var(--text-secondary)',
            display: 'block',
            marginBottom: sharedTokens.spacing.xsPlus
          }}
        >
          {t('data_sync.target_type', 'Target Type')}
        </label>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: sharedTokens.spacing.sm }}>
          {(
            [
              { key: 's3', icon: <Cloud size={14} />, label: 'S3' },
              { key: 'webdav', icon: <Globe size={14} />, label: 'WebDAV' }
            ] as const
          ).map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => handleConfigChange({ target: item.key })}
              className={`${styles.targetBtn}${config.target === item.key ? ` ${styles.targetBtnActive}` : ''}`}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {config.target === 'webdav' ? (
        <WebDavSyncForm config={config} onChange={handleConfigChange} />
      ) : (
        <S3SyncForm config={config} onChange={handleConfigChange} />
      )}

      <div style={{ marginTop: sharedTokens.spacing.md }}>
        <label
          style={{
            fontSize: settingsTypography.meta.fontSize,
            color: 'var(--text-secondary)',
            display: 'block',
            marginBottom: sharedTokens.spacing.xsPlus
          }}
        >
          {t(
            'data_sync.max_divergence_label',
            'Max local/remote difference for bidirectional sync'
          )}
        </label>
        <Select
          size="small"
          value={String(
            config.maxDivergencePercent === null || config.maxDivergencePercent === undefined
              ? 100
              : config.maxDivergencePercent
          )}
          onChange={(e) => {
            handleConfigChange({ maxDivergencePercent: parseInt(e.target.value, 10) })
          }}
          options={SYNC_DIVERGENCE_THRESHOLD_OPTIONS.map((percent) => ({
            value: String(percent),
            label:
              percent === 100
                ? t('data_sync.max_divergence_remove_protection', '100 (remove protection)')
                : t('data_sync.max_divergence_option', '{{percent}}%', { percent })
          }))}
        />
        <p className={styles.hintText}>
          {t(
            'data_sync.max_divergence_hint',
            'Bidirectional sync is blocked when local and remote differ by more than this threshold. Upload-only is not affected. S3 and WebDAV use separate storage snapshots.'
          )}
        </p>
      </div>

      <div className={styles.actionsFooter}>
        {syncStatusSlot ? <div className={styles.actionsStatus}>{syncStatusSlot}</div> : null}
        <div className={styles.actionsRow}>
          <Button type="button" variant="outlined" size="small" onClick={handleSaveConfig}>
            {t('data_sync.save_config', 'Save Config')}
          </Button>
          <Button
            type="button"
            variant="outlined"
            size="small"
            onClick={handleTestConnection}
            disabled={isTesting}
          >
            {t('data_sync.test_connection', 'Test Connection')}
          </Button>
          {afterTestAction}
        </div>
      </div>

      {syncProgressSlot}
    </div>
  )
}
