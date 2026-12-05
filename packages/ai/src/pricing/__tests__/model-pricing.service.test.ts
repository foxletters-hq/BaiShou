import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getModelContextWindow,
  isVisionModelInRuntime,
  lookupReasoningCatalogControl,
  resetModelContextWindowRuntimeOverlayForTests,
  resetReasoningCatalogForTests,
  resetVisionModelsRuntimeOverlayForTests
} from '@baishou/shared'
import {
  ModelPricingService,
  configurePricingCacheStorage,
  hasConfiguredOnlineAiProvider,
  type ModelsDevSlimSnapshot,
  type PricingCacheStorage
} from '../model-pricing.service'
import { parseModelsDevApiToSlimSnapshot } from '../models-dev-catalog.parser'

function createMemoryCacheStorage(initial: ModelsDevSlimSnapshot | null = null): {
  storage: PricingCacheStorage
  getSaved: () => ModelsDevSlimSnapshot | null
} {
  let saved = initial
  return {
    storage: {
      read: async () => saved,
      write: async (snap) => {
        saved = snap
      }
    },
    getSaved: () => saved
  }
}

describe('ModelPricingService — bundled snapshot floor, persistent cache & ETag refresh', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    configurePricingCacheStorage(null)
    resetVisionModelsRuntimeOverlayForTests()
    resetModelContextWindowRuntimeOverlayForTests()
    resetReasoningCatalogForTests()
    delete (globalThis as any).customNetFetch
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    delete (globalThis as any).customNetFetch
    configurePricingCacheStorage(null)
    vi.restoreAllMocks()
  })

  it('activates bundled slim snapshot at 0ms on cold boot when completely offline', async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new Error('ENETUNREACH: network offline')
    }) as any

    const service = ModelPricingService.resetInstanceForTests({ autoBackgroundRefresh: false })

    expect(service.hasCachedPrices).toBe(true)
    expect(service.pricingSource).toBe('bundled')
    expect(service.lastFetchTime).toBeInstanceOf(Date)

    // 主流模型算费 > 0（含内置供应商别名映射，如 gemini -> google、grok -> xai）
    const openAiMicros = await service.calculateCostMicros('openai', 'gpt-4o', {
      inputTokens: 100_000,
      outputTokens: 20_000
    })
    expect(openAiMicros).toBeGreaterThan(0)

    const geminiPrice = await service.getPrice('gemini', 'gemini-2.5-pro')
    expect(geminiPrice).not.toBeNull()
    expect(geminiPrice!.input).toBeGreaterThan(0)

    const deepseekMicros = await service.calculateCostMicros('deepseek', 'deepseek-chat', {
      inputTokens: 50_000,
      outputTokens: 10_000
    })
    expect(deepseekMicros).toBeGreaterThan(0)

    // 200k 阶梯定价模型在超长上下文下自动跃升
    const flashPrice = await service.getPrice('dashscope', 'qwen-flash')
    if (flashPrice?.over200K) {
      const under200k = flashPrice.calculateCost({ inputTokens: 100_000, outputTokens: 10_000 })
      const over200k = flashPrice.calculateCost({
        inputTokens: 150_000,
        cachedInputTokens: 100_000,
        outputTokens: 10_000
      })
      expect(over200k).toBeGreaterThan(under200k * 1.5)
    }

    // 三大运行时 overlay 在第 0ms 同步生效
    expect(isVisionModelInRuntime('gpt-4o')).toBe(true)
    expect(getModelContextWindow('gpt-4o')).toBeGreaterThanOrEqual(128_000)
    expect(lookupReasoningCatalogControl('deepseek-v4-flash-0731', 'dashscope')).not.toBeNull()
  })

  it('accurately prices deepseek-v4-flash, deepseek-flash, and deepseek-v4.1-flash offline and preserves floor across partial cache', async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new Error('ENETUNREACH: network offline')
    }) as any

    const service = ModelPricingService.resetInstanceForTests({ autoBackgroundRefresh: false })

    for (const modelId of ['deepseek-v4-flash', 'deepseek-flash', 'deepseek-v4.1-flash']) {
      const price = await service.getPrice('deepseek', modelId)
      expect(price).not.toBeNull()
      expect(price!.input).toBe(0.15)
      expect(price!.output).toBe(0.6)
      expect(price!.cacheRead).toBe(0.003)
      expect(price!.cacheWrite).toBe(0)
    }

    // 大小写与前缀规范化兜底
    const normalizedPrice = await service.getPrice('DeepSeek', 'deepseek/DeepSeek-V4-Flash')
    expect(normalizedPrice?.input).toBe(0.15)
    expect(normalizedPrice?.output).toBe(0.6)

    // 固定在北京时间周六（非高峰期，1x）：1M input ($0.15) + 1M output ($0.60) + 1M cacheRead ($0.003) = $0.753 = 753,000 micros
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-11-28T04:00:00.000Z')) // Saturday 12:00 Beijing (Off-Peak)
      const offPeakMicros = await service.calculateCostMicros('deepseek', 'deepseek-v4-flash', {
        inputTokens: 1_000_000,
        outputTokens: 1_000_000,
        cachedInputTokens: 1_000_000
      })
      expect(offPeakMicros).toBe(753_000)

      // 北京时间周五 10:00（高峰期，官方 deepseek 自动 2x）：1,506,000 micros
      vi.setSystemTime(new Date('2026-11-27T02:00:00.000Z'))
      const peakMicros = await service.calculateCostMicros('deepseek', 'deepseek-v4-flash', {
        inputTokens: 1_000_000,
        outputTokens: 1_000_000,
        cachedInputTokens: 1_000_000
      })
      expect(peakMicros).toBe(1_506_000)
    } finally {
      vi.useRealTimers()
    }

    // 即使本地持久化缓存比内置快照时间戳更新但漏掉了 deepseek 条目，离线保底依然命中 0.15/0.6/0.003
    const partialNewerCache: ModelsDevSlimSnapshot = {
      version: 1,
      updatedAt: '2027-01-01T00:00:00.000Z',
      providers: {
        openai: {
          'gpt-4o': { input: 2.5, output: 10 }
        }
      }
    }
    const { storage } = createMemoryCacheStorage(partialNewerCache)
    const cachedService = ModelPricingService.resetInstanceForTests({
      autoBackgroundRefresh: false
    })
    cachedService.configureCacheStorage(storage)

    const floorFallback = await cachedService.getPrice('deepseek', 'deepseek-v4-flash')
    expect(cachedService.pricingSource).toBe('cache')
    expect(floorFallback?.input).toBe(0.15)
    expect(floorFallback?.output).toBe(0.6)
    expect(floorFallback?.cacheRead).toBe(0.003)
  })

  it('does not block calculateCostMicros when remote refresh hangs or times out after TTL expiry', async () => {
    let rejectHangingFetch!: (reason?: unknown) => void
    globalThis.fetch = vi.fn(
      () =>
        new Promise<Response>((_resolve, reject) => {
          rejectHangingFetch = reject
        })
    ) as any

    const staleCache: ModelsDevSlimSnapshot = {
      version: 1,
      updatedAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(), // 2 hours ago (> 1h TTL)
      etag: 'W/"stale-etag"',
      providers: {
        openai: {
          'gpt-test-model': {
            input: 4,
            output: 12,
            context: 256_000,
            vision: true
          }
        }
      }
    }
    const { storage } = createMemoryCacheStorage(staleCache)

    const service = ModelPricingService.resetInstanceForTests({
      bundledSnapshot: {
        version: 1,
        updatedAt: '2025-01-01T00:00:00.000Z',
        providers: {
          openai: { 'gpt-test-model': { input: 2, output: 6 } }
        }
      }
    })
    service.configureCacheStorage(storage)

    const startMs = Date.now()
    const micros = await service.calculateCostMicros('openai', 'gpt-test-model', {
      inputTokens: 1_000_000,
      outputTokens: 500_000
    })
    const elapsedMs = Date.now() - startMs

    // 毫秒级立即用本地缓存返回：$4 + $6 = $10 = 10,000,000 micros，绝不等网络超时
    expect(elapsedMs).toBeLessThan(200)
    expect(micros).toBe(10_000_000)
    expect(service.pricingSource).toBe('cache')
    expect(globalThis.fetch).toHaveBeenCalledTimes(1)

    rejectHangingFetch(new Error('network timeout'))
    await service.waitForInFlightFetch()

    // 后台刷新失败后保留已有缓存价格，下次算费依然准确
    expect(service.hasCachedPrices).toBe(true)
    const fallbackMicros = await service.calculateCostMicros('openai', 'gpt-test-model', {
      inputTokens: 1_000_000,
      outputTokens: 0
    })
    expect(fallbackMicros).toBe(4_000_000)
  })

  it('persists remote 200 catalog with ETag, prefers newer cache on next boot, and renews on 304', async () => {
    const mockRemoteCatalog = {
      openai: {
        models: {
          'gpt-5-custom': {
            cost: {
              input: 5,
              output: 20,
              cache_read: 0.5,
              cache_write: 6.25,
              context_over_200k: {
                input: 10,
                output: 40,
                cache_read: 1,
                cache_write: 12.5
              }
            },
            limit: { context: 400_000 },
            modalities: { input: ['text', 'image'], output: ['text'] },
            reasoning_options: [{ type: 'effort', values: ['low', 'medium', 'high'] }]
          }
        }
      }
    }

    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      headers: {
        get: (name: string) => (name.toLowerCase() === 'etag' ? 'W/"etag-v1"' : null)
      },
      json: async () => mockRemoteCatalog
    })) as any

    const mem = createMemoryCacheStorage(null)
    const oldBundled: ModelsDevSlimSnapshot = {
      version: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      providers: {
        openai: { 'gpt-legacy': { input: 1, output: 2 } }
      }
    }

    const service1 = ModelPricingService.resetInstanceForTests({
      autoBackgroundRefresh: false,
      bundledSnapshot: oldBundled
    })
    service1.configureCacheStorage(mem.storage)

    await service1.forceRefresh()

    expect(service1.lastFetchFailed).toBe(false)
    expect(service1.pricingSource).toBe('remote')
    expect(service1.etag).toBe('W/"etag-v1"')
    expect(mem.getSaved()?.etag).toBe('W/"etag-v1"')
    expect(getModelContextWindow('gpt-5-custom')).toBe(400_000)
    expect(isVisionModelInRuntime('gpt-5-custom')).toBe(true)

    // 模拟下次冷启动（断网）：本地缓存比 bundled 更新，优先覆盖装载
    globalThis.fetch = vi.fn(async () => {
      throw new Error('offline')
    }) as any

    const service2 = ModelPricingService.resetInstanceForTests({
      autoBackgroundRefresh: false,
      bundledSnapshot: oldBundled
    })
    service2.configureCacheStorage(mem.storage)
    const cachedPrice = await service2.getPrice('openai', 'gpt-5-custom')
    expect(service2.pricingSource).toBe('cache')
    expect(cachedPrice?.input).toBe(5)
    expect(cachedPrice?.over200K?.input).toBe(10)

    // 模拟恢复联网后触发 304 Not Modified：验证携带 If-None-Match 并续期时间戳
    const beforeRenewMs = mem.getSaved()!.updatedAt
    await new Promise((r) => setTimeout(r, 10))

    let capturedHeaders: Record<string, string> | undefined
    globalThis.fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
      capturedHeaders = init?.headers as Record<string, string> | undefined
      return {
        ok: false,
        status: 304,
        headers: {
          get: (name: string) => (name.toLowerCase() === 'etag' ? 'W/"etag-v1"' : null)
        }
      } as unknown as Response
    }) as any

    await service2.forceRefresh()

    expect(capturedHeaders?.['If-None-Match']).toBe('W/"etag-v1"')
    expect(service2.lastFetchFailed).toBe(false)
    expect(service2.pricingSource).toBe('remote')
    expect(Date.parse(mem.getSaved()!.updatedAt)).toBeGreaterThan(Date.parse(beforeRenewMs))
  })

  it('keeps newer bundled snapshot when persisted cache is older after app upgrade', async () => {
    const outdatedCache: ModelsDevSlimSnapshot = {
      version: 1,
      updatedAt: '2025-06-01T00:00:00.000Z',
      providers: {
        openai: { 'gpt-upgrade-test': { input: 99, output: 199 } }
      }
    }
    const newerBundled: ModelsDevSlimSnapshot = {
      version: 1,
      updatedAt: '2026-11-14T00:00:00.000Z',
      providers: {
        openai: { 'gpt-upgrade-test': { input: 2.5, output: 10 } }
      }
    }
    const { storage } = createMemoryCacheStorage(outdatedCache)
    const service = ModelPricingService.resetInstanceForTests({
      autoBackgroundRefresh: false,
      bundledSnapshot: newerBundled
    })
    service.configureCacheStorage(storage)

    const price = await service.getPrice('openai', 'gpt-upgrade-test')
    expect(service.pricingSource).toBe('bundled')
    expect(price?.input).toBe(2.5)
  })

  it('parses v2 catalog format cleanly for fallback compatibility', () => {
    const slim = parseModelsDevApiToSlimSnapshot({
      anthropic: {
        models: {
          'claude-sonnet-v2': {
            limit: { context: 200_000 },
            modalities: { input: ['text/plain', 'image/png'], output: ['text/plain'] },
            capabilities: {
              reasoning: { supported: true, effort: ['low', 'high'] }
            },
            cost: {
              text: {
                input: {
                  price: 3,
                  cache: { read: 0.3, write: { '5m': 3.75 } },
                  overrides: [{ when: { context: { gt: 200_000 } }, price: 6 }]
                },
                output: {
                  price: 15,
                  overrides: [{ when: { context: { gt: 200_000 } }, price: 22.5 }]
                }
              }
            }
          }
        }
      }
    })

    const entry = slim.providers.anthropic?.['claude-sonnet-v2']
    expect(entry).toEqual({
      input: 3,
      output: 15,
      cacheRead: 0.3,
      cacheWrite: 3.75,
      over200K: {
        input: 6,
        output: 22.5,
        cacheRead: 0.3,
        cacheWrite: 3.75
      },
      context: 200_000,
      vision: true,
      reasoning: ['low', 'high']
    })
  })

  it('detects whether user has configured any online AI provider accurately', () => {
    expect(hasConfiguredOnlineAiProvider(undefined)).toBe(false)
    expect(hasConfiguredOnlineAiProvider([])).toBe(false)
    expect(
      hasConfiguredOnlineAiProvider([
        { id: 'openai', type: 'openai', isEnabled: false, apiKey: '' },
        { id: 'ollama', type: 'ollama', isEnabled: true, baseUrl: 'http://localhost:11434/v1' },
        { id: 'lmstudio', type: 'openai', isEnabled: true, baseUrl: 'http://127.0.0.1:1234/v1' },
        { id: 'custom-local', type: 'openai', isEnabled: true, baseUrl: 'http://[::1]:8080/v1' }
      ])
    ).toBe(false)

    expect(
      hasConfiguredOnlineAiProvider([
        { id: 'deepseek', type: 'openai', isEnabled: false, apiKey: 'sk-test-token' }
      ])
    ).toBe(true)

    expect(
      hasConfiguredOnlineAiProvider([
        { id: 'openai', type: 'openai', isEnabled: true, baseUrl: 'https://api.openai.com/v1' }
      ])
    ).toBe(true)
  })

  it('blocks automatic models.dev fetch when remoteRefreshGate returns false while preserving manual forceRefresh', async () => {
    const fetchSpy = vi.fn(async () => ({
      ok: true,
      status: 200,
      headers: {
        get: (name: string) => (name.toLowerCase() === 'etag' ? 'W/"etag-manual"' : null)
      },
      json: async () => ({
        openai: {
          models: {
            'gpt-manual-refresh': {
              cost: { input: 3, output: 9 }
            }
          }
        }
      })
    }))
    globalThis.fetch = fetchSpy as unknown as typeof fetch

    const staleCache: ModelsDevSlimSnapshot = {
      version: 1,
      updatedAt: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
      providers: {
        openai: {
          'gpt-local-cached': { input: 2, output: 8 }
        }
      }
    }
    const { storage } = createMemoryCacheStorage(staleCache)

    const service = ModelPricingService.resetInstanceForTests({
      bundledSnapshot: {
        version: 1,
        updatedAt: '2025-01-01T00:00:00.000Z',
        providers: {
          openai: { 'gpt-local-cached': { input: 1, output: 4 } }
        }
      }
    })
    service.configureCacheStorage(storage)
    service.configureRemoteRefreshGate(() => false)

    await service.ensureLoaded()
    const cachedPrice = await service.getPrice('openai', 'gpt-local-cached')
    await service.waitForInFlightFetch()

    expect(cachedPrice?.input).toBe(2)
    expect(service.pricingSource).toBe('cache')
    expect(fetchSpy).not.toHaveBeenCalled()

    // 手动在设置页点击刷新时不受启动门控限制
    await service.forceRefresh()
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(service.pricingSource).toBe('remote')
    const manualPrice = await service.getPrice('openai', 'gpt-manual-refresh')
    expect(manualPrice?.input).toBe(3)
  })
})
