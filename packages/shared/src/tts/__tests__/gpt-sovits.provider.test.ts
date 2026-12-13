import { beforeEach, describe, expect, it, vi } from 'vitest'
import { uint8ArrayToBase64 } from '../bytes-base64'
import { GptSovitsProvider } from '../gpt-sovits.provider'
import { TtsApiError } from '../tts.errors'
import { registerTtsRefAudioReader } from '../tts-ref-audio.util'

const FAKE_WAV_HEADER = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45, 0x66, 0x6d, 0x74, 0x20
])
const EXPECTED_AUDIO_B64 = uint8ArrayToBase64(FAKE_WAV_HEADER)

function buildFakeHttpReply(params: {
  httpStatus: number
  mime?: string | null
  binary?: Uint8Array
  jsonBody?: unknown
  plainText?: string
  sseChunks?: string[]
}): Response {
  const bytes = params.binary ?? new Uint8Array(0)
  const readable = params.sseChunks
    ? new ReadableStream<Uint8Array>({
        start(controller) {
          const enc = new TextEncoder()
          params.sseChunks?.forEach((part) => controller.enqueue(enc.encode(part)))
          controller.close()
        }
      })
    : null
  const hdrs = new Headers()
  if (params.mime) hdrs.set('content-type', params.mime)

  return Object.assign(Object.create(null), {
    ok: params.httpStatus >= 200 && params.httpStatus < 300,
    status: params.httpStatus,
    headers: hdrs,
    body: readable,
    arrayBuffer: async () =>
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    text: async () => params.plainText ?? '',
    json: async () => params.jsonBody
  }) as Response
}

function installSequentialFetch(steps: Array<() => Promise<Response>>) {
  let cursor = 0
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
    const handler = steps[cursor++]
    if (!handler) throw new Error(`Unexpected extra fetch at step ${cursor}`)
    return handler()
  })
}

describe('GptSovitsProvider (clean-room suite)', () => {
  let sut: GptSovitsProvider

  beforeEach(() => {
    sut = new GptSovitsProvider()
    registerTtsRefAudioReader(null)
    vi.restoreAllMocks()
  })

  it('exposes expected id, display name, and unrestricted model support', () => {
    expect(sut.id).toBe('gpt-sovits')
    expect(sut.name).toBe('GPT-SoVITS 本地服务')
    expect(sut.supportsModel('default')).toBe(true)
    expect(sut.supportsModel('sovits_custom_v3')).toBe(true)
  })

  it('throws 400 TtsApiError when refAudioPath is empty or whitespace', async () => {
    await expect(
      sut.synthesize(
        {
          text: '测试空路径',
          modelId: 'default',
          settings: { voice: 'default', speed: 1, responseFormat: 'wav', refAudioPath: '   ' }
        },
        { baseUrl: 'http://127.0.0.1:9880', apiKey: '' }
      )
    ).rejects.toMatchObject({ name: 'TtsApiError', statusCode: 400, providerId: 'gpt-sovits' })
  })

  it('synthesizes via api_v2 POST /tts and normalizes trailing slashes and parameters', async () => {
    const spy = installSequentialFetch([
      async () =>
        buildFakeHttpReply({ httpStatus: 200, mime: 'audio/wav', binary: FAKE_WAV_HEADER })
    ])

    const out = await sut.synthesize(
      {
        text: '你好，白守',
        modelId: 'default',
        settings: {
          voice: 'default',
          speed: 1.15,
          responseFormat: 'ogg',
          refAudioPath: '"D:\\samples\\ref.wav"',
          promptText: '参考句',
          promptLang: 'ZH',
          textLang: 'JA',
          sampleSteps: '12'
        }
      },
      { baseUrl: 'http://127.0.0.1:9880///', apiKey: '' }
    )

    expect(spy).toHaveBeenCalledTimes(1)
    const [endpoint, reqInit] = spy.mock.calls[0]!
    expect(endpoint).toBe('http://127.0.0.1:9880/tts')
    expect(reqInit?.method).toBe('POST')
    expect(JSON.parse(String(reqInit?.body))).toEqual({
      text: '你好，白守',
      text_lang: 'ja',
      ref_audio_path: 'D:\\samples\\ref.wav',
      prompt_text: '参考句',
      prompt_lang: 'zh',
      speed_factor: 1.15,
      media_type: 'ogg',
      sample_steps: 12,
      streaming_mode: false
    })
    expect(out).toEqual({ audioBase64: EXPECTED_AUDIO_B64, format: 'ogg' })
  })

  it('falls back to legacy api.py GET / query when POST /tts responds with 404', async () => {
    const spy = installSequentialFetch([
      async () =>
        buildFakeHttpReply({ httpStatus: 404, mime: 'application/json', plainText: '{}' }),
      async () =>
        buildFakeHttpReply({
          httpStatus: 200,
          mime: 'application/octet-stream',
          binary: FAKE_WAV_HEADER
        })
    ])

    const out = await sut.synthesize(
      {
        text: '回退到旧接口',
        modelId: 'default',
        settings: {
          voice: 'default',
          speed: 0.85,
          responseFormat: 'wav',
          refAudioPath: '/data/ref.wav',
          promptText: '提示文本',
          promptLang: 'zh',
          textLang: 'en'
        }
      },
      { baseUrl: 'http://127.0.0.1:9880', apiKey: '' }
    )

    expect(spy).toHaveBeenCalledTimes(2)
    const fallbackUrl = new URL(String(spy.mock.calls[1]![0]))
    expect(fallbackUrl.origin).toBe('http://127.0.0.1:9880')
    expect(fallbackUrl.pathname).toBe('/')
    expect(fallbackUrl.searchParams.get('text')).toBe('回退到旧接口')
    expect(fallbackUrl.searchParams.get('text_language')).toBe('en')
    expect(fallbackUrl.searchParams.get('refer_wav_path')).toBe('/data/ref.wav')
    expect(fallbackUrl.searchParams.get('prompt_text')).toBe('提示文本')
    expect(fallbackUrl.searchParams.get('prompt_language')).toBe('zh')
    expect(fallbackUrl.searchParams.get('speed')).toBe('0.85')
    expect(out).toEqual({ audioBase64: EXPECTED_AUDIO_B64, format: 'wav' })
  })

  it('executes full Gradio WebUI upload + SSE queue pipeline when direct REST returns HTML', async () => {
    registerTtsRefAudioReader(async () => FAKE_WAV_HEADER)

    const frames = [
      `data: ${JSON.stringify({ msg: 'heartbeat' })}\n\n`,
      `data: ${JSON.stringify({
        msg: 'process_completed',
        event_id: 'task-99',
        output: { data: [{ path: '/tmp/gradio/synth.wav' }] }
      })}\n\n`
    ]

    const spy = installSequentialFetch([
      async () => buildFakeHttpReply({ httpStatus: 404 }),
      async () => buildFakeHttpReply({ httpStatus: 200, mime: 'text/html' }),
      async () => buildFakeHttpReply({ httpStatus: 200, mime: 'application/json', jsonBody: {} }),
      async () =>
        buildFakeHttpReply({
          httpStatus: 200,
          mime: 'application/json',
          jsonBody: ['/tmp/gradio/ref_uploaded.wav']
        }),
      async () =>
        buildFakeHttpReply({
          httpStatus: 200,
          mime: 'application/json',
          jsonBody: { event_id: 'task-99' }
        }),
      async () =>
        buildFakeHttpReply({ httpStatus: 200, mime: 'text/event-stream', sseChunks: frames }),
      async () =>
        buildFakeHttpReply({ httpStatus: 200, mime: 'audio/wav', binary: FAKE_WAV_HEADER })
    ])

    const out = await sut.synthesize(
      {
        text: '测试 WebUI 合成链路',
        modelId: 'default',
        settings: {
          voice: 'default',
          speed: 1,
          responseFormat: 'wav',
          refAudioPath: 'C:\\samples\\ref.wav',
          promptText: '参考音频原话',
          promptLang: 'all_zh',
          textLang: 'all_yue'
        }
      },
      { baseUrl: 'http://127.0.0.1:9872', apiKey: '' }
    )

    expect(spy).toHaveBeenCalledTimes(7)
    expect(spy.mock.calls[3]![0]).toBe('http://127.0.0.1:9872/upload')
    const queueReq = JSON.parse(String(spy.mock.calls[4]![1]?.body))
    expect(queueReq.fn_index).toBe(1)
    expect(queueReq.data[0]).toEqual({
      path: '/tmp/gradio/ref_uploaded.wav',
      orig_name: 'ref_sample.wav'
    })
    expect(queueReq.data[2]).toBe('中文')
    expect(queueReq.data[4]).toBe('粤语')
    expect(spy.mock.calls[6]![0]).toBe('http://127.0.0.1:9872/tmp/gradio/synth.wav')
    expect(out).toEqual({ audioBase64: EXPECTED_AUDIO_B64, format: 'wav' })
  })

  it('supports non-stream SSE text fallback and propagates Gradio task errors', async () => {
    registerTtsRefAudioReader(async () => FAKE_WAV_HEADER)

    const sseText = `data: ${JSON.stringify({
      msg: 'process_completed',
      event_id: 'err-evt',
      output: { error: 'CUDA out of memory' }
    })}\r\n\r\n`

    installSequentialFetch([
      async () => buildFakeHttpReply({ httpStatus: 404 }),
      async () => buildFakeHttpReply({ httpStatus: 200, mime: 'text/html' }),
      async () => buildFakeHttpReply({ httpStatus: 200, mime: 'application/json', jsonBody: {} }),
      async () =>
        buildFakeHttpReply({
          httpStatus: 200,
          mime: 'application/json',
          jsonBody: ['uploaded.wav']
        }),
      async () =>
        buildFakeHttpReply({
          httpStatus: 200,
          mime: 'application/json',
          jsonBody: { event_id: 'err-evt' }
        }),
      async () =>
        buildFakeHttpReply({ httpStatus: 200, mime: 'text/event-stream', plainText: sseText })
    ])

    await expect(
      sut.synthesize(
        {
          text: '触发显存错误',
          modelId: 'default',
          settings: {
            voice: 'default',
            speed: 1,
            responseFormat: 'wav',
            refAudioPath: '/storage/emulated/0/ref.wav',
            promptText: '参考内容'
          }
        },
        { baseUrl: 'http://127.0.0.1:9872', apiKey: '' }
      )
    ).rejects.toThrow('CUDA out of memory')
  })

  it('rejects Gradio WebUI synthesis with 400 when promptText is missing', async () => {
    installSequentialFetch([
      async () => buildFakeHttpReply({ httpStatus: 404 }),
      async () => buildFakeHttpReply({ httpStatus: 200, mime: 'text/html' }),
      async () => buildFakeHttpReply({ httpStatus: 200, mime: 'application/json', jsonBody: {} })
    ])

    await expect(
      sut.synthesize(
        {
          text: '无参考文本',
          modelId: 'default',
          settings: {
            voice: 'default',
            speed: 1,
            responseFormat: 'wav',
            refAudioPath: 'C:\\samples\\ref.wav',
            promptText: '  '
          }
        },
        { baseUrl: 'http://127.0.0.1:9872', apiKey: '' }
      )
    ).rejects.toMatchObject({ name: 'TtsApiError', statusCode: 400, providerId: 'gpt-sovits' })
  })

  it('surfaces underlying network error in TtsApiError when all endpoints fail to connect', async () => {
    installSequentialFetch([
      async () => Promise.reject(new Error('connect ECONNREFUSED 127.0.0.1:9880')),
      async () => Promise.reject(new Error('connect ECONNREFUSED 127.0.0.1:9880'))
    ])

    const pending = sut.synthesize(
      {
        text: '离线测试',
        modelId: 'default',
        settings: {
          voice: 'default',
          speed: 1,
          responseFormat: 'wav',
          refAudioPath: 'C:\\samples\\ref.wav',
          promptText: '你好'
        }
      },
      { baseUrl: 'http://127.0.0.1:9880', apiKey: '' }
    )

    await expect(pending).rejects.toBeInstanceOf(TtsApiError)
    await expect(pending).rejects.toThrow('connect ECONNREFUSED 127.0.0.1:9880')
  })
})
