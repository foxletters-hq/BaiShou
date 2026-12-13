import { AIProviderRegistry, type IAIProvider } from '@baishou/ai'
import { domainMutationBus } from '@baishou/core-mobile'
import {
  AIProviderConfig,
  GlobalModelsConfig,
  ProviderType,
  isChatModelForConnectionTest,
  resolveEnabledModelPool,
  resolveProviderBaseUrl
} from '@baishou/shared'
import {
  BASE_KNOWN_PROVIDERS_CONFIG,
  PROVIDER_NAME_I18N_MAP,
  type KnownProviderMeta
} from '../../../constants/known-ai-providers'
import i18n, { type TFunction } from 'i18next'

export interface ProviderListItem {
  id: string
  name: string
  defaultBase: string
  isSystem: boolean
  sortOrder: number
  isEnabled: boolean
}

export interface ProviderListGroups {
  enabled: ProviderListItem[]
  disabled: ProviderListItem[]
}

interface ProviderViewCacheSnapshot {
  providers: AIProviderConfig[]
  derivedList: {
    items: ProviderListItem[]
    language: string
  } | null
}

/**
 * 底层 SettingsRepository 已维护全键写穿缓存；此处仅保留单一 UI 导航交接快照
 * （移除独立易漂移的第二层 providerListItemsCache，列表项严格作为该快照在当前语言下的派生投影），
 * 并统一订阅 DomainMutationBus 与 i18n 语言变更失效，防止与 SettingsRepository 产生陈旧不一致。
 */
let providerViewSnapshot: ProviderViewCacheSnapshot | null = null

function resolveCurrentLanguage(): string {
  return typeof i18n?.language === 'string' ? i18n.language : ''
}

function invalidateDerivedProviderListItems(): void {
  if (providerViewSnapshot) {
    providerViewSnapshot.derivedList = null
  }
}

if (typeof domainMutationBus?.subscribe === 'function') {
  domainMutationBus.subscribe((event) => {
    if (
      (event.domain === 'vault' && event.action === 'switch') ||
      (event.domain === 'sync' &&
        (event.action === 'complete' || event.action === 'resync-complete'))
    ) {
      clearProviderSettingsCache()
      return
    }
    if (event.domain === 'settings' && event.action === 'update') {
      const key = event.meta?.key
      if (key === undefined || key === 'ai_providers') {
        clearProviderSettingsCache()
      } else if (key === 'settings') {
        invalidateDerivedProviderListItems()
      }
    }
  })
}

if (typeof i18n?.on === 'function') {
  i18n.on('languageChanged', () => {
    invalidateDerivedProviderListItems()
  })
}

export function clearProviderSettingsCache(): void {
  providerViewSnapshot = null
}

/**
 * 读取 UI 导航交接快照（仅用于首屏渲染优化，随时可能被 sync.complete / settings.update 清空）。
 * 严禁作为写路径的数据源使用；所有写操作必须走 `mutateProviderSettings`。
 */
export function peekProviderSettingsCache(): AIProviderConfig[] | null {
  return providerViewSnapshot ? providerViewSnapshot.providers : null
}

export function peekProviderListItemsCache(): ProviderListItem[] | null {
  if (!providerViewSnapshot?.derivedList) return null
  if (providerViewSnapshot.derivedList.language !== resolveCurrentLanguage()) {
    providerViewSnapshot.derivedList = null
    return null
  }
  return providerViewSnapshot.derivedList.items
}

export function writeProviderSettingsCache(
  list: AIProviderConfig[],
  options?: { keepListCache?: boolean }
): void {
  const previousDerived =
    options?.keepListCache &&
    providerViewSnapshot?.derivedList &&
    providerViewSnapshot.derivedList.language === resolveCurrentLanguage()
      ? providerViewSnapshot.derivedList
      : null
  providerViewSnapshot = {
    providers: list,
    derivedList: previousDerived
  }
}

export function writeProviderListItemsCache(items: ProviderListItem[]): void {
  // 禁止在无源快照时写入孤立的列表项缓存
  if (!providerViewSnapshot) return
  providerViewSnapshot.derivedList = {
    items,
    language: resolveCurrentLanguage()
  }
}

export function buildAndCacheProviderListItems(
  savedProviders: AIProviderConfig[],
  t: TFunction
): ProviderListItem[] {
  const items = buildProviderListItems(savedProviders, t)
  // 仅当 savedProviders 为当前快照源引用时记录派生列表投影，避免陈旧/临时草稿污染缓存
  if (providerViewSnapshot && providerViewSnapshot.providers === savedProviders) {
    providerViewSnapshot.derivedList = {
      items,
      language: resolveCurrentLanguage()
    }
  }
  return items
}

/** 内置目录或已保存的自定义供应商均为有效详情页目标 */
export function isValidProviderId(providerId: string, savedProviders: AIProviderConfig[]): boolean {
  if (BASE_KNOWN_PROVIDERS_CONFIG.some((p) => p.id === providerId)) return true
  return savedProviders.some((p) => p.id === providerId)
}

export function buildProviderListItems(
  savedProviders: AIProviderConfig[],
  t: TFunction
): ProviderListItem[] {
  const savedById = new Map(savedProviders.map((p) => [p.id, p]))

  const knownItems: ProviderListItem[] = BASE_KNOWN_PROVIDERS_CONFIG.map(
    (meta: KnownProviderMeta, index: number) => {
      const saved = savedById.get(meta.id)
      const name = PROVIDER_NAME_I18N_MAP[meta.id]
        ? t(PROVIDER_NAME_I18N_MAP[meta.id], meta.name)
        : meta.name
      return {
        id: meta.id,
        name: saved?.name || name,
        defaultBase: meta.defaultBase,
        isSystem: meta.isSystem ?? true,
        sortOrder: saved?.sortOrder ?? index,
        isEnabled: saved?.isEnabled ?? false
      }
    }
  )

  const knownIds = new Set(knownItems.map((p) => p.id))
  const customItems: ProviderListItem[] = savedProviders
    .filter((p) => !knownIds.has(p.id))
    .map((p) => ({
      id: p.id,
      name: p.name || p.id,
      defaultBase: p.baseUrl || '',
      isSystem: p.isSystem ?? false,
      sortOrder: p.sortOrder ?? 999,
      isEnabled: p.isEnabled ?? false
    }))

  return [...knownItems, ...customItems].sort((a, b) => {
    if (a.isEnabled !== b.isEnabled) return a.isEnabled ? -1 : 1
    return a.sortOrder - b.sortOrder
  })
}

export function splitProviderListItems(items: ProviderListItem[]): ProviderListGroups {
  const enabled: ProviderListItem[] = []
  const disabled: ProviderListItem[] = []
  for (const item of items) {
    if (item.isEnabled) enabled.push(item)
    else disabled.push(item)
  }
  return { enabled, disabled }
}

export function mergeProviderListGroups(groups: ProviderListGroups): ProviderListItem[] {
  return [...groups.enabled, ...groups.disabled]
}

/** 扁平列表拖拽时限制在同一启用状态分组内（兼容旧版 ProviderSortableList / HMR 缓存） */
export function reorderProviderItemsWithinGroups(
  items: ProviderListItem[],
  from: number,
  to: number
): ProviderListItem[] {
  if (from === to || from < 0 || to < 0 || from >= items.length) return items

  const enabledCount = items.filter((i) => i.isEnabled).length
  const moving = items[from]
  if (!moving) return items

  let target = to
  if (moving.isEnabled) {
    target = Math.min(Math.max(0, target), Math.max(0, enabledCount - 1))
  } else {
    target = Math.min(Math.max(enabledCount, target), items.length - 1)
  }

  if (from === target) return items

  const next = [...items]
  const [removed] = next.splice(from, 1)
  if (!removed) return items
  next.splice(target, 0, removed)
  return next
}

export function reorderEnabledProviders(
  allItems: ProviderListItem[],
  enabledReordered: ProviderListItem[]
): ProviderListItem[] {
  const disabled = allItems.filter((item) => !item.isEnabled)
  return mergeProviderListGroups({ enabled: enabledReordered, disabled })
}

export function reorderDisabledProviders(
  allItems: ProviderListItem[],
  disabledReordered: ProviderListItem[]
): ProviderListItem[] {
  const enabled = allItems.filter((item) => item.isEnabled)
  return mergeProviderListGroups({ enabled, disabled: disabledReordered })
}

/** 启用供应商时排到已启用分组末尾 */
export function computeSortOrderOnEnable(items: ProviderListItem[]): number {
  const enabledOrders = items.filter((p) => p.isEnabled).map((p) => p.sortOrder)
  return enabledOrders.length > 0 ? Math.max(...enabledOrders) + 1 : 0
}

export function getProviderConfig(
  savedProviders: AIProviderConfig[],
  providerId: string,
  meta?: ProviderListItem
): AIProviderConfig {
  const existing = savedProviders.find((p) => p.id === providerId)
  if (existing) return existing

  const known = BASE_KNOWN_PROVIDERS_CONFIG.find((p) => p.id === providerId)
  const type = (known?.id ?? providerId) as ProviderType
  const defaultBase = meta?.defaultBase ?? known?.defaultBase ?? ''

  return {
    id: providerId,
    name: meta?.name ?? known?.name ?? providerId,
    type,
    apiKey: '',
    baseUrl: resolveProviderBaseUrl(providerId, type, defaultBase),
    models: [],
    enabledModels: [],
    defaultDialogueModel: '',
    defaultNamingModel: '',
    isEnabled: false,
    isSystem: meta?.isSystem ?? known?.isSystem ?? false,
    sortOrder: meta?.sortOrder ?? 999
  }
}

/** 按拖拽后的视觉顺序写入 sortOrder（与桌面 settings:reorder-providers 一致） */
export function applyProviderOrderFromIds(
  savedProviders: AIProviderConfig[],
  orderedIds: string[],
  itemsMeta?: ProviderListItem[]
): AIProviderConfig[] {
  const next = [...savedProviders]
  const metaById = new Map((itemsMeta ?? []).map((p) => [p.id, p]))

  const ensure = (id: string): AIProviderConfig => {
    const found = next.find((p) => p.id === id)
    if (found) return found
    const created = getProviderConfig(next, id, metaById.get(id))
    next.push(created)
    return created
  }

  orderedIds.forEach((id, index) => {
    ensure(id).sortOrder = index
  })

  return next
}

export function patchProviderInList(
  providers: AIProviderConfig[],
  providerId: string,
  updates: Partial<AIProviderConfig>,
  meta?: ProviderListItem
): AIProviderConfig[] {
  const sanitizePatched = (item: AIProviderConfig): AIProviderConfig => {
    const patched: AIProviderConfig & { api_key?: string } = { ...item }
    if (updates.apiKey !== undefined) {
      patched.apiKey = String(updates.apiKey).trim() === '' ? '' : updates.apiKey
      delete patched.api_key
    }
    return patched
  }

  const index = providers.findIndex((p) => p.id === providerId)
  if (index >= 0) {
    const next = [...providers]
    next[index] = sanitizePatched({ ...next[index], ...updates })
    return next
  }
  return [
    ...providers,
    sanitizePatched({ ...getProviderConfig(providers, providerId, meta), ...updates })
  ]
}

export function effectiveProviderBaseUrl(
  providerId: string,
  type: ProviderType | string,
  baseUrl: string,
  defaultBase: string
): string {
  return resolveProviderBaseUrl(providerId, type, baseUrl || defaultBase)
}

function toRegistryConfig(config: AIProviderConfig, baseUrl: string): AIProviderConfig {
  return { ...config, baseUrl }
}

export async function fetchProviderModelsViaRegistry(
  config: AIProviderConfig,
  apiKey: string,
  baseUrl: string
): Promise<string[]> {
  const registry = AIProviderRegistry.getInstance()
  const instance = registry.getOrUpdateProvider(
    toRegistryConfig({ ...config, apiKey }, baseUrl)
  ) as IAIProvider & {
    fetchAvailableModels?: () => Promise<string[]>
  }
  if (!instance.fetchAvailableModels) {
    throw new Error('Provider does not support fetchAvailableModels')
  }
  return instance.fetchAvailableModels()
}

export async function testProviderConnectionViaRegistry(
  config: AIProviderConfig,
  apiKey: string,
  baseUrl: string,
  testModelId: string
): Promise<void> {
  const registry = AIProviderRegistry.getInstance()
  const instance = registry.getOrUpdateProvider(
    toRegistryConfig({ ...config, apiKey }, baseUrl)
  ) as IAIProvider & {
    testConnection?: (modelId: string) => Promise<void>
  }
  if (!instance.testConnection) {
    throw new Error('Provider does not support testConnection')
  }
  await instance.testConnection(testModelId)
}

export function getChatModelsForTest(config: AIProviderConfig): string[] {
  const pool = resolveEnabledModelPool(config)
  return pool.filter((m) => isChatModelForConnectionTest(m))
}

export async function pruneGlobalModelsForProviders(
  settingsManager: {
    getGlobal: <T>(key: string) => Promise<T | null | undefined>
    set: (key: string, val: unknown) => Promise<void>
    pruneInvalidVaultModelOverrides: (providers: AIProviderConfig[]) => Promise<unknown>
  },
  providers: AIProviderConfig[]
): Promise<void> {
  const globalModels = await settingsManager.getGlobal<GlobalModelsConfig>('global_models')
  if (globalModels) {
    let changed = false
    const isValid = (pId?: string, mId?: string) => {
      if (!pId || !mId) return true
      const prov = providers.find((p) => p.id === pId && p.isEnabled)
      if (!prov) return false
      if (prov.enabledModels && !prov.enabledModels.includes(mId)) return false
      return true
    }

    const nextGlobal = { ...globalModels }
    if (!isValid(nextGlobal.globalDialogueProviderId, nextGlobal.globalDialogueModelId)) {
      nextGlobal.globalDialogueProviderId = ''
      nextGlobal.globalDialogueModelId = ''
      changed = true
    }
    if (!isValid(nextGlobal.globalGraphProviderId, nextGlobal.globalGraphModelId)) {
      nextGlobal.globalGraphProviderId = ''
      nextGlobal.globalGraphModelId = ''
      changed = true
    }
    if (!isValid(nextGlobal.globalNamingProviderId, nextGlobal.globalNamingModelId)) {
      nextGlobal.globalNamingProviderId = ''
      nextGlobal.globalNamingModelId = ''
      changed = true
    }
    if (!isValid(nextGlobal.globalSummaryProviderId, nextGlobal.globalSummaryModelId)) {
      nextGlobal.globalSummaryProviderId = ''
      nextGlobal.globalSummaryModelId = ''
      changed = true
    }
    if (!isValid(nextGlobal.globalEmbeddingProviderId, nextGlobal.globalEmbeddingModelId)) {
      nextGlobal.globalEmbeddingProviderId = ''
      nextGlobal.globalEmbeddingModelId = ''
      changed = true
    }
    if (changed) {
      await settingsManager.set('global_models', nextGlobal)
    }
  }
  await settingsManager.pruneInvalidVaultModelOverrides(providers)
}

export interface ProviderSettingsManagerLike {
  get: <T>(key: string) => Promise<T | null | undefined>
  getGlobal?: <T>(key: string) => Promise<T | null | undefined>
  set: (key: string, val: unknown) => Promise<void>
  setWithoutFlush?: (key: string, val: unknown) => Promise<void>
  scheduleFlushToDisk?: () => void
  pruneInvalidVaultModelOverrides?: (providers: AIProviderConfig[]) => Promise<unknown>
}

export interface MutateProviderSettingsOptions {
  /** 高频拖拽排序走写 SQLite + 防抖落盘 */
  deferredFlush?: boolean
  /** 写入后联动裁剪失效的全局默认模型与小窝模型覆写 */
  pruneGlobalModels?: boolean
}

let providerMutationQueue: Promise<unknown> = Promise.resolve()

/**
 * 串行化读取-修改-写回 `ai_providers`：
 * 始终从底层 SettingsManager 读取权威配置，杜绝因后台云同步（sync.complete）清空
 * UI 导航快照后将空数组回写进 SQLite/磁盘导致旧供应商与 API 密钥丢失。
 */
export async function mutateProviderSettings(
  settingsManager: ProviderSettingsManagerLike,
  updater: (current: AIProviderConfig[]) => AIProviderConfig[],
  options?: MutateProviderSettingsOptions
): Promise<AIProviderConfig[]> {
  const run = async (): Promise<AIProviderConfig[]> => {
    const raw = await settingsManager.get<AIProviderConfig[]>('ai_providers')
    const current = Array.isArray(raw) ? raw : []
    const next = updater(current)
    if (next === current) {
      writeProviderSettingsCache(current)
      return current
    }
    if (options?.deferredFlush && settingsManager.setWithoutFlush) {
      await settingsManager.setWithoutFlush('ai_providers', next)
      settingsManager.scheduleFlushToDisk?.()
    } else {
      await settingsManager.set('ai_providers', next)
    }
    if (
      options?.pruneGlobalModels &&
      settingsManager.getGlobal &&
      settingsManager.pruneInvalidVaultModelOverrides
    ) {
      await pruneGlobalModelsForProviders(
        {
          getGlobal: (key) => settingsManager.getGlobal!(key),
          set: (key, val) => settingsManager.set(key, val),
          pruneInvalidVaultModelOverrides: (providers) =>
            settingsManager.pruneInvalidVaultModelOverrides!(providers)
        },
        next
      )
    }
    writeProviderSettingsCache(next)
    return next
  }

  const task = providerMutationQueue.then(run, run)
  providerMutationQueue = task.then(
    () => undefined,
    () => undefined
  )
  return task
}

export function areProviderListItemsEqual(
  a: readonly ProviderListItem[],
  b: readonly ProviderListItem[]
): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i]
    const right = b[i]
    if (
      left.id !== right.id ||
      left.name !== right.name ||
      left.defaultBase !== right.defaultBase ||
      left.isSystem !== right.isSystem ||
      left.sortOrder !== right.sortOrder ||
      left.isEnabled !== right.isEnabled
    ) {
      return false
    }
  }
  return true
}
