export const ELEVENLABS_TTS_PROVIDER_ID = 'elevenlabs-tts'
export const ELEVENLABS_TTS_DEFAULT_BASE_URL = 'https://api.elevenlabs.io'
export const ELEVENLABS_TTS_DEFAULT_MODEL = 'eleven_flash_v2_5'
export const ELEVENLABS_TTS_DEFAULT_MODELS = [
  'eleven_flash_v2_5',
  'eleven_multilingual_v2',
  'eleven_turbo_v2_5'
] as const

export const ELEVENLABS_TTS_DEFAULT_VOICE = '21m00Tcm4TlvDq8ikWAM'
export const ELEVENLABS_TTS_OUTPUT_FORMAT = 'mp3_44100_128'
export const ELEVENLABS_TTS_MIN_SPEED = 0.7
export const ELEVENLABS_TTS_MAX_SPEED = 1.2
export const ELEVENLABS_TTS_DEFAULT_SPEED = 1.0

export interface TtsVoiceOption {
  id: string
  name: string
  category?: string
}

export const ELEVENLABS_TTS_DEFAULT_VOICE_OPTION: TtsVoiceOption = {
  id: ELEVENLABS_TTS_DEFAULT_VOICE,
  name: 'Rachel',
  category: 'premade'
}

/** 归一化 ElevenLabs Base URL：空值回退官方地址，自动剥离末尾斜杠与多余的 /v1 */
export function normalizeElevenLabsBaseUrl(baseUrl?: string | null): string {
  const trimmed = (baseUrl ?? '').trim()
  if (!trimmed) {
    return ELEVENLABS_TTS_DEFAULT_BASE_URL
  }

  let normalized = trimmed.replace(/\/+$/, '')
  normalized = normalized.replace(/\/v1$/i, '')
  normalized = normalized.replace(/\/+$/, '')

  return normalized || ELEVENLABS_TTS_DEFAULT_BASE_URL
}

/** 将全局语速平滑钳制到 ElevenLabs 官方允许区间 [0.7, 1.2]，防止触发 422 错误 */
export function clampElevenLabsTtsSpeed(speed: number | undefined): number {
  if (typeof speed !== 'number' || !Number.isFinite(speed)) {
    return ELEVENLABS_TTS_DEFAULT_SPEED
  }
  return Math.min(ELEVENLABS_TTS_MAX_SPEED, Math.max(ELEVENLABS_TTS_MIN_SPEED, speed))
}

export function isElevenLabsTtsModel(modelId: string): boolean {
  const lower = modelId.trim().toLowerCase()
  return lower.startsWith('eleven_')
}

/** 解析 ElevenLabs GET /v1/models 响应并与内置推荐模型合并去重 */
export function parseElevenLabsModelsResponse(data: unknown): string[] {
  const rawList = Array.isArray(data)
    ? data
    : data && typeof data === 'object'
      ? ((data as { models?: unknown; data?: unknown }).models ??
        (data as { models?: unknown; data?: unknown }).data)
      : []

  const seen = new Set<string>(ELEVENLABS_TTS_DEFAULT_MODELS)
  const merged: string[] = [...ELEVENLABS_TTS_DEFAULT_MODELS]

  if (!Array.isArray(rawList)) {
    return merged
  }

  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue
    const record = item as {
      model_id?: unknown
      can_do_text_to_speech?: unknown
    }
    if (record.can_do_text_to_speech === false) continue
    const modelId = typeof record.model_id === 'string' ? record.model_id.trim() : ''
    if (!modelId || seen.has(modelId)) continue
    seen.add(modelId)
    merged.push(modelId)
  }

  return merged
}

/** 解析 ElevenLabs GET /v1/voices 响应，提取可用音色（含克隆音色与预置音色） */
export function parseElevenLabsVoicesResponse(data: unknown): TtsVoiceOption[] {
  const rawVoices = Array.isArray(data)
    ? data
    : data && typeof data === 'object'
      ? (data as { voices?: unknown }).voices
      : []

  if (!Array.isArray(rawVoices)) {
    return []
  }

  const voices: TtsVoiceOption[] = []
  const seen = new Set<string>()

  for (const item of rawVoices) {
    if (!item || typeof item !== 'object') continue
    const record = item as {
      voice_id?: unknown
      name?: unknown
      category?: unknown
    }
    const id = typeof record.voice_id === 'string' ? record.voice_id.trim() : ''
    if (!id || seen.has(id)) continue
    seen.add(id)

    const rawName = typeof record.name === 'string' ? record.name.trim() : ''
    const rawCategory = typeof record.category === 'string' ? record.category.trim() : ''

    voices.push({
      id,
      name: rawName || id,
      ...(rawCategory ? { category: rawCategory } : {})
    })
  }

  return voices
}

/** 从 ElevenLabs API 错误响应文本中提取可读错误信息 */
export function extractElevenLabsErrorMessage(rawText: string): string {
  const trimmed = rawText.trim()
  if (!trimmed) return ''

  try {
    const parsed = JSON.parse(trimmed) as {
      detail?: string | { message?: unknown; status?: unknown }
      message?: unknown
    }
    if (typeof parsed.detail === 'string' && parsed.detail.trim()) {
      return parsed.detail.trim()
    }
    if (parsed.detail && typeof parsed.detail === 'object') {
      const msg = typeof parsed.detail.message === 'string' ? parsed.detail.message.trim() : ''
      const status = typeof parsed.detail.status === 'string' ? parsed.detail.status.trim() : ''
      if (msg && status) return `${status}: ${msg}`
      if (msg) return msg
      if (status) return status
    }
    if (typeof parsed.message === 'string' && parsed.message.trim()) {
      return parsed.message.trim()
    }
  } catch {
    // 非 JSON 错误体直接返回原文
  }

  return trimmed
}
