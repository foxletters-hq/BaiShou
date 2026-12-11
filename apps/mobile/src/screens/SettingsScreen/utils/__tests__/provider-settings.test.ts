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
  applyProviderOrderFromIds,
  areProviderListItemsEqual,
  buildAndCacheProviderListItems,
  clearProviderSettingsCache,
  isValidProviderId,
  mutateProviderSettings,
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

describe('mutateProviderSettings serialized DB-authoritative mutations', () => {
  beforeEach(() => {
    clearProviderSettingsCache()
  })

  it('preserves all persisted providers when adding or reordering after sync.complete clears view cache', async () => {
    const emit = (event: { domain: string; action: string; meta?: { key?: string } }) => {
      for (const listener of busListeners) listener(event)
    }

    let persisted: AIProviderConfig[] = [
      {
        ...makeCustomProvider('doubao', '豆包'),
        apiKey: 'sk-doubao',
        isSystem: true,
        sortOrder: 0
      },
      {
        ...makeCustomProvider('deepseek', 'DeepSeek'),
        apiKey: 'sk-deepseek',
        isSystem: true,
        sortOrder: 1
      }
    ]
    const scheduleFlushToDisk = vi.fn()
    const getSpy = vi.fn(async () => persisted.map((p) => ({ ...p })))
    const settingsManager = {
      get: async <T>() => (await getSpy()) as unknown as T,
      set: vi.fn(async (_key: string, val: unknown) => {
        persisted = val as AIProviderConfig[]
        emit({ domain: 'settings', action: 'update', meta: { key: 'ai_providers' } })
      }),
      setWithoutFlush: vi.fn(async (_key: string, val: unknown) => {
        persisted = val as AIProviderConfig[]
      }),
      scheduleFlushToDisk
    }

    // 模拟后台官方云同步完成清空 UI 导航缓存
    writeProviderSettingsCache(persisted)
    emit({ domain: 'sync', action: 'complete' })
    expect(peekProviderSettingsCache()).toBeNull()

    // 新增自定义供应商仍应从底层 SettingsManager 读取，完整保留旧供应商与密钥
    const added = await mutateProviderSettings(settingsManager, (current) => [
      ...current,
      makeCustomProvider('custom_cs', 'cs')
    ])
    expect(added.map((p) => p.id)).toEqual(['doubao', 'deepseek', 'custom_cs'])
    expect(added.find((p) => p.id === 'doubao')?.apiKey).toBe('sk-doubao')
    expect(added.find((p) => p.id === 'deepseek')?.apiKey).toBe('sk-deepseek')
    // 写入后即使 set 内部触发了 settings.update，缓存也应被最新结果回填
    expect(peekProviderSettingsCache()).toEqual(added)

    // 再次被 sync.complete 清空缓存后执行拖拽排序，仍不丢失任何配置
    emit({ domain: 'sync', action: 'complete' })
    expect(peekProviderSettingsCache()).toBeNull()

    const reordered = await mutateProviderSettings(
      settingsManager,
      (current) => applyProviderOrderFromIds(current, ['custom_cs', 'deepseek', 'doubao']),
      { deferredFlush: true }
    )
    expect(scheduleFlushToDisk).toHaveBeenCalledTimes(1)
    expect(reordered.find((p) => p.id === 'doubao')?.apiKey).toBe('sk-doubao')
    expect(reordered.find((p) => p.id === 'deepseek')?.apiKey).toBe('sk-deepseek')
    expect(reordered.find((p) => p.id === 'custom_cs')?.sortOrder).toBe(0)
    expect(reordered.find((p) => p.id === 'doubao')?.sortOrder).toBe(2)
  })

  it('serializes overlapping mutations and aborts safely without overwriting when get rejects', async () => {
    let persisted: AIProviderConfig[] = [
      {
        ...makeCustomProvider('doubao', '豆包'),
        apiKey: 'sk-1',
        models: ['m1'],
        enabledModels: ['m1']
      }
    ]
    const getSpy = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 5))
      return persisted.map((p) => ({
        ...p,
        enabledModels: [...(p.enabledModels ?? [])]
      }))
    })
    const settingsManager = {
      get: async <T>() => (await getSpy()) as unknown as T,
      set: vi.fn(async (_key: string, val: unknown) => {
        await new Promise((r) => setTimeout(r, 5))
        persisted = val as AIProviderConfig[]
      })
    }

    // 并发触发两次不同变更：先加 m2，再加自定义供应商 c2，两次修改都必须保留
    const [r1, r2] = await Promise.all([
      mutateProviderSettings(settingsManager, (current) =>
        patchProviderInList(current, 'doubao', { enabledModels: ['m1', 'm2'] })
      ),
      mutateProviderSettings(settingsManager, (current) => [
        ...current,
        makeCustomProvider('custom_2', 'C2')
      ])
    ])

    expect(r1.find((p) => p.id === 'doubao')?.enabledModels).toEqual(['m1', 'm2'])
    expect(r2.map((p) => p.id)).toEqual(['doubao', 'custom_2'])
    expect(r2.find((p) => p.id === 'doubao')?.enabledModels).toEqual(['m1', 'm2'])

    // 底层读取失败时严禁回退为空数组覆写 DB，且失败后队列必须自动恢复
    getSpy.mockRejectedValueOnce(new Error('SQLITE_BUSY'))
    await expect(
      mutateProviderSettings(settingsManager, (current) => [
        ...current,
        makeCustomProvider('custom_fail', 'Fail')
      ])
    ).rejects.toThrow('SQLITE_BUSY')
    expect(persisted.map((p) => p.id)).toEqual(['doubao', 'custom_2'])

    const recovered = await mutateProviderSettings(settingsManager, (current) => [
      ...current,
      makeCustomProvider('custom_ok', 'OK')
    ])
    expect(recovered.map((p) => p.id)).toEqual(['doubao', 'custom_2', 'custom_ok'])
  })

  it('compares provider list item arrays accurately', () => {
    const a = [
      {
        id: 'doubao',
        name: '豆包',
        defaultBase: 'https://a',
        isSystem: true,
        sortOrder: 0,
        isEnabled: true
      }
    ]
    const b = [
      {
        id: 'doubao',
        name: '豆包',
        defaultBase: 'https://a',
        isSystem: true,
        sortOrder: 0,
        isEnabled: true
      }
    ]
    const c = [
      {
        id: 'doubao',
        name: '豆包',
        defaultBase: 'https://a',
        isSystem: true,
        sortOrder: 1,
        isEnabled: true
      }
    ]
    expect(areProviderListItemsEqual(a, b)).toBe(true)
    expect(areProviderListItemsEqual(a, c)).toBe(false)
  })
})
