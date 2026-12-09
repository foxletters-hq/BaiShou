import React, { useCallback, useEffect, useRef, useState } from 'react'
import { View, Text, ScrollView, StyleSheet } from 'react-native'
import { useFocusEffect, useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTranslation } from 'react-i18next'
import {
  BAISHOU_CLOUD_FALLBACK_PLANS,
  DEFAULT_BAISHOU_CLOUD_API_URL,
  normalizeBaiShouCloudClientErrorMessage,
  type BaiShouCloudAccountOverviewDto,
  type BaiShouCloudKeyEnvelopeDto,
  type BaiShouCloudPlanSpecDto,
  type BaiShouCloudSessionStateDto,
  type S3SyncConfig
} from '@baishou/shared'
import {
  KeyboardAwareScrollView,
  scrollIndicatorStyle,
  useDialog,
  useNativeTheme,
  useNativeToast
} from '@baishou/ui/native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'
import { StackScreenLayout } from '../../components/StackScreenLayout'
import { getStackScreenChrome } from '../../components/stackScreenChrome'
import { useBaishou } from '../../providers/BaishouProvider'
import { useIncrementalSync } from '../../providers/IncrementalSyncProvider'
import { useNetworkStatus } from '../../providers/NetworkProvider'
import { subscribeMobileCloudOrderLifecycle } from '../../services/mobile-baishou-cloud-order-poller.service'
import {
  emitMobileCloudAutoSyncTrigger,
  mobileBaiShouCloudSessionStore,
  subscribeMobileCloudSessionChange
} from '../../services/mobile-baishou-cloud-session.store'
import { DEFAULT_CONFIG } from '../../services/mobile-incremental-sync-config.util'
import { OfficialCloudMobileAccountCard } from './OfficialCloudMobileAccountCard'
import {
  OfficialCloudMobileAvatarChoiceModal,
  useOfficialCloudMobileAvatarChoice
} from './OfficialCloudMobileAvatarChoiceModal'
import { OfficialCloudMobileDevicesModal } from './OfficialCloudMobileDevicesModal'
import { OfficialCloudMobileKeyCard } from './OfficialCloudMobileKeyCard'
import { OfficialCloudMobileLoginView } from './OfficialCloudMobileLoginView'
import { OfficialCloudMobileScopeCard } from './OfficialCloudMobileScopeCard'
import { OfficialCloudMobileSupportCard } from './OfficialCloudMobileSupportCard'
import { OfficialCloudMobileSyncControlCard } from './OfficialCloudMobileSyncControlCard'
import { OfficialCloudMobileWorkspaceSwitchModal } from './OfficialCloudMobileWorkspaceSwitchModal'
import { MobileSyncTrafficSettingsSection } from './MobileSyncTrafficSettingsSection'
import {
  buildMobileOfficialCloudConfig,
  canAutoEnableMobileOfficialCloud,
  mergeMobileOverviewWithSessionUser
} from './official-cloud-mobile.utils'
import { useOfficialCloudScreenActions } from './useOfficialCloudScreenActions'

export const OfficialCloudSyncScreen: React.FC = () => {
  const { t } = useTranslation()
  const { colors, isDark } = useNativeTheme()
  const insets = useSafeAreaInsets()
  const router = useRouter()
  const toast = useNativeToast()
  const dialog = useDialog()
  const { services, dbReady, retryStorageSetup } = useBaishou()
  const { isOnline } = useNetworkStatus()
  const {
    isSyncing,
    isPlanning,
    isAutoSyncing,
    lastAutoSyncAt,
    lastSyncSummary,
    lastSyncError,
    refreshConfigured,
    runIncrementalSync
  } = useIncrementalSync()

  const initialSession = mobileBaiShouCloudSessionStore.peekSessionState()
  const scrollRef = useRef<ScrollView>(null)
  const mountedRef = useRef(true)
  const refreshSeqRef = useRef(0)
  const manualRefreshInFlightRef = useRef(false)
  const loggingOutRef = useRef(false)
  const sessionRef = useRef<BaiShouCloudSessionStateDto | null>(initialSession)
  const tRef = useRef(t)
  const toastRef = useRef(toast)
  tRef.current = t
  toastRef.current = toast

  const [initializing, setInitializing] = useState(initialSession === null)
  const [refreshing, setRefreshing] = useState(false)
  const [syncCfgLoaded, setSyncCfgLoaded] = useState(false)
  const [session, setSession] = useState<BaiShouCloudSessionStateDto | null>(initialSession)
  sessionRef.current = session
  const [overview, setOverview] = useState<BaiShouCloudAccountOverviewDto | null>(null)
  const [overviewError, setOverviewError] = useState<string | null>(null)
  const [envelope, setEnvelope] = useState<BaiShouCloudKeyEnvelopeDto | null>(null)
  const [plans, setPlans] = useState<BaiShouCloudPlanSpecDto[]>(BAISHOU_CLOUD_FALLBACK_PLANS)
  const [syncCfg, setSyncCfg] = useState<S3SyncConfig>(DEFAULT_CONFIG)
  const avatarChoice = useOfficialCloudMobileAvatarChoice({ services, dbReady, t, toast })
  const { checkAfterOverview, notifyAuthenticated, resetOnLogout } = avatarChoice
  const checkAfterOverviewRef = useRef(checkAfterOverview)
  checkAfterOverviewRef.current = checkAfterOverview

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const loadSyncCfg = useCallback(async () => {
    if (!services?.incrementalSyncService || !dbReady) return
    try {
      const cfg = await services.incrementalSyncService.getConfig()
      if (mountedRef.current) setSyncCfg(cfg)
    } catch {
      if (mountedRef.current) setSyncCfg(DEFAULT_CONFIG)
    } finally {
      if (mountedRef.current) setSyncCfgLoaded(true)
    }
  }, [dbReady, services])

  useEffect(() => {
    void loadSyncCfg()
  }, [loadSyncCfg])

  const refreshAll = useCallback(
    async (opts?: { manual?: boolean; initialSession?: BaiShouCloudSessionStateDto }) => {
      if (opts?.manual && manualRefreshInFlightRef.current) return
      if (opts?.manual) manualRefreshInFlightRef.current = true
      const reqId = ++refreshSeqRef.current
      setRefreshing(true)

      const formatRefreshErr = (err: unknown) =>
        normalizeBaiShouCloudClientErrorMessage(
          err,
          tRef.current('official_cloud.toast_refresh_failed')
        )
      try {
        const s = opts?.initialSession ?? (await mobileBaiShouCloudSessionStore.getSessionState())
        if (!mountedRef.current || reqId !== refreshSeqRef.current) return
        setSession(s)
        if (!s.loggedIn) {
          setOverview(null)
          setOverviewError(null)
          setEnvelope(null)
          return
        }
        const client = mobileBaiShouCloudSessionStore.createApiClient(s.apiBaseUrl)
        const [accRes, envRes, plansRes] = await Promise.allSettled([
          client.getAccountOverview(),
          client.getKeyEnvelope(),
          client.getPlans()
        ])
        if (!mountedRef.current || reqId !== refreshSeqRef.current) return

        const prePost = await mobileBaiShouCloudSessionStore.getSessionState()
        if (!mountedRef.current || reqId !== refreshSeqRef.current || !prePost.loggedIn) {
          return
        }

        if (accRes.status === 'fulfilled') {
          setOverview(accRes.value)
          setOverviewError(null)
          await mobileBaiShouCloudSessionStore.updateCachedUser({
            ...accRes.value.user,
            equippedTitle: accRes.value.user.equippedTitle ?? null
          })
          await mobileBaiShouCloudSessionStore.setSubscriptionStatus(
            accRes.value.subscription?.status ?? 'inactive'
          )
          if (opts?.manual) {
            toastRef.current.showSuccess(tRef.current('official_cloud.toast_overview_refreshed'))
          }
        } else {
          const errMsg = formatRefreshErr(accRes.reason)
          setOverviewError(errMsg)
          if (opts?.manual) toastRef.current.showError(errMsg)
        }
        if (envRes.status === 'fulfilled') {
          setEnvelope(envRes.value.envelope)
          await mobileBaiShouCloudSessionStore.setCachedKeyEnvelope(envRes.value.envelope)
          await mobileBaiShouCloudSessionStore.reconcileDekWithEnvelope(envRes.value.envelope)
        }
        if (plansRes.status === 'fulfilled' && plansRes.value.plans.length > 0) {
          setPlans(plansRes.value.plans)
        }
        const post = await mobileBaiShouCloudSessionStore.getSessionState()
        if (!mountedRef.current || reqId !== refreshSeqRef.current) return
        setSession(post)
        checkAfterOverviewRef.current(accRes.status === 'fulfilled' ? accRes.value.user : post.user)
      } catch (err) {
        if (!mountedRef.current || reqId !== refreshSeqRef.current) return
        const errMsg = formatRefreshErr(err)
        setOverviewError(errMsg)
        if (opts?.manual) toastRef.current.showError(errMsg)
      } finally {
        if (opts?.manual) manualRefreshInFlightRef.current = false
        if (mountedRef.current && reqId === refreshSeqRef.current) {
          setRefreshing(false)
        }
      }
    },
    []
  )

  useFocusEffect(
    useCallback(() => {
      let cancelled = false
      void (async () => {
        let currentSession: BaiShouCloudSessionStateDto | null = null
        try {
          currentSession = await mobileBaiShouCloudSessionStore.getSessionState()
          if (cancelled) return
          sessionRef.current = currentSession
          setSession(currentSession)
        } finally {
          if (!cancelled) setInitializing(false)
        }
        if (!cancelled && currentSession?.loggedIn) {
          void refreshAll({ initialSession: currentSession })
        }
      })()
      return () => {
        cancelled = true
      }
    }, [refreshAll])
  )

  useEffect(() => {
    return subscribeMobileCloudOrderLifecycle((event) => {
      if (event.type === 'paid' && sessionRef.current?.loggedIn) {
        void refreshAll()
      }
    })
  }, [refreshAll])

  useEffect(() => {
    return subscribeMobileCloudSessionChange(() => {
      void mobileBaiShouCloudSessionStore.getSessionState().then((latest) => {
        if (!latest.loggedIn && sessionRef.current?.loggedIn && !loggingOutRef.current) {
          refreshSeqRef.current += 1
          sessionRef.current = latest
          setRefreshing(false)
          setSession(latest)
          setOverview(null)
          setOverviewError(null)
          setEnvelope(null)
          resetOnLogout()
        }
      })
    })
  }, [resetOnLogout])

  const isCloudSwitchOn = syncCfg.target === 'baishou-cloud' && syncCfg.enabled === true
  const effectiveSubStatus = overview?.subscription?.status ?? session?.subscriptionStatus ?? null
  const actions = useOfficialCloudScreenActions({
    session,
    sessionRef,
    loggingOutRef,
    isOnline,
    subscriptionStatus: effectiveSubStatus,
    syncCfg,
    setSyncCfg,
    isCloudSwitchOn,
    dbReady,
    pathService: services?.pathService,
    fileSystem: services?.fileSystem,
    settingsManager: services?.settingsManager,
    sessionManager: services?.sessionManager,
    retryStorageSetup,
    syncService: services?.incrementalSyncService,
    refreshConfigured,
    runIncrementalSync,
    loadSyncCfg,
    refreshAll,
    resetOnLogout,
    setSession,
    setOverview,
    setOverviewError,
    setEnvelope,
    onNavigateToVersions: () => router.push('/settings/official-cloud-versions'),
    t,
    toast,
    dialog
  })

  useEffect(() => {
    const subStatus = overview?.subscription?.status ?? session?.subscriptionStatus
    if (
      !canAutoEnableMobileOfficialCloud({
        initializing: initializing || !syncCfgLoaded,
        dbReady,
        hasSyncService: Boolean(services?.incrementalSyncService),
        session,
        subStatus,
        explicitlyDisabled: mobileBaiShouCloudSessionStore.hasUserExplicitlyDisabledSync(),
        syncCfg,
        workspaceSwitchRequired:
          Boolean(actions.workspaceSwitchPrompt?.required) || actions.workspaceCheckPending
      }) ||
      !services?.incrementalSyncService ||
      !session
    ) {
      return
    }
    const next = buildMobileOfficialCloudConfig(
      syncCfg,
      session.apiBaseUrl,
      true,
      true,
      session.user?.id
    )
    void services.incrementalSyncService
      .saveConfig(next)
      .then(async () => {
        setSyncCfg(next)
        await refreshConfigured()
        emitMobileCloudAutoSyncTrigger('cloud-sync-enabled')
      })
      .catch(() => {})
  }, [
    actions.workspaceCheckPending,
    actions.workspaceSwitchPrompt?.required,
    dbReady,
    initializing,
    overview?.subscription?.status,
    refreshConfigured,
    services?.incrementalSyncService,
    session,
    syncCfg,
    syncCfgLoaded
  ])

  const handleToggleCloudSync = async (checked: boolean) => {
    if (!services?.incrementalSyncService || !session) return
    if (checked && !session.unlocked) {
      toast.showError(
        t(
          'official_cloud.sync_need_key_hint',
          '请先在上方完成「云同步加密密码」设置或解锁，随后即可开启自动云同步与历史版本回退。'
        )
      )
      return
    }
    try {
      await mobileBaiShouCloudSessionStore.setUserExplicitlyDisabledSync(!checked)
      const next = buildMobileOfficialCloudConfig(
        syncCfg,
        session.apiBaseUrl,
        checked,
        session.unlocked,
        session.user?.id
      )
      await services.incrementalSyncService.saveConfig(next)
      setSyncCfg(next)
      await refreshConfigured()
      if (checked) emitMobileCloudAutoSyncTrigger('cloud-sync-enabled')
      toast.showSuccess(
        checked
          ? t('official_cloud.toast_sync_enabled', '已开启白守官方云同步')
          : t('official_cloud.toast_sync_disabled', '已暂停白守官方云同步')
      )
    } catch (err: unknown) {
      toast.showError(
        normalizeBaiShouCloudClientErrorMessage(err, t('data_sync.save_failed', '保存失败'))
      )
    }
  }

  const chrome = getStackScreenChrome(colors)

  return (
    <StackScreenLayout title={t('settings.official_cloud_sync', '官方云同步')} {...chrome}>
      <KeyboardAwareScrollView
        ref={scrollRef}
        style={styles.flex1}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: insets.bottom + sharedTokens.spacing.xl }
        ]}
        indicatorStyle={scrollIndicatorStyle(isDark)}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {initializing ? (
          <Text style={[styles.caption, { color: colors.textSecondary }]}>
            {t('official_cloud.loading_state', '正在读取官方云同步状态…')}
          </Text>
        ) : !session?.loggedIn ? (
          <View style={styles.stack}>
            <OfficialCloudMobileLoginView
              initialApiBaseUrl={session?.apiBaseUrl || DEFAULT_BAISHOU_CLOUD_API_URL}
              colors={colors}
              onAuthenticated={(next) => {
                sessionRef.current = next
                setSession(next)
                notifyAuthenticated(next.user)
                void actions.inspectWorkspaceBinding(next)
                void refreshAll({ initialSession: next })
              }}
            />
            <OfficialCloudMobileSupportCard colors={colors} />
          </View>
        ) : (
          <View style={styles.stack}>
            <OfficialCloudMobileAccountCard
              session={session}
              overview={overview}
              overviewError={overviewError}
              plans={plans}
              colors={colors}
              isAutoSyncing={isAutoSyncing}
              isCloudSwitchOn={isCloudSwitchOn}
              refreshing={refreshing}
              loggingOut={actions.loggingOut}
              onRefresh={() => void refreshAll({ manual: true })}
              onLogout={() => {
                refreshSeqRef.current += 1
                setRefreshing(false)
                void actions.handleLogout()
              }}
              onJumpToPlans={() => router.push('/settings/official-cloud-plans')}
              onProfileUpdated={(nextSession) => {
                sessionRef.current = nextSession
                setSession(nextSession)
                setOverview((prev) => mergeMobileOverviewWithSessionUser(prev, nextSession.user))
                void refreshAll({ initialSession: nextSession })
              }}
            />
            <OfficialCloudMobileKeyCard
              session={session}
              envelope={envelope}
              colors={colors}
              onKeyChanged={() => {
                void refreshAll()
                void refreshConfigured()
              }}
            />
            <OfficialCloudMobileSyncControlCard
              colors={colors}
              subscriptionStatus={
                overview?.subscription?.status ?? session.subscriptionStatus ?? null
              }
              isCloudSwitchOn={isCloudSwitchOn}
              unlocked={session.unlocked}
              isSyncBusy={isSyncing || isPlanning}
              isAutoSyncing={isAutoSyncing}
              lastAutoSyncAt={lastAutoSyncAt}
              lastSyncSummary={lastSyncSummary}
              lastSyncError={lastSyncError}
              testingConn={actions.testingConn}
              onToggleCloudSync={(val) => void handleToggleCloudSync(val)}
              onSyncNow={() => void actions.handleManualSync()}
              onTestConn={() => void actions.handleTestConn()}
              onOpenVersions={actions.openVersionsModal}
              onOpenDevices={() => void actions.openDevicesModal()}
            />
            <MobileSyncTrafficSettingsSection variant="card" />
            <OfficialCloudMobileScopeCard colors={colors} mode="official-cloud" />
            <OfficialCloudMobileSupportCard colors={colors} />
          </View>
        )}
      </KeyboardAwareScrollView>
      <OfficialCloudMobileDevicesModal
        visible={actions.devicesVisible}
        devices={actions.devices}
        colors={colors}
        isDark={isDark}
        onClose={() => actions.setDevicesVisible(false)}
        onRevokeDevice={(deviceId, isCurrent) =>
          void actions.handleRevokeDevice(deviceId, isCurrent)
        }
      />
      <OfficialCloudMobileAvatarChoiceModal
        prompt={avatarChoice.prompt}
        colors={colors}
        onUseCloudAvatar={avatarChoice.handleUseCloudAvatar}
        onKeepLocalAvatar={avatarChoice.handleKeepLocalAvatar}
      />
      <OfficialCloudMobileWorkspaceSwitchModal
        prompt={actions.workspaceSwitchPrompt}
        colors={colors}
        onResolve={actions.handleResolveWorkspaceSwitch}
      />
    </StackScreenLayout>
  )
}

const styles = StyleSheet.create({
  flex1: { flex: 1, minWidth: 0 },
  scrollContent: { padding: sharedTokens.spacing.mdTight, paddingBottom: sharedTokens.spacing.xl },
  stack: { gap: sharedTokens.spacing.md },
  caption: { fontSize: mobileTypography.caption.fontSize, lineHeight: 18 }
})
