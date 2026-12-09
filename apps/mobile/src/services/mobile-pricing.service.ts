import AsyncStorage from '@react-native-async-storage/async-storage'
import {
  ModelPricingService,
  PRICING_CACHE_STORAGE_KEY,
  type ModelsDevSlimSnapshot,
  type PricingSource
} from '@baishou/ai'
import { logger } from '@baishou/shared'

export interface MobilePricingStatus {
  lastUpdated: string | null
  hasPrices: boolean
  loadFailed: boolean
  pricingSource: PricingSource
}

/**
 * Thin wrapper around @baishou/ai ModelPricingService for mobile boot/settings.
 * Injects AsyncStorage persistence so offline launches use cached ?? bundled prices silently.
 */
export class MobilePricingService {
  private readonly pricing = ModelPricingService.getInstance()

  constructor() {
    this.pricing.configureCacheStorage({
      read: async () => {
        try {
          const raw = await AsyncStorage.getItem(PRICING_CACHE_STORAGE_KEY)
          if (!raw) return null
          const parsed: unknown = JSON.parse(raw)
          if (!parsed || typeof parsed !== 'object') return null
          return parsed as ModelsDevSlimSnapshot
        } catch {
          return null
        }
      },
      write: async (snapshot) => {
        await AsyncStorage.setItem(PRICING_CACHE_STORAGE_KEY, JSON.stringify(snapshot))
      }
    })
  }

  peekStatus(): MobilePricingStatus {
    return {
      lastUpdated: this.pricing.lastFetchTime?.toISOString() ?? null,
      hasPrices: this.pricing.hasCachedPrices,
      loadFailed: this.pricing.lastFetchFailed,
      pricingSource: this.pricing.pricingSource
    }
  }

  hasPrice(providerId: string | null | undefined, modelId: string | null | undefined): boolean {
    if (!modelId) return false
    return this.pricing.getPriceSync(providerId || '', modelId) !== null
  }

  subscribe(listener: () => void): () => void {
    return this.pricing.subscribe(listener)
  }

  async ensureLoaded(): Promise<void> {
    try {
      await this.pricing.ensureLoaded()
    } catch (e: unknown) {
      logger.warn('[MobilePricing] ensureLoaded failed:', e as Error)
    }
  }

  async getStatus(): Promise<MobilePricingStatus> {
    await this.ensureLoaded()
    return {
      lastUpdated: this.pricing.lastFetchTime?.toISOString() ?? null,
      hasPrices: this.pricing.hasCachedPrices,
      loadFailed: this.pricing.lastFetchFailed,
      pricingSource: this.pricing.pricingSource
    }
  }

  async refresh(): Promise<MobilePricingStatus & { success: boolean }> {
    try {
      await this.pricing.forceRefresh()
      const status = await this.getStatus()
      return {
        ...status,
        success: !this.pricing.lastFetchFailed
      }
    } catch (e: unknown) {
      logger.error('[MobilePricing] refresh failed:', e as Error)
      return {
        lastUpdated: this.pricing.lastFetchTime?.toISOString() ?? null,
        hasPrices: this.pricing.hasCachedPrices,
        loadFailed: true,
        pricingSource: this.pricing.pricingSource,
        success: false
      }
    }
  }
}

export const mobilePricingService = new MobilePricingService()
