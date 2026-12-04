import i18n from 'i18next'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ProviderType, type AIProviderConfig } from '@baishou/shared'

const { busListeners } = vi.hoisted(() => ({
  busListeners: new Set<
    (event: { domain: string; action: string; meta?: { key?: string } }) => void
  >()
}))

vi.mock('@baishou/core-mobile', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@baishou/core-mobile')>()
  return {
    ...actual,
    domainMutationBus: {
      subscribe: (
        listener: (event: { domain: string; action: string; meta?: { key?: string } }) => void
      ) => {
        busListeners.add(listener)
        return () => busListeners.delete(listener)
      }
    }
  }
})

const {
  buildAndCacheProviderListItems,
  clearProviderSettingsCache,
  isValidProviderId,
  patchProviderInList,
  peekProviderListItemsCache,
  peekProviderSettingsCache,
  writeProviderListItemsCache,
  writeProviderSettingsCache
} = await import('../provider-settings')

function makeCustomProvider(id: string, name: string): AIProviderConfig {
  return {
    id,
    name,
    type: ProviderType.OpenAI,
    apiKey: '',
    baseUrl: 'https://example.com/v1',
    models: [],
    enabledModels: [],
    isEnabled: true,
    isSystem: false,
    sortOrder: 0,
    defaultDialogueModel: '',
    defaultNamingModel: ''
  }
}

describe('isValidProviderId', () => {
  it('accepts built-in providers even when not saved yet', () => {
    expect(isValidProviderId('openai', [])).toBe(true)
    expect(isValidProviderId('gemini', [])).toBe(true)
    expect(isValidProviderId('deepseek', [])).toBe(true)
  })

  it('accepts saved custom providers', () => {
    const saved: AIProviderConfig[] = [makeCustomProvider('custom_123', 'My API')]
    expect(isValidProviderId('custom_123', saved)).toBe(true)
  })

  it('rejects unknown provider ids', () => {
    expect(isValidProviderId('not-a-provider', [])).toBe(false)
    expect(isValidProviderId('custom_missing', [])).toBe(false)
  })
})

describe('provider-settings unified view cache consistency', () => {
  const mockT = ((key: string, fallback?: string) => `${i18n.language}:${fallback ?? key}`) as never

  beforeEach(async () => {
    await i18n.changeLanguage('zh')
    clearProviderSettingsCache()
  })

  it('prevents orphaned listItems cache without source providers snapshot and ignores stale references', () => {
    const sample = [makeCustomProvider('custom_a', 'Alice API')]

    // 无源快照时不写入独立第二层 listItems 缓存
    writeProviderListItemsCache([
      {
        id: 'custom_a',
        name: 'Alice API',
        defaultBase: 'https://example.com/v1',
        isSystem: false,
        sortOrder: 0,
        isEnabled: true
      }
    ])
    expect(peekProviderListItemsCache()).toBeNull()

    // 写入源快照后，同引用 buildAndCacheProviderListItems 才挂靠派生列表投影
    writeProviderSettingsCache(sample)
    const staleDraft = [makeCustomProvider('custom_b', 'Stale API')]
    buildAndCacheProviderListItems(staleDraft, mockT)
    expect(peekProviderListItemsCache()).toBeNull()

    const items = buildAndCacheProviderListItems(sample, mockT)
    expect(peekProviderListItemsCache()).toBe(items)
  })

  it('invalidates cache on domainMutationBus vault.switch, sync.complete, sync.resync-complete and ai_providers updates', () => {
    const sample = [makeCustomProvider('custom_a', 'Alice API')]
    const emit = (event: { domain: string; action: string; meta?: { key?: string } }) => {
      for (const listener of busListeners) listener(event)
    }

    for (const event of [
      { domain: 'vault', action: 'switch' },
      { domain: 'sync', action: 'complete' },
      { domain: 'sync', action: 'resync-complete' },
      { domain: 'settings', action: 'update', meta: { key: 'ai_providers' } }
    ]) {
      writeProviderSettingsCache(sample)
      buildAndCacheProviderListItems(sample, mockT)
      expect(peekProviderSettingsCache()).toBe(sample)
      expect(peekProviderListItemsCache()).not.toBeNull()

      emit(event)
      expect(peekProviderSettingsCache()).toBeNull()
      expect(peekProviderListItemsCache()).toBeNull()
    }
  })

  it('invalidates derived providerListItemsCache on language switch while preserving source providers snapshot', async () => {
    const sample = [makeCustomProvider('custom_a', 'Alice API')]
    writeProviderSettingsCache(sample)
    const zhItems = buildAndCacheProviderListItems(sample, mockT)
    expect(peekProviderListItemsCache()).toBe(zhItems)

    // 切换语言后，languageChanged 与语言校验使派生列表失效，同时保留源快照
    await i18n.changeLanguage('en')
    expect(peekProviderListItemsCache()).toBeNull()
    expect(peekProviderSettingsCache()).toBe(sample)

    const enItems = buildAndCacheProviderListItems(sample, mockT)
    expect(peekProviderListItemsCache()).toBe(enItems)

    // settings 键变更同样清派生列表
    for (const listener of busListeners) {
      listener({ domain: 'settings', action: 'update', meta: { key: 'settings' } })
    }
    expect(peekProviderListItemsCache()).toBeNull()
    expect(peekProviderSettingsCache()).toBe(sample)

    const rebuiltItems = buildAndCacheProviderListItems(sample, mockT)
    writeProviderSettingsCache(sample, { keepListCache: true })
    expect(peekProviderListItemsCache()).toBe(rebuiltItems)
  })
})

describe('patchProviderInList apiKey and legacy api_key sanitization', () => {
  it('clears apiKey and deletes legacy api_key when updates.apiKey is set, while preserving when undefined', () => {
    const initial: AIProviderConfig[] = [
      {
        ...makeCustomProvider('openai', 'OpenAI'),
        apiKey: 'sk-old-placeholder',
        api_key: 'sk-legacy-placeholder'
      } as AIProviderConfig & { api_key?: string }
    ]

    const untouched = patchProviderInList(initial, 'openai', { models: ['gpt-4o'] })
    expect(untouched[0]?.apiKey).toBe('sk-old-placeholder')

    const cleared = patchProviderInList(initial, 'openai', { apiKey: '   ' })
    expect(cleared[0]?.apiKey).toBe('')
    expect('api_key' in (cleared[0] as unknown as Record<string, unknown>)).toBe(false)

    const updated = patchProviderInList(initial, 'openai', { apiKey: 'sk-new-placeholder' })
    expect(updated[0]?.apiKey).toBe('sk-new-placeholder')
    expect('api_key' in (updated[0] as unknown as Record<string, unknown>)).toBe(false)
  })
})
