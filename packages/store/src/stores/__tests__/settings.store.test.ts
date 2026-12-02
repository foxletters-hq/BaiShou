import { describe, it, expect, vi, beforeEach } from 'vitest'
import { useSettingsStore } from '../settings.store'
import { DEFAULT_STORE_DIARY_EDITOR_SHORTCUTS } from '../diary-editor-shortcuts.util'
import { i18n, ProviderType } from '@baishou/shared'
import type { AIProviderConfig, RagConfig } from '@baishou/shared'

describe('useSettingsStore', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // Mock IPC
    ;(globalThis as any).window = {
      api: {
        settings: {
          getProviders: vi.fn(),
          setProviders: vi.fn(),
          patchProvider: vi.fn().mockResolvedValue(undefined),
          getGlobalModels: vi.fn(),
          setGlobalModels: vi.fn(),
          getAgentBehaviorConfig: vi.fn(),
          setAgentBehaviorConfig: vi.fn(),
          getRagConfig: vi.fn(),
          setRagConfig: vi.fn(),
          getWebSearchConfig: vi.fn(),
          setWebSearchConfig: vi.fn(),
          getSummaryConfig: vi.fn(),
          setSummaryConfig: vi.fn(),
          getToolManagementConfig: vi.fn(),
          setToolManagementConfig: vi.fn(),
          getMcpServerConfig: vi.fn(),
          setMcpServerConfig: vi.fn(),
          getHotkeyConfig: vi.fn(),
          setHotkeyConfig: vi.fn(),
          getCloudSyncConfig: vi.fn(),
          getAppSettings: vi.fn().mockResolvedValue(null),
          patchAppSettings: vi.fn().mockResolvedValue(true),
          getFeatures: vi.fn().mockResolvedValue({ language: 'zh' }),
          setFeatures: vi.fn().mockResolvedValue(true)
        }
      }
    }

    // reset store state
    useSettingsStore.setState({
      themeMode: 'system',
      useGlassmorphism: true,
      locale: 'zh',
      themeColor: '#5BA8F5',
      fontSizeLevel: 1,
      showTopBarVaultSwitcher: false,
      compressImagesOnInsert: true,
      newDiaryFocusFragment: true,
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
      isLoading: false,
      configHydrated: false,
      loadedConfigKeys: [],
      loadingConfigKeys: [],
      failedConfigKeys: []
    })
  })

  it('should initialize empty configurations', () => {
    const state = useSettingsStore.getState()
    expect(state.providers).toEqual([])
    expect(state.ragConfig).toBeNull()
    expect(state.isLoading).toBe(false)
  })

  it('setFontSizeLevel normalizes and keeps the level in UI preference state', () => {
    useSettingsStore.getState().setFontSizeLevel(4)
    expect(useSettingsStore.getState().fontSizeLevel).toBe(4)

    useSettingsStore.getState().setFontSizeLevel(99)
    expect(useSettingsStore.getState().fontSizeLevel).toBe(5)

    useSettingsStore.getState().setFontSizeLevel(-3)
    expect(useSettingsStore.getState().fontSizeLevel).toBe(0)
  })

  it('should load all domain configs when loadConfig is called explicitly', async () => {
    const mockProviders: AIProviderConfig[] = [
      {
        id: 'openai',
        name: 'OpenAI',
        type: ProviderType.OpenAI,
        isEnabled: true,
        apiKey: 'mock-key',
        baseUrl: '',
        models: [],
        enabledModels: [],
        defaultDialogueModel: '',
        defaultNamingModel: '',
        isSystem: false,
        sortOrder: 0
      }
    ]
    const mockRag: RagConfig = {
      ragEnabled: true,
      ragTopK: 15,
      ragSimilarityThreshold: 0.5
    }

    ;(globalThis as any).window.api.settings.getProviders.mockResolvedValue(mockProviders)
    ;(globalThis as any).window.api.settings.getRagConfig.mockResolvedValue(mockRag)
    ;(globalThis as any).window.api.settings.getGlobalModels.mockResolvedValue(null)
    ;(globalThis as any).window.api.settings.getAgentBehaviorConfig.mockResolvedValue(null)
    ;(globalThis as any).window.api.settings.getWebSearchConfig.mockResolvedValue(null)
    ;(globalThis as any).window.api.settings.getSummaryConfig.mockResolvedValue(null)
    ;(globalThis as any).window.api.settings.getToolManagementConfig.mockResolvedValue(null)
    ;(globalThis as any).window.api.settings.getMcpServerConfig.mockResolvedValue(null)
    ;(globalThis as any).window.api.settings.getHotkeyConfig.mockResolvedValue(null)
    ;(globalThis as any).window.api.settings.getCloudSyncConfig.mockResolvedValue(null)

    await useSettingsStore.getState().loadConfig()

    const state = useSettingsStore.getState()
    expect(state.providers.length).toBe(1)
    expect(state.providers[0]!.apiKey).toBe('mock-key')
    expect(state.ragConfig?.ragTopK).toBe(15)
    expect(state.loadedConfigKeys).toContain('providers')
    expect(state.loadedConfigKeys).toContain('ragConfig')
  })

  it('should skip loadConfig when all keys are already loaded', async () => {
    useSettingsStore.setState({
      loadedConfigKeys: [
        'providers',
        'globalModels',
        'agentBehavior',
        'ragConfig',
        'webSearchConfig',
        'summaryConfig',
        'toolManagementConfig',
        'mcpServerConfig',
        'hotkeyConfig',
        'cloudSyncConfig'
      ],
      configHydrated: true
    })

    await useSettingsStore.getState().loadConfig()

    expect((globalThis as any).window.api.settings.getProviders).not.toHaveBeenCalled()
  })

  it('loadConfig({ force: true }) should re-fetch already loaded keys', async () => {
    useSettingsStore.setState({
      loadedConfigKeys: [
        'providers',
        'globalModels',
        'agentBehavior',
        'ragConfig',
        'webSearchConfig',
        'summaryConfig',
        'toolManagementConfig',
        'mcpServerConfig',
        'hotkeyConfig',
        'cloudSyncConfig'
      ],
      ragConfig: {
        ragEnabled: true,
        ragTopK: 20,
        ragSimilarityThreshold: 0.4,
        lastDiaryEmbedFailureAt: 123,
        lastDiaryEmbedFailureMessage: 'stale'
      },
      configHydrated: true
    })
    ;(globalThis as any).window.api.settings.getConfigSnapshot = vi.fn().mockResolvedValue({
      providers: [],
      globalModels: null,
      agentBehavior: null,
      ragConfig: { ragEnabled: true, ragTopK: 20, ragSimilarityThreshold: 0.4 },
      webSearchConfig: null,
      summaryConfig: null,
      toolManagementConfig: null,
      mcpServerConfig: null,
      hotkeyConfig: null,
      cloudSyncConfig: null
    })

    await useSettingsStore.getState().loadConfig({ force: true })

    expect((globalThis as any).window.api.settings.getConfigSnapshot).toHaveBeenCalled()
    expect(useSettingsStore.getState().ragConfig?.lastDiaryEmbedFailureAt).toBeUndefined()
  })

  it('reloadConfigKeys should refresh only requested keys', async () => {
    useSettingsStore.setState({
      loadedConfigKeys: ['ragConfig', 'providers'],
      ragConfig: {
        ragEnabled: true,
        ragTopK: 20,
        ragSimilarityThreshold: 0.4,
        lastDiaryEmbedFailureAt: 999,
        lastDiaryEmbedFailureMessage: 'old'
      }
    })
    ;(globalThis as any).window.api.settings.getConfigSnapshot = vi.fn().mockResolvedValue({
      ragConfig: { ragEnabled: true, ragTopK: 15, ragSimilarityThreshold: 0.3 }
    })

    await useSettingsStore.getState().reloadConfigKeys(['ragConfig'])

    const state = useSettingsStore.getState()
    expect(state.ragConfig?.ragTopK).toBe(15)
    expect(state.ragConfig?.lastDiaryEmbedFailureAt).toBeUndefined()
    expect(state.loadedConfigKeys).toContain('ragConfig')
    expect(state.loadedConfigKeys).toContain('providers')
  })

  it('should load only segment-specific config keys', async () => {
    ;(globalThis as any).window.api.settings.getMcpServerConfig.mockResolvedValue({
      mcpEnabled: true,
      mcpPort: 31005
    })

    await useSettingsStore.getState().ensureConfigForSegment('mcp')

    const state = useSettingsStore.getState()
    expect(state.mcpServerConfig?.mcpEnabled).toBe(true)
    expect(state.loadedConfigKeys).toEqual(['mcpServerConfig'])
    expect((globalThis as any).window.api.settings.getProviders).not.toHaveBeenCalled()
  })

  it('should hydrate missing config via snapshot IPC', async () => {
    ;(globalThis as any).window.api.settings.getConfigSnapshot = vi.fn().mockResolvedValue({
      mcpServerConfig: { mcpEnabled: true, mcpPort: 31005 }
    })

    await useSettingsStore.getState().ensureConfigForSegment('mcp')

    const state = useSettingsStore.getState()
    expect(state.mcpServerConfig?.mcpEnabled).toBe(true)
    expect(state.loadedConfigKeys).toEqual(['mcpServerConfig'])
    expect((globalThis as any).window.api.settings.getMcpServerConfig).not.toHaveBeenCalled()
  })

  it('should schedule deferred warmup via snapshot batch', async () => {
    vi.useFakeTimers()
    ;(globalThis as any).window.api.settings.getConfigSnapshot = vi.fn().mockResolvedValue({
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
    })

    useSettingsStore.getState().scheduleDeferredConfigWarmup()
    await vi.advanceTimersByTimeAsync(2600)

    expect((globalThis as any).window.api.settings.getConfigSnapshot).toHaveBeenCalledTimes(1)
    expect(useSettingsStore.getState().loadedConfigKeys.length).toBe(10)
    vi.useRealTimers()
  })

  it('should cancel deferred warmup before it fires', async () => {
    vi.useFakeTimers()
    ;(globalThis as any).window.api.settings.getConfigSnapshot = vi.fn().mockResolvedValue({})

    useSettingsStore.getState().scheduleDeferredConfigWarmup()
    useSettingsStore.getState().cancelDeferredConfigWarmup()
    await vi.advanceTimersByTimeAsync(3000)

    expect((globalThis as any).window.api.settings.getConfigSnapshot).not.toHaveBeenCalled()
    vi.useRealTimers()
  })

  it('should record failed keys when IPC load fails', async () => {
    ;(globalThis as any).window.api.settings.getMcpServerConfig.mockRejectedValueOnce(
      new Error('ipc fail')
    )

    await useSettingsStore.getState().ensureConfigForSegment('mcp')

    const state = useSettingsStore.getState()
    expect(state.failedConfigKeys).toContain('mcpServerConfig')
    expect(state.loadedConfigKeys).not.toContain('mcpServerConfig')
    expect(state.isSegmentConfigFailed('mcp')).toBe(true)
  })

  it('retryConfigForSegment should recover after IPC failure', async () => {
    ;(globalThis as any).window.api.settings.getMcpServerConfig
      .mockRejectedValueOnce(new Error('ipc fail'))
      .mockResolvedValueOnce({ mcpEnabled: true, mcpPort: 31006 })

    await useSettingsStore.getState().ensureConfigForSegment('mcp')
    expect(useSettingsStore.getState().isSegmentConfigFailed('mcp')).toBe(true)

    await useSettingsStore.getState().retryConfigForSegment('mcp')

    const state = useSettingsStore.getState()
    expect(state.failedConfigKeys).not.toContain('mcpServerConfig')
    expect(state.mcpServerConfig?.mcpPort).toBe(31006)
    expect(state.isSegmentConfigFailed('mcp')).toBe(false)
  })

  it('should update provider and sync to IPC', async () => {
    useSettingsStore.setState({
      providers: [
        {
          id: 'gemini',
          name: 'Gemini',
          type: ProviderType.Gemini,
          isEnabled: true,
          apiKey: 'old-key',
          baseUrl: '',
          models: [],
          enabledModels: [],
          defaultDialogueModel: '',
          defaultNamingModel: '',
          isSystem: false,
          sortOrder: 0
        }
      ]
    })

    const updatedProvider: AIProviderConfig = {
      id: 'gemini',
      name: 'Gemini',
      type: ProviderType.Gemini,
      isEnabled: true,
      apiKey: 'new-key',
      baseUrl: '',
      models: [],
      enabledModels: [],
      defaultDialogueModel: '',
      defaultNamingModel: '',
      isSystem: false,
      sortOrder: 0
    }

    ;(globalThis as any).window.api.settings.getProviders.mockResolvedValue([
      { ...updatedProvider }
    ])

    await useSettingsStore.getState().updateProvider(updatedProvider)

    const state = useSettingsStore.getState()
    expect(state.providers[0]!.apiKey).toBe('new-key')
    expect((globalThis as any).window.api.settings.patchProvider).toHaveBeenCalled()
  })

  it('should call corresponding IPC set method when updating a domain config', async () => {
    const newRag: RagConfig = {
      ragEnabled: false,
      ragTopK: 10,
      ragSimilarityThreshold: 0.8
    }

    await useSettingsStore.getState().setRagConfig(newRag)

    const state = useSettingsStore.getState()
    expect(state.ragConfig?.ragEnabled).toBe(false)
    expect((globalThis as any).window.api.settings.setRagConfig).toHaveBeenCalledWith(newRag)
  })

  it('should toggle provider enable flag safely', async () => {
    useSettingsStore.setState({
      providers: [
        {
          id: 'anthropic',
          name: 'Anthropic',
          type: ProviderType.Anthropic,
          isEnabled: true,
          apiKey: '',
          baseUrl: '',
          models: [],
          enabledModels: [],
          defaultDialogueModel: '',
          defaultNamingModel: '',
          isSystem: false,
          sortOrder: 0
        }
      ]
    })
    ;(globalThis as any).window.api.settings.getProviders.mockResolvedValue([
      {
        id: 'anthropic',
        name: 'Anthropic',
        type: ProviderType.Anthropic,
        isEnabled: false,
        apiKey: '',
        baseUrl: '',
        models: [],
        enabledModels: [],
        defaultDialogueModel: '',
        defaultNamingModel: '',
        isSystem: false,
        sortOrder: 0
      }
    ])

    await useSettingsStore.getState().toggleProvider('anthropic', false)

    const state = useSettingsStore.getState()
    expect(state.providers[0]!.isEnabled).toBe(false)
  })

  it('defaults compressImagesOnInsert to true and syncs updates to main feature_settings', async () => {
    expect(useSettingsStore.getState().compressImagesOnInsert).toBe(true)

    useSettingsStore.getState().setCompressImagesOnInsert(false)
    expect(useSettingsStore.getState().compressImagesOnInsert).toBe(false)

    await vi.waitFor(() => {
      expect((globalThis as any).window.api.settings.setFeatures).toHaveBeenCalledWith({
        language: 'zh',
        compressImagesOnInsert: false
      })
    })
  })

  it('defaults newDiaryFocusFragment to true, persists to feature_settings, and hydrates from main without write-back', async () => {
    const settingsApi = (globalThis as any).window.api.settings
    expect(useSettingsStore.getState().newDiaryFocusFragment).toBe(true)

    useSettingsStore.getState().setNewDiaryFocusFragment(false)
    expect(useSettingsStore.getState().newDiaryFocusFragment).toBe(false)

    await vi.waitFor(() => {
      expect(settingsApi.setFeatures).toHaveBeenCalledWith({
        language: 'zh',
        newDiaryFocusFragment: false
      })
    })

    settingsApi.setFeatures.mockClear()
    settingsApi.getFeatures.mockResolvedValueOnce({
      language: 'zh',
      newDiaryFocusFragment: true
    })
    const changed = await useSettingsStore.getState().hydrateUiPreferencesFromMain()
    expect(changed).toBe(true)
    expect(useSettingsStore.getState().newDiaryFocusFragment).toBe(true)
    expect(settingsApi.setFeatures).not.toHaveBeenCalled()
  })

  it('updates and resets diaryEditorShortcuts and syncs to feature_settings', async () => {
    expect(useSettingsStore.getState().diaryEditorShortcuts.bold).toBe('Mod-b')

    useSettingsStore.getState().setDiaryEditorShortcut('bold', 'Mod-Shift-b')
    expect(useSettingsStore.getState().diaryEditorShortcuts.bold).toBe('Mod-Shift-b')

    // Plain single letter without modifier should be ignored
    useSettingsStore.getState().setDiaryEditorShortcut('bold', 'b')
    expect(useSettingsStore.getState().diaryEditorShortcuts.bold).toBe('Mod-Shift-b')

    useSettingsStore.getState().resetDiaryEditorShortcut('bold')
    expect(useSettingsStore.getState().diaryEditorShortcuts.bold).toBe('Mod-b')

    useSettingsStore.getState().setDiaryEditorShortcut('save', 'Mod-Alt-s')
    expect(useSettingsStore.getState().diaryEditorShortcuts.save).toBe('Mod-Alt-s')

    useSettingsStore.getState().resetAllDiaryEditorShortcuts()
    expect(useSettingsStore.getState().diaryEditorShortcuts).toEqual(
      DEFAULT_STORE_DIARY_EDITOR_SHORTCUTS
    )

    await vi.waitFor(() => {
      expect((globalThis as any).window.api.settings.setFeatures).toHaveBeenCalledWith(
        expect.objectContaining({
          diaryEditorShortcuts: DEFAULT_STORE_DIARY_EDITOR_SHORTCUTS
        })
      )
    })
  })

  it('updates and resets diary headingColors (h1-h6) and syncs to feature_settings', async () => {
    expect(useSettingsStore.getState().headingColors).toEqual({})

    useSettingsStore.getState().setDiaryHeadingColor('h2', '#2563EB')
    useSettingsStore.getState().setDiaryHeadingColor('h5', '#098')
    expect(useSettingsStore.getState().headingColors).toEqual({
      h2: '#2563eb',
      h5: '#009988'
    })

    // Invalid color string should be ignored
    useSettingsStore.getState().setDiaryHeadingColor('h1', 'not-a-color')
    expect(useSettingsStore.getState().headingColors?.h1).toBeUndefined()

    useSettingsStore.getState().resetDiaryHeadingColor('h2')
    expect(useSettingsStore.getState().headingColors).toEqual({ h5: '#009988' })

    useSettingsStore.getState().resetAllDiaryHeadingColors()
    expect(useSettingsStore.getState().headingColors).toEqual({})

    await vi.waitFor(() => {
      expect((globalThis as any).window.api.settings.setFeatures).toHaveBeenCalledWith(
        expect.objectContaining({
          headingColors: {}
        })
      )
    })
  })

  it('persists desktop UI preferences to main app settings (including seedColor & themeColor) and language to both settings and feature_settings', async () => {
    const settingsApi = (globalThis as any).window.api.settings

    useSettingsStore.getState().setThemeMode('dark')
    useSettingsStore.getState().setThemeColor('#FF6B6B')
    useSettingsStore.getState().setFontSizeLevel(3)
    useSettingsStore.getState().toggleGlassmorphism(false)
    useSettingsStore.getState().setShowTopBarVaultSwitcher(true)
    useSettingsStore.getState().setLocale('en')

    await vi.waitFor(() => {
      expect(settingsApi.patchAppSettings).toHaveBeenCalledWith({ themeMode: 'dark' })
      expect(settingsApi.patchAppSettings).toHaveBeenCalledWith({
        themeColor: '#FF6B6B',
        seedColor: '#FF6B6B'
      })
      expect(settingsApi.patchAppSettings).toHaveBeenCalledWith({ fontSizeLevel: 3 })
      expect(settingsApi.patchAppSettings).toHaveBeenCalledWith({ useGlassmorphism: false })
      expect(settingsApi.patchAppSettings).toHaveBeenCalledWith({ showTopBarVaultSwitcher: true })
      expect(settingsApi.patchAppSettings).toHaveBeenCalledWith({ language: 'en' })
      expect(settingsApi.setFeatures).toHaveBeenCalledWith(
        expect.objectContaining({ language: 'en' })
      )
    })
  })

  it('hydrates UI preferences from main without writing back to disk (zero loop) and prefers seedColor over stale themeColor', async () => {
    const settingsApi = (globalThis as any).window.api.settings
    const changeLangSpy = vi.spyOn(i18n, 'changeLanguage').mockResolvedValue(i18n.t)
    settingsApi.getAppSettings.mockResolvedValue({
      themeMode: 'dark',
      themeColor: '#5BA8F5',
      seedColor: '#6bcb77',
      fontSizeLevel: 4,
      useGlassmorphism: false,
      showTopBarVaultSwitcher: true,
      language: 'ja'
    })
    settingsApi.getFeatures.mockResolvedValue({
      language: 'zh',
      compressImagesOnInsert: false,
      diaryEditorShortcuts: { bold: 'Mod-Shift-b' },
      headingColors: { h1: '#112233' }
    })

    const changed = await useSettingsStore.getState().hydrateUiPreferencesFromMain()
    expect(changed).toBe(true)

    const state = useSettingsStore.getState()
    expect(state.themeMode).toBe('dark')
    expect(state.themeColor).toBe('#6BCB77')
    expect(state.fontSizeLevel).toBe(4)
    expect(state.useGlassmorphism).toBe(false)
    expect(state.showTopBarVaultSwitcher).toBe(true)
    expect(state.locale).toBe('ja')
    expect(state.compressImagesOnInsert).toBe(false)
    expect(state.diaryEditorShortcuts.bold).toBe('Mod-Shift-b')
    expect(state.headingColors).toEqual({ h1: '#112233' })
    expect(changeLangSpy).toHaveBeenCalledWith('ja')

    // 绝对禁止回灌时反向写回主进程造成同步死循环
    expect(settingsApi.patchAppSettings).not.toHaveBeenCalled()
    expect(settingsApi.setFeatures).not.toHaveBeenCalled()
    changeLangSpy.mockRestore()
  })

  it('preserves existing local UI preferences when disk app settings and feature_settings are empty', async () => {
    const settingsApi = (globalThis as any).window.api.settings
    useSettingsStore.setState({
      themeMode: 'dark',
      themeColor: '#C77DFF',
      fontSizeLevel: 3,
      locale: 'en',
      useGlassmorphism: false,
      showTopBarVaultSwitcher: true,
      compressImagesOnInsert: false
    })
    settingsApi.getAppSettings.mockResolvedValue({})
    settingsApi.getFeatures.mockResolvedValue(null)

    const changed = await useSettingsStore.getState().hydrateUiPreferencesFromMain()
    expect(changed).toBe(false)

    const state = useSettingsStore.getState()
    expect(state.themeMode).toBe('dark')
    expect(state.themeColor).toBe('#C77DFF')
    expect(state.fontSizeLevel).toBe(3)
    expect(state.locale).toBe('en')
    expect(state.useGlassmorphism).toBe(false)
    expect(state.showTopBarVaultSwitcher).toBe(true)
    expect(state.compressImagesOnInsert).toBe(false)
    expect(settingsApi.patchAppSettings).not.toHaveBeenCalled()
    expect(settingsApi.setFeatures).not.toHaveBeenCalled()
  })

  it('refreshSettingsAfterSync reloads all main domain configs and UI preferences without triggering write-back', async () => {
    const settingsApi = (globalThis as any).window.api.settings
    useSettingsStore.setState({
      loadedConfigKeys: ['providers', 'globalModels', 'ragConfig'],
      configHydrated: true,
      providers: [],
      ragConfig: { ragEnabled: false, ragTopK: 5, ragSimilarityThreshold: 0.7 }
    })

    settingsApi.getConfigSnapshot = vi.fn().mockResolvedValue({
      providers: [
        {
          id: 'openai',
          name: 'OpenAI',
          type: ProviderType.OpenAI,
          isEnabled: true,
          apiKey: 'synced-key',
          baseUrl: '',
          models: [],
          enabledModels: [],
          defaultDialogueModel: '',
          defaultNamingModel: '',
          isSystem: false,
          sortOrder: 0
        }
      ],
      globalModels: { globalDialogueProviderId: 'openai', globalDialogueModelId: 'gpt-4o-mini' },
      agentBehavior: { agentContextWindowSize: 30 },
      ragConfig: { ragEnabled: true, ragTopK: 18, ragSimilarityThreshold: 0.45 },
      webSearchConfig: { webSearchMaxResults: 8 },
      summaryConfig: { instructions: { daily: 'custom' } },
      toolManagementConfig: { disabledToolIds: ['tool_x'] },
      mcpServerConfig: { mcpEnabled: false, mcpPort: 31004 },
      hotkeyConfig: { hotkeyEnabled: false, hotkeyModifier: 'Alt', hotkeyKey: 'Space' },
      cloudSyncConfig: null
    })
    settingsApi.getAppSettings.mockResolvedValue({
      themeMode: 'light',
      seedColor: '#4D96FF',
      fontSizeLevel: 2
    })
    settingsApi.getFeatures.mockResolvedValue({
      compressImagesOnInsert: false
    })

    await useSettingsStore.getState().refreshSettingsAfterSync()

    const state = useSettingsStore.getState()
    expect(state.providers[0]?.apiKey).toBe('synced-key')
    expect(state.globalModels?.globalDialogueProviderId).toBe('openai')
    expect(state.ragConfig?.ragTopK).toBe(18)
    expect(state.agentBehavior?.agentContextWindowSize).toBe(30)
    expect(state.webSearchConfig?.webSearchMaxResults).toBe(8)
    expect(state.toolManagementConfig?.disabledToolIds).toEqual(['tool_x'])
    expect(state.themeMode).toBe('light')
    expect(state.themeColor).toBe('#4D96FF')
    expect(state.fontSizeLevel).toBe(2)
    expect(state.compressImagesOnInsert).toBe(false)
    expect(settingsApi.patchAppSettings).not.toHaveBeenCalled()
    expect(settingsApi.setFeatures).not.toHaveBeenCalled()
    expect(settingsApi.setProviders).not.toHaveBeenCalled()
    expect(settingsApi.setRagConfig).not.toHaveBeenCalled()
  })

  it('drops stale hydrateUiPreferencesFromMain snapshots when superseded by user edits or a newer hydration', async () => {
    const settingsApi = (globalThis as any).window.api.settings
    let resolveSlowApp!: (val: Record<string, unknown>) => void
    const slowAppPromise = new Promise<Record<string, unknown>>((resolve) => {
      resolveSlowApp = resolve
    })

    settingsApi.getAppSettings.mockReturnValueOnce(slowAppPromise)
    settingsApi.getFeatures.mockResolvedValueOnce(null)

    const slowHydrate = useSettingsStore.getState().hydrateUiPreferencesFromMain()

    // 在慢速主进程快照返回前，用户修改了外观偏好
    useSettingsStore.getState().setThemeMode('dark')
    useSettingsStore.getState().setThemeColor('#FF6B6B')

    resolveSlowApp({
      themeMode: 'light',
      seedColor: '#6BCB77',
      fontSizeLevel: 4
    })
    const appliedStale = await slowHydrate
    expect(appliedStale).toBe(false)
    expect(useSettingsStore.getState().themeMode).toBe('dark')
    expect(useSettingsStore.getState().themeColor).toBe('#FF6B6B')
    expect(useSettingsStore.getState().fontSizeLevel).toBe(1)

    // 连续两次回灌：第 1 次慢于第 2 次返回时，第 1 次不得覆盖第 2 次结果
    let resolveFirst!: (val: Record<string, unknown>) => void
    let resolveSecond!: (val: Record<string, unknown>) => void
    settingsApi.getAppSettings
      .mockReturnValueOnce(
        new Promise<Record<string, unknown>>((resolve) => {
          resolveFirst = resolve
        })
      )
      .mockReturnValueOnce(
        new Promise<Record<string, unknown>>((resolve) => {
          resolveSecond = resolve
        })
      )
    settingsApi.getFeatures.mockResolvedValue(null)

    const p1 = useSettingsStore.getState().hydrateUiPreferencesFromMain()
    const p2 = useSettingsStore.getState().hydrateUiPreferencesFromMain()

    resolveSecond({ themeMode: 'light', seedColor: '#4D96FF' })
    expect(await p2).toBe(true)
    expect(useSettingsStore.getState().themeMode).toBe('light')
    expect(useSettingsStore.getState().themeColor).toBe('#4D96FF')

    resolveFirst({ themeMode: 'dark', seedColor: '#FFD93D' })
    expect(await p1).toBe(false)
    expect(useSettingsStore.getState().themeMode).toBe('light')
    expect(useSettingsStore.getState().themeColor).toBe('#4D96FF')
  })

  it('clears in-flight isLoading and loadingConfigKeys when reloadConfigKeys bumps configSnapshotEpoch mid-loadConfig', async () => {
    const settingsApi = (globalThis as any).window.api.settings
    let resolveOldProviders!: (val: AIProviderConfig[]) => void
    const oldProvidersPromise = new Promise<AIProviderConfig[]>((resolve) => {
      resolveOldProviders = resolve
    })

    settingsApi.getProviders.mockReturnValueOnce(oldProvidersPromise)
    settingsApi.getGlobalModels.mockResolvedValue(null)
    settingsApi.getAgentBehaviorConfig.mockResolvedValue(null)
    settingsApi.getRagConfig.mockResolvedValue({
      ragEnabled: false,
      ragTopK: 5,
      ragSimilarityThreshold: 0.8
    })
    settingsApi.getWebSearchConfig.mockResolvedValue(null)
    settingsApi.getSummaryConfig.mockResolvedValue(null)
    settingsApi.getToolManagementConfig.mockResolvedValue(null)
    settingsApi.getMcpServerConfig.mockResolvedValue(null)
    settingsApi.getHotkeyConfig.mockResolvedValue(null)
    settingsApi.getCloudSyncConfig.mockResolvedValue(null)

    const coldLoadPromise = useSettingsStore.getState().loadConfig()
    expect(useSettingsStore.getState().isLoading).toBe(true)
    expect(useSettingsStore.getState().loadingConfigKeys).toContain('providers')

    // 同步完成触发只重载子集 key -> 递增 epoch 且清理被丢弃的旧 loading 状态
    settingsApi.getConfigSnapshot = vi.fn().mockResolvedValue({
      ragConfig: { ragEnabled: true, ragTopK: 22, ragSimilarityThreshold: 0.35 }
    })
    await useSettingsStore.getState().reloadConfigKeys(['ragConfig'])

    expect(useSettingsStore.getState().isLoading).toBe(false)
    expect(useSettingsStore.getState().loadingConfigKeys).toEqual([])
    expect(useSettingsStore.getState().ragConfig?.ragTopK).toBe(22)

    // 旧在途 getProviders 返回后应被 epoch 丢弃，既不覆盖也不遗留 loading 状态
    resolveOldProviders([
      {
        id: 'stale-provider',
        name: 'Stale',
        type: ProviderType.OpenAI,
        isEnabled: true,
        apiKey: 'stale-key',
        baseUrl: '',
        models: [],
        enabledModels: [],
        defaultDialogueModel: '',
        defaultNamingModel: '',
        isSystem: false,
        sortOrder: 0
      }
    ])
    await coldLoadPromise

    expect(useSettingsStore.getState().isLoading).toBe(false)
    expect(useSettingsStore.getState().loadingConfigKeys).toEqual([])
    expect(useSettingsStore.getState().providers).toEqual([])
  })
})
