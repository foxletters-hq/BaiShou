import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  fetchTtsProviderModels,
  scanGradioSovitsModelsFromConfig,
  TtsFetchModelsError
} from '../fetch-tts-models'

describe('fetchTtsProviderModels', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('throws for unknown provider id', async () => {
    await expect(fetchTtsProviderModels('unknown-tts', '', '')).rejects.toBeInstanceOf(
      TtsFetchModelsError
    )
  })

  it('returns openai tts fallback models when base url is empty', async () => {
    const models = await fetchTtsProviderModels('openai-tts', '', '')
    expect(models).toEqual(['tts-1', 'tts-1-hd'])
  })

  it('returns mimo default models when fetch fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network')))
    const models = await fetchTtsProviderModels('mimo-tts', 'key', '')
    expect(models).toEqual([
      'mimo-v2.5-tts',
      'mimo-v2.5-tts-voicedesign',
      'mimo-v2.5-tts-voiceclone'
    ])
  })

  it('returns minimax built-in models', async () => {
    const models = await fetchTtsProviderModels('minimax-tts', 'key', '')
    expect(models).toEqual([
      'speech-2.8-hd',
      'speech-2.8-turbo',
      'speech-2.6-hd',
      'speech-2.6-turbo',
      'speech-02-hd',
      'speech-02-turbo',
      'speech-01-hd',
      'speech-01-turbo'
    ])
  })

  it('parses clone-tts voice list', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ voices: ['voice-a', 'voice-b'] })
      })
    )

    const models = await fetchTtsProviderModels('clone-tts', '', 'http://127.0.0.1:8080')
    expect(models).toEqual(['voice-a', 'voice-b'])
  })

  it('returns default for gpt-sovits when config is unavailable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 404
      })
    )

    const models = await fetchTtsProviderModels('gpt-sovits', '', 'http://127.0.0.1:9872')
    expect(models).toEqual(['default'])
  })

  it('scans gradio /config dropdown components dynamically by .pth/.ckpt weights without fixed numeric ids', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          components: [
            {
              id: 42,
              type: 'dropdown',
              props: {
                label: '语种',
                value: '中文',
                choices: ['中文', '日文', '英文']
              }
            },
            {
              id: 108,
              type: 'dropdown',
              props: {
                label: 'GPT 模型列表',
                value: 'GPT_weights_v2/partner-e15.ckpt',
                choices: [['partner-e15', 'GPT_weights_v2/partner-e15.ckpt']]
              }
            },
            {
              id: 209,
              type: 'dropdown',
              props: {
                label: 'SoVITS 模型列表',
                value: 'SoVITS_weights_v2/partner_e8_s200.pth',
                choices: [
                  ['partner_e8', 'SoVITS_weights_v2/partner_e8_s200.pth'],
                  'SoVITS_weights_v2/calm_e12.pth'
                ]
              }
            }
          ]
        })
      })
    )

    const models = await fetchTtsProviderModels('gpt-sovits', '', 'http://127.0.0.1:9872/')
    expect(models).toEqual([
      'SoVITS_weights_v2/partner_e8_s200.pth',
      'SoVITS_weights_v2/calm_e12.pth'
    ])
  })

  it('falls back to GPT .ckpt dropdown options when SoVITS .pth dropdown is absent', () => {
    const scanned = scanGradioSovitsModelsFromConfig({
      components: [
        {
          type: 'dropdown',
          props: {
            label: 'GPT Semantic Weights',
            choices: [
              ['v2-alpha', 'GPT_weights/v2-alpha.ckpt'],
              ['v2-beta', 'GPT_weights/v2-beta.ckpt']
            ]
          }
        }
      ]
    })
    expect(scanned).toEqual(['GPT_weights/v2-alpha.ckpt', 'GPT_weights/v2-beta.ckpt'])
  })

  it('throws TtsFetchModelsError when gpt-sovits /config request aborts on timeout', async () => {
    const abortErr = new Error('The operation was aborted')
    abortErr.name = 'AbortError'
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(abortErr))

    await expect(
      fetchTtsProviderModels('gpt-sovits', '', 'http://127.0.0.1:9872')
    ).rejects.toBeInstanceOf(TtsFetchModelsError)
  })
})
