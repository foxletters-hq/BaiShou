import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ElevenLabsTtsProvider } from '../elevenlabs-tts.provider'
import {
  ELEVENLABS_TTS_DEFAULT_BASE_URL,
  ELEVENLABS_TTS_DEFAULT_MODEL,
  ELEVENLABS_TTS_DEFAULT_VOICE,
  clampElevenLabsTtsSpeed,
  extractElevenLabsErrorMessage,
  normalizeElevenLabsBaseUrl,
  parseElevenLabsModelsResponse,
  parseElevenLabsVoicesResponse
} from '../elevenlabs-tts.util'
import { TtsApiError, TtsInvalidResponseError } from '../tts.errors'

function createMockResponse(partial: {
  ok: boolean
  status?: number
  arrayBuffer?: () => Promise<ArrayBuffer>
  text?: () => Promise<string>
}): Response {
  return partial as unknown as Response
}

describe('ElevenLabsTtsProvider & helpers', () => {
  let provider: ElevenLabsTtsProvider

  beforeEach(() => {
    provider = new ElevenLabsTtsProvider()
    vi.restoreAllMocks()
  })

  it('exposes elevenlabs-tts id and ElevenLabs TTS display name', () => {
    expect(provider.id).toBe('elevenlabs-tts')
    expect(provider.name).toBe('ElevenLabs TTS')
  })

  it('supports eleven_* models only', () => {
    expect(provider.supportsModel('eleven_flash_v2_5')).toBe(true)
    expect(provider.supportsModel('eleven_multilingual_v2')).toBe(true)
    expect(provider.supportsModel('eleven_turbo_v2_5')).toBe(true)
    expect(provider.supportsModel('tts-1')).toBe(false)
    expect(provider.supportsModel('speech-2.8-hd')).toBe(false)
    expect(provider.supportsModel('mimo-v2.5-tts')).toBe(false)
  })

  describe('normalizeElevenLabsBaseUrl', () => {
    it('falls back to official base url when empty or whitespace', () => {
      expect(normalizeElevenLabsBaseUrl('')).toBe(ELEVENLABS_TTS_DEFAULT_BASE_URL)
      expect(normalizeElevenLabsBaseUrl('   ')).toBe(ELEVENLABS_TTS_DEFAULT_BASE_URL)
      expect(normalizeElevenLabsBaseUrl(undefined)).toBe(ELEVENLABS_TTS_DEFAULT_BASE_URL)
      expect(normalizeElevenLabsBaseUrl(null)).toBe(ELEVENLABS_TTS_DEFAULT_BASE_URL)
    })

    it('strips trailing slashes and redundant /v1 suffix', () => {
      expect(normalizeElevenLabsBaseUrl('https://api.elevenlabs.io///')).toBe(
        'https://api.elevenlabs.io'
      )
      expect(normalizeElevenLabsBaseUrl('https://api.elevenlabs.io/v1')).toBe(
        'https://api.elevenlabs.io'
      )
      expect(normalizeElevenLabsBaseUrl('https://api.elevenlabs.io/v1/')).toBe(
        'https://api.elevenlabs.io'
      )
      expect(normalizeElevenLabsBaseUrl('https://proxy.example.com/elevenlabs/V1///')).toBe(
        'https://proxy.example.com/elevenlabs'
      )
    })
  })

  describe('clampElevenLabsTtsSpeed', () => {
    it('clamps speed strictly into [0.7, 1.2] and defaults invalid values to 1.0', () => {
      expect(clampElevenLabsTtsSpeed(0.5)).toBe(0.7)
      expect(clampElevenLabsTtsSpeed(0.69)).toBe(0.7)
      expect(clampElevenLabsTtsSpeed(0.7)).toBe(0.7)
      expect(clampElevenLabsTtsSpeed(1.0)).toBe(1.0)
      expect(clampElevenLabsTtsSpeed(1.15)).toBe(1.15)
      expect(clampElevenLabsTtsSpeed(1.2)).toBe(1.2)
      expect(clampElevenLabsTtsSpeed(1.5)).toBe(1.2)
      expect(clampElevenLabsTtsSpeed(2.0)).toBe(1.2)
      expect(clampElevenLabsTtsSpeed(undefined)).toBe(1.0)
      expect(clampElevenLabsTtsSpeed(Number.NaN)).toBe(1.0)
      expect(clampElevenLabsTtsSpeed(Number.POSITIVE_INFINITY)).toBe(1.0)
    })
  })

  describe('parseElevenLabsVoicesResponse', () => {
    it('parses cloned and premade voices while deduplicating and skipping invalid items', () => {
      const voices = parseElevenLabsVoicesResponse({
        voices: [
          { voice_id: 'cloned_voice_01', name: 'Alice Clone', category: 'cloned' },
          { voice_id: '21m00Tcm4TlvDq8ikWAM', name: 'Rachel', category: 'premade' },
          { voice_id: 'cloned_voice_01', name: 'Duplicate Entry', category: 'cloned' },
          { voice_id: 'unnamed_voice', name: '   ' },
          { voice_id: '', name: 'Empty ID' },
          null
        ]
      })

      expect(voices).toEqual([
        { id: 'cloned_voice_01', name: 'Alice Clone', category: 'cloned' },
        { id: '21m00Tcm4TlvDq8ikWAM', name: 'Rachel', category: 'premade' },
        { id: 'unnamed_voice', name: 'unnamed_voice' }
      ])
    })

    it('returns empty array for unexpected payloads', () => {
      expect(parseElevenLabsVoicesResponse(null)).toEqual([])
      expect(parseElevenLabsVoicesResponse({})).toEqual([])
    })
  })

  describe('parseElevenLabsModelsResponse', () => {
    it('merges remote TTS-capable models with built-in recommended defaults', () => {
      const models = parseElevenLabsModelsResponse([
        { model_id: 'eleven_flash_v2_5', can_do_text_to_speech: true },
        { model_id: 'eleven_v3', can_do_text_to_speech: true },
        { model_id: 'eleven_sts_only', can_do_text_to_speech: false },
        { model_id: 'eleven_monolingual_v1' }
      ])

      expect(models).toEqual([
        'eleven_flash_v2_5',
        'eleven_multilingual_v2',
        'eleven_turbo_v2_5',
        'eleven_v3',
        'eleven_monolingual_v1'
      ])
    })
  })

  describe('extractElevenLabsErrorMessage', () => {
    it('extracts structured JSON detail message and falls back to plain text', () => {
      expect(
        extractElevenLabsErrorMessage(
          JSON.stringify({
            detail: { status: 'invalid_api_key', message: 'Invalid API key provided' }
          })
        )
      ).toBe('invalid_api_key: Invalid API key provided')

      expect(extractElevenLabsErrorMessage(JSON.stringify({ detail: 'Rate limit exceeded' }))).toBe(
        'Rate limit exceeded'
      )

      expect(extractElevenLabsErrorMessage('Gateway Timeout')).toBe('Gateway Timeout')
    })
  })

  describe('synthesize', () => {
    const mockConfig = {
      baseUrl: 'https://api.elevenlabs.io',
      apiKey: 'sk_test_example_key'
    }

    const mockRequest = {
      text: 'Hello from ElevenLabs',
      modelId: 'eleven_flash_v2_5',
      settings: {
        voice: '21m00Tcm4TlvDq8ikWAM',
        speed: 1.0,
        responseFormat: 'mp3'
      }
    }

    it('calls /v1/text-to-speech/:voiceId with xi-api-key header, mp3 format and returns base64 audio', async () => {
      const audioBytes = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0x00, 0x00])
      const expectedBase64 = btoa(String.fromCharCode(...audioBytes))
      const fetchSpy = vi.spyOn(global, 'fetch').mockResolvedValue(
        createMockResponse({
          ok: true,
          arrayBuffer: vi.fn().mockResolvedValue(audioBytes.buffer)
        })
      )

      const result = await provider.synthesize(mockRequest, mockConfig)

      expect(fetchSpy).toHaveBeenCalledWith(
        'https://api.elevenlabs.io/v1/text-to-speech/21m00Tcm4TlvDq8ikWAM?output_format=mp3_44100_128',
        {
          method: 'POST',
          headers: {
            'xi-api-key': 'sk_test_example_key',
            'Content-Type': 'application/json',
            Accept: 'audio/mpeg'
          },
          body: JSON.stringify({
            text: 'Hello from ElevenLabs',
            model_id: 'eleven_flash_v2_5',
            voice_settings: {
              stability: 0.5,
              similarity_boost: 0.75,
              speed: 1.0
            }
          })
        }
      )
      expect(result).toEqual({
        audioBase64: expectedBase64,
        format: 'mp3'
      })
    })

    it('clamps speed below 0.7 and above 1.2 in the outgoing request body', async () => {
      const audioBytes = new Uint8Array([0xff, 0xfb, 0x90, 0x00])
      const fetchSpy = vi.spyOn(global, 'fetch').mockResolvedValue(
        createMockResponse({
          ok: true,
          arrayBuffer: vi.fn().mockResolvedValue(audioBytes.buffer)
        })
      )

      await provider.synthesize(
        { ...mockRequest, settings: { ...mockRequest.settings, speed: 0.5 } },
        mockConfig
      )
      const slowBody = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body))
      expect(slowBody.voice_settings.speed).toBe(0.7)

      await provider.synthesize(
        { ...mockRequest, settings: { ...mockRequest.settings, speed: 2.0 } },
        mockConfig
      )
      const fastBody = JSON.parse(String(fetchSpy.mock.calls[1]?.[1]?.body))
      expect(fastBody.voice_settings.speed).toBe(1.2)
    })

    it('normalizes proxy baseUrl with trailing /v1 and defaults empty model/voice', async () => {
      const audioBytes = new Uint8Array([0xff, 0xfb])
      const fetchSpy = vi.spyOn(global, 'fetch').mockResolvedValue(
        createMockResponse({
          ok: true,
          arrayBuffer: vi.fn().mockResolvedValue(audioBytes.buffer)
        })
      )

      await provider.synthesize(
        {
          text: 'Test defaults',
          modelId: '',
          settings: { voice: '   ', responseFormat: 'mp3' }
        },
        {
          baseUrl: 'https://proxy.example.com/v1/',
          apiKey: 'sk_test_example_key'
        }
      )

      expect(fetchSpy).toHaveBeenCalledWith(
        `https://proxy.example.com/v1/text-to-speech/${ELEVENLABS_TTS_DEFAULT_VOICE}?output_format=mp3_44100_128`,
        expect.objectContaining({
          body: JSON.stringify({
            text: 'Test defaults',
            model_id: ELEVENLABS_TTS_DEFAULT_MODEL,
            voice_settings: {
              stability: 0.5,
              similarity_boost: 0.75,
              speed: 1.0
            }
          })
        })
      )
    })

    it('throws TtsApiError (401) immediately when API key is missing', async () => {
      const fetchSpy = vi.spyOn(global, 'fetch')

      await expect(
        provider.synthesize(mockRequest, { ...mockConfig, apiKey: '   ' })
      ).rejects.toMatchObject({
        name: 'TtsApiError',
        statusCode: 401,
        providerId: 'elevenlabs-tts'
      })
      expect(fetchSpy).not.toHaveBeenCalled()
    })

    it('throws TtsApiError with extracted message on HTTP 422 / 401 responses', async () => {
      vi.spyOn(global, 'fetch').mockResolvedValue(
        createMockResponse({
          ok: false,
          status: 422,
          text: vi.fn().mockResolvedValue(
            JSON.stringify({
              detail: { status: 'invalid_parameter', message: 'Speed out of range' }
            })
          )
        })
      )

      try {
        await provider.synthesize(mockRequest, mockConfig)
        expect.unreachable('should have thrown TtsApiError')
      } catch (error) {
        expect(error).toBeInstanceOf(TtsApiError)
        const apiErr = error as TtsApiError
        expect(apiErr.statusCode).toBe(422)
        expect(apiErr.providerId).toBe('elevenlabs-tts')
        expect(apiErr.message).toContain('Speed out of range')
      }
    })

    it('throws TtsInvalidResponseError when audio response body is empty', async () => {
      vi.spyOn(global, 'fetch').mockResolvedValue(
        createMockResponse({
          ok: true,
          arrayBuffer: vi.fn().mockResolvedValue(new ArrayBuffer(0))
        })
      )

      await expect(provider.synthesize(mockRequest, mockConfig)).rejects.toThrow(
        TtsInvalidResponseError
      )
    })
  })
})
