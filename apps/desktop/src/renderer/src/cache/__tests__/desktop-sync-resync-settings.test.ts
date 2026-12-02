import * as fs from 'node:fs'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ProviderType } from '@baishou/shared'
import { applyCacheInvalidation, globalCacheRegistry } from '@baishou/shared/cache'
import { useSettingsStore, useUserProfileStore } from '@baishou/store'
import {
  refreshDesktopSettingsAndProfileAfterResync,
  registerDesktopRendererCacheStores
} from '../register-desktop-renderer-cache-stores'

describe('Desktop post-sync settings & profile refresh', () => {
  let getConfigSnapshotMock: ReturnType<typeof vi.fn>
  let getAppSettingsMock: ReturnType<typeof vi.fn>
  let patchAppSettingsMock: ReturnType<typeof vi.fn>
  let getFeaturesMock: ReturnType<typeof vi.fn>
  let setFeaturesMock: ReturnType<typeof vi.fn>
  let getProfileMock: ReturnType<typeof vi.fn>
  let saveProfileMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    getConfigSnapshotMock = vi.fn().mockResolvedValue({
      providers: [
        {
          id: 'openai',
          name: 'OpenAI',
          type: ProviderType.OpenAI,
          isEnabled: true,
          apiKey: 'cloud-synced-key',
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
      agentBehavior: { agentContextWindowSize: 28 },
      ragConfig: { ragEnabled: true, ragTopK: 12, ragSimilarityThreshold: 0.42 },
      webSearchConfig: { webSearchMaxResults: 6 },
      summaryConfig: { instructions: {} },
      toolManagementConfig: { disabledToolIds: [] },
      mcpServerConfig: { mcpEnabled: false, mcpPort: 31004 },
      hotkeyConfig: { hotkeyEnabled: false, hotkeyModifier: 'Alt', hotkeyKey: 'Space' },
      cloudSyncConfig: null
    })
    getAppSettingsMock = vi.fn().mockResolvedValue({
      themeMode: 'dark',
      seedColor: '#FF6B6B',
      fontSizeLevel: 3,
      language: 'en'
    })
    patchAppSettingsMock = vi.fn().mockResolvedValue(true)
    getFeaturesMock = vi.fn().mockResolvedValue({
      compressImagesOnInsert: false
    })
    setFeaturesMock = vi.fn().mockResolvedValue(true)
    getProfileMock = vi.fn().mockResolvedValue({
      nickname: 'Alice',
      avatarPath: null,
      activePersonaId: 'default',
      personas: { default: { id: 'default', facts: {} } }
    })
    saveProfileMock = vi.fn().mockResolvedValue(undefined)

    Reflect.set(window, 'api', {
      settings: {
        getConfigSnapshot: getConfigSnapshotMock,
        getAppSettings: getAppSettingsMock,
        patchAppSettings: patchAppSettingsMock,
        getFeatures: getFeaturesMock,
        setFeatures: setFeaturesMock
      },
      profile: {
        getProfile: getProfileMock,
        saveProfile: saveProfileMock
      }
    })

    useSettingsStore.setState({
      themeMode: 'system',
      themeColor: '#5BA8F5',
      fontSizeLevel: 1,
      locale: 'zh',
      compressImagesOnInsert: true,
      providers: [],
      globalModels: null,
      ragConfig: null,
      loadedConfigKeys: ['providers', 'globalModels', 'ragConfig'],
      configHydrated: true
    })
    useUserProfileStore.setState({
      profile: {
        nickname: 'OldLocalUser',
        avatarPath: null,
        activePersonaId: 'default',
        personas: { default: { id: 'default', facts: {} } }
      },
      isLoading: false
    })
  })

  afterEach(() => {
    Reflect.deleteProperty(window, 'api')
    vi.restoreAllMocks()
  })

  it('refreshes main settings cache, UI preferences, and user profile after sync resync without writing back', async () => {
    await refreshDesktopSettingsAndProfileAfterResync()

    const settings = useSettingsStore.getState()
    expect(settings.providers[0]?.apiKey).toBe('cloud-synced-key')
    expect(settings.globalModels?.globalDialogueProviderId).toBe('openai')
    expect(settings.ragConfig?.ragTopK).toBe(12)
    expect(settings.themeMode).toBe('dark')
    expect(settings.themeColor).toBe('#FF6B6B')
    expect(settings.fontSizeLevel).toBe(3)
    expect(settings.locale).toBe('en')
    expect(settings.compressImagesOnInsert).toBe(false)

    expect(useUserProfileStore.getState().profile?.nickname).toBe('Alice')

    // 严防回灌反写导致无限同步回环
    expect(patchAppSettingsMock).not.toHaveBeenCalled()
    expect(setFeaturesMock).not.toHaveBeenCalled()
    expect(saveProfileMock).not.toHaveBeenCalled()
  })

  it('clears settings config cache on vault.switch via registered cache store and wires sync.resync-complete in App.tsx', () => {
    registerDesktopRendererCacheStores()

    applyCacheInvalidation(
      { domain: 'vault', action: 'switch', reason: 'vault-switch', timestamp: Date.now() },
      globalCacheRegistry
    )
    expect(useSettingsStore.getState().loadedConfigKeys).toEqual([])
    expect(useSettingsStore.getState().configHydrated).toBe(false)

    const appSrc = fs.readFileSync(path.resolve(__dirname, '../../App.tsx'), 'utf8')
    expect(appSrc).toContain("event.domain === 'sync'")
    expect(appSrc).toContain("event.action === 'resync-complete'")
    expect(appSrc).toContain('refreshDesktopSettingsAndProfileAfterResync()')
    // 主题色归一仅更新本地展示状态，禁止调用 setThemeColor 反写主进程
    expect(appSrc).toContain('useSettingsStore.setState({ themeColor: resolved })')
  })
})
