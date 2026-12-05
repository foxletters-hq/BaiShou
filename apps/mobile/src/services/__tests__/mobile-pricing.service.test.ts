import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const storageBacking = new Map<string, string>()

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async (key: string) => storageBacking.get(key) ?? null),
    setItem: vi.fn(async (key: string, val: string) => {
      storageBacking.set(key, val)
    }),
    removeItem: vi.fn(async (key: string) => {
      storageBacking.delete(key)
    })
  }
}))

import { ModelPricingService, PRICING_CACHE_STORAGE_KEY } from '@baishou/ai'
import { MobilePricingService } from '../mobile-pricing.service'

describe('mobile-pricing.service (models.dev offline snapshot & AsyncStorage ETag cache)', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    storageBacking.clear()
    ModelPricingService.resetInstanceForTests({ autoBackgroundRefresh: false })
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    ModelPricingService.resetInstanceForTests({ autoBackgroundRefresh: false })
  })

  it('synchronously provides bundled models-dev-snapshot.json floor at 0ms and stays silent when offline', async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new Error('Network unreachable')
    }) as unknown as typeof fetch

    const svc = new MobilePricingService()
    const core = ModelPricingService.getInstance()

    // 0ms synchronous floor before any async ensureLoaded finishes
    expect(core.hasCachedPrices).toBe(true)
    expect(core.pricingSource).toBe('bundled')
    expect(core.getPriceSync('openai', 'gpt-4o')).not.toBeNull()

    // Offline ensureLoaded + refresh must never throw and keep bundled prices available
    await expect(svc.ensureLoaded()).resolves.toBeUndefined()
    const refreshRes = await svc.refresh()
    expect(refreshRes.hasPrices).toBe(true)
    expect(refreshRes.loadFailed).toBe(true)
    expect(refreshRes.pricingSource).toBe('bundled')
  })

  it('persists remote snapshot + ETag into AsyncStorage and handles HTTP 304 Not Modified cleanly', async () => {
    const mockModelsPayload = {
      openai: {
        id: 'openai',
        models: {
          'gpt-4o': {
            id: 'gpt-4o',
            attachment: true,
            reasoning: false,
            cost: { input: 2.5, output: 10 },
            limit: { context: 128000, output: 16384 }
          }
        }
      }
    }

    const seenIfNoneMatch: Array<string | null> = []
    let callCount = 0
    globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      callCount += 1
      const headers = new Headers(init?.headers)
      seenIfNoneMatch.push(headers.get('If-None-Match'))
      if (callCount === 1) {
        return new Response(JSON.stringify(mockModelsPayload), {
          status: 200,
          headers: { etag: 'W/"etag-v16-1"' }
        })
      }
      return new Response(null, { status: 304 })
    }) as unknown as typeof fetch

    const svc = new MobilePricingService()
    const res1 = await svc.refresh()
    expect(res1.success).toBe(true)
    expect(res1.pricingSource).toBe('remote')
    expect(storageBacking.has(PRICING_CACHE_STORAGE_KEY)).toBe(true)

    const persisted = JSON.parse(storageBacking.get(PRICING_CACHE_STORAGE_KEY)!) as {
      etag?: string
    }
    expect(persisted.etag).toBe('W/"etag-v16-1"')

    // Cold reboot with persisted AsyncStorage cache -> sends If-None-Match -> 304 keeps cached source
    ModelPricingService.resetInstanceForTests({ autoBackgroundRefresh: false })
    const svcAfterReboot = new MobilePricingService()
    const res2 = await svcAfterReboot.refresh()
    expect(seenIfNoneMatch[1]).toBe('W/"etag-v16-1"')
    expect(res2.success).toBe(true)
    expect(res2.loadFailed).toBe(false)
  })

  it('tolerates corrupted JSON in AsyncStorage without crashing and falls back to bundled snapshot', async () => {
    storageBacking.set(PRICING_CACHE_STORAGE_KEY, '{corrupted-json')
    globalThis.fetch = vi.fn(async () => {
      throw new Error('Offline')
    }) as unknown as typeof fetch

    const svc = new MobilePricingService()
    await expect(svc.ensureLoaded()).resolves.toBeUndefined()
    const status = await svc.getStatus()
    expect(status.hasPrices).toBe(true)
    expect(status.pricingSource).toBe('bundled')
  })
})
