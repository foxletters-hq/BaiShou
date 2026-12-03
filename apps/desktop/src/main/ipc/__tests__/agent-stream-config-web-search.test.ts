import { beforeEach, describe, expect, it, vi } from 'vitest'

const { settingsStore, settingsManagerMock } = vi.hoisted(() => {
  const store = new Map<string, unknown>()
  return {
    settingsStore: store,
    settingsManagerMock: {
      get: vi.fn(async (key: string) => store.get(key) ?? null),
      set: vi.fn(async (key: string, val: unknown) => {
        store.set(key, val)
      })
    }
  }
})

vi.mock('electron', () => ({
  app: {
    getLocale: () => 'zh-CN'
  }
}))

vi.mock('@baishou/database-desktop', () => ({
  connectionManager: {
    getDb: () => {
      throw new Error('no db in unit test')
    }
  },
  UserProfileRepository: class {}
}))

vi.mock('../settings.ipc', () => ({
  settingsManager: settingsManagerMock
}))

vi.mock('../agent-managers', () => ({
  getAgentManagers: () => ({})
}))

vi.mock('../vault.ipc', () => ({
  resolveActiveVault: () => ({ id: 'vlt_demo', name: 'Demo' }),
  resolveActiveVaultId: () => 'vlt_demo',
  vaultService: { getAllVaults: () => [{ id: 'vlt_demo', name: 'Demo' }] }
}))

import { buildAgentUserConfigFromSettings } from '../agent-stream-config'

describe('buildAgentUserConfigFromSettings DeepSeek search key reuse', () => {
  beforeEach(() => {
    settingsStore.clear()
    vi.clearAllMocks()
  })

  it('reuses configured DeepSeek provider API key when web_search_config.deepseekApiKey is blank', async () => {
    settingsStore.set('web_search_config', {
      webSearchEngine: 'deepseek',
      deepseekApiKey: ''
    })
    settingsStore.set('ai_providers', [
      {
        id: 'deepseek',
        name: 'DeepSeek',
        type: 'deepseek',
        apiKey: 'sk-deepseek-provider-desktop',
        isEnabled: true
      }
    ])

    const userConfig = await buildAgentUserConfigFromSettings({
      searchMode: true,
      hasEmbeddingModel: false,
      globalModels: null
    })

    expect(userConfig.web_search_engine).toBe('deepseek')
    expect(userConfig.deepseek_api_key).toBe('sk-deepseek-provider-desktop')
  })

  it('prefers explicit web_search_config.deepseekApiKey over provider key', async () => {
    settingsStore.set('web_search_config', {
      webSearchEngine: 'deepseek',
      deepseekApiKey: 'sk-deepseek-explicit-desktop'
    })
    settingsStore.set('ai_providers', [
      {
        id: 'deepseek',
        name: 'DeepSeek',
        type: 'deepseek',
        apiKey: 'sk-deepseek-provider-desktop',
        isEnabled: true
      }
    ])

    const userConfig = await buildAgentUserConfigFromSettings({
      searchMode: true,
      hasEmbeddingModel: false,
      globalModels: null
    })

    expect(userConfig.deepseek_api_key).toBe('sk-deepseek-explicit-desktop')
  })
})
