import { describe, expect, it } from 'vitest'
import {
  EmbeddingProviderConfigError,
  normalizeProviderConfig,
  patchProviderConfigInStore,
  providerRequiresApiKey,
  resolveProviderConfig
} from '../ai-provider-config.util'
import type { AIProviderConfig } from '@baishou/shared'

describe('ai-provider-config.util', () => {
  it('requires api key for cloud providers', () => {
    expect(providerRequiresApiKey('openai')).toBe(true)
    expect(providerRequiresApiKey('ollama')).toBe(false)
    expect(providerRequiresApiKey('lmstudio')).toBe(false)
  })

  it('throws when embedding provider has no api key', () => {
    const providers: AIProviderConfig[] = [
      {
        id: 'openai',
        name: 'OpenAI',
        type: 'openai' as any,
        apiKey: '',
        baseUrl: 'https://api.openai.com/v1',
        models: [],
        enabledModels: ['text-embedding-3-small'],
        defaultDialogueModel: '',
        defaultNamingModel: '',
        isEnabled: true,
        isSystem: true,
        sortOrder: 0
      }
    ]

    expect(() => resolveProviderConfig(providers, 'openai')).toThrow(EmbeddingProviderConfigError)
    try {
      resolveProviderConfig(providers, 'openai')
    } catch (e) {
      expect((e as EmbeddingProviderConfigError).code).toBe('api_key_missing')
    }
  })

  it('throws provider_not_found when provider is disabled', () => {
    const providers: AIProviderConfig[] = [
      {
        id: 'openai',
        name: 'OpenAI',
        type: 'openai' as any,
        apiKey: 'sk-valid',
        baseUrl: 'https://api.openai.com/v1',
        models: [],
        enabledModels: ['text-embedding-3-small'],
        defaultDialogueModel: '',
        defaultNamingModel: '',
        isEnabled: false,
        isSystem: true,
        sortOrder: 0
      }
    ]

    expect(() => resolveProviderConfig(providers, 'openai')).toThrow(EmbeddingProviderConfigError)
    try {
      resolveProviderConfig(providers, 'openai')
    } catch (e) {
      expect((e as EmbeddingProviderConfigError).code).toBe('provider_not_found')
    }
  })

  it('normalizes provider config for runtime', () => {
    const normalized = normalizeProviderConfig({
      id: 'openai',
      name: 'OpenAI',
      type: 'openai' as any,
      apiKey: '  sk-test  ',
      baseUrl: ' https://proxy.example/v1 ',
      models: [],
      enabledModels: [],
      defaultDialogueModel: '',
      defaultNamingModel: '',
      isEnabled: true,
      isSystem: true,
      sortOrder: 0
    })

    expect(normalized.apiKey).toBe('sk-test')
    expect(normalized.baseUrl).toBe('https://proxy.example/v1')
  })

  it('patchProviderConfigInStore preserves stored api key when updates.apiKey is undefined', () => {
    const providers: AIProviderConfig[] = [
      {
        id: 'openai',
        name: 'OpenAI',
        type: 'openai' as any,
        apiKey: 'sk-existing',
        baseUrl: 'https://api.openai.com/v1',
        models: ['gpt-4'],
        enabledModels: ['gpt-4'],
        defaultDialogueModel: '',
        defaultNamingModel: '',
        isEnabled: true,
        isSystem: true,
        sortOrder: 0
      }
    ]

    const { providers: next, provider } = patchProviderConfigInStore(providers, 'openai', {
      models: ['gpt-4', 'gpt-4o']
    })

    expect(Array.isArray(next)).toBe(true)
    expect(next).toHaveLength(1)
    expect(provider.apiKey).toBe('sk-existing')
    expect(provider.isEnabled).toBe(true)
    expect(provider.models).toEqual(['gpt-4', 'gpt-4o'])
  })

  it('patchProviderConfigInStore clears apiKey, removes legacy api_key, and disables cloud provider when apiKey is explicitly empty', () => {
    const providers: AIProviderConfig[] = [
      {
        id: 'openai',
        name: 'OpenAI',
        type: 'openai' as any,
        apiKey: 'sk-existing',
        api_key: 'sk-legacy',
        baseUrl: 'https://api.openai.com/v1',
        models: ['gpt-4o'],
        enabledModels: ['gpt-4o'],
        defaultDialogueModel: 'gpt-4o',
        defaultNamingModel: '',
        isEnabled: true,
        isSystem: true,
        sortOrder: 0
      } as AIProviderConfig & { api_key?: string }
    ]

    const { provider } = patchProviderConfigInStore(providers, 'openai', {
      apiKey: '   '
    })

    expect(provider.apiKey).toBe('')
    expect('api_key' in (provider as unknown as Record<string, unknown>)).toBe(false)
    expect(provider.isEnabled).toBe(false)
  })

  it('patchProviderConfigInStore clears apiKey without disabling keyless local providers (ollama / lmstudio)', () => {
    const providers: AIProviderConfig[] = [
      {
        id: 'ollama',
        name: 'Ollama',
        type: 'ollama' as any,
        apiKey: 'optional-token',
        api_key: 'legacy-token',
        baseUrl: 'http://127.0.0.1:11434/v1',
        models: ['qwen2.5:7b'],
        enabledModels: ['qwen2.5:7b'],
        defaultDialogueModel: 'qwen2.5:7b',
        defaultNamingModel: '',
        isEnabled: true,
        isSystem: true,
        sortOrder: 1
      } as AIProviderConfig & { api_key?: string }
    ]

    const { provider } = patchProviderConfigInStore(providers, 'ollama', {
      apiKey: ''
    })

    expect(provider.apiKey).toBe('')
    expect('api_key' in (provider as unknown as Record<string, unknown>)).toBe(false)
    expect(provider.isEnabled).toBe(true)
  })

  it('patchProviderConfigInStore respects explicit enabled: true when initializing custom provider with empty apiKey', () => {
    const providers: AIProviderConfig[] = []
    const { provider } = patchProviderConfigInStore(providers, 'custom_100', {
      name: 'Custom Endpoint',
      type: 'openai' as any,
      apiBaseUrl: 'https://api.example.com/v1',
      apiKey: '',
      enabled: true,
      isSystem: false
    })

    expect(provider.apiKey).toBe('')
    expect(provider.isEnabled).toBe(true)
  })
})
