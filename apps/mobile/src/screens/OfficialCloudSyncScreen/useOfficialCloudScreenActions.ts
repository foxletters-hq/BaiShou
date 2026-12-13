import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react'
import type { TFunction } from 'i18next'
import type { IFileSystem } from '@baishou/core-mobile'
import {
  formatBaiShouCloudOperationError,
  normalizeBaiShouCloudClientErrorMessage,
  type BaiShouCloudAccountOverviewDto,
  type BaiShouCloudDeviceItemDto,
  type BaiShouCloudKeyEnvelopeDto,
  type BaiShouCloudSessionStateDto,
  type BaiShouCloudSubscriptionStatus,
  type BaiShouCloudWorkspaceSwitchPrompt,
  type S3SyncConfig
} from '@baishou/shared'
import {
  emitMobileCloudAutoSyncTrigger,
  mobileBaiShouCloudSessionStore
} from '../../services/mobile-baishou-cloud-session.store'
import {
  inspectMobileCloudWorkspaceBinding,
  resolveMobileCloudWorkspaceSwitch,
  type MobileWorkspaceBindingHost
} from '../../services/mobile-baishou-cloud-workspace.service'
import { verifyMobileOfficialCloudBeforePlan } from '../../services/mobile-official-cloud-sync-guard'
import {
  buildMobileOfficialCloudConfig,
  loadMobileCloudDevicesList,
  performMobileCloudLogoutCleanup
} from './official-cloud-mobile.utils'

interface SyncServiceLike {
  getConfig: () => Promise<S3SyncConfig>
  saveConfig: (cfg: Partial<S3SyncConfig>) => Promise<void>
  testConnection: (cfg: S3SyncConfig) => Promise<unknown>
}

interface ToastLike {
  showSuccess: (msg: string) => void
  showError: (msg: string) => void
  showWarning: (msg: string) => void
  showInfo: (msg: string) => void
}

interface DialogLike {
  confirm: (message: string, title?: string) => Promise<boolean>
}

export function useOfficialCloudScreenActions(params: {
  session: BaiShouCloudSessionStateDto | null
  sessionRef: MutableRefObject<BaiShouCloudSessionStateDto | null>
  loggingOutRef: MutableRefObject<boolean>
  isOnline?: boolean
  subscriptionStatus?: BaiShouCloudSubscriptionStatus | null
  syncCfg: S3SyncConfig
  setSyncCfg: (cfg: S3SyncConfig) => void
  isCloudSwitchOn: boolean
  dbReady?: boolean
  pathService?: MobileWorkspaceBindingHost['pathService'] | null
  fileSystem?: IFileSystem | null
  settingsManager?: MobileWorkspaceBindingHost['settingsManager']
  sessionManager?: MobileWorkspaceBindingHost['sessionManager']
  retryStorageSetup?: MobileWorkspaceBindingHost['retryStorageSetup']
  syncService?: SyncServiceLike | null
  refreshConfigured: () => Promise<void>
  runIncrementalSync: () => Promise<unknown>
  loadSyncCfg: () => Promise<void>
  refreshAll?: () => Promise<void>
  resetOnLogout: () => void
  setSession: (s: BaiShouCloudSessionStateDto | null) => void
  setOverview: (o: BaiShouCloudAccountOverviewDto | null) => void
  setOverviewError: (e: string | null) => void
  setEnvelope: (e: BaiShouCloudKeyEnvelopeDto | null) => void
  onNavigateToVersions?: () => void
  t: TFunction
  toast: ToastLike
  dialog: DialogLike
}) {
  const {
    session,
    sessionRef,
    loggingOutRef,
    isOnline = true,
    subscriptionStatus,
    syncCfg,
    setSyncCfg,
    isCloudSwitchOn,
    dbReady,
    pathService,
    fileSystem,
    settingsManager,
    sessionManager,
    retryStorageSetup,
    syncService,
    refreshConfigured,
    runIncrementalSync,
    loadSyncCfg,
    refreshAll,
    resetOnLogout,
    setSession,
    setOverview,
    setOverviewError,
    setEnvelope,
    onNavigateToVersions,
    t,
    toast,
    dialog
  } = params

  const [loggingOut, setLoggingOut] = useState(false)
  const [testingConn, setTestingConn] = useState(false)
  const [devicesVisible, setDevicesVisible] = useState(false)
  const [devices, setDevices] = useState<BaiShouCloudDeviceItemDto[]>([])
  const [workspaceSwitchPrompt, setWorkspaceSwitchPrompt] =
    useState<BaiShouCloudWorkspaceSwitchPrompt | null>(null)
  const [checkedWorkspaceUserId, setCheckedWorkspaceUserId] = useState<string | null>(null)
  const inspectSeqRef = useRef(0)

  const inspectWorkspaceBinding = useCallback(
    async (
      targetSession?: BaiShouCloudSessionStateDto | null
    ): Promise<BaiShouCloudWorkspaceSwitchPrompt | null> => {
      const effectiveSession = targetSession ?? sessionRef.current
      if (!dbReady || !pathService || !fileSystem || !effectiveSession?.loggedIn) {
        if (!effectiveSession?.loggedIn) {
          setWorkspaceSwitchPrompt(null)
          setCheckedWorkspaceUserId(null)
        }
        return null
      }
      const seq = ++inspectSeqRef.current
      const uid = effectiveSession.user?.id ?? null
      try {
        const prompt = await inspectMobileCloudWorkspaceBinding({
          pathService,
          fileSystem,
          syncService
        })
        if (seq !== inspectSeqRef.current) return prompt
        setWorkspaceSwitchPrompt(prompt)
        setCheckedWorkspaceUserId(uid)
        if (prompt?.required) {
          await loadSyncCfg()
          await refreshConfigured()
        }
        return prompt
      } catch {
        return null
      }
    },
    [dbReady, fileSystem, loadSyncCfg, pathService, refreshConfigured, sessionRef, syncService]
  )

  useEffect(() => {
    if (!dbReady || !pathService || !fileSystem || !session?.loggedIn) {
      if (!session?.loggedIn) {
        setWorkspaceSwitchPrompt(null)
        setCheckedWorkspaceUserId(null)
      }
      return
    }
    void inspectWorkspaceBinding(sessionRef.current)
  }, [
    dbReady,
    fileSystem,
    inspectWorkspaceBinding,
    pathService,
    session?.loggedIn,
    session?.user?.id,
    sessionRef
  ])

  const workspaceCheckPending = Boolean(
    session?.loggedIn && session.user?.id && checkedWorkspaceUserId !== session.user.id
  )

  const handleResolveWorkspaceSwitch = async (
    mode: 'switch-directory' | 'keep-and-reset-baseline'
  ): Promise<{ switched: boolean; rootPath: string }> => {
    if (!pathService || !fileSystem || !retryStorageSetup) {
      throw new Error('STORAGE_SERVICE_NOT_READY')
    }
    const res = await resolveMobileCloudWorkspaceSwitch(
      {
        pathService,
        fileSystem,
        syncService,
        settingsManager,
        sessionManager,
        retryStorageSetup
      },
      mode
    )
    setWorkspaceSwitchPrompt(null)
    setCheckedWorkspaceUserId(sessionRef.current?.user?.id ?? session?.user?.id ?? null)
    await loadSyncCfg()
    await refreshConfigured()
    void refreshAll?.()
    const latestSession = await mobileBaiShouCloudSessionStore.getSessionState()
    if (latestSession.loggedIn && latestSession.unlocked) {
      emitMobileCloudAutoSyncTrigger('cloud-sync-enabled')
    }
    return res
  }

  const handleLogout = async (opts?: { purgeBoundDek?: boolean }) => {
    if (loggingOutRef.current) return
    loggingOutRef.current = true
    setLoggingOut(true)
    try {
      const next = await performMobileCloudLogoutCleanup({
        store: mobileBaiShouCloudSessionStore,
        apiBaseUrl: session?.apiBaseUrl,
        isOnline,
        syncService,
        syncCfg,
        refreshConfigured,
        opts
      })
      sessionRef.current = next
      resetOnLogout()
      setSession(next)
      setOverview(null)
      setOverviewError(null)
      setEnvelope(null)
      await loadSyncCfg()
      toast.showSuccess(t('official_cloud.toast_logged_out', '已退出官方云账号'))
    } finally {
      loggingOutRef.current = false
      setLoggingOut(false)
    }
  }

  const handleTestConn = async () => {
    if (!syncService || !session) return
    setTestingConn(true)
    try {
      await syncService.testConnection(
        buildMobileOfficialCloudConfig(
          syncCfg,
          session.apiBaseUrl,
          syncCfg.enabled,
          session.unlocked,
          session.user?.id
        )
      )
      toast.showSuccess(t('official_cloud.toast_conn_ok', '白守官方云端到端加密通道连接正常'))
    } catch (err: unknown) {
      const error = formatBaiShouCloudOperationError(
        err,
        t,
        t('official_cloud.time_unknown', '未知')
      )
      toast.showError(t('official_cloud.toast_conn_fail', '连接测试失败：{{error}}', { error }))
    } finally {
      setTestingConn(false)
    }
  }

  const handleManualSync = async () => {
    if (!session) return
    const gate = await verifyMobileOfficialCloudBeforePlan({
      target: 'baishou-cloud',
      cloudApiBaseUrl: session.apiBaseUrl,
      t,
      toast
    })
    if (gate === 'blocked') return
    if (!isCloudSwitchOn && syncService) {
      const next = buildMobileOfficialCloudConfig(
        syncCfg,
        session.apiBaseUrl,
        true,
        session.unlocked,
        session.user?.id
      )
      await syncService.saveConfig(next)
      setSyncCfg(next)
      await refreshConfigured()
    }
    await runIncrementalSync()
  }

  const openVersionsModal = () => {
    if (!session?.unlocked) {
      toast.showError(
        t(
          'official_cloud.err_unlock_before_versions',
          '请先登录白守云并解锁云同步加密密码后再查询云端历史版本'
        )
      )
      return
    }
    const effectiveSubStatus = subscriptionStatus ?? session.subscriptionStatus ?? null
    if (effectiveSubStatus !== 'active' && effectiveSubStatus !== 'expired_readonly') {
      toast.showError(
        t(
          'official_cloud.err_versions_subscription_locked',
          '当前云同步会员未开通或已超过 30 天宽限期，暂无法查看云端历史版本；请先开通或续费会员。'
        )
      )
      return
    }
    onNavigateToVersions?.()
  }

  const openDevicesModal = async () => {
    if (!session) return
    setDevicesVisible(true)
    const res = await loadMobileCloudDevicesList({
      apiBaseUrl: session.apiBaseUrl,
      createApiClient: (u) => mobileBaiShouCloudSessionStore.createApiClient(u),
      fallbackErrorMsg: t('official_cloud.toast_refresh_failed')
    })
    setDevices(res.devices)
    if (res.error) toast.showError(res.error)
  }

  const handleRevokeDevice = async (deviceId: string, isCurrent: boolean) => {
    if (!session) return
    if (
      isCurrent &&
      !(await dialog.confirm(
        t('official_cloud.confirm_revoke_self', '移除当前设备将立即退出本机登录状态，确认继续？'),
        t('official_cloud.devices_modal_title', '已绑定同步设备管理')
      ))
    ) {
      return
    }
    try {
      await mobileBaiShouCloudSessionStore
        .createApiClient(session.apiBaseUrl)
        .revokeDevice(deviceId)
      toast.showSuccess(t('official_cloud.toast_device_revoked', '设备授权已移除'))
      if (isCurrent) {
        setDevicesVisible(false)
        await handleLogout({ purgeBoundDek: true })
      } else {
        await openDevicesModal()
      }
    } catch (err: unknown) {
      toast.showError(
        normalizeBaiShouCloudClientErrorMessage(err, t('official_cloud.toast_refresh_failed'))
      )
    }
  }

  return {
    loggingOut,
    testingConn,
    devicesVisible,
    setDevicesVisible,
    devices,
    workspaceSwitchPrompt,
    workspaceCheckPending,
    inspectWorkspaceBinding,
    handleResolveWorkspaceSwitch,
    handleLogout,
    handleTestConn,
    handleManualSync,
    openVersionsModal,
    openDevicesModal,
    handleRevokeDevice
  }
}
