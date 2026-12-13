import { logger } from '@baishou/shared'
import { isValidSlimSnapshot } from './models-dev-catalog.parser'
import type { ModelsDevSlimSnapshot, PricingCacheStorage } from './models-dev-snapshot.types'

export const PRICING_CACHE_STORAGE_KEY = 'baishou:models-dev-pricing-cache:v1'

let customStorage: PricingCacheStorage | null = null

export function configurePricingCacheStorage(storage: PricingCacheStorage | null): void {
  customStorage = storage
}

export function getConfiguredPricingCacheStorage(): PricingCacheStorage | null {
  return customStorage
}

export async function readPersistedPricingSnapshot(): Promise<ModelsDevSlimSnapshot | null> {
  if (!customStorage) return null
  try {
    const data = await customStorage.read()
    return isValidSlimSnapshot(data) ? data : null
  } catch (err) {
    logger.warn('[ModelPricingService] Native cache read failed:', err as Error)
    return null
  }
}

export async function writePersistedPricingSnapshot(
  snapshot: ModelsDevSlimSnapshot
): Promise<void> {
  if (!customStorage) return
  try {
    await customStorage.write(snapshot)
  } catch (err) {
    logger.warn('[ModelPricingService] Native cache write failed:', err as Error)
  }
}
