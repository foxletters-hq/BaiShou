import {
  applyModelContextWindowRuntimeOverlay,
  applyReasoningCatalogPayload,
  applyVisionModelsRuntimeOverlay,
  logger,
  normalizeModelBaseId,
  type ReasoningCatalogPayload,
  type ReasoningCatalogRecord
} from '@baishou/shared'
import type {
  ModelsDevSlimSnapshot,
  SlimModelEntry,
  SlimTierPrice
} from './models-dev-snapshot.types'

/** 与 @baishou/shared vision-models.runtime.ts 对齐的纯画图模型排除规则 */
const VISION_EXCLUDE_PATTERNS = [
  /flash-image/i,
  /image-generation/i,
  /image-edit/i,
  /^gpt-image/i,
  /-image-preview/i,
  /imagen/i
]

/**
 * 白守内置供应商 ID → models.dev 候选供应商 ID 映射，
 * 确保如 gemini -> google、grok -> xai、dashscope -> alibaba-cn 等精确落到原厂牌价。
 */
export const PROVIDER_MODELS_DEV_ALIASES: Readonly<Record<string, readonly string[]>> = {
  openai: ['openai'],
  anthropic: ['anthropic'],
  gemini: ['google'],
  deepseek: ['deepseek'],
  grok: ['xai'],
  kimi: ['moonshotai', 'moonshotai-cn', 'kimi-for-coding', 'kimi-code-plan-cn'],
  dashscope: ['alibaba-cn', 'alibaba', 'alibaba-coding-plan-cn'],
  zhipu: ['zhipuai', 'zhipuai-coding-plan'],
  minimax: ['minimax', 'minimax-cn', 'minimax-coding-plan'],
  stepfun: ['stepfun', 'stepfun-ai'],
  xiaomimimo: ['xiaomi', 'xiaomi-token-plan-cn', 'xiaomi-token-plan-sgp'],
  doubao: ['volcengine', 'byteplus'],
  hunyuan: ['tencent-tokenhub', 'tencent-token-plan'],
  siliconflow: ['siliconflow', 'siliconflow-cn'],
  openrouter: ['openrouter'],
  opencodego: ['opencode-go', 'opencode'],
  mistral: ['mistral'],
  vertexai: ['google-vertex', 'google-vertex-anthropic'],
  vercel: ['vercel']
}

const DEEPSEEK_V4_FLASH_FLOOR_ENTRY: SlimModelEntry = {
  input: 0.15,
  output: 0.6,
  cacheRead: 0.003,
  context: 1_048_576,
  vision: true,
  reasoning: ['low', 'high', 'max']
}

/**
 * 内置原厂保底单价（纯 TS 常量，不依赖外部 JSON 打包或 AsyncStorage 旧缓存）：
 * DeepSeek 统一填写非高峰（Off-Peak）基础美元单价（每 1M tokens），
 * 高峰期 2x 由 ModelPricingService.calculateCostMicros -> applyDeepSeekPeakCost 统一乘算。
 */
export const OFFICIAL_PROVIDER_FLOOR_MODELS: Readonly<
  Record<string, Readonly<Record<string, SlimModelEntry>>>
> = {
  deepseek: {
    'deepseek-flash': DEEPSEEK_V4_FLASH_FLOOR_ENTRY,
    'deepseek-flash-latest': DEEPSEEK_V4_FLASH_FLOOR_ENTRY,
    'deepseek-v4-flash': DEEPSEEK_V4_FLASH_FLOOR_ENTRY,
    'deepseek-v4-flash-0731': DEEPSEEK_V4_FLASH_FLOOR_ENTRY,
    'deepseek-v4-flash-latest': DEEPSEEK_V4_FLASH_FLOOR_ENTRY,
    'deepseek-v4-flash-vision-exp': DEEPSEEK_V4_FLASH_FLOOR_ENTRY,
    'deepseek-v4.1-flash': DEEPSEEK_V4_FLASH_FLOOR_ENTRY,
    'deepseek-v4.1-flash-1017': DEEPSEEK_V4_FLASH_FLOOR_ENTRY
  }
}

const MODELS_DEV_TO_LOCAL_PROVIDERS: Readonly<Record<string, readonly string[]>> = (() => {
  const reverse: Record<string, string[]> = {}
  for (const [localId, devIds] of Object.entries(PROVIDER_MODELS_DEV_ALIASES)) {
    for (const devId of devIds) {
      if (!reverse[devId]) reverse[devId] = []
      if (!reverse[devId]!.includes(localId)) reverse[devId]!.push(localId)
    }
  }
  return reverse
})()

function roundPrice(value: unknown): number {
  const num = Number(value ?? 0)
  if (!Number.isFinite(num) || num <= 0) return 0
  return Math.round(num * 1e6) / 1e6
}

function firstFiniteNumber(val: unknown): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val
  if (val && typeof val === 'object' && !Array.isArray(val)) {
    for (const item of Object.values(val as Record<string, unknown>)) {
      if (typeof item === 'number' && Number.isFinite(item)) return item
    }
  }
  return 0
}

function parseCostToSlim(rawCost: unknown): Partial<SlimModelEntry> | null {
  if (!rawCost || typeof rawCost !== 'object') return null
  const cost = rawCost as Record<string, any>

  // 兼容 v2 格式 (cost.text.input.price / cost.text.output.price)
  if (cost.text && typeof cost.text === 'object') {
    const textInput = cost.text.input
    const textOutput = cost.text.output
    const input = roundPrice(textInput?.price)
    const output = roundPrice(textOutput?.price)
    if (input <= 0 && output <= 0) return null

    const cacheRead = roundPrice(textInput?.cache?.read)
    const cacheWrite = roundPrice(
      firstFiniteNumber(textInput?.cache?.write) ||
        firstFiniteNumber(textInput?.cache?.explicit?.write)
    )

    const find200k = (overrides: unknown) =>
      Array.isArray(overrides)
        ? overrides.find((item) => {
            const ctx = item?.when?.context
            return (ctx?.gt ?? ctx?.gte) === 200_000
          })
        : null

    const in200 = find200k(textInput?.overrides)
    const out200 = find200k(textOutput?.overrides)
    let over200K: SlimTierPrice | undefined
    if (in200 || out200) {
      const oCacheRead = roundPrice(in200?.cache?.read ?? cacheRead)
      const oCacheWrite = roundPrice(firstFiniteNumber(in200?.cache?.write) || cacheWrite)
      over200K = {
        input: roundPrice(in200?.price ?? input),
        output: roundPrice(out200?.price ?? output),
        ...(oCacheRead > 0 ? { cacheRead: oCacheRead } : {}),
        ...(oCacheWrite > 0 ? { cacheWrite: oCacheWrite } : {})
      }
    }

    return {
      input,
      ...(output > 0 ? { output } : {}),
      ...(cacheRead > 0 ? { cacheRead } : {}),
      ...(cacheWrite > 0 ? { cacheWrite } : {}),
      ...(over200K ? { over200K } : {})
    }
  }

  // v1 格式 (models.dev/api.json)
  const input = roundPrice(cost.input)
  const output = roundPrice(cost.output)
  if (input <= 0 && output <= 0) return null

  const cacheRead = roundPrice(cost.cache_read)
  const cacheWrite = roundPrice(cost.cache_write)
  const tier200 =
    cost.context_over_200k ||
    (Array.isArray(cost.tiers)
      ? cost.tiers.find((item: any) => item?.tier?.size === 200_000)
      : null)

  let over200K: SlimTierPrice | undefined
  if (tier200 && typeof tier200 === 'object') {
    const oCacheRead = roundPrice(tier200.cache_read)
    const oCacheWrite = roundPrice(tier200.cache_write)
    over200K = {
      input: roundPrice(tier200.input ?? input),
      output: roundPrice(tier200.output ?? output),
      ...(oCacheRead > 0 ? { cacheRead: oCacheRead } : {}),
      ...(oCacheWrite > 0 ? { cacheWrite: oCacheWrite } : {})
    }
  }

  return {
    input,
    ...(output > 0 ? { output } : {}),
    ...(cacheRead > 0 ? { cacheRead } : {}),
    ...(cacheWrite > 0 ? { cacheWrite } : {}),
    ...(over200K ? { over200K } : {})
  }
}

function parseReasoningField(model: Record<string, any>): boolean | string[] | undefined {
  if (Array.isArray(model.reasoning_options)) {
    const effort = model.reasoning_options.find(
      (opt: any) => opt?.type === 'effort' && Array.isArray(opt.values)
    )
    const values: string[] | undefined = effort?.values?.filter(
      (v: unknown): v is string => typeof v === 'string' && Boolean(v.trim()) && v !== 'null'
    )
    if (values && values.length > 0) return [...new Set<string>(values)]
  }
  const v2Reasoning = model.capabilities?.reasoning
  if (v2Reasoning && typeof v2Reasoning === 'object') {
    if (Array.isArray(v2Reasoning.effort) && v2Reasoning.effort.length > 0) {
      const efforts: string[] = v2Reasoning.effort.filter(
        (v: unknown): v is string => typeof v === 'string' && Boolean(v.trim())
      )
      return [...new Set<string>(efforts)]
    }
    if (v2Reasoning.supported === true) return true
  }
  if (model.reasoning === true) return true
  return undefined
}

const PRICING_PARSE_YIELD_PROVIDER_BATCH = 15

function yieldPricingEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

function parseProviderModelsToSlim(
  modelsData: Record<string, any>
): Record<string, SlimModelEntry> {
  const slimModels: Record<string, SlimModelEntry> = {}
  for (const [modelId, rawModel] of Object.entries<any>(modelsData)) {
    if (!rawModel || typeof rawModel !== 'object') continue
    const entry: SlimModelEntry = {}

    const costFields = parseCostToSlim(rawModel.cost)
    if (costFields) Object.assign(entry, costFields)

    const context = rawModel.limit?.context
    if (typeof context === 'number' && Number.isFinite(context) && context > 0) {
      entry.context = context
    }

    const inputs = rawModel.modalities?.input
    if (
      Array.isArray(inputs) &&
      inputs.some(
        (i: unknown) => typeof i === 'string' && (i === 'image' || i.startsWith('image/'))
      )
    ) {
      entry.vision = true
    }

    const reasoning = parseReasoningField(rawModel)
    if (reasoning !== undefined) {
      entry.reasoning = reasoning
    }

    if (Object.keys(entry).length > 0) {
      slimModels[modelId] = entry
    }
  }
  return slimModels
}

/**
 * 将远端 models.dev/api.json（兼容 v1/v2）清洗转换为轻量级 ModelsDevSlimSnapshot，
 * 用于内存更新与百 KB 级本地持久化缓存落盘。
 */
export function parseModelsDevApiToSlimSnapshot(
  rawApi: unknown,
  meta?: { updatedAt?: string; etag?: string; source?: string }
): ModelsDevSlimSnapshot {
  const providers: Record<string, Record<string, SlimModelEntry>> = {}
  if (!rawApi || typeof rawApi !== 'object' || Array.isArray(rawApi)) {
    return {
      version: 1,
      updatedAt: meta?.updatedAt ?? new Date().toISOString(),
      ...(meta?.etag ? { etag: meta.etag } : {}),
      source: meta?.source ?? 'https://models.dev/api.json',
      providers
    }
  }

  for (const [providerId, rawProvider] of Object.entries(rawApi as Record<string, any>)) {
    const modelsData = rawProvider?.models
    if (!modelsData || typeof modelsData !== 'object' || Array.isArray(modelsData)) continue

    const slimModels = parseProviderModelsToSlim(modelsData)
    if (Object.keys(slimModels).length > 0) {
      providers[providerId] = slimModels
    }
  }

  return {
    version: 1,
    updatedAt: meta?.updatedAt ?? new Date().toISOString(),
    ...(meta?.etag ? { etag: meta.etag } : {}),
    source: meta?.source ?? 'https://models.dev/api.json',
    providers
  }
}

/**
 * 分片让出事件循环版本的 models.dev/api.json 清洗转换，
 * 避免移动端解析上百个供应商全量目录时长时间阻塞 JS 主线程。
 */
export async function parseModelsDevApiToSlimSnapshotAsync(
  rawApi: unknown,
  meta?: { updatedAt?: string; etag?: string; source?: string }
): Promise<ModelsDevSlimSnapshot> {
  const providers: Record<string, Record<string, SlimModelEntry>> = {}
  if (!rawApi || typeof rawApi !== 'object' || Array.isArray(rawApi)) {
    return {
      version: 1,
      updatedAt: meta?.updatedAt ?? new Date().toISOString(),
      ...(meta?.etag ? { etag: meta.etag } : {}),
      source: meta?.source ?? 'https://models.dev/api.json',
      providers
    }
  }

  const entries = Object.entries(rawApi as Record<string, any>)
  for (let i = 0; i < entries.length; i += 1) {
    if (i > 0 && i % PRICING_PARSE_YIELD_PROVIDER_BATCH === 0) {
      await yieldPricingEventLoop()
    }
    const [providerId, rawProvider] = entries[i]!
    const modelsData = rawProvider?.models
    if (!modelsData || typeof modelsData !== 'object' || Array.isArray(modelsData)) continue

    const slimModels = parseProviderModelsToSlim(modelsData)
    if (Object.keys(slimModels).length > 0) {
      providers[providerId] = slimModels
    }
  }

  return {
    version: 1,
    updatedAt: meta?.updatedAt ?? new Date().toISOString(),
    ...(meta?.etag ? { etag: meta.etag } : {}),
    source: meta?.source ?? 'https://models.dev/api.json',
    providers
  }
}

export function isValidSlimSnapshot(candidate: unknown): candidate is ModelsDevSlimSnapshot {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return false
  const rec = candidate as Record<string, unknown>
  if (rec.version !== 1 || typeof rec.updatedAt !== 'string') return false
  if (!rec.providers || typeof rec.providers !== 'object' || Array.isArray(rec.providers)) {
    return false
  }
  return Object.keys(rec.providers as Record<string, unknown>).length > 0
}

/**
 * 同步将精简快照中的视觉模型、上下文窗口与思考档位应用到 @baishou/shared 运行时 overlay
 */
export function applySlimSnapshotOverlays(snapshot: ModelsDevSlimSnapshot): void {
  const visionIds = new Set<string>()
  const contextWindows: Record<string, number> = {}
  const reasoningByProvider: Record<string, Record<string, ReasoningCatalogRecord>> = {}
  const reasoningByModelId: Record<string, ReasoningCatalogRecord> = {}

  for (const [providerId, models] of Object.entries(snapshot.providers)) {
    if (!models || typeof models !== 'object') continue
    const targetProviderKeys = new Set<string>([
      providerId.toLowerCase(),
      ...(MODELS_DEV_TO_LOCAL_PROVIDERS[providerId] ?? [])
    ])

    for (const [modelId, entry] of Object.entries(models)) {
      if (!entry || typeof entry !== 'object') continue

      if (
        entry.vision === true &&
        !VISION_EXCLUDE_PATTERNS.some((pattern) => pattern.test(modelId))
      ) {
        visionIds.add(modelId)
      }

      if (
        typeof entry.context === 'number' &&
        Number.isFinite(entry.context) &&
        entry.context > 0
      ) {
        contextWindows[modelId] = entry.context
        const normalized = normalizeModelBaseId(modelId)
        if (normalized && !contextWindows[normalized]) {
          contextWindows[normalized] = entry.context
        }
      }

      if (Array.isArray(entry.reasoning) && entry.reasoning.length > 0) {
        const base = normalizeModelBaseId(modelId)
        if (base) {
          const record: ReasoningCatalogRecord = { values: [...entry.reasoning] }
          for (const pKey of targetProviderKeys) {
            if (!reasoningByProvider[pKey]) reasoningByProvider[pKey] = {}
            reasoningByProvider[pKey]![base] = record
          }
          reasoningByModelId[base] = record
        }
      }
    }
  }

  try {
    applyVisionModelsRuntimeOverlay([...visionIds].sort())
  } catch (err) {
    logger.warn('[ModelPricingService] Failed to apply vision overlay:', err as Error)
  }

  try {
    applyModelContextWindowRuntimeOverlay(contextWindows)
  } catch (err) {
    logger.warn('[ModelPricingService] Failed to apply context window overlay:', err as Error)
  }

  try {
    const payload: ReasoningCatalogPayload = {
      syncedAt: snapshot.updatedAt,
      source: snapshot.source ?? 'https://models.dev/api.json',
      byProvider: reasoningByProvider,
      byModelId: reasoningByModelId
    }
    applyReasoningCatalogPayload(payload)
  } catch (err) {
    logger.warn('[ModelPricingService] Failed to apply reasoning overlay:', err as Error)
  }
}
