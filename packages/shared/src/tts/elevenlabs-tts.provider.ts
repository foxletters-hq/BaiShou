import {
  TtsProvider,
  TtsSynthesizeRequest,
  TtsSynthesizeResponse,
  TtsProviderConfig
} from '../types/tts.types'
import { TtsApiError, TtsInvalidResponseError } from './tts.errors'
import { buildElevenLabsTtsAuthHeaders } from './tts-http'
import { uint8ArrayToBase64 } from './bytes-base64'
import {
  ELEVENLABS_TTS_DEFAULT_MODEL,
  ELEVENLABS_TTS_DEFAULT_VOICE,
  ELEVENLABS_TTS_OUTPUT_FORMAT,
  ELEVENLABS_TTS_PROVIDER_ID,
  clampElevenLabsTtsSpeed,
  extractElevenLabsErrorMessage,
  isElevenLabsTtsModel,
  normalizeElevenLabsBaseUrl
} from './elevenlabs-tts.util'

export class ElevenLabsTtsProvider implements TtsProvider {
  readonly id = ELEVENLABS_TTS_PROVIDER_ID
  readonly name = 'ElevenLabs TTS'

  supportsModel(modelId: string): boolean {
    return isElevenLabsTtsModel(modelId)
  }

  async synthesize(
    request: TtsSynthesizeRequest,
    config: TtsProviderConfig
  ): Promise<TtsSynthesizeResponse> {
    const apiKey = config.apiKey?.trim()
    if (!apiKey) {
      throw new TtsApiError('ElevenLabs TTS 缺少 API Key，请先填写 xi-api-key', 401, this.id)
    }

    const baseUrl = normalizeElevenLabsBaseUrl(config.baseUrl)
    const voiceId = request.settings.voice?.trim() || ELEVENLABS_TTS_DEFAULT_VOICE
    const modelId = request.modelId?.trim() || ELEVENLABS_TTS_DEFAULT_MODEL
    const speed = clampElevenLabsTtsSpeed(request.settings.speed)
    const endpoint = `${baseUrl}/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=${ELEVENLABS_TTS_OUTPUT_FORMAT}`

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: buildElevenLabsTtsAuthHeaders(apiKey, {
        'Content-Type': 'application/json',
        Accept: 'audio/mpeg'
      }),
      body: JSON.stringify({
        text: request.text,
        model_id: modelId,
        voice_settings: {
          stability: 0.5,
          similarity_boost: 0.75,
          speed
        }
      })
    })

    if (!response.ok) {
      const errText = await response.text().catch(() => '')
      const detail = extractElevenLabsErrorMessage(errText)
      throw new TtsApiError(
        detail ? `ElevenLabs TTS API 调用失败: ${detail}` : 'ElevenLabs TTS API 调用失败',
        response.status,
        this.id
      )
    }

    const arrayBuffer = await response.arrayBuffer()
    const audioBytes = new Uint8Array(arrayBuffer)
    if (audioBytes.byteLength === 0) {
      throw new TtsInvalidResponseError(this.id)
    }

    return {
      audioBase64: uint8ArrayToBase64(audioBytes),
      format: 'mp3'
    }
  }
}
