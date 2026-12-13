import { describe, it, expect, vi, beforeEach } from 'vitest'
import { generateText } from 'ai'
import { createAiProvider, ProviderType, type AiProviderModel } from '@baishou/shared'
import { GeminiAdaptedProvider } from '../gemini.provider'

globalThis.fetch = vi.fn()

vi.mock('ai', () => ({
  generateText: vi.fn(),
  wrapLanguageModel: vi.fn(({ model }) => model)
}))

vi.mock('@ai-sdk/google', () => {
  const dummyModel = {}
  const dummyEmbedModel = {}
  return {
    createGoogleGenerativeAI: vi.fn().mockReturnValue(
      Object.assign(vi.fn().mockReturnValue(dummyModel), {
        textEmbeddingModel: vi.fn().mockReturnValue(dummyEmbedModel)
      })
    )
  }
})

function createGeminiProviderConfig(overrides: Partial<AiProviderModel> = {}): AiProviderModel {
  return createAiProvider({
    id: 'test_gemini',
    name: 'Gemini',
    type: ProviderType.Gemini,
    apiKey: 'test-key',
    baseUrl: 'https://test-gemini.com',
    ...overrides
  })
}

describe('GeminiAdaptedProvider', () => {
  let provider: GeminiAdaptedProvider

  beforeEach(() => {
    vi.clearAllMocks()
    provider = new GeminiAdaptedProvider(createGeminiProviderConfig())
  })

  describe('fetchAvailableModels', () => {
    it('should return empty array if no apiKey is provided', async () => {
      provider = new GeminiAdaptedProvider(createGeminiProviderConfig({ apiKey: '' }))
      const models = await provider.fetchAvailableModels()
      expect(models).toEqual([])
      expect(fetch).not.toHaveBeenCalled()
    })

    it('should fetch and parse models from API', async () => {
      vi.mocked(fetch).mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          models: [{ name: 'models/gemini-pro' }, { name: 'models/gemini-flash' }]
        })
      } as Response)

      const models = await provider.fetchAvailableModels()
      expect(fetch).toHaveBeenCalledWith('https://test-gemini.com/models?key=test-key')
      expect(models).toEqual(['gemini-pro', 'gemini-flash'])
    })

    it('should throw when fetch returns not ok', async () => {
      vi.mocked(fetch).mockResolvedValueOnce({
        ok: false,
        status: 401,
        statusText: 'Unauthorized',
        json: async () => ({ error: { message: 'Invalid API key' } })
      } as Response)

      await expect(provider.fetchAvailableModels()).rejects.toThrow('Failed to fetch Gemini models')
    })
  })

  describe('testConnection', () => {
    it('should resolve when generateText succeeds', async () => {
      vi.mocked(generateText).mockResolvedValueOnce({
        text: 'ok'
      } as unknown as Awaited<ReturnType<typeof generateText>>)

      await expect(provider.testConnection()).resolves.toBeUndefined()
      expect(generateText).toHaveBeenCalled()
    })

    it('should reject when generateText fails', async () => {
      provider = new GeminiAdaptedProvider(createGeminiProviderConfig({ apiKey: '' }))

      vi.mocked(generateText).mockRejectedValueOnce(new Error('Unable to connect to Gemini API'))

      await expect(provider.testConnection()).rejects.toThrow('Connection test failed')
    })
  })
})
