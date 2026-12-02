import { create } from 'zustand'
import { persist, devtools } from 'zustand/middleware'
import {
  DEFAULT_NEW_DIARY_FOCUS_FRAGMENT,
  i18n,
  normalizeUiFontSizeLevel,
  resolveAppUiLanguageFromSystemLocale,
  UI_FONT_SIZE_LEVEL_DEFAULT,
  UI_SETTINGS_STORAGE_KEY,
  withSummaryPromptLocaleFromUi,
  type AIProviderConfig,
  type EmojiToolConfig,
  EMOJI_TOOL_CONFIG_UPDATED_EVENT,
  publishPlayfulProcessStatus
} from '@baishou/shared'
import { useAssistantStore } from './assistant.store'
import {
  ALL_SETTINGS_CONFIG_KEYS,
  getConfigKeysForSegment,
  segmentNeedsConfigLoading,
  segmentHasConfigFailure,
  type SettingsConfigKey
} from '../settings-config.loader'
import {
  bumpConfigSnapshotEpoch,
  bumpUiPreferencesEpoch,
  cancelDeferredConfigWarmup,
  hydrateConfigSnapshot,
  hydrateUiPreferencesFromMainSnapshot,
  loadSingleConfigKey,
  scheduleDeferredConfigWarmup
} from './settings.store.hydrate'
import {
  DEFAULT_STORE_DIARY_EDITOR_SHORTCUTS,
  normalizeStoreDiaryEditorShortcuts,
  normalizeStoreShortcutChord,
  syncDiaryEditorShortcutsBridge
} from './diary-editor-shortcuts.util'
import {
  persistMainFeaturePatch,
  resetStoreDiaryHeadingColor,
  setStoreDiaryHeadingColor,
  syncDiaryHeadingColorsBridge
} from './diary-editor-heading-colors.util'
import {
  mergePersistedSettingsState,
  partializeSettingsState,
  persistMainAppSettingsPatch,
  rehydrateSettingsStorage
} from './settings-persist.util'
import type { SettingsStore } from './settings.store.types'

export type {
  StoreDiaryHeadingColorsMap,
  StoreDiaryHeadingLevel
} from './diary-editor-heading-colors.util'

export type {
  AppThemeMode,
  SettingsActions,
  SettingsState,
  SettingsStore
} from './settings.store.types'

export const useSettingsStore = create<SettingsStore>()(
  persist(
    devtools(
      (set, get) => ({
        themeMode: 'system',
        useGlassmorphism: true,
        locale: 'zh',
        themeColor: '#5BA8F5',
        fontSizeLevel: UI_FONT_SIZE_LEVEL_DEFAULT,
        showTopBarVaultSwitcher: false,
        compressImagesOnInsert: true,
        newDiaryFocusFragment: DEFAULT_NEW_DIARY_FOCUS_FRAGMENT,
        diaryEditorShortcuts: { ...DEFAULT_STORE_DIARY_EDITOR_SHORTCUTS },
        headingColors: {},

        providers: [],
        globalModels: null,
        agentBehavior: null,
        ragConfig: null,
        webSearchConfig: null,
        summaryConfig: null,
        toolManagementConfig: null,
        mcpServerConfig: null,
        hotkeyConfig: null,
        cloudSyncConfig: null,

        isLoading: false,
        configHydrated: false,
        loadedConfigKeys: [],
        loadingConfigKeys: [],
        failedConfigKeys: [],

        setThemeMode: (themeMode) => {
          bumpUiPreferencesEpoch()
          set({ themeMode })
          persistMainAppSettingsPatch({ themeMode }, 'themeMode')
        },
        toggleGlassmorphism: (useGlassmorphism) => {
          bumpUiPreferencesEpoch()
          const next = Boolean(useGlassmorphism)
          set({ useGlassmorphism: next })
          persistMainAppSettingsPatch({ useGlassmorphism: next }, 'useGlassmorphism')
        },
        setThemeColor: (themeColor) => {
          bumpUiPreferencesEpoch()
          set({ themeColor })
          persistMainAppSettingsPatch({ themeColor, seedColor: themeColor }, 'themeColor')
        },
        setFontSizeLevel: (level) => {
          bumpUiPreferencesEpoch()
          const normalized = normalizeUiFontSizeLevel(level)
          set({ fontSizeLevel: normalized })
          persistMainAppSettingsPatch({ fontSizeLevel: normalized }, 'fontSizeLevel')
        },
        setShowTopBarVaultSwitcher: (showTopBarVaultSwitcher) => {
          bumpUiPreferencesEpoch()
          const next = Boolean(showTopBarVaultSwitcher)
          set({ showTopBarVaultSwitcher: next })
          persistMainAppSettingsPatch({ showTopBarVaultSwitcher: next }, 'showTopBarVaultSwitcher')
        },
        setCompressImagesOnInsert: (enabled) => {
          bumpUiPreferencesEpoch()
          const next = Boolean(enabled)
          set({ compressImagesOnInsert: next })
          persistMainFeaturePatch({ compressImagesOnInsert: next }, 'compressImagesOnInsert')
        },
        setNewDiaryFocusFragment: (enabled) => {
          bumpUiPreferencesEpoch()
          const next = Boolean(enabled)
          set({ newDiaryFocusFragment: next })
          persistMainFeaturePatch({ newDiaryFocusFragment: next }, 'newDiaryFocusFragment')
        },
        setDiaryEditorShortcut: (actionId, chord) => {
          const normalizedChord = normalizeStoreShortcutChord(chord)
          if (!normalizedChord) return
          bumpUiPreferencesEpoch()
          const next = normalizeStoreDiaryEditorShortcuts({
            ...get().diaryEditorShortcuts,
            [actionId]: normalizedChord
          })
          set({ diaryEditorShortcuts: next })
          syncDiaryEditorShortcutsBridge(next, true)
        },
        resetDiaryEditorShortcut: (actionId) => {
          bumpUiPreferencesEpoch()
          const next = normalizeStoreDiaryEditorShortcuts({
            ...get().diaryEditorShortcuts,
            [actionId]: DEFAULT_STORE_DIARY_EDITOR_SHORTCUTS[actionId]
          })
          set({ diaryEditorShortcuts: next })
          syncDiaryEditorShortcutsBridge(next, true)
        },
        resetAllDiaryEditorShortcuts: () => {
          bumpUiPreferencesEpoch()
          const next = { ...DEFAULT_STORE_DIARY_EDITOR_SHORTCUTS }
          set({ diaryEditorShortcuts: next })
          syncDiaryEditorShortcutsBridge(next, true)
        },
        setDiaryHeadingColor: (level, color) => {
          bumpUiPreferencesEpoch()
          const next = setStoreDiaryHeadingColor(get().headingColors, level, color)
          set({ headingColors: next })
          syncDiaryHeadingColorsBridge(next, true)
        },
        resetDiaryHeadingColor: (level) => {
          bumpUiPreferencesEpoch()
          const next = resetStoreDiaryHeadingColor(get().headingColors, level)
          set({ headingColors: next })
          syncDiaryHeadingColorsBridge(next, true)
        },
        resetAllDiaryHeadingColors: () => {
          bumpUiPreferencesEpoch()
          set({ headingColors: {} })
          syncDiaryHeadingColorsBridge({}, true)
        },
        setLocale: (locale) => {
          bumpUiPreferencesEpoch()
          set({ locale })
          const resolvedUi =
            locale === 'system' ? resolveAppUiLanguageFromSystemLocale(navigator.language) : locale
          i18n.changeLanguage(resolvedUi)
          const summaryConfig = get().summaryConfig
          if (summaryConfig) {
            const { config: nextSummary, changed } = withSummaryPromptLocaleFromUi(
              summaryConfig,
              resolvedUi
            )
            if (changed) {
              void get().setSummaryConfig(nextSummary)
            }
          }

          persistMainAppSettingsPatch({ language: locale }, 'UI language')
          persistMainFeaturePatch({ language: locale }, 'UI language')

          if (typeof window !== 'undefined' && (window as any).api?.ensureDefaultLatteAssistant) {
            void (window as any).api
              .ensureDefaultLatteAssistant(resolvedUi)
              .then(() => (window as any).api.syncDefaultLatteLocale(resolvedUi))
              .then(() => useAssistantStore.getState().fetchAssistants())
              .catch((e: unknown) => console.warn('Failed to sync default Latte locale', e))
          }
        },

        loadConfig: async (options?: { force?: boolean }) => {
          const { loadedConfigKeys } = get()
          const allLoaded =
            loadedConfigKeys.length >= ALL_SETTINGS_CONFIG_KEYS.length &&
            ALL_SETTINGS_CONFIG_KEYS.every((key) => loadedConfigKeys.includes(key))
          if (allLoaded && !options?.force) {
            return
          }

          if (options?.force) {
            await get().reloadConfigKeys([...ALL_SETTINGS_CONFIG_KEYS])
            return
          }

          const missing = ALL_SETTINGS_CONFIG_KEYS.filter((key) => !loadedConfigKeys.includes(key))
          if (missing.length === 0) return

          await get().ensureConfigKeys(missing, { trackGlobalLoading: true })
        },

        reloadConfigKeys: async (keys: SettingsConfigKey[]) => {
          const uniqueKeys = [...new Set(keys)]
          if (uniqueKeys.length === 0) return

          bumpConfigSnapshotEpoch()
          set((state) => ({
            isLoading: false,
            loadingConfigKeys: [],
            failedConfigKeys: state.failedConfigKeys.filter((key) => !uniqueKeys.includes(key)),
            loadedConfigKeys: state.loadedConfigKeys.filter((key) => !uniqueKeys.includes(key))
          }))

          await hydrateConfigSnapshot(uniqueKeys, get, set, { force: true })
        },

        hydrateUiPreferencesFromMain: async () => {
          return hydrateUiPreferencesFromMainSnapshot(get, set)
        },

        refreshSettingsAfterSync: async () => {
          cancelDeferredConfigWarmup()
          await Promise.all([
            get().reloadConfigKeys([...ALL_SETTINGS_CONFIG_KEYS]),
            get().hydrateUiPreferencesFromMain()
          ])
        },

        ensureConfigForSegment: async (segment: string) => {
          const keys = getConfigKeysForSegment(segment)
          if (keys.length === 0) return

          const { loadedConfigKeys, failedConfigKeys } = get()
          const missing = keys.filter(
            (key) => !loadedConfigKeys.includes(key) || failedConfigKeys.includes(key)
          )
          if (missing.length === 0) return

          await hydrateConfigSnapshot(missing, get, set)
        },

        retryConfigForSegment: async (segment: string) => {
          const keys = getConfigKeysForSegment(segment)
          if (keys.length === 0) return

          set({
            failedConfigKeys: get().failedConfigKeys.filter((key) => !keys.includes(key)),
            loadedConfigKeys: get().loadedConfigKeys.filter((key) => !keys.includes(key))
          })

          await hydrateConfigSnapshot(keys, get, set)
        },

        isSegmentConfigReady: (segment: string) => {
          return !segmentNeedsConfigLoading(segment, get().loadedConfigKeys)
        },

        isSegmentConfigFailed: (segment: string) => {
          const { failedConfigKeys, loadingConfigKeys } = get()
          const required = getConfigKeysForSegment(segment)
          if (required.length === 0) return false
          if (required.some((key) => loadingConfigKeys.includes(key))) return false
          return segmentHasConfigFailure(segment, failedConfigKeys)
        },

        resetSettingsConfigCache: () => {
          bumpConfigSnapshotEpoch()
          bumpUiPreferencesEpoch()
          cancelDeferredConfigWarmup()
          set(() => ({
            loadedConfigKeys: [],
            loadingConfigKeys: [],
            failedConfigKeys: [],
            configHydrated: false,
            isLoading: false,
            providers: [],
            globalModels: null,
            agentBehavior: null,
            ragConfig: null,
            webSearchConfig: null,
            summaryConfig: null,
            toolManagementConfig: null,
            mcpServerConfig: null,
            hotkeyConfig: null,
            cloudSyncConfig: null
          }))
        },

        ensureConfigKeys: async (
          keys: SettingsConfigKey[],
          options?: { trackGlobalLoading?: boolean }
        ) => {
          const uniqueKeys = [...new Set(keys)]
          const toLoad = uniqueKeys.filter((key) => !get().loadedConfigKeys.includes(key))
          if (toLoad.length === 0) return

          await Promise.all(toLoad.map((key) => loadSingleConfigKey(key, get, set, options)))
        },

        scheduleDeferredConfigWarmup: () => {
          scheduleDeferredConfigWarmup(get, set)
        },

        cancelDeferredConfigWarmup: () => {
          cancelDeferredConfigWarmup()
        },

        setProviders: async (providers) => {
          set({ providers })
          if (typeof window !== 'undefined' && (window as any).api?.settings) {
            await (window as any).api.settings.setProviders(providers)
            const updatedGlobalModels = await (window as any).api.settings.getGlobalModels()
            if (updatedGlobalModels) set({ globalModels: updatedGlobalModels })
          }
        },

        patchProvider: async (providerId, updates) => {
          if (typeof window !== 'undefined' && (window as any).api?.settings?.patchProvider) {
            const fieldMap: ReadonlyArray<[keyof AIProviderConfig, string]> = [
              ['name', 'name'],
              ['type', 'type'],
              ['isSystem', 'isSystem'],
              ['sortOrder', 'sortOrder'],
              ['isEnabled', 'enabled'],
              ['apiKey', 'apiKey'],
              ['baseUrl', 'apiBaseUrl'],
              ['models', 'models'],
              ['enabledModels', 'enabledModels'],
              ['defaultDialogueModel', 'defaultDialogueModel'],
              ['defaultNamingModel', 'defaultNamingModel']
            ]
            const patch: Record<string, unknown> = {}
            for (const [srcKey, targetKey] of fieldMap) {
              if (updates[srcKey] !== undefined) patch[targetKey] = updates[srcKey]
            }
            if (Object.keys(patch).length === 0) return

            await (window as any).api.settings.patchProvider(providerId, patch)
            const refreshed = await (window as any).api.settings.getProviders()
            set({ providers: refreshed || [] })
            const updatedGlobalModels = await (window as any).api.settings.getGlobalModels()
            if (updatedGlobalModels) set({ globalModels: updatedGlobalModels })
          }
        },

        updateProvider: async (provider) => {
          await get().patchProvider(provider.id, provider)
        },

        toggleProvider: async (id, isEnabled) => {
          const { providers, updateProvider } = get()
          const provider = providers.find((p: AIProviderConfig) => p.id === id)
          if (provider) {
            await updateProvider({ ...provider, isEnabled })
          }
        },

        setGlobalModels: async (config) => {
          set({ globalModels: config })
          if (typeof window !== 'undefined' && (window as any).api?.settings) {
            await (window as any).api.settings.setGlobalModels(config)
          }
        },

        patchGlobalModels: async (patch) => {
          const prev = get().globalModels
          if (prev) {
            set({ globalModels: { ...prev, ...patch } })
          }
          if (typeof window !== 'undefined' && (window as any).api?.settings?.patchGlobalModels) {
            const effective = await (window as any).api.settings.patchGlobalModels(patch)
            if (effective) {
              set({ globalModels: effective })
            }
          } else if (prev && typeof window !== 'undefined' && (window as any).api?.settings) {
            await (window as any).api.settings.setGlobalModels({ ...prev, ...patch })
          }
        },

        setAgentBehaviorConfig: async (config) => {
          set({ agentBehavior: config })
          if (typeof window !== 'undefined' && (window as any).api?.settings) {
            await (window as any).api.settings.setAgentBehaviorConfig(config)
          }
        },

        setRagConfig: async (config) => {
          set({ ragConfig: config })
          if (typeof window !== 'undefined' && (window as any).api?.settings) {
            await (window as any).api.settings.setRagConfig(config)
          }
        },

        setWebSearchConfig: async (config) => {
          set({ webSearchConfig: config })
          if (typeof window !== 'undefined' && (window as any).api?.settings) {
            await (window as any).api.settings.setWebSearchConfig(config)
          }
        },

        setSummaryConfig: async (config) => {
          set({ summaryConfig: config })
          if (typeof window !== 'undefined' && (window as any).api?.settings) {
            await (window as any).api.settings.setSummaryConfig(config)
          }
        },

        setToolManagementConfig: async (config) => {
          publishPlayfulProcessStatus(config.playfulProcessStatus !== false)
          set({ toolManagementConfig: config })
          if (typeof window !== 'undefined' && (window as any).api?.settings) {
            await (window as any).api.settings.setToolManagementConfig(config)
          }
        },

        setMcpServerConfig: async (config) => {
          set({ mcpServerConfig: config })
          if (typeof window !== 'undefined' && (window as any).api?.settings) {
            const saved = await (window as any).api.settings.setMcpServerConfig(config)
            if (saved) set({ mcpServerConfig: saved })
          }
        },

        refreshMcpAuthToken: async () => {
          if (typeof window !== 'undefined' && (window as any).api?.settings?.refreshMcpAuthToken) {
            const saved = await (window as any).api.settings.refreshMcpAuthToken()
            if (saved) set({ mcpServerConfig: saved })
          }
        },

        setHotkeyConfig: async (config) => {
          set({ hotkeyConfig: config })
          if (typeof window !== 'undefined' && (window as any).api?.settings) {
            const result = await (window as any).api.settings.setHotkeyConfig(config)
            if (config.hotkeyEnabled && result?.registered === false) {
              console.warn(
                '[SettingsStore] Global hotkey registration failed; combo may be reserved or used by another app.'
              )
            }
          }
        },

        setCloudSyncConfig: async (config) => {
          set({ cloudSyncConfig: config })
          if (typeof window !== 'undefined' && (window as any).api?.settings) {
            if (typeof (window as any).api.settings.setCloudSyncConfig === 'function') {
              await (window as any).api.settings.setCloudSyncConfig(config)
            } else {
              console.warn(
                '[SettingsStore] setCloudSyncConfig missing in preload, skipping ipc update'
              )
            }
          }
        }
      }),
      { name: 'SettingsStore' }
    ),
    {
      name: UI_SETTINGS_STORAGE_KEY,
      version: 1,
      partialize: partializeSettingsState,
      merge: mergePersistedSettingsState,
      migrate: (persistedState) => persistedState as any,
      onRehydrateStorage: () => rehydrateSettingsStorage
    }
  )
)

if (typeof window !== 'undefined') {
  window.addEventListener(EMOJI_TOOL_CONFIG_UPDATED_EVENT, (event) => {
    const emojiConfig = (event as CustomEvent<EmojiToolConfig>).detail
    if (!emojiConfig) return
    const current = useSettingsStore.getState().toolManagementConfig
    if (!current) return
    useSettingsStore.setState({
      toolManagementConfig: { ...current, emojiConfig }
    })
  })
}
