import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { logger } from '@baishou/shared'
import { isValidSlimSnapshot } from './models-dev-catalog.parser'
import type { ModelsDevSlimSnapshot, PricingCacheStorage } from './models-dev-snapshot.types'

export const PRICING_CACHE_STORAGE_KEY = 'baishou:models-dev-pricing-cache:v1'
const DEFAULT_NODE_CACHE_FILENAME = 'baishou-models-dev-pricing-cache.v1.json'

let customStorage: PricingCacheStorage | null = null

export function configurePricingCacheStorage(storage: PricingCacheStorage | null): void {
  customStorage = storage
}

export function getConfiguredPricingCacheStorage(): PricingCacheStorage | null {
  return customStorage
}

function getWebLocalStorage(): Storage | null {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
      return globalThis.localStorage ?? null
    }
  } catch {
    // 沙箱环境访问 localStorage 可能抛 SecurityError
  }
  return null
}

function isAutomatedTestRuntime(): boolean {
  if (typeof process === 'undefined' || !process.env) return false
  return Boolean(process.env.VITEST || process.env.NODE_ENV === 'test')
}

function resolveDefaultNodeCacheFilePath(): string | null {
  if (typeof process === 'undefined' || !process.versions?.node) return null
  const envOverride = process.env?.BAISHOU_PRICING_CACHE_FILE?.trim()
  if (envOverride) return envOverride
  if (isAutomatedTestRuntime()) return null
  try {
    return path.join(os.tmpdir(), DEFAULT_NODE_CACHE_FILENAME)
  } catch {
    return null
  }
}

export async function readPersistedPricingSnapshot(): Promise<ModelsDevSlimSnapshot | null> {
  if (customStorage) {
    try {
      const data = await customStorage.read()
      return isValidSlimSnapshot(data) ? data : null
    } catch (err) {
      logger.warn('[ModelPricingService] Custom cache read failed:', err as Error)
      return null
    }
  }

  const webStorage = getWebLocalStorage()
  if (webStorage) {
    try {
      const raw = webStorage.getItem(PRICING_CACHE_STORAGE_KEY)
      if (!raw) return null
      const parsed = JSON.parse(raw)
      return isValidSlimSnapshot(parsed) ? parsed : null
    } catch {
      return null
    }
  }

  const filePath = resolveDefaultNodeCacheFilePath()
  if (!filePath) return null
  try {
    const raw = await fs.promises.readFile(filePath, 'utf8')
    const parsed = JSON.parse(raw)
    return isValidSlimSnapshot(parsed) ? parsed : null
  } catch {
    return null
  }
}

export async function writePersistedPricingSnapshot(
  snapshot: ModelsDevSlimSnapshot
): Promise<void> {
  if (customStorage) {
    try {
      await customStorage.write(snapshot)
    } catch (err) {
      logger.warn('[ModelPricingService] Custom cache write failed:', err as Error)
    }
    return
  }

  const webStorage = getWebLocalStorage()
  if (webStorage) {
    try {
      webStorage.setItem(PRICING_CACHE_STORAGE_KEY, JSON.stringify(snapshot))
    } catch {
      // QuotaExceeded 静默降级
    }
    return
  }

  const filePath = resolveDefaultNodeCacheFilePath()
  if (!filePath) return
  try {
    await fs.promises.mkdir(path.dirname(filePath), { recursive: true })
    await fs.promises.writeFile(filePath, JSON.stringify(snapshot), 'utf8')
  } catch (err) {
    logger.warn('[ModelPricingService] Default node cache write failed:', err as Error)
  }
}
