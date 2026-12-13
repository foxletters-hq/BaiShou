import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  BAISHOU_CLOUD_FALLBACK_PLANS,
  DEFAULT_BAISHOU_CLOUD_API_URL,
  normalizeBaiShouCloudClientErrorMessage,
  shouldPromptPostLoginCloudAvatarChoice,
  type BaiShouCloudAccountOverviewDto,
  type BaiShouCloudKeyEnvelopeStatusDto,
  type BaiShouCloudPlanSpecDto,
  type BaiShouCloudSessionStateDto,
  type BaiShouCloudUserDto,
  type BaiShouCloudWorkspaceSwitchPrompt,
  type S3SyncConfig
} from '@baishou/shared'
import { useUserProfileStore } from '@baishou/store'
import { SettingsPageChrome, useToast } from '@baishou/ui'
import {
  emitDesktopCloudAutoSyncTrigger,
  shouldNotifyDesktopAuthRevokedToast
} from '../../../hooks/official-cloud-sync-guard.helper'
import { BAISHOU_CLOUD_AUTO_SYNC_UPDATED_EVENT } from '../../../hooks/useOrchestratedSync'
import {
  INCREMENTAL_SYNC_CONFIG_CHANGED_EVENT,
  notifyIncrementalSyncConfigChanged,
  notifyOfficialCloudStatusChanged
} from '../../../lib/incremental-sync-config-events'
import {
  applyCloudAvatarToDesktopProfile,
  readDesktopLastSyncedCloudAvatarSig
} from './cloud-avatar-sync.util'
import { subscribeDesktopCloudOrderLifecycle } from './desktop-official-cloud-order-poller'
import { buildOfficialCloudSyncConfigPayload } from './official-cloud-format.util'
import { invokeBaiShouCloudIpc } from './official-cloud-ipc.util'
import { OfficialCloudAccountDeletionSection } from './OfficialCloudAccountDeletionSection'
import { OfficialCloudAccountHeader } from './OfficialCloudAccountHeader'
import {
  OfficialCloudAvatarChoiceModal,
  type CloudAvatarChoicePromptPayload
} from './OfficialCloudAvatarChoiceModal'
import { OfficialCloudLoginView } from './OfficialCloudLoginView'
import { OfficialCloudPlansSection } from './OfficialCloudPlansSection'
import { OfficialCloudQuotaCard } from './OfficialCloudQuotaCard'
import { OfficialCloudSupportCard } from './OfficialCloudSupportCard'
import { OfficialCloudSyncControlSection } from './OfficialCloudSyncControlSection'
import { OfficialCloudWorkspaceSwitchModal } from './OfficialCloudWorkspaceSwitchModal'
import pane from '../components/GeneralSettingsPane.module.css'
import layerStyles from './OfficialCloudLayers.module.css'
import styles from './OfficialCloudSync.module.css'

export const OfficialCloudSyncPage: React.FC = () => {
  const { t } = useTranslation()
  const toast = useToast()
  const tRef = useRef(t)
  const toastRef = useRef(toast)
  tRef.current = t
  toastRef.current = toast

  const [initializing, setInitializing] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [plansModalOpen, setPlansModalOpen] = useState(false)
  const [session, setSession] = useState<BaiShouCloudSessionStateDto | null>(null)
  const [overview, setOverview] = useState<BaiShouCloudAccountOverviewDto | null>(null)
  const [overviewError, setOverviewError] = useState<string | null>(null)
  const [keyStatus, setKeyStatus] = useState<BaiShouCloudKeyEnvelopeStatusDto | null>(null)
  const [plans, setPlans] = useState<BaiShouCloudPlanSpecDto[]>(BAISHOU_CLOUD_FALLBACK_PLANS)
  const [isAutoSyncEnabled, setIsAutoSyncEnabled] = useState(false)
  const [avatarChoicePrompt, setAvatarChoicePrompt] =
    useState<CloudAvatarChoicePromptPayload | null>(null)
  const [workspaceSwitchPrompt, setWorkspaceSwitchPrompt] =
    useState<BaiShouCloudWorkspaceSwitchPrompt | null>(null)
  const pendingPostLoginAvatarCheckRef = useRef(false)
  const refreshingInFlightRef = useRef(false)
  const mountedRef = useRef(true)
  const refreshSeqRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const checkPostLoginAvatarChoice = useCallback(
    async (user: BaiShouCloudUserDto | null | undefined, finalizeIfEmpty: boolean) => {
      if (!pendingPostLoginAvatarCheckRef.current) return
      const cloudAvatarUrl = user?.avatarUrl?.trim() || ''
      if (!cloudAvatarUrl) {
        if (finalizeIfEmpty) {
          pendingPostLoginAvatarCheckRef.current = false
        }
        return
      }

      pendingPostLoginAvatarCheckRef.current = false
      const store = useUserProfileStore.getState()
      if (!store.profile && store.loadProfile) {
        await store.loadProfile()
      }
      const localProfile = useUserProfileStore.getState().profile
      const shouldPrompt = shouldPromptPostLoginCloudAvatarChoice({
        userId: user?.id,
        cloudAvatarUrl,
        localAvatarPath: localProfile?.avatarPath,
        lastSyncedSignature: readDesktopLastSyncedCloudAvatarSig()
      })
      if (shouldPrompt) {
        setAvatarChoicePrompt({
          userId: user?.id ?? null,
          cloudAvatarUrl,
          cloudAccountName: user?.nickname?.trim() || user?.email?.trim() || null,
          localAvatarPath: localProfile?.avatarPath ?? null,
          localNickname: localProfile?.nickname ?? null
        })
      }
    },
    []
  )

  const syncLocalSwitchState = useCallback(async () => {
    try {
      const cfg = (await window.api.incrementalSync.getConfig()) as S3SyncConfig | null
      setIsAutoSyncEnabled(Boolean(cfg?.target === 'baishou-cloud' && cfg?.enabled))
      return cfg
    } catch {
      return null
    }
  }, [])

  const refreshLoggedInConsole = useCallback(
    async (opts?: { manual?: boolean; initialSession?: BaiShouCloudSessionStateDto }) => {
      if (opts?.manual && refreshingInFlightRef.current) return
      refreshingInFlightRef.current = true
      const reqId = ++refreshSeqRef.current
      setRefreshing(true)
      try {
        const latestSession =
          opts?.initialSession ?? (await window.api.baishouCloud.getSessionState())
        if (!mountedRef.current || reqId !== refreshSeqRef.current) return
        setSession(latestSession)
        if (!latestSession.loggedIn) {
          setOverview(null)
          setOverviewError(null)
          setKeyStatus(null)
          setIsAutoSyncEnabled(false)
          return
        }

        const [ovRes, keyRes, plansRes] = await Promise.allSettled([
          window.api.baishouCloud.getAccountOverview(),
          window.api.baishouCloud.getKeyEnvelopeStatus(),
          window.api.baishouCloud.getPlans()
        ])
        if (!mountedRef.current || reqId !== refreshSeqRef.current) return

        const postSession = await window.api.baishouCloud.getSessionState()
        if (!mountedRef.current || reqId !== refreshSeqRef.current || !postSession.loggedIn) {
          return
        }

        const nextOverview = ovRes.status === 'fulfilled' ? ovRes.value : null
        const nextKeyStatus = keyRes.status === 'fulfilled' ? keyRes.value : null
        if (nextOverview) {
          setOverview(nextOverview)
          setOverviewError(null)
          if (opts?.manual) {
            toastRef.current.showSuccess(tRef.current('official_cloud.toast_overview_refreshed'))
          }
        } else if (ovRes.status === 'rejected') {
          const errText = normalizeBaiShouCloudClientErrorMessage(
            ovRes.reason,
            tRef.current('official_cloud.toast_refresh_failed')
          )
          setOverviewError(errText)
          if (opts?.manual) {
            toastRef.current.showError(errText)
          }
        }
        if (nextKeyStatus) setKeyStatus(nextKeyStatus)
        if (plansRes.status === 'fulfilled' && plansRes.value.length > 0) {
          setPlans(plansRes.value)
        }

        setSession(postSession)
        const switchPrompt = await invokeBaiShouCloudIpc<BaiShouCloudWorkspaceSwitchPrompt | null>(
          'inspectWorkspaceBinding',
          'baishouCloud:inspectWorkspaceBinding'
        ).catch(() => null)
        if (!mountedRef.current || reqId !== refreshSeqRef.current) return
        setWorkspaceSwitchPrompt(switchPrompt)

        await checkPostLoginAvatarChoice(nextOverview?.user ?? postSession.user, true)
        if (!mountedRef.current || reqId !== refreshSeqRef.current) return

        const cfg = await syncLocalSwitchState()
        if (!mountedRef.current || reqId !== refreshSeqRef.current) return
        const unlockedNow = Boolean(nextKeyStatus?.unlocked || postSession.unlocked)
        const activeSubNow =
          (nextOverview?.subscription?.status ?? postSession.subscriptionStatus) === 'active'
        const selfHostedActivelyOn = Boolean(
          cfg?.enabled && (cfg.target === 's3' || cfg.target === 'webdav')
        )

        // #24: 开通有效套餐且已验证加密密码时，若用户未主动关闭、未启用自建存储且无跨账号目录冲突，默认自动开启无感云同步
        let autoEnabledSyncNow = false
        if (
          !switchPrompt?.required &&
          activeSubNow &&
          unlockedNow &&
          !postSession.userExplicitlyDisabledSync &&
          !selfHostedActivelyOn &&
          !(cfg?.target === 'baishou-cloud' && cfg?.enabled)
        ) {
          const autoPayload = buildOfficialCloudSyncConfigPayload(
            cfg,
            true,
            postSession.apiBaseUrl || DEFAULT_BAISHOU_CLOUD_API_URL,
            postSession.user?.id
          )
          try {
            await window.api.incrementalSync.updateConfig(autoPayload)
            autoEnabledSyncNow = true
            if (mountedRef.current && reqId === refreshSeqRef.current) {
              setIsAutoSyncEnabled(true)
            }
          } catch {
            // ignore auto-enable write error
          }
        }

        notifyIncrementalSyncConfigChanged()
        notifyOfficialCloudStatusChanged()
        if (autoEnabledSyncNow) {
          emitDesktopCloudAutoSyncTrigger('cloud-sync-enabled')
        }
      } finally {
        if (reqId === refreshSeqRef.current) {
          refreshingInFlightRef.current = false
          if (mountedRef.current) setRefreshing(false)
        }
      }
    },
    [checkPostLoginAvatarChoice, syncLocalSwitchState]
  )

  const handleRefreshConsole = useCallback(() => {
    void refreshLoggedInConsole()
  }, [refreshLoggedInConsole])

  const handleManualRefreshConsole = useCallback(() => {
    void refreshLoggedInConsole({ manual: true })
  }, [refreshLoggedInConsole])

  const handleAuthenticated = useCallback(
    (nextState: BaiShouCloudSessionStateDto) => {
      pendingPostLoginAvatarCheckRef.current = true
      setSession(nextState)
      void checkPostLoginAvatarChoice(nextState.user, false)
      void refreshLoggedInConsole({ initialSession: nextState })
    },
    [checkPostLoginAvatarChoice, refreshLoggedInConsole]
  )

  const handleLoggedOut = useCallback((nextState: BaiShouCloudSessionStateDto) => {
    refreshSeqRef.current += 1
    refreshingInFlightRef.current = false
    setRefreshing(false)
    pendingPostLoginAvatarCheckRef.current = false
    setAvatarChoicePrompt(null)
    setWorkspaceSwitchPrompt(null)
    setSession(nextState)
    setOverview(null)
    setOverviewError(null)
    setKeyStatus(null)
    setIsAutoSyncEnabled(false)
    notifyIncrementalSyncConfigChanged()
    notifyOfficialCloudStatusChanged()
  }, [])

  const handleUseCloudAvatarChoice = useCallback(async () => {
    if (!avatarChoicePrompt) return
    try {
      await applyCloudAvatarToDesktopProfile({
        userId: avatarChoicePrompt.userId,
        cloudAvatarUrl: avatarChoicePrompt.cloudAvatarUrl
      })
      setAvatarChoicePrompt(null)
      toastRef.current.showSuccess(tRef.current('official_cloud.avatar_choice_applied_toast'))
    } catch {
      toastRef.current.showError(tRef.current('settings.profile_cloud_avatar_apply_failed'))
    }
  }, [avatarChoicePrompt])

  const handleKeepLocalAvatarChoice = useCallback(() => {
    setAvatarChoicePrompt(null)
  }, [])

  const handleOpenPlansModal = useCallback(() => {
    setPlansModalOpen(true)
  }, [])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      let initialSession: BaiShouCloudSessionStateDto | null = null
      try {
        initialSession = await window.api.baishouCloud.getSessionState()
        if (cancelled) return
        setSession(initialSession)
      } finally {
        if (!cancelled) setInitializing(false)
      }
      if (!cancelled && initialSession?.loggedIn) {
        void syncLocalSwitchState()
        void refreshLoggedInConsole({ initialSession })
      }
    })()

    const unsubscribe = window.api.baishouCloud.onAuthRevoked?.(() => {
      if (cancelled) return
      refreshSeqRef.current += 1
      refreshingInFlightRef.current = false
      setRefreshing(false)
      if (shouldNotifyDesktopAuthRevokedToast()) {
        toastRef.current.showError(tRef.current('official_cloud.toast_auth_revoked'))
      }
      setOverview(null)
      setKeyStatus(null)
      setIsAutoSyncEnabled(false)
      void window.api.baishouCloud.getSessionState().then((s) => {
        if (!cancelled) setSession(s)
      })
      notifyIncrementalSyncConfigChanged()
    })

    const handleSyncCfgChanged = () => {
      void syncLocalSwitchState()
    }

    const handleAutoSynced = (e: Event) => {
      const detail = (e as CustomEvent<{ lastSyncedAt?: string }>).detail
      if (detail?.lastSyncedAt) {
        setSession((prev) => (prev ? { ...prev, lastSyncedAt: detail.lastSyncedAt } : prev))
      }
    }

    const unsubPaidLifecycle = subscribeDesktopCloudOrderLifecycle((event) => {
      if (event.type === 'paid' && !cancelled) {
        void refreshLoggedInConsole()
      }
    })

    window.addEventListener(INCREMENTAL_SYNC_CONFIG_CHANGED_EVENT, handleSyncCfgChanged)
    window.addEventListener(BAISHOU_CLOUD_AUTO_SYNC_UPDATED_EVENT, handleAutoSynced)

    return () => {
      cancelled = true
      unsubPaidLifecycle()
      if (typeof unsubscribe === 'function') unsubscribe()
      window.removeEventListener(INCREMENTAL_SYNC_CONFIG_CHANGED_EVENT, handleSyncCfgChanged)
      window.removeEventListener(BAISHOU_CLOUD_AUTO_SYNC_UPDATED_EVENT, handleAutoSynced)
    }
  }, [refreshLoggedInConsole, syncLocalSwitchState])

  const isLoggedIn = Boolean(session?.loggedIn)
  const isKeyUnlocked = Boolean(keyStatus?.unlocked || session?.unlocked)

  return (
    <SettingsPageChrome title={t('settings.official_cloud_sync', '官方云同步')}>
      <div className={layerStyles.pageContainer}>
        {initializing ? (
          <div className={styles.loadingBox}>
            {t('official_cloud.loading_state', '正在读取官方云同步状态…')}
          </div>
        ) : !isLoggedIn ? (
          <>
            <OfficialCloudLoginView
              initialApiBaseUrl={session?.apiBaseUrl || DEFAULT_BAISHOU_CLOUD_API_URL}
              onAuthenticated={handleAuthenticated}
            />
            <OfficialCloudSupportCard />
          </>
        ) : (
          <>
            {/* Top: Cloud Account Identity, Membership Plaque & Clean 3-Column Quota */}
            <div className={layerStyles.layerBlock}>
              <div className={pane.sectionLabelRow}>
                <h3 className={pane.sectionLabel}>
                  {t('official_cloud.account_section_title', '云端账户与会员身份')}
                </h3>
              </div>

              <section className={pane.cardSection}>
                <div className={layerStyles.overviewCardInner}>
                  <OfficialCloudAccountHeader
                    embedded
                    session={session!}
                    overview={overview}
                    overviewError={overviewError}
                    plans={plans}
                    keyStatus={keyStatus}
                    isAutoSyncEnabled={isAutoSyncEnabled}
                    refreshing={refreshing}
                    onRefreshAll={handleRefreshConsole}
                    onManualRefresh={handleManualRefreshConsole}
                    onLoggedOut={handleLoggedOut}
                    onScrollToPlans={handleOpenPlansModal}
                  />

                  <OfficialCloudQuotaCard embedded overview={overview} plans={plans} />

                  <OfficialCloudAccountDeletionSection
                    user={overview?.user ?? session?.user}
                    apiBaseUrl={session?.apiBaseUrl || DEFAULT_BAISHOU_CLOUD_API_URL}
                    onStateChanged={handleRefreshConsole}
                  />
                </div>
              </section>
            </div>

            {/* Middle (Core Focus): Seamless Auto-Sync Control, 2x2 Value Grid & Scope */}
            <OfficialCloudSyncControlSection
              session={session!}
              subscriptionStatus={overview?.subscription?.status ?? session?.subscriptionStatus}
              keyStatus={keyStatus}
              isKeyUnlocked={isKeyUnlocked}
              onCurrentDeviceRevoked={handleRefreshConsole}
              onAfterSyncCompleted={handleRefreshConsole}
            />

            {/* Subscription Plans & Redeem Code Modal (opened via CTA in AccountHeader) */}
            <OfficialCloudPlansSection
              isOpen={plansModalOpen}
              onClose={() => setPlansModalOpen(false)}
              plans={plans}
              overview={overview}
              isKeyUnlocked={isKeyUnlocked}
              onSubscriptionUpdated={handleRefreshConsole}
            />

            {/* Bottom: Official Support & Contact Footer */}
            <OfficialCloudSupportCard />
          </>
        )}
      </div>

      <OfficialCloudAvatarChoiceModal
        prompt={avatarChoicePrompt}
        onUseCloudAvatar={handleUseCloudAvatarChoice}
        onKeepLocalAvatar={handleKeepLocalAvatarChoice}
      />

      <OfficialCloudWorkspaceSwitchModal
        prompt={workspaceSwitchPrompt}
        onResolved={() => {
          setWorkspaceSwitchPrompt(null)
          void refreshLoggedInConsole()
        }}
      />
    </SettingsPageChrome>
  )
}
