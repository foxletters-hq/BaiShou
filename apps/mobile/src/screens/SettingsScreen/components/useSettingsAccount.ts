import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'expo-router'
import { useThrottledFocusRefresh } from '../../../hooks/useThrottledFocusRefresh'
import { useTranslation } from 'react-i18next'
import i18n from 'i18next'
import { setGlobalFontScale, useNativeToast, type UserProfileConfig } from '@baishou/ui/native'
import { PRESET_THEME_COLORS } from '@baishou/ui/theme/preset-theme-colors'
import {
  DEFAULT_USER_PROFILE,
  deriveLegacyVaultId,
  GRAPH_SELF_NAME_CONFIGURED_SETTINGS_KEY,
  getUserProfileFromSettings,
  normalizeGraphAwakenNickname,
  normalizeUiFontSizeLevel,
  uiFontSizeScaleFromLevel,
  saveUserProfileToSettings,
  UI_FONT_SIZE_LEVEL_DEFAULT,
  USER_PROFILE_SETTINGS_KEY,
  withSummaryPromptLocaleFromUi,
  type SummaryConfig,
  type UserProfile
} from '@baishou/shared'
import { useBaishou } from '../../../providers/BaishouProvider'
import { resolveMobileThemePreferenceFromSettings } from '../../../providers/NativeAppThemeBridge'
import { getAgentDbRuntime } from '../../../services/mobile-agent-db-runtime-ref'
import { syncMobileSelfPersonNodeOnRename } from '../../../services/mobile-graph.service'
import { notifyThemeRefresh, subscribeThemeRefresh } from '../../../lib/theme-events'
import { subscribeUserProfileRefresh } from '../../../lib/user-profile-refresh-signal'
import { resolveUserAvatarForMobileUi } from '../../../lib/user-avatar-display.util'
import {
  emitDomainMutation,
  ensureDefaultLatteAssistant,
  syncDefaultLatteAssistantLocale
} from '@baishou/core-mobile'
import { resolveAppUiLanguage } from '../../../lib/device-locale'
import type { SettingsProfileSavePayload } from './SettingsProfileHeader'
import {
  notifyAgentProfileRefresh,
  resolveInitialSettingsAccountProfile,
  type SettingsAccountProfileState
} from './settings-account-profile.util'
import { isPendingLocalAvatar } from './settings-account-avatar.util'
import { useSettingsChatBackground } from './useSettingsChatBackground'
import { useSettingsCloudAvatar } from './useSettingsCloudAvatar'
import { useSettingsVaults } from './useSettingsVaults'

export function useSettingsAccount() {
  const { t } = useTranslation()
  const router = useRouter()
  const { services, dbReady, vaultRevision, vaultSwitching } = useBaishou()
  const toast = useNativeToast()
  const accountLoadGenRef = useRef(0)
  const settingsWriteQueueRef = useRef<Promise<void>>(Promise.resolve())
  const suppressSelfThemeRefreshRef = useRef(false)
  const suppressSelfProfileRefreshRef = useRef(false)
  const {
    vaults,
    activeVault,
    loadVaults,
    handleSwitchVault,
    handleDeleteVault,
    handleCreateVault
  } = useSettingsVaults(services, dbReady, toast, t, vaultSwitching)

  const [themeMode, setThemeMode] = useState<'system' | 'light' | 'dark'>('system')
  const [seedColor, setSeedColor] = useState<string>(PRESET_THEME_COLORS[0])
  const [language, setLanguage] = useState('system')
  const [fontSizeLevel, setFontSizeLevel] = useState(UI_FONT_SIZE_LEVEL_DEFAULT)
  const [profile, setProfile] = useState<SettingsAccountProfileState>(
    resolveInitialSettingsAccountProfile
  )
  const [identityProfile, setIdentityProfile] = useState<UserProfileConfig>({
    nickname: DEFAULT_USER_PROFILE.nickname,
    activePersonaId: DEFAULT_USER_PROFILE.activePersonaId,
    personas: DEFAULT_USER_PROFILE.personas
  })

  const chatBg = useSettingsChatBackground({ services, dbReady, vaultRevision, t, toast })
  const { syncChatBackgroundFromProfile } = chatBg

  const handleCloudAvatarApplied = useCallback((importedAvatarPath: string) => {
    setProfile((prev) => ({ ...prev, avatarPath: importedAvatarPath }))
    setIdentityProfile((prev) => ({ ...prev, avatarPath: importedAvatarPath }))
  }, [])

  const { cloudAccountAvatar, refreshCloudAvatarState } = useSettingsCloudAvatar({
    services,
    dbReady,
    t,
    toast,
    onAvatarApplied: handleCloudAvatarApplied
  })

  const loadAccountSettings = useCallback(async () => {
    if (!dbReady || !services) return
    const loadGen = ++accountLoadGenRef.current
    try {
      const settings =
        (await services.settingsManager.get<Record<string, unknown>>('settings')) || {}
      if (loadGen !== accountLoadGenRef.current) return

      const resolvedTheme = resolveMobileThemePreferenceFromSettings(settings)
      const nextThemeMode = resolvedTheme.themeMode
      const nextSeedColor = resolvedTheme.seedColor ?? PRESET_THEME_COLORS[0]
      const nextLanguage =
        typeof settings.language === 'string' && settings.language.trim()
          ? settings.language.trim()
          : 'system'
      const nextFontSizeLevel = normalizeUiFontSizeLevel(settings.fontSizeLevel)

      const userProfile = await getUserProfileFromSettings(services.settingsManager)
      if (loadGen !== accountLoadGenRef.current) return

      if (userProfile.avatarPath) {
        await resolveUserAvatarForMobileUi(
          userProfile.avatarPath,
          services.attachmentManager,
          services.fileSystem
        )
      }
      if (loadGen !== accountLoadGenRef.current) return

      setThemeMode((prev) => (prev === nextThemeMode ? prev : nextThemeMode))
      setSeedColor((prev) => (prev === nextSeedColor ? prev : nextSeedColor))
      setFontSizeLevel((prev) => (prev === nextFontSizeLevel ? prev : nextFontSizeLevel))
      setLanguage((prev) => (prev === nextLanguage ? prev : nextLanguage))

      const nextNickname = userProfile.nickname || ''
      const nextAvatarPath = userProfile.avatarPath
      const nextBirthday = userProfile.birthday ?? null
      const nextGender = userProfile.gender ?? null
      const nextCustomGender = userProfile.customGender ?? null
      const nextShowIdentityInProfile = userProfile.showIdentityInProfile ?? true
      const nextShareIdentityWithCompanion = userProfile.shareIdentityWithCompanion ?? true
      setProfile((prev) =>
        prev.nickname === nextNickname &&
        prev.avatarPath === nextAvatarPath &&
        prev.birthday === nextBirthday &&
        prev.gender === nextGender &&
        prev.customGender === nextCustomGender &&
        prev.showIdentityInProfile === nextShowIdentityInProfile &&
        prev.shareIdentityWithCompanion === nextShareIdentityWithCompanion
          ? prev
          : {
              nickname: nextNickname,
              avatarPath: nextAvatarPath,
              birthday: nextBirthday,
              gender: nextGender,
              customGender: nextCustomGender,
              showIdentityInProfile: nextShowIdentityInProfile,
              shareIdentityWithCompanion: nextShareIdentityWithCompanion
            }
      )
      syncChatBackgroundFromProfile(userProfile)
      const nextIdentityNickname = userProfile.nickname || ''
      const nextIdentityAvatarPath = userProfile.avatarPath ?? undefined
      const nextActivePersonaId = userProfile.activePersonaId
      const nextPersonasJson = JSON.stringify(userProfile.personas ?? null)
      const nextRecentPersonaIdsJson = JSON.stringify(userProfile.recentPersonaIds ?? null)
      setIdentityProfile((prev) =>
        prev.nickname === nextIdentityNickname &&
        prev.avatarPath === nextIdentityAvatarPath &&
        prev.activePersonaId === nextActivePersonaId &&
        JSON.stringify(prev.personas ?? null) === nextPersonasJson &&
        JSON.stringify(prev.recentPersonaIds ?? null) === nextRecentPersonaIdsJson
          ? prev
          : {
              nickname: nextIdentityNickname,
              avatarPath: nextIdentityAvatarPath,
              activePersonaId: nextActivePersonaId,
              personas: userProfile.personas,
              recentPersonaIds: userProfile.recentPersonaIds
            }
      )
    } catch (e) {
      console.warn('[AppearanceLang] load:failed', e)
    }
  }, [dbReady, services, syncChatBackgroundFromProfile])

  const refreshAccountOnFocus = useCallback(() => {
    void loadAccountSettings()
    void loadVaults()
    void refreshCloudAvatarState()
  }, [loadAccountSettings, loadVaults, refreshCloudAvatarState])

  useEffect(() => {
    void loadAccountSettings()
    void loadVaults()
  }, [loadAccountSettings, loadVaults, vaultRevision, vaultSwitching])

  useEffect(() => {
    if (!dbReady || !services) return
    const unsubTheme = subscribeThemeRefresh(() => {
      if (suppressSelfThemeRefreshRef.current) return
      void loadAccountSettings()
    })
    const unsubProfile = subscribeUserProfileRefresh(() => {
      if (suppressSelfProfileRefreshRef.current) return
      void loadAccountSettings()
    })
    return () => {
      unsubTheme()
      unsubProfile()
    }
  }, [dbReady, services, loadAccountSettings])

  useThrottledFocusRefresh(refreshAccountOnFocus)

  const emitThemeRefreshFromSelf = () => {
    suppressSelfThemeRefreshRef.current = true
    try {
      notifyThemeRefresh()
    } finally {
      suppressSelfThemeRefreshRef.current = false
    }
  }

  const emitProfileRefreshFromSelf = () => {
    suppressSelfProfileRefreshRef.current = true
    try {
      notifyAgentProfileRefresh()
    } finally {
      suppressSelfProfileRefreshRef.current = false
    }
  }

  const enqueueSettingsWrite = (task: () => Promise<void>): Promise<void> => {
    const next = settingsWriteQueueRef.current.catch(() => undefined).then(task)
    settingsWriteQueueRef.current = next
    return next
  }

  const handleSaveProfile = async (newProfile: SettingsProfileSavePayload) => {
    if (!services || !dbReady) return
    try {
      const globalRaw =
        await services.settingsManager.getGlobal<UserProfile>(USER_PROFILE_SETTINGS_KEY)
      const userProfile =
        globalRaw?.personas && Object.keys(globalRaw.personas).length > 0
          ? globalRaw
          : await getUserProfileFromSettings(services.settingsManager)
      let avatarPath = newProfile.avatarPath ?? userProfile.avatarPath
      const pendingAvatarUri = newProfile.avatarPath
      if (isPendingLocalAvatar(pendingAvatarUri)) {
        const importedPath = await services.attachmentManager.importAvatar(
          pendingAvatarUri,
          'user_avatar',
          newProfile.avatarSourceByteSize
        )
        avatarPath = importedPath
        emitDomainMutation({
          domain: 'settings',
          action: 'update',
          meta: { key: USER_PROFILE_SETTINGS_KEY },
          reason: 'user-avatar-imported'
        })
        await resolveUserAvatarForMobileUi(
          importedPath,
          services.attachmentManager,
          services.fileSystem,
          { forceReload: true }
        )
      }

      const resolvedGender =
        newProfile.gender !== undefined ? newProfile.gender : (userProfile.gender ?? null)
      const resolvedCustomGender =
        resolvedGender === 'other'
          ? newProfile.customGender !== undefined
            ? newProfile.customGender
            : (userProfile.customGender ?? null)
          : null

      const next: UserProfile = {
        ...userProfile,
        nickname: newProfile.nickname,
        birthday:
          newProfile.birthday !== undefined ? newProfile.birthday : (userProfile.birthday ?? null),
        gender: resolvedGender,
        customGender: resolvedCustomGender,
        showIdentityInProfile:
          newProfile.showIdentityInProfile !== undefined
            ? newProfile.showIdentityInProfile
            : (userProfile.showIdentityInProfile ?? true),
        shareIdentityWithCompanion:
          newProfile.shareIdentityWithCompanion !== undefined
            ? newProfile.shareIdentityWithCompanion
            : (userProfile.shareIdentityWithCompanion ?? true),
        avatarPath
      }
      await saveUserProfileToSettings(services.settingsManager, next)
      if (normalizeGraphAwakenNickname(next.nickname)) {
        await services.settingsManager.set(GRAPH_SELF_NAME_CONFIGURED_SETTINGS_KEY, true)
      }
      const runtime = getAgentDbRuntime()
      if (runtime?.drizzleDb) {
        const vaultName = activeVault?.name || 'Personal'
        const vaultId = activeVault?.id?.trim() || deriveLegacyVaultId(vaultName)
        await syncMobileSelfPersonNodeOnRename({
          drizzleDb: runtime.drizzleDb,
          pathService: services.pathService,
          fileSystem: services.fileSystem,
          vaultId,
          vaultDisplayName: vaultName,
          oldName: userProfile.nickname,
          newName: next.nickname
        })
      }
      setProfile({
        nickname: next.nickname,
        avatarPath: next.avatarPath,
        birthday: next.birthday,
        gender: next.gender,
        customGender: next.customGender,
        showIdentityInProfile: next.showIdentityInProfile,
        shareIdentityWithCompanion: next.shareIdentityWithCompanion
      })
      setIdentityProfile((prev) => ({
        ...prev,
        nickname: next.nickname,
        avatarPath: next.avatarPath ?? undefined
      }))
      toast.showSuccess(t('common.save_success'))
      emitProfileRefreshFromSelf()
    } catch {
      toast.showError(t('common.errors.save_failed'))
    }
  }

  const handleIdentityChange = async (newProfile: UserProfileConfig) => {
    if (!services || !dbReady) return
    try {
      setIdentityProfile(newProfile)
      const userProfile = await getUserProfileFromSettings(services.settingsManager)
      const next: UserProfile = {
        ...userProfile,
        nickname: newProfile.nickname,
        avatarPath: newProfile.avatarPath ?? userProfile.avatarPath ?? null,
        personas: newProfile.personas,
        activePersonaId: newProfile.activePersonaId,
        recentPersonaIds: newProfile.recentPersonaIds
      }
      await saveUserProfileToSettings(services.settingsManager, next)
      setProfile((prev) => ({
        ...prev,
        nickname: next.nickname,
        avatarPath: next.avatarPath
      }))
      emitProfileRefreshFromSelf()
    } catch (e) {
      console.error('Save identity failed', e)
    }
  }

  const persistAppearance = async (
    patch: Record<string, unknown>,
    apply: () => void
  ): Promise<void> => {
    if (!services || !dbReady) return
    accountLoadGenRef.current += 1
    apply()
    await enqueueSettingsWrite(async () => {
      try {
        accountLoadGenRef.current += 1
        const settings =
          (await services.settingsManager.get<Record<string, unknown>>('settings')) || {}
        Object.assign(settings, patch)
        await services.settingsManager.set('settings', settings)
        accountLoadGenRef.current += 1
        emitThemeRefreshFromSelf()
      } catch (e) {
        console.error('Save appearance failed', e)
      }
    })
  }

  const handleSaveTheme = async (mode: 'system' | 'light' | 'dark') => {
    await persistAppearance({ themeMode: mode }, () => setThemeMode(mode))
  }

  const handleSeedColorChange = async (color: string) => {
    await persistAppearance({ seedColor: color, themeColor: color }, () => setSeedColor(color))
  }

  const handleFontSizeLevelChange = async (level: number) => {
    const next = normalizeUiFontSizeLevel(level)
    const nextScale = uiFontSizeScaleFromLevel(next)
    setFontSizeLevel(next)
    setGlobalFontScale(nextScale)
    await persistAppearance({ fontSizeLevel: next }, () => setFontSizeLevel(next))
  }

  const handleSaveLanguage = async (lang: string) => {
    if (!services || !dbReady) return
    accountLoadGenRef.current += 1
    setLanguage(lang)
    await enqueueSettingsWrite(async () => {
      try {
        accountLoadGenRef.current += 1
        const settings =
          (await services.settingsManager.get<Record<string, unknown>>('settings')) || {}
        settings.language = lang
        await services.settingsManager.set('settings', settings)
        accountLoadGenRef.current += 1
        setLanguage(lang)
        const resolvedLang = resolveAppUiLanguage(lang, i18n.language)
        await i18n.changeLanguage(resolvedLang)
        await ensureDefaultLatteAssistant(services.assistantManager, resolvedLang)
        await syncDefaultLatteAssistantLocale(services.assistantManager, resolvedLang)
        try {
          const summaryConfig =
            (await services.settingsManager.get<SummaryConfig>('summary_config')) || {}
          const { config: nextSummary, changed } = withSummaryPromptLocaleFromUi(
            summaryConfig,
            resolvedLang
          )
          if (changed) {
            await services.settingsManager.set('summary_config', nextSummary)
          }
        } catch (syncErr) {
          console.warn('[AppearanceLang] summary promptLocale sync failed', syncErr)
        }
      } catch (e) {
        console.error('[AppearanceLang] save:failed', e)
      }
    })
  }

  return {
    accountReady: dbReady && !!services,
    router,
    themeMode,
    seedColor,
    language,
    fontSizeLevel,
    profile,
    identityProfile,
    cloudAccountAvatar,
    vaults,
    activeVault,
    vaultSwitching,
    chatBackgroundPath: chatBg.chatBackgroundPath,
    chatBackgroundBlur: chatBg.chatBackgroundBlur,
    chatBackgroundOverlayOpacity: chatBg.chatBackgroundOverlayOpacity,
    resolvedBackgroundUri: chatBg.resolvedBackgroundUri,
    handleSaveProfile,
    handleIdentityChange,
    handleSwitchVault,
    handleDeleteVault,
    handleCreateVault,
    handleSaveTheme,
    handleSeedColorChange,
    handleSaveLanguage,
    handleFontSizeLevelChange,
    handlePickBackground: chatBg.handlePickBackground,
    handleClearBackground: chatBg.handleClearBackground,
    saveChatBackgroundStyle: chatBg.saveChatBackgroundStyle
  }
}
