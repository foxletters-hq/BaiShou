import { describe, expect, it, vi } from 'vitest'

vi.mock('@baishou/ai', async () => {
  const shared = await import('@baishou/shared')
  return {
    AIProviderRegistry: { getInstance: vi.fn() },
    ContextAtMessageService: { build: vi.fn() },
    ToolRegistry: class {},
    resolveSessionCompressionConfig: vi.fn(),
    webSearchConfigToUserConfig: shared.webSearchConfigToUserConfig
  }
})

vi.mock('@baishou/core-mobile', () => ({
  GraphRagService: class {}
}))

vi.mock('../mobile-agent-skills.service', () => ({
  createMobileSkillsReader: vi.fn(),
  createMobileSkillsWriter: vi.fn(),
  mobileListSkillsCatalog: vi.fn()
}))

import { buildMobileStreamUserConfig } from '../mobile-context-at-message.service'

describe('buildMobileStreamUserConfig DeepSeek search key reuse', () => {
  it('reuses DeepSeek provider key on mobile when dedicated search key is blank', async () => {
    const store = new Map<string, unknown>([
      [
        'web_search_config',
        {
          webSearchEngine: 'deepseek',
          deepseekApiKey: ''
        }
      ],
      [
        'ai_providers',
        [
          {
            id: 'deepseek',
            name: 'DeepSeek',
            type: 'deepseek',
            apiKey: 'sk-deepseek-provider-mobile',
            isEnabled: true
          }
        ]
      ]
    ])

    const settingsManager = {
      get: vi.fn(async (key: string) => store.get(key) ?? null)
    }

    const userConfig = await buildMobileStreamUserConfig(settingsManager as never, true)
    expect(userConfig.web_search_engine).toBe('deepseek')
    expect(userConfig.deepseek_api_key).toBe('sk-deepseek-provider-mobile')
    expect(userConfig.web_search_enabled).toBe(true)
  })

  it('prefers explicit deepseekApiKey over provider key on mobile', async () => {
    const store = new Map<string, unknown>([
      [
        'web_search_config',
        {
          webSearchEngine: 'deepseek',
          deepseekApiKey: 'sk-deepseek-explicit-mobile'
        }
      ],
      [
        'ai_providers',
        [
          {
            id: 'deepseek',
            name: 'DeepSeek',
            type: 'deepseek',
            apiKey: 'sk-deepseek-provider-mobile',
            isEnabled: true
          }
        ]
      ]
    ])

    const settingsManager = {
      get: vi.fn(async (key: string) => store.get(key) ?? null)
    }

    const userConfig = await buildMobileStreamUserConfig(settingsManager as never, true)
    expect(userConfig.deepseek_api_key).toBe('sk-deepseek-explicit-mobile')
  })
})
