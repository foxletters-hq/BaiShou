import { isTtsProviderId, resolveTtsProviderBaseUrl } from './tts-defaults'
import { MIMO_TTS_DEFAULT_MODELS } from './mimo-tts.util'
import { MINIMAX_TTS_DEFAULT_MODELS } from './minimax-tts.util'
import {
  ELEVENLABS_TTS_DEFAULT_MODELS,
  extractElevenLabsErrorMessage,
  normalizeElevenLabsBaseUrl,
  parseElevenLabsModelsResponse,
  parseElevenLabsVoicesResponse,
  type TtsVoiceOption
} from './elevenlabs-tts.util'
import { buildElevenLabsTtsAuthHeaders, buildMimoTtsAuthHeaders } from './tts-http'
import { TtsApiError } from './tts.errors'

const CLONE_TTS_VOICE_ARRAY_KEYS = ['voices', 'data', 'items', 'list'] as const
const CLONE_TTS_VOICE_ID_KEYS = [
  'alias',
  'name',
  'id',
  'voice',
  'voiceName',
  'path',
  'ref_audio',
  'refAudioPath'
] as const

const TTS_FETCH_TIMEOUT_MS = 30_000
const SOVITS_DEFAULT_FALLBACK_MODELS = ['default'] as const

async function fetchWithTimeout(url: string, init?: RequestInit): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TTS_FETCH_TIMEOUT_MS)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

function extractCloneTtsVoiceArray(data: unknown): unknown[] {
  if (Array.isArray(data)) return data
  if (!data || typeof data !== 'object') return []

  const record = data as Record<string, unknown>
  for (const key of CLONE_TTS_VOICE_ARRAY_KEYS) {
    const value = record[key]
    if (Array.isArray(value)) return value
  }
  return []
}

function readCloneTtsVoiceField(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed || null
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value)
  }
  return null
}

function extractCloneTtsVoiceId(item: unknown, index: number): string | null {
  if (typeof item === 'string') {
    return readCloneTtsVoiceField(item)
  }
  if (!item || typeof item !== 'object') return null

  const record = item as Record<string, unknown>
  for (const key of CLONE_TTS_VOICE_ID_KEYS) {
    const id = readCloneTtsVoiceField(record[key])
    if (id) return id
  }
  return `voice-${index + 1}`
}

function disambiguateCloneTtsVoiceId(baseId: string, seen: Map<string, number>): string {
  const count = seen.get(baseId) ?? 0
  seen.set(baseId, count + 1)
  return count === 0 ? baseId : `${baseId} (${count + 1})`
}

/** 解析 CloneTTS /api/voices 响应，兼容顶层数组与 { voices } 等包装格式 */
export function parseCloneTtsVoiceList(data: unknown): string[] {
  const items = extractCloneTtsVoiceArray(data)
  const ids: string[] = []
  const seen = new Map<string, number>()

  for (let index = 0; index < items.length; index++) {
    const baseId = extractCloneTtsVoiceId(items[index], index)
    if (!baseId) continue
    ids.push(disambiguateCloneTtsVoiceId(baseId, seen))
  }

  return ids
}

/** 拉取 OpenAI 兼容 /models 列表，支持分页 */
export async function fetchOpenAiCompatibleModelIds(
  baseUrl: string,
  apiKey?: string,
  headersOverride?: Record<string, string>
): Promise<string[]> {
  const trimmedBase = baseUrl.trim().replace(/\/$/, '')
  if (!trimmedBase) {
    return ['tts-1', 'tts-1-hd']
  }

  const headers: Record<string, string> = headersOverride ? { ...headersOverride } : {}
  if (!headersOverride) {
    const trimmedKey = apiKey?.trim()
    if (trimmedKey) {
      headers.Authorization = `Bearer ${trimmedKey}`
    }
  }

  const allIds: string[] = []
  let after: string | undefined

  try {
    for (let page = 0; page < 20; page++) {
      const modelsEndpoint = after
        ? `${trimmedBase}/models?after=${encodeURIComponent(after)}`
        : `${trimmedBase}/models`
      const response = await fetchWithTimeout(modelsEndpoint, { headers })
      if (!response.ok) break

      const data = (await response.json()) as {
        data?: Array<{ id?: string }>
        has_more?: boolean
        last_id?: string
      }
      if (!data?.data || !Array.isArray(data.data)) break

      for (const item of data.data) {
        if (item.id) allIds.push(item.id)
      }

      if (!data.has_more || !data.last_id) break
      after = data.last_id
    }
  } catch {
    return allIds.length > 0 ? allIds : ['tts-1', 'tts-1-hd']
  }

  if (allIds.length === 0) {
    return ['tts-1', 'tts-1-hd']
  }

  const ttsModels = allIds.filter((id) => id.toLowerCase().includes('tts'))
  return ttsModels.length > 0 ? ttsModels : allIds
}

interface GradioWidgetNode {
  type?: unknown
  props?: Record<string, unknown>
}

/**
 * 解析 Gradio 下拉框单条候选值：兼容纯字符串与 Gradio 4+ 的 `[显示名, 实际权重值]` 二元组。
 */
function resolveGradioSelectOptionValue(rawItem: unknown): string | null {
  if (typeof rawItem === 'string') {
    const cleaned = rawItem.trim()
    return cleaned.length > 0 ? cleaned : null
  }
  if (Array.isArray(rawItem) && rawItem.length > 0) {
    const internalValue = rawItem.length > 1 ? rawItem[1] : undefined
    if (typeof internalValue === 'string' && internalValue.trim().length > 0) {
      return internalValue.trim()
    }
    const displayLabel = rawItem[0]
    if (typeof displayLabel === 'string' && displayLabel.trim().length > 0) {
      return displayLabel.trim()
    }
  }
  return null
}

/**
 * 提取单个 Gradio 下拉组件中的当前选中项与全部可选项（保持声明顺序去重）。
 */
function readGradioDropdownCandidates(node: GradioWidgetNode): string[] {
  const props = node.props
  if (!props || typeof props !== 'object') {
    return []
  }

  const nodeType = typeof node.type === 'string' ? node.type.trim().toLowerCase() : ''
  const hasChoicesList = Array.isArray(props.choices)
  if (nodeType !== 'dropdown' && !hasChoicesList) {
    return []
  }

  const collected: string[] = []
  const seen = new Set<string>()
  const pushUnique = (entry: unknown) => {
    const parsed = resolveGradioSelectOptionValue(entry)
    if (parsed && !seen.has(parsed)) {
      seen.add(parsed)
      collected.push(parsed)
    }
  }

  pushUnique(props.value)
  if (hasChoicesList) {
    for (const item of props.choices as unknown[]) {
      pushUnique(item)
    }
  }
  return collected
}

/**
 * 根据权重文件扩展名（`.pth` / `.ckpt`）与组件标签特征识别声学/语义模型下拉框角色。
 */
function detectSovitsWeightSlotRole(
  node: GradioWidgetNode,
  candidates: readonly string[]
): 'acoustic_pth' | 'semantic_ckpt' | null {
  if (candidates.length === 0) {
    return null
  }
  const rawLabel = typeof node.props?.label === 'string' ? node.props.label.toLowerCase() : ''
  if (candidates.some((item) => /\.pth$/i.test(item)) || rawLabel.includes('sovits')) {
    return 'acoustic_pth'
  }
  if (candidates.some((item) => /\.ckpt$/i.test(item)) || rawLabel.includes('gpt')) {
    return 'semantic_ckpt'
  }
  return null
}

/**
 * 扫描 Gradio `/config` 组件树，优先提取 SoVITS 声学权重（`.pth`），无匹配时回退至 GPT 语义权重（`.ckpt`）。
 */
export function scanGradioSovitsModelsFromConfig(configPayload: unknown): string[] {
  if (!configPayload || typeof configPayload !== 'object') {
    return [...SOVITS_DEFAULT_FALLBACK_MODELS]
  }

  const rawList = (configPayload as { components?: unknown }).components
  if (!Array.isArray(rawList)) {
    return [...SOVITS_DEFAULT_FALLBACK_MODELS]
  }

  const acousticWeights: string[] = []
  const semanticWeights: string[] = []
  const seenAcoustic = new Set<string>()
  const seenSemantic = new Set<string>()

  for (const rawNode of rawList) {
    if (!rawNode || typeof rawNode !== 'object') continue
    const node = rawNode as GradioWidgetNode
    const options = readGradioDropdownCandidates(node)
    const role = detectSovitsWeightSlotRole(node, options)

    if (role === 'acoustic_pth') {
      for (const opt of options) {
        if (!seenAcoustic.has(opt)) {
          seenAcoustic.add(opt)
          acousticWeights.push(opt)
        }
      }
    } else if (role === 'semantic_ckpt') {
      for (const opt of options) {
        if (!seenSemantic.has(opt)) {
          seenSemantic.add(opt)
          semanticWeights.push(opt)
        }
      }
    }
  }

  if (acousticWeights.length > 0) {
    return acousticWeights
  }
  if (semanticWeights.length > 0) {
    return semanticWeights
  }
  return [...SOVITS_DEFAULT_FALLBACK_MODELS]
}

/**
 * 访问本地或远端 GPT-SoVITS WebUI 的 `/config` 端点并提取可用模型权重列表。
 */
export async function fetchGptSovitsModelIds(baseUrl: string): Promise<string[]> {
  const endpointOrigin = baseUrl.trim().replace(/\/+$/, '')
  if (!endpointOrigin) {
    return [...SOVITS_DEFAULT_FALLBACK_MODELS]
  }

  const res = await fetchWithTimeout(`${endpointOrigin}/config`)
  if (!res.ok) {
    return [...SOVITS_DEFAULT_FALLBACK_MODELS]
  }

  const payload: unknown = await res.json()
  return scanGradioSovitsModelsFromConfig(payload)
}

export async function fetchMimoTtsModelIds(baseUrl: string, apiKey?: string): Promise<string[]> {
  const trimmedBase = resolveTtsProviderBaseUrl('mimo-tts', baseUrl)
  const headers = buildMimoTtsAuthHeaders(apiKey)
  try {
    const models = await fetchOpenAiCompatibleModelIds(trimmedBase, apiKey, headers)
    const mimoTts = models.filter(
      (id) => id.toLowerCase().includes('mimo') && id.toLowerCase().includes('tts')
    )
    if (mimoTts.length > 0) {
      return mimoTts
    }
  } catch {
    // fall through to built-in defaults
  }
  return [...MIMO_TTS_DEFAULT_MODELS]
}

export function fetchMinimaxTtsModelIds(): string[] {
  return [...MINIMAX_TTS_DEFAULT_MODELS]
}

/** 拉取 ElevenLabs /v1/models 并与推荐内置模型合并去重；缺少 Key 或请求失败时回退至内置推荐模型 */
export async function fetchElevenLabsTtsModelIds(
  baseUrl: string,
  apiKey?: string
): Promise<string[]> {
  const trimmedKey = apiKey?.trim()
  if (!trimmedKey) {
    return [...ELEVENLABS_TTS_DEFAULT_MODELS]
  }

  const normalizedBase = normalizeElevenLabsBaseUrl(baseUrl)
  try {
    const response = await fetchWithTimeout(`${normalizedBase}/v1/models`, {
      method: 'GET',
      headers: buildElevenLabsTtsAuthHeaders(trimmedKey, { Accept: 'application/json' })
    })
    if (!response.ok) {
      return [...ELEVENLABS_TTS_DEFAULT_MODELS]
    }
    const data: unknown = await response.json()
    return parseElevenLabsModelsResponse(data)
  } catch {
    return [...ELEVENLABS_TTS_DEFAULT_MODELS]
  }
}

/** 拉取 ElevenLabs /v1/voices 账号音色（含克隆音色与预置音色） */
export async function fetchElevenLabsTtsVoices(
  baseUrl: string,
  apiKey: string
): Promise<TtsVoiceOption[]> {
  const trimmedKey = apiKey.trim()
  if (!trimmedKey) {
    throw new TtsFetchModelsError('ElevenLabs TTS 缺少 API Key，请先填写 xi-api-key')
  }

  const normalizedBase = normalizeElevenLabsBaseUrl(baseUrl)
  let response: Response
  try {
    response = await fetchWithTimeout(`${normalizedBase}/v1/voices`, {
      method: 'GET',
      headers: buildElevenLabsTtsAuthHeaders(trimmedKey, { Accept: 'application/json' })
    })
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new TtsFetchModelsError(
        `请求 ElevenLabs 音色列表超时（${TTS_FETCH_TIMEOUT_MS / 1000}s），请检查网络或代理地址`
      )
    }
    throw error
  }

  if (!response.ok) {
    const errText = await response.text().catch(() => '')
    const detail = extractElevenLabsErrorMessage(errText)
    throw new TtsApiError(
      detail ? `ElevenLabs 获取音色列表失败: ${detail}` : 'ElevenLabs 获取音色列表失败',
      response.status,
      'elevenlabs-tts'
    )
  }

  const data: unknown = await response.json()
  return parseElevenLabsVoicesResponse(data)
}

async function fetchCloneTtsVoiceIds(baseUrl: string): Promise<string[]> {
  const trimmedUrl = baseUrl.trim().replace(/\/$/, '')
  if (!trimmedUrl) {
    return []
  }

  const response = await fetchWithTimeout(`${trimmedUrl}/api/voices`)
  if (!response.ok) {
    return []
  }
  const data = await response.json()
  return parseCloneTtsVoiceList(data)
}

export class TtsFetchModelsError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TtsFetchModelsError'
  }
}

/**
 * 统一的 TTS 模型/音色列表拉取入口（桌面与移动端共用）
 */
export async function fetchTtsProviderModels(
  providerId: string,
  apiKey: string,
  baseUrl: string
): Promise<string[]> {
  if (!isTtsProviderId(providerId)) {
    throw new TtsFetchModelsError(`Unknown TTS provider: ${providerId}`)
  }

  const trimmedKey = apiKey.trim()

  if (providerId === 'clone-tts') {
    try {
      return await fetchCloneTtsVoiceIds(baseUrl)
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw new TtsFetchModelsError(
          `请求超时（${TTS_FETCH_TIMEOUT_MS / 1000}s），请检查 CloneTTS 服务地址是否可达`
        )
      }
      return []
    }
  }

  if (providerId === 'openai-tts') {
    try {
      return await fetchOpenAiCompatibleModelIds(baseUrl, trimmedKey)
    } catch {
      return ['tts-1', 'tts-1-hd']
    }
  }

  if (providerId === 'mimo-tts') {
    return fetchMimoTtsModelIds(baseUrl, trimmedKey)
  }

  if (providerId === 'minimax-tts') {
    return fetchMinimaxTtsModelIds()
  }

  if (providerId === 'elevenlabs-tts') {
    return fetchElevenLabsTtsModelIds(baseUrl, trimmedKey)
  }

  if (providerId === 'gpt-sovits') {
    const targetOrigin = resolveTtsProviderBaseUrl('gpt-sovits', baseUrl)
    try {
      return await fetchGptSovitsModelIds(targetOrigin)
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        const timeoutSeconds = Math.round(TTS_FETCH_TIMEOUT_MS / 1000)
        throw new TtsFetchModelsError(
          `连接 GPT-SoVITS 服务超时（${timeoutSeconds}s），请确认本地或远端推理端口已启动`
        )
      }
      return [...SOVITS_DEFAULT_FALLBACK_MODELS]
    }
  }

  return []
}

/** 统一的 TTS 音色列表拉取入口（桌面与移动端共用） */
export async function fetchTtsProviderVoices(
  providerId: string,
  apiKey: string,
  baseUrl: string
): Promise<TtsVoiceOption[]> {
  if (!isTtsProviderId(providerId)) {
    throw new TtsFetchModelsError(`Unknown TTS provider: ${providerId}`)
  }

  if (providerId === 'elevenlabs-tts') {
    return fetchElevenLabsTtsVoices(baseUrl, apiKey)
  }

  return []
}
