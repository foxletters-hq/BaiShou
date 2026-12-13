import { describe, it, expect } from 'vitest'
import {
  ProviderType,
  WebSearchMode,
  getDefaultWebSearchMode,
  createAiProvider
} from '../types/ai-provider.types'
import { isVisionModel, supportsNativePdf } from '../utils/model-capabilities'
import { isChatModelForConnectionTest, isEmbeddingModel } from '../utils/embedding.utils'
import { filterProvidersForModelSwitcher } from '../utils/ai-provider-filter.util'

describe('AI Provider Types & Utils', () => {
  it('should return default WebSearchMode as Tool for any provider type', () => {
    expect(getDefaultWebSearchMode(ProviderType.OpenAI)).toBe(WebSearchMode.Tool)
    expect(getDefaultWebSearchMode(ProviderType.Gemini)).toBe(WebSearchMode.Tool)
    expect(getDefaultWebSearchMode(ProviderType.VertexAI)).toBe(WebSearchMode.Tool)
  })

  it('should recognize Vertex AI multimodal vision and native PDF capabilities', () => {
    expect(isVisionModel('gemini-2.5-pro', ProviderType.VertexAI)).toBe(true)
    expect(supportsNativePdf('gemini-2.5-pro', ProviderType.VertexAI)).toBe(true)
    expect(supportsNativePdf('gemini-2.5-pro', ProviderType.Gemini)).toBe(true)
    expect(supportsNativePdf('gemini-2.5-pro', ProviderType.OpenAI)).toBe(false)
  })

  it('should classify Vertex AI embedding models and expose them in embedding switcher filter', () => {
    expect(isEmbeddingModel('gemini-embedding-001')).toBe(true)
    expect(isEmbeddingModel('text-embedding-004')).toBe(true)
    expect(isEmbeddingModel('gemini-3.5-flash')).toBe(false)
    expect(isChatModelForConnectionTest('gemini-embedding-001')).toBe(false)
    expect(isChatModelForConnectionTest('gemini-3.5-flash')).toBe(true)

    const vertexConfig = {
      id: 'vertexai',
      name: 'Google Vertex AI',
      type: ProviderType.VertexAI,
      apiKey: 'test-key',
      baseUrl: 'https://aiplatform.googleapis.com/v1',
      models: ['gemini-3.5-flash', 'gemini-embedding-001'],
      enabledModels: ['gemini-3.5-flash', 'gemini-embedding-001'],
      defaultDialogueModel: 'gemini-3.5-flash',
      defaultNamingModel: '',
      isEnabled: true,
      isSystem: true,
      sortOrder: 0
    }
    const embeddingList = filterProvidersForModelSwitcher([vertexConfig], 'embedding')
    expect(embeddingList).toHaveLength(1)
    expect(embeddingList[0]?.enabledModels).toEqual(['gemini-embedding-001'])

    const dialogueList = filterProvidersForModelSwitcher([vertexConfig], 'dialogue')
    expect(dialogueList).toHaveLength(1)
    expect(dialogueList[0]?.enabledModels).toEqual(['gemini-3.5-flash'])
  })

  it('should create AI provider with default values', () => {
    const provider = createAiProvider({
      id: 'test-id',
      name: 'Test Gemini',
      type: ProviderType.Gemini
    })

    expect(provider).toEqual({
      id: 'test-id',
      name: 'Test Gemini',
      type: ProviderType.Gemini,
      apiKey: '',
      baseUrl: '',
      models: [],
      defaultDialogueModel: '',
      defaultNamingModel: '',
      isEnabled: true,
      enabledModels: [],
      isSystem: true,
      sortOrder: 0,
      webSearchMode: WebSearchMode.Tool
    })
  })

  it('should override default values when provided', () => {
    const provider = createAiProvider({
      id: 'custom-1',
      name: 'Custom Provider',
      type: ProviderType.Custom,
      apiKey: 'sk-12345',
      webSearchMode: WebSearchMode.Off,
      isSystem: false
    })

    expect(provider.apiKey).toBe('sk-12345')
    expect(provider.webSearchMode).toBe(WebSearchMode.Off)
    expect(provider.isSystem).toBe(false)
  })
})
