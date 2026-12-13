/**
 * models.dev 精简离线快照与持久化缓存协议定义
 */

export type PricingSource = 'bundled' | 'cache' | 'remote'

export interface SlimTierPrice {
  input: number
  output: number
  cacheRead?: number
  cacheWrite?: number
}

export interface SlimModelEntry {
  input?: number
  output?: number
  cacheRead?: number
  cacheWrite?: number
  over200K?: SlimTierPrice
  context?: number
  vision?: boolean
  /** boolean 或 effort 档位数组（如 ["low", "medium", "high"]） */
  reasoning?: boolean | string[]
}

export interface ModelsDevSlimSnapshot {
  version: 1
  updatedAt: string
  etag?: string
  source?: string
  providers: Record<string, Record<string, SlimModelEntry>>
}

export interface PricingCacheStorage {
  read: () => Promise<ModelsDevSlimSnapshot | null> | ModelsDevSlimSnapshot | null
  write: (snapshot: ModelsDevSlimSnapshot) => Promise<void> | void
}
