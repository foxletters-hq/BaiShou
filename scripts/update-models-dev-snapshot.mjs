#!/usr/bin/env node
/**
 * 维护者发版前一键更新内置精简版 models.dev 离线快照：
 *   node scripts/update-models-dev-snapshot.mjs
 *
 * 特性：
 * 1. 优先拉取线上 https://models.dev/api.json（v1 格式）；
 * 2. 若 Node fetch 超时/不可达，自动回退尝试系统 curl 或本地兜底快照（兼容 opencode v2 格式）；
 * 3. 清洗剔除无用元数据，仅保留白守消费字段（input/output/cacheRead/cacheWrite/over200K/context/vision/reasoning）；
 * 4. 自动调用 Prettier 格式化输出 JSON，确保与仓库 format:check 100% 兼容。
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(join(root, 'package.json'))

const DEFAULT_OUTPUT = join(root, 'packages/ai/src/pricing/data/models-dev-snapshot.json')
const MODELS_DEV_URL = process.env.MODELS_DEV_API_URL || 'https://models.dev/api.json'
const DEFAULT_FALLBACK_SNAPSHOT = process.env.MODELS_DEV_FALLBACK_FILE || ''

const MINIMUM_PROVIDERS = 30
const MINIMUM_MODELS = 800

/**
 * 覆盖白守全部内置供应商、主流原厂实验室、国内外云平台与常用聚合网关，
 * 过滤掉纯二手套壳转发站中的重复冗余词条，将打包体积稳定控制在几百 KB 内。
 */
const INCLUDED_PROVIDERS = new Set([
  'openai',
  'anthropic',
  'google',
  'google-vertex',
  'google-vertex-anthropic',
  'deepseek',
  'xai',
  'mistral',
  'cohere',
  'perplexity',
  'groq',
  'ai21',
  'openrouter',
  'vercel',
  'opencode',
  'opencode-go',
  'amazon-bedrock',
  'azure',
  'azure-cognitive-services',
  'cloudflare-workers-ai',
  'cloudflare-ai-gateway',
  'siliconflow',
  'siliconflow-cn',
  'moonshotai',
  'moonshotai-cn',
  'kimi-for-coding',
  'kimi-code-plan-cn',
  'kimi-code-plan-global',
  'alibaba',
  'alibaba-cn',
  'alibaba-coding-plan',
  'alibaba-coding-plan-cn',
  'alibaba-token-plan',
  'alibaba-token-plan-cn',
  'zhipuai',
  'zhipuai-coding-plan',
  'minimax',
  'minimax-cn',
  'minimax-coding-plan',
  'minimax-cn-coding-plan',
  'stepfun',
  'stepfun-ai',
  'stepfun-step-plan',
  'stepfun-ai-step-plan',
  'xiaomi',
  'xiaomi-token-plan-cn',
  'xiaomi-token-plan-sgp',
  'xiaomi-token-plan-ams',
  'volcengine',
  'volcengine-coding-plan',
  'byteplus',
  'tencent-tokenhub',
  'tencent-token-plan',
  'tencent-coding-plan',
  'sensenova',
  'togetherai',
  'fireworks-ai',
  'deepinfra',
  'huggingface',
  'nvidia',
  'cerebras',
  'github-models',
  'github-copilot'
])

/**
 * 原厂常见模型别名保底（基础非高峰价；DeepSeek 高峰翻倍由运行时 applyDeepSeekPeakCost 统一处理），
 * 防止远端 models.dev 漏收常见别名（如 deepseek-v4.1-flash）或短暂下架导致离线算费为 0。
 */
const OFFICIAL_PROVIDER_FLOOR_MODELS = {
  deepseek: {
    'deepseek-flash': {
      input: 0.15,
      output: 0.6,
      cacheRead: 0.003,
      context: 1048576,
      vision: true,
      reasoning: ['low', 'high', 'max']
    },
    'deepseek-flash-latest': {
      input: 0.15,
      output: 0.6,
      cacheRead: 0.003,
      context: 1048576,
      vision: true,
      reasoning: ['low', 'high', 'max']
    },
    'deepseek-v4-flash': {
      input: 0.15,
      output: 0.6,
      cacheRead: 0.003,
      context: 1048576,
      vision: true,
      reasoning: ['low', 'high', 'max']
    },
    'deepseek-v4-flash-0731': {
      input: 0.15,
      output: 0.6,
      cacheRead: 0.003,
      context: 1048576,
      vision: true,
      reasoning: ['low', 'high', 'max']
    },
    'deepseek-v4-flash-latest': {
      input: 0.15,
      output: 0.6,
      cacheRead: 0.003,
      context: 1048576,
      vision: true,
      reasoning: ['low', 'high', 'max']
    },
    'deepseek-v4-flash-vision-exp': {
      input: 0.15,
      output: 0.6,
      cacheRead: 0.003,
      context: 1048576,
      vision: true,
      reasoning: ['low', 'high', 'max']
    },
    'deepseek-v4.1-flash': {
      input: 0.15,
      output: 0.6,
      cacheRead: 0.003,
      context: 1048576,
      vision: true,
      reasoning: ['low', 'high', 'max']
    },
    'deepseek-v4.1-flash-1017': {
      input: 0.15,
      output: 0.6,
      cacheRead: 0.003,
      context: 1048576,
      vision: true,
      reasoning: ['low', 'high', 'max']
    }
  }
}

function roundPrice(value) {
  const num = Number(value ?? 0)
  if (!Number.isFinite(num) || num <= 0) return 0
  return Math.round(num * 1e6) / 1e6
}

function firstFiniteNumber(val) {
  if (typeof val === 'number' && Number.isFinite(val)) return val
  if (val && typeof val === 'object' && !Array.isArray(val)) {
    for (const v of Object.values(val)) {
      if (typeof v === 'number' && Number.isFinite(v)) return v
    }
  }
  return 0
}

function extractCostFromModel(model) {
  const cost = model?.cost
  if (!cost || typeof cost !== 'object') return null

  // v2 格式: cost.text.input.price / cost.text.output.price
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

    const find200kOverride = (overrides) => {
      if (!Array.isArray(overrides)) return null
      return overrides.find((item) => {
        const ctx = item?.when?.context
        const size = ctx?.gt ?? ctx?.gte
        return size === 200_000
      })
    }

    const in200 = find200kOverride(textInput?.overrides)
    const out200 = find200kOverride(textOutput?.overrides)
    let over200K
    if (in200 || out200) {
      const oInput = roundPrice(in200?.price ?? input)
      const oOutput = roundPrice(out200?.price ?? output)
      const oCacheRead = roundPrice(in200?.cache?.read ?? cacheRead)
      const oCacheWrite = roundPrice(firstFiniteNumber(in200?.cache?.write) || cacheWrite)
      over200K = {
        input: oInput,
        output: oOutput,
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

  // v1 格式: cost.input / cost.output / cost.cache_read / cost.cache_write / cost.context_over_200k
  const input = roundPrice(cost.input)
  const output = roundPrice(cost.output)
  if (input <= 0 && output <= 0) return null

  const cacheRead = roundPrice(cost.cache_read)
  const cacheWrite = roundPrice(cost.cache_write)
  const tier200 =
    cost.context_over_200k ||
    (Array.isArray(cost.tiers) ? cost.tiers.find((t) => t?.tier?.size === 200_000) : null)

  let over200K
  if (tier200 && typeof tier200 === 'object') {
    const oInput = roundPrice(tier200.input ?? input)
    const oOutput = roundPrice(tier200.output ?? output)
    const oCacheRead = roundPrice(tier200.cache_read)
    const oCacheWrite = roundPrice(tier200.cache_write)
    over200K = {
      input: oInput,
      output: oOutput,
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

function extractVisionFlag(model) {
  const inputs = model?.modalities?.input
  if (!Array.isArray(inputs)) return false
  return inputs.some(
    (item) => typeof item === 'string' && (item === 'image' || item.startsWith('image/'))
  )
}

function extractReasoningField(model) {
  // v1: reasoning_options [{ type: 'effort', values: [...] }] 或 reasoning: true
  if (Array.isArray(model?.reasoning_options)) {
    const effortOpt = model.reasoning_options.find(
      (opt) => opt?.type === 'effort' && Array.isArray(opt.values)
    )
    const values = effortOpt?.values?.filter(
      (val) => typeof val === 'string' && Boolean(val.trim()) && val !== 'null'
    )
    if (values && values.length > 0) return [...new Set(values)]
  }
  // v2: capabilities.reasoning { supported: boolean, effort?: string[] }
  const v2Reasoning = model?.capabilities?.reasoning
  if (v2Reasoning && typeof v2Reasoning === 'object') {
    if (Array.isArray(v2Reasoning.effort) && v2Reasoning.effort.length > 0) {
      return [...new Set(v2Reasoning.effort.filter((v) => typeof v === 'string' && v.trim()))]
    }
    if (v2Reasoning.supported === true) return true
  }
  if (model?.reasoning === true) return true
  return undefined
}

function toSlimModelEntry(model) {
  if (!model || typeof model !== 'object') return null
  const entry = {}

  const cost = extractCostFromModel(model)
  if (cost) Object.assign(entry, cost)

  const context = model?.limit?.context
  if (typeof context === 'number' && Number.isFinite(context) && context > 0) {
    entry.context = context
  }

  if (extractVisionFlag(model)) {
    entry.vision = true
  }

  const reasoning = extractReasoningField(model)
  if (reasoning !== undefined) {
    entry.reasoning = reasoning
  }

  return Object.keys(entry).length > 0 ? entry : null
}

async function fetchRawCatalog(fromFile) {
  if (fromFile) {
    const resolved = resolve(fromFile)
    return {
      text: readFileSync(resolved, 'utf8'),
      source: `file:${resolved}`,
      etag: undefined
    }
  }

  try {
    const response = await fetch(MODELS_DEV_URL, {
      signal: AbortSignal.timeout(30_000),
      headers: { Accept: 'application/json' }
    })
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}`)
    }
    return {
      text: await response.text(),
      source: MODELS_DEV_URL,
      etag: response.headers.get('etag') || undefined
    }
  } catch (fetchErr) {
    console.warn(
      `[update-models-dev-snapshot] Node fetch failed (${fetchErr.message}), trying curl...`
    )
  }

  const curlBin = process.platform === 'win32' ? 'curl.exe' : 'curl'
  const curlRes = spawnSync(curlBin, ['-fsSL', '--max-time', '30', MODELS_DEV_URL], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024
  })
  if (curlRes.status === 0 && curlRes.stdout && curlRes.stdout.trim().startsWith('{')) {
    return {
      text: curlRes.stdout,
      source: MODELS_DEV_URL,
      etag: undefined
    }
  }

  if (DEFAULT_FALLBACK_SNAPSHOT && existsSync(DEFAULT_FALLBACK_SNAPSHOT)) {
    console.warn(
      `[update-models-dev-snapshot] Falling back to local snapshot: ${DEFAULT_FALLBACK_SNAPSHOT}`
    )
    return {
      text: readFileSync(DEFAULT_FALLBACK_SNAPSHOT, 'utf8'),
      source: 'models.dev-fallback-snapshot',
      etag: undefined
    }
  }

  throw new Error('Unable to fetch models.dev catalog via fetch, curl, or local fallback snapshot')
}

function parseCliArgs(argv) {
  let output = DEFAULT_OUTPUT
  let fromFile = null
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--output' && argv[i + 1]) {
      output = resolve(argv[++i])
    } else if (argv[i] === '--from-file' && argv[i + 1]) {
      fromFile = argv[++i]
    }
  }
  return { output, fromFile }
}

function formatWithPrettier(filePath) {
  const prettierBin = require.resolve('prettier/bin/prettier.cjs')
  const res = spawnSync(process.execPath, [prettierBin, '--write', filePath], {
    cwd: root,
    stdio: 'inherit'
  })
  if (res.status !== 0) {
    throw new Error(`Prettier format failed for ${filePath}`)
  }
}

async function main() {
  const { output, fromFile } = parseCliArgs(process.argv.slice(2))
  const { text, source, etag } = await fetchRawCatalog(fromFile)
  const rawCatalog = JSON.parse(text)

  const providers = {}
  let modelCount = 0

  for (const providerId of Object.keys(rawCatalog).sort()) {
    if (!INCLUDED_PROVIDERS.has(providerId)) continue
    const provider = rawCatalog[providerId]
    if (!provider?.models || typeof provider.models !== 'object') continue

    const slimModels = {}
    for (const modelId of Object.keys(provider.models).sort()) {
      const slim = toSlimModelEntry(provider.models[modelId])
      if (slim) {
        slimModels[modelId] = slim
        modelCount++
      }
    }
    if (Object.keys(slimModels).length > 0) {
      providers[providerId] = slimModels
    }
  }

  for (const [providerId, floorModels] of Object.entries(OFFICIAL_PROVIDER_FLOOR_MODELS)) {
    const existing = providers[providerId] || {}
    for (const [modelId, floorEntry] of Object.entries(floorModels)) {
      if (!existing[modelId] || (!existing[modelId].input && !existing[modelId].output)) {
        existing[modelId] = { ...floorEntry, ...(existing[modelId] || {}) }
        if (!providers[providerId]?.[modelId]) {
          modelCount++
        }
      }
    }
    providers[providerId] = Object.fromEntries(
      Object.entries(existing).sort(([a], [b]) => a.localeCompare(b))
    )
  }

  const providerCount = Object.keys(providers).length
  if (providerCount < MINIMUM_PROVIDERS || modelCount < MINIMUM_MODELS) {
    throw new Error(
      `Snapshot validation failed: got ${providerCount} providers / ${modelCount} models`
    )
  }

  const snapshot = {
    version: 1,
    updatedAt: new Date().toISOString(),
    ...(etag ? { etag } : {}),
    source: 'https://models.dev/api.json',
    providers
  }

  mkdirSync(dirname(output), { recursive: true })
  writeFileSync(output, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8')
  formatWithPrettier(output)

  const finalBytes = readFileSync(output).byteLength
  console.log(
    `[update-models-dev-snapshot] Generated ${output} from ${source}: ` +
      `${providerCount} providers, ${modelCount} models, ${(finalBytes / 1024).toFixed(1)} KB`
  )
}

await main()
