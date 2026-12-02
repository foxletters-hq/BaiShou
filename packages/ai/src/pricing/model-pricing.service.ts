/**
 * ModelPricingService - 动态阶梯模型计价器（内置离线快照保底 + 本地持久化缓存 + ETag 静默刷新）
 * 返回微美分 (costMicros)。
 */

import {
  applyDeepSeekPeakCost,
  applyReasoningCatalogFromModelsDevApi,
  logger,
  normalizeModelBaseId
} from '@baishou/shared'
import bundledSnapshotJson from './data/models-dev-snapshot.json'
import {
  hasConfiguredOnlineAiProvider,
  type RemotePricingRefreshGate
} from './model-pricing-gate.util'
import {
  OFFICIAL_PROVIDER_FLOOR_MODELS,
  PROVIDER_MODELS_DEV_ALIASES,
  applySlimSnapshotOverlays,
  isValidSlimSnapshot,
  parseModelsDevApiToSlimSnapshotAsync
} from './models-dev-catalog.parser'
import type {
  ModelsDevSlimSnapshot,
  PricingCacheStorage,
  PricingSource
} from './models-dev-snapshot.types'
import {
  PRICING_CACHE_STORAGE_KEY,
  configurePricingCacheStorage,
  readPersistedPricingSnapshot,
  writePersistedPricingSnapshot
} from './pricing-cache.storage'

export {
  PRICING_CACHE_STORAGE_KEY,
  configurePricingCacheStorage,
  type ModelsDevSlimSnapshot,
  type PricingCacheStorage,
  type PricingSource
}

export interface TokenUsage {
  inputTokens: number
  outputTokens: number
  cachedInputTokens?: number
  cacheWriteInputTokens?: number
}

export class ModelPrice {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  over200K?: ModelPrice

  constructor(data: {
    input: number
    output: number
    cacheRead?: number
    cacheWrite?: number
    over200K?: ModelPrice
  }) {
    this.input = data.input
    this.output = data.output
    this.cacheRead = data.cacheRead || 0
    this.cacheWrite = data.cacheWrite || 0
    this.over200K = data.over200K
  }

  /**
   * 计算美元级总费用
   */
  public calculateCost(usage: TokenUsage): number {
    const cacheRead = usage.cachedInputTokens || 0
    const cacheWrite = usage.cacheWriteInputTokens || 0
    const totalInput = usage.inputTokens + cacheRead + cacheWrite
    const effectivePrice = this.over200K && totalInput > 200000 ? this.over200K : this

    const inputCost = (usage.inputTokens * effectivePrice.input) / 1000000
    const outputCost = (usage.outputTokens * effectivePrice.output) / 1000000
    const cacheReadCost = (cacheRead * effectivePrice.cacheRead) / 1000000
    const cacheWriteCost = (cacheWrite * effectivePrice.cacheWrite) / 1000000

    return inputCost + outputCost + cacheReadCost + cacheWriteCost
  }
}

function parseSafeDate(iso?: string): Date | undefined {
  if (!iso) return undefined
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? new Date(ms) : undefined
}

const PRICING_BUILD_YIELD_PROVIDER_BATCH = 15

function yieldPricingTick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

function buildProviderPricesIntoMap(
  map: Map<string, ModelPrice>,
  providerId: string,
  models: Record<string, any> | null | undefined
): void {
  if (!models || typeof models !== 'object') return
  for (const [modelId, entry] of Object.entries(models)) {
    const inputPrice = entry?.input ?? 0
    const outputPrice = entry?.output ?? 0
    if (inputPrice <= 0 && outputPrice <= 0) continue

    let over200kPriceObj: ModelPrice | undefined
    if (entry.over200K) {
      over200kPriceObj = new ModelPrice({
        input: entry.over200K.input ?? inputPrice,
        output: entry.over200K.output ?? outputPrice,
        cacheRead: entry.over200K.cacheRead ?? 0,
        cacheWrite: entry.over200K.cacheWrite ?? 0
      })
    }

    map.set(
      `${providerId}/${modelId}`,
      new ModelPrice({
        input: inputPrice,
        output: outputPrice,
        cacheRead: entry.cacheRead ?? 0,
        cacheWrite: entry.cacheWrite ?? 0,
        over200K: over200kPriceObj
      })
    )
  }
}

function buildPriceMapFromSnapshot(snapshot: ModelsDevSlimSnapshot): Map<string, ModelPrice> {
  const map = new Map<string, ModelPrice>()
  for (const [providerId, models] of Object.entries(snapshot.providers)) {
    buildProviderPricesIntoMap(map, providerId, models)
  }
  return map
}

async function buildPriceMapFromSnapshotAsync(
  snapshot: ModelsDevSlimSnapshot
): Promise<Map<string, ModelPrice>> {
  const map = new Map<string, ModelPrice>()
  const entries = Object.entries(snapshot.providers)
  for (let i = 0; i < entries.length; i += 1) {
    if (i > 0 && i % PRICING_BUILD_YIELD_PROVIDER_BATCH === 0) {
      await yieldPricingTick()
    }
    const [providerId, models] = entries[i]!
    buildProviderPricesIntoMap(map, providerId, models)
  }
  return map
}

function resolveBundledSnapshotModule(raw: unknown): ModelsDevSlimSnapshot | null {
  if (isValidSlimSnapshot(raw)) return raw
  if (raw && typeof raw === 'object' && 'default' in (raw as Record<string, unknown>)) {
    const inner = (raw as { default?: unknown }).default
    if (isValidSlimSnapshot(inner)) return inner
  }
  return null
}

function buildBuiltinOfficialFloorMap(): Map<string, ModelPrice> {
  const map = new Map<string, ModelPrice>()
  for (const [providerId, models] of Object.entries(OFFICIAL_PROVIDER_FLOOR_MODELS)) {
    buildProviderPricesIntoMap(map, providerId, models)
  }
  return map
}

function mergeWithFloorPrices(
  floor: ReadonlyMap<string, ModelPrice>,
  overlay: ReadonlyMap<string, ModelPrice>
): Map<string, ModelPrice> {
  if (floor.size === 0) return new Map(overlay)
  const merged = new Map<string, ModelPrice>(floor)
  for (const [key, value] of overlay.entries()) {
    merged.set(key, value)
  }
  return merged
}

const BUNDLED_SNAPSHOT = resolveBundledSnapshotModule(bundledSnapshotJson)

export { hasConfiguredOnlineAiProvider, type RemotePricingRefreshGate }

export interface ModelPricingInitOptions {
  /** 单测可选：禁用后台自动联网刷新或替换内置快照 */
  autoBackgroundRefresh?: boolean
  bundledSnapshot?: ModelsDevSlimSnapshot | null
  canAutoFetchRemote?: RemotePricingRefreshGate | null
}

export class ModelPricingService {
  private static instance: ModelPricingService | null = null
  private prices: Map<string, ModelPrice> = new Map()
  private lowerCasePrices: Map<string, ModelPrice> = new Map()
  private readonly floorPrices: Map<string, ModelPrice> = new Map()
  private _pricingSource: PricingSource = 'bundled'
  private _currentSnapshot: ModelsDevSlimSnapshot | null = null
  private _etag?: string
  private _lastFetchTime?: Date
  private _remoteVerifiedAt?: Date
  private _lastAttemptTime?: Date
  private _lastFetchFailed = false
  private cacheHydrated = false
  private cacheHydratePromise: Promise<void> | null = null
  private inFlightFetch: Promise<void> | null = null
  private readonly autoBackgroundRefresh: boolean
  private remoteRefreshGate: RemotePricingRefreshGate | null = null
  private readonly listeners = new Set<() => void>()

  private readonly CACHE_DURATION_MS = 60 * 60 * 1000 // 1小时缓存有效期
  private readonly FAILED_RETRY_COOLDOWN_MS = 5 * 60 * 1000 // 失败后 5 分钟内不再后台重试
  private readonly FETCH_TIMEOUT_MS = 8000 // 后台静默刷新超时放宽至 8s

  private constructor(options?: ModelPricingInitOptions) {
    this.autoBackgroundRefresh = options?.autoBackgroundRefresh ?? true
    this.remoteRefreshGate = options?.canAutoFetchRemote ?? null
    const useDefaultBundled = options?.bundledSnapshot === undefined
    const floorSnapshot = useDefaultBundled ? BUNDLED_SNAPSHOT : options.bundledSnapshot
    if (useDefaultBundled) {
      for (const [key, price] of buildBuiltinOfficialFloorMap()) {
        this.floorPrices.set(key, price)
      }
    }
    if (floorSnapshot && isValidSlimSnapshot(floorSnapshot)) {
      const snapshotFloorPrices = buildPriceMapFromSnapshot(floorSnapshot)
      for (const [key, price] of snapshotFloorPrices) {
        this.floorPrices.set(key, price)
      }
      this.applySnapshot(floorSnapshot, 'bundled', new Map(this.floorPrices))
    } else if (this.floorPrices.size > 0) {
      this.setPricesWithIndex(new Map(this.floorPrices))
      this._pricingSource = 'bundled'
    }
  }

  public static getInstance(): ModelPricingService {
    if (!ModelPricingService.instance) {
      ModelPricingService.instance = new ModelPricingService()
    }
    return ModelPricingService.instance
  }

  /** 供桌面主进程 / 移动端注入持久化缓存适配器 */
  public configureCacheStorage(storage: PricingCacheStorage | null): void {
    configurePricingCacheStorage(storage)
    this.cacheHydrated = false
    this.cacheHydratePromise = null
  }

  /** 供桌面主进程 / 移动端注入自动联网刷新门控（未配置在线服务商时阻止静默请求 models.dev） */
  public configureRemoteRefreshGate(gate: RemotePricingRefreshGate | null): void {
    this.remoteRefreshGate = gate
  }

  /** 供单测重置单例与自定义初始化参数 */
  public static resetInstanceForTests(options?: ModelPricingInitOptions): ModelPricingService {
    ModelPricingService.instance = new ModelPricingService(options)
    return ModelPricingService.instance
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private notifyListeners(): void {
    for (const listener of this.listeners) {
      try {
        listener()
      } catch {
        // 忽略外部监听器异常
      }
    }
  }

  /** 当前生效价格表更新时间（bundled / cache / remote） */
  public get lastFetchTime(): Date | undefined {
    return this._lastFetchTime
  }

  /** 当前价格表数据源 */
  public get pricingSource(): PricingSource {
    return this._pricingSource
  }

  /** 当前缓存 ETag */
  public get etag(): string | undefined {
    return this._etag
  }

  /** 是否已有可用的缓存价格表（内置快照保底下第 0ms 起恒为 true） */
  public get hasCachedPrices(): boolean {
    return this.prices.size > 0
  }

  /** 最近一次远程网络拉取是否失败 */
  public get lastFetchFailed(): boolean {
    return this._lastFetchFailed
  }

  /** 等待正在进行的后台静默刷新（供单测或调试使用） */
  public async waitForInFlightFetch(): Promise<void> {
    if (this.inFlightFetch) {
      await this.inFlightFetch
    }
  }

  /**
   * 强制向远程刷新价格表（用于计费面板手动点击「刷新」按钮，等待实时结果）
   */
  public async forceRefresh(): Promise<void> {
    await this.hydrateFromCacheOnce()
    await this.fetchPrices()
  }

  private setPricesWithIndex(nextPrices: Map<string, ModelPrice>): void {
    this.prices = nextPrices
    const lower = new Map<string, ModelPrice>()
    for (const [key, value] of nextPrices.entries()) {
      const lowerKey = key.toLowerCase()
      if (!lower.has(lowerKey)) {
        lower.set(lowerKey, value)
      }
    }
    this.lowerCasePrices = lower
  }

  /**
   * 同步从当前内存价格表查询模型单价
   */
  public getPriceSync(providerId: string, modelId: string): ModelPrice | null {
    const cleanProvider = providerId.trim()
    const cleanModel = modelId.trim()
    if (!cleanModel) return null

    const lowerProvider = cleanProvider.toLowerCase()
    const lowerModel = cleanModel.toLowerCase()
    const baseModel = normalizeModelBaseId(cleanModel)

    const preciseKey = `${cleanProvider}/${cleanModel}`
    const exact =
      this.prices.get(preciseKey) ?? this.lowerCasePrices.get(`${lowerProvider}/${lowerModel}`)
    if (exact) return exact

    const aliases = PROVIDER_MODELS_DEV_ALIASES[lowerProvider]
    if (aliases) {
      for (const devProviderId of aliases) {
        const aliased =
          this.prices.get(`${devProviderId}/${cleanModel}`) ??
          this.lowerCasePrices.get(`${devProviderId.toLowerCase()}/${lowerModel}`)
        if (aliased) return aliased
      }
      if (baseModel && baseModel !== lowerModel) {
        for (const devProviderId of aliases) {
          const aliasedBase = this.lowerCasePrices.get(
            `${devProviderId.toLowerCase()}/${baseModel}`
          )
          if (aliasedBase) return aliasedBase
        }
      }
    }

    if (baseModel && baseModel !== lowerModel) {
      const baseDirect = this.lowerCasePrices.get(`${lowerProvider}/${baseModel}`)
      if (baseDirect) return baseDirect
    }

    for (const [key, value] of this.prices.entries()) {
      if (key.endsWith(`/${cleanModel}`)) return value
    }
    for (const [key, value] of this.lowerCasePrices.entries()) {
      if (key.endsWith(`/${lowerModel}`)) return value
    }
    if (baseModel && baseModel !== lowerModel) {
      for (const [key, value] of this.lowerCasePrices.entries()) {
        if (key.endsWith(`/${baseModel}`)) return value
      }
    }
    return null
  }

  /**
   * 自动加载本地缓存并获取模型单价；若已超 1h TTL 则在后台非阻塞静默刷新，绝不卡顿当前返回
   */
  public async getPrice(providerId: string, modelId: string): Promise<ModelPrice | null> {
    await this.ensureLoaded()
    return this.getPriceSync(providerId, modelId)
  }

  /**
   * 直接进行微美分 (Micros) 计算 (1 USD = 1,000,000 micros)
   */
  public async calculateCostMicros(
    providerId: string,
    modelId: string,
    usage: TokenUsage
  ): Promise<number> {
    const price = await this.getPrice(providerId, modelId)
    if (!price) {
      logger.info(
        `[ModelPricingService] No price found for ${providerId}/${modelId}. Defaulting to 0.`
      )
      return 0
    }

    const costInUSD = applyDeepSeekPeakCost(providerId, price.calculateCost(usage))
    logger.info(
      `[ModelPricingService] Calculation for ${providerId}/${modelId}: inputTokens=${usage.inputTokens}, outputTokens=${usage.outputTokens} -> USD=${costInUSD}`
    )
    return Math.round(costInUSD * 1000000)
  }

  /**
   * 确保本地缓存已水合；仅当允许自动远程刷新且超过 TTL 时才在后台静默拉取，纯本地用户零外部请求
   */
  public async ensureLoaded(): Promise<void> {
    await this.hydrateFromCacheOnce()

    if (this.prices.size > 0) {
      if (
        this.autoBackgroundRefresh &&
        this.shouldTriggerRemoteRefresh() &&
        (await this.isRemoteAutoRefreshAllowed())
      ) {
        this.triggerBackgroundRefresh()
      }
      return
    }

    if (this.shouldTriggerRemoteRefresh() && (await this.isRemoteAutoRefreshAllowed())) {
      await this.fetchPrices()
    }
  }

  private async isRemoteAutoRefreshAllowed(): Promise<boolean> {
    if (!this.remoteRefreshGate) return true
    try {
      return Boolean(await this.remoteRefreshGate())
    } catch {
      return false
    }
  }

  private applySnapshot(
    snapshot: ModelsDevSlimSnapshot,
    source: PricingSource,
    precomputedPrices?: Map<string, ModelPrice>
  ): void {
    const rawPrices = precomputedPrices ?? buildPriceMapFromSnapshot(snapshot)
    if (rawPrices.size === 0) return

    const nextPrices =
      source === 'bundled' ? rawPrices : mergeWithFloorPrices(this.floorPrices, rawPrices)
    this.setPricesWithIndex(nextPrices)
    this._currentSnapshot = snapshot
    this._pricingSource = source
    const parsedDate = parseSafeDate(snapshot.updatedAt)
    if (parsedDate) {
      this._lastFetchTime = parsedDate
    }
    if (source !== 'bundled' && snapshot.etag) {
      this._etag = snapshot.etag
    }
    applySlimSnapshotOverlays(snapshot)
  }

  private async hydrateFromCacheOnce(): Promise<void> {
    if (this.cacheHydrated) return
    if (this.cacheHydratePromise) {
      await this.cacheHydratePromise
      return
    }

    this.cacheHydratePromise = (async () => {
      try {
        const cached = await readPersistedPricingSnapshot()
        if (!cached) return

        const cachedMs = Date.parse(cached.updatedAt)
        const currentMs = this._currentSnapshot ? Date.parse(this._currentSnapshot.updatedAt) : 0
        const isNewerThanCurrent =
          Number.isFinite(cachedMs) && (!Number.isFinite(currentMs) || cachedMs >= currentMs)

        if (this._pricingSource !== 'remote' && isNewerThanCurrent) {
          this.applySnapshot(cached, 'cache')
          this._remoteVerifiedAt = new Date(cachedMs)
          this.notifyListeners()
        }
      } finally {
        this.cacheHydrated = true
        this.cacheHydratePromise = null
      }
    })()

    await this.cacheHydratePromise
  }

  private shouldTriggerRemoteRefresh(): boolean {
    const now = Date.now()
    if (this._remoteVerifiedAt && now - this._remoteVerifiedAt.getTime() < this.CACHE_DURATION_MS) {
      return false
    }
    if (
      this._lastFetchFailed &&
      this._lastAttemptTime &&
      now - this._lastAttemptTime.getTime() < this.FAILED_RETRY_COOLDOWN_MS
    ) {
      return false
    }
    return true
  }

  private triggerBackgroundRefresh(): void {
    if (this.inFlightFetch) return
    void this.fetchPrices().catch((err) => {
      logger.warn('[ModelPricingService] background refresh error:', err as Error)
    })
  }

  private async fetchPrices(): Promise<void> {
    if (this.inFlightFetch) {
      await this.inFlightFetch
      return
    }

    const run = async () => {
      this._lastAttemptTime = new Date()
      let timeoutId: ReturnType<typeof setTimeout> | null = null
      try {
        const controller = new AbortController()
        timeoutId = setTimeout(() => controller.abort(), this.FETCH_TIMEOUT_MS)

        const fetcher = (globalThis as any).customNetFetch || fetch
        const headers: Record<string, string> = {}
        if (this._etag) {
          headers['If-None-Match'] = this._etag
        }

        const response = await fetcher('https://models.dev/api.json', {
          signal: controller.signal,
          ...(Object.keys(headers).length > 0 ? { headers } : {})
        })
        clearTimeout(timeoutId)
        timeoutId = null

        const now = new Date()
        const nowIso = now.toISOString()

        if (response.status === 304 && this._currentSnapshot) {
          const nextEtag = response.headers?.get?.('etag') || this._etag
          const renewed: ModelsDevSlimSnapshot = {
            ...this._currentSnapshot,
            updatedAt: nowIso,
            ...(nextEtag ? { etag: nextEtag } : {})
          }
          this._currentSnapshot = renewed
          this._etag = nextEtag
          this._pricingSource = 'remote'
          this._lastFetchTime = now
          this._remoteVerifiedAt = now
          this._lastFetchFailed = false
          await writePersistedPricingSnapshot(renewed)
          this.notifyListeners()
          return
        }

        if (!response.ok) {
          logger.warn(`[ModelPricingService] models.dev returned HTTP ${response.status}`)
          this._lastFetchFailed = true
          return
        }

        const data = await response.json()
        await yieldPricingTick()
        const responseEtag = response.headers?.get?.('etag') || undefined
        const slimSnapshot = await parseModelsDevApiToSlimSnapshotAsync(data, {
          updatedAt: nowIso,
          etag: responseEtag
        })
        await yieldPricingTick()
        const nextPrices = await buildPriceMapFromSnapshotAsync(slimSnapshot)
        if (nextPrices.size === 0) {
          logger.warn('[ModelPricingService] Empty catalog from models.dev, keeping floor prices')
          this._lastFetchFailed = true
          return
        }

        await yieldPricingTick()
        this.applySnapshot(slimSnapshot, 'remote', nextPrices)
        await yieldPricingTick()
        applyReasoningCatalogFromModelsDevApi(data)
        this._etag = responseEtag
        this._lastFetchTime = now
        this._remoteVerifiedAt = now
        this._lastFetchFailed = false

        await writePersistedPricingSnapshot(slimSnapshot)
        this.notifyListeners()
      } catch (e: any) {
        logger.warn('[ModelPricingService] prices fetch failed (keeping cached/bundled floor):', e)
        this._lastFetchFailed = true
      } finally {
        if (timeoutId) clearTimeout(timeoutId)
      }
    }

    this.inFlightFetch = run()
    try {
      await this.inFlightFetch
    } finally {
      this.inFlightFetch = null
    }
  }
}
