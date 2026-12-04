import { describe, expect, it, vi } from 'vitest'

const {
  recompressCurrentSnapshotMock,
  resolveSessionCompressionConfigMock,
  buildMobilePartnerSystemPromptMock,
  buildMobileStreamUserConfigMock,
  resolveAssistantCompressionPrefsMock,
  resolveAssistantContextWindowMock,
  resolveAssistantEmojiPrefsMock
} = vi.hoisted(() => ({
  recompressCurrentSnapshotMock: vi.fn(async () => ({
    ok: true as const,
    summaryText: '压缩手札内容',
    reasoningText: '思考过程'
  })),
  resolveSessionCompressionConfigMock: vi.fn(async () => ({
    threshold: 120000,
    keepTurns: 4,
    systemPrompt: '自定义压缩提示词',
    modelContextWindow: 200000,
    reservedTokens: 16000
  })),
  buildMobilePartnerSystemPromptMock: vi.fn(async () => ({
    systemPrompt: '完整伙伴系统提示词',
    userConfig: { disabledToolIds: [] },
    modelId: 'deepseek-chat'
  })),
  buildMobileStreamUserConfigMock: vi.fn(async () => ({
    disabledToolIds: [],
    compressTokenThreshold: 120000,
    compressKeepTurns: 4,
    compressSystemPrompt: '自定义压缩提示词'
  })),
  resolveAssistantCompressionPrefsMock: vi.fn(async () => ({
    compressTokenThreshold: 120000,
    compressKeepTurns: 4,
    compressSystemPrompt: '自定义压缩提示词'
  })),
  resolveAssistantContextWindowMock: vi.fn(async () => 30),
  resolveAssistantEmojiPrefsMock: vi.fn(async () => undefined)
}))

vi.mock('@baishou/ai', () => ({
  AIProviderRegistry: { getInstance: vi.fn() },
  ContextCompressorService: {
    recompressCurrentSnapshot: recompressCurrentSnapshotMock
  },
  ToolRegistry: class {},
  resolveSessionCompressionConfig: resolveSessionCompressionConfigMock
}))

vi.mock('../mobile-context-at-message.service', () => ({
  buildMobilePartnerSystemPrompt: buildMobilePartnerSystemPromptMock,
  buildMobileStreamUserConfig: buildMobileStreamUserConfigMock,
  resolveAssistantCompressionPrefs: resolveAssistantCompressionPrefsMock,
  resolveAssistantContextWindow: resolveAssistantContextWindowMock,
  resolveAssistantEmojiPrefs: resolveAssistantEmojiPrefsMock
}))

vi.mock('../../providers/baishou-provider/web-fetch', () => ({
  fetchSearchPageHtml: vi.fn(),
  webFetchContent: vi.fn()
}))

vi.mock('@baishou/core-mobile', () => ({
  GraphRagService: class {}
}))

vi.mock('../mobile-attachment-path-remapper', () => ({
  refreshMobileAttachmentPathRemapper: vi.fn()
}))

vi.mock('../mobile-agent-skills.service', () => ({
  createMobileSkillsReader: vi.fn(),
  createMobileSkillsWriter: vi.fn(),
  mobileListSkillsCatalog: vi.fn()
}))

import { recompressSessionContext } from '../mobile-context-recompress.service'

describe('recompressSessionContext', () => {
  it('resolves compressionConfig, passes partnerSystemPrompt + dialogueModelId, prepares runtime provider baseUrl, and flushes session to disk', async () => {
    const getOrUpdateProvider = vi.fn((cfg) => ({ config: cfg }))
    const flushSessionToDisk = vi.fn(async () => undefined)

    const res = await recompressSessionContext(
      {
        sessionRepo: {
          getSessionById: vi.fn(async () => ({
            id: 'sess-1',
            providerId: 'deepseek',
            modelId: 'deepseek-chat',
            assistantId: 'ast-1',
            vaultId: 'vault-personal',
            vaultName: 'Personal'
          }))
        } as never,
        snapshotRepo: {} as never,
        settingsManager: {
          get: vi.fn(async (key: string) => {
            if (key === 'ai_providers') {
              return [
                {
                  id: 'deepseek',
                  name: 'DeepSeek',
                  type: 'deepseek',
                  apiKey: 'sk-test-placeholder',
                  baseUrl: '',
                  isEnabled: true
                }
              ]
            }
            if (key === 'global_models') {
              return {
                globalDialogueProviderId: 'deepseek',
                globalDialogueModelId: 'deepseek-chat'
              }
            }
            return null
          })
        } as never,
        assistantManager: {
          findById: vi.fn(async () => ({ id: 'ast-1', name: 'Partner' }))
        } as never,
        sessionManager: {
          flushSessionToDisk
        },
        activeVaultId: 'vault-personal',
        registry: { getOrUpdateProvider } as never
      },
      'sess-1'
    )

    expect(res.ok).toBe(true)
    // prepareProviderConfigForRuntime fills default DeepSeek baseUrl when stored baseUrl is empty
    const passedProviderCfg = getOrUpdateProvider.mock.calls[0]?.[0]
    expect(passedProviderCfg?.baseUrl).toContain('deepseek.com')

    expect(resolveSessionCompressionConfigMock).toHaveBeenCalledTimes(1)
    expect(recompressCurrentSnapshotMock).toHaveBeenCalledWith(
      expect.anything(),
      'deepseek-chat',
      expect.anything(),
      expect.anything(),
      'sess-1',
      expect.objectContaining({
        threshold: 120000,
        keepTurns: 4,
        systemPrompt: '自定义压缩提示词'
      }),
      'deepseek',
      expect.objectContaining({
        partnerSystemPrompt: '完整伙伴系统提示词',
        dialogueModelId: 'deepseek-chat'
      })
    )
    expect(flushSessionToDisk).toHaveBeenCalledWith('sess-1')
  })
})
