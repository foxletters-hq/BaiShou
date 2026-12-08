import { beforeEach, describe, expect, it, vi } from 'vitest'

const { streamTextMock } = vi.hoisted(() => ({
  streamTextMock: vi.fn()
}))

vi.mock('ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('ai')>()
  return {
    ...actual,
    streamText: streamTextMock,
    wrapLanguageModel: ({ model }: { model: unknown }) => model
  }
})

import { ModelPricingService } from '../../pricing/model-pricing.service'
import type { IAIProvider } from '../../providers/provider.interface'
import {
  getSharedContextEpoch,
  prepareSystemPromptWithEpoch,
  resetSharedContextEpochForTests
} from '../../session-runtime/context-epoch'
import {
  MemoryContextEpochStore,
  resetContextEpochStoreForTests,
  setContextEpochStore
} from '../../session-runtime/context-epoch/store'
import { CompressionPruneService } from '../compression-prune.service'
import { ContextCompressorService } from '../context-compressor.service'
import {
  buildSchemaOnlyToolsForCompaction,
  generateCompressionSummaryText,
  isCompactionToolsParamError,
  shouldPassToolChoiceNoneForCompaction
} from '../context-compressor-summary.service'
import { finishAgentSessionStream } from '../agent-session-stream-finish'
import { buildAgentSessionToolsAndPrompt } from '../agent-session-tools'
import type { MessageWithParts } from '../message.adapter'
import { PrecomputedCompactionStore } from '../precomputed-compaction.store'
import { SystemPromptBuilder } from '../system-prompt.builder'
import {
  createInMemoryPrecomputeRepos,
  createPrecomputeMockProvider,
  createPrecomputeStreamResult,
  makePrecomputeTurnMessages
} from './idle-compaction-precompute.fixtures'

function createMockStream(text: string) {
  const fullStream = new ReadableStream({
    start(controller) {
      if (text) {
        controller.enqueue({ type: 'text-delta', textDelta: text })
      }
      controller.close()
    }
  })
  return {
    fullStream,
    usage: Promise.resolve({ completionTokens: 48 })
  }
}

function createErrorStream(error: unknown) {
  const fullStream = new ReadableStream({
    start(controller) {
      controller.enqueue({ type: 'error', error })
      controller.close()
    }
  })
  return {
    fullStream,
    usage: Promise.resolve({ completionTokens: 0 })
  }
}

function createProvider(type: string, baseUrl?: string): IAIProvider {
  return {
    config: {
      id: `${type}-provider`,
      name: `${type} Provider`,
      type,
      baseUrl,
      apiKey: 'sk-test',
      isEnabled: true
    },
    getLanguageModel: vi.fn().mockReturnValue({ modelId: 'mock-model' }),
    getEmbeddingModel: vi.fn(),
    listModels: vi.fn().mockResolvedValue([])
  } as unknown as IAIProvider
}

function makeConversation(): MessageWithParts[] {
  return [
    {
      id: 'u_1',
      sessionId: 'sess-cache-1',
      role: 'user',
      isSummary: false,
      orderIndex: 1,
      createdAt: new Date('2026-11-28T10:00:00+08:00'),
      parts: [
        {
          id: 'p_u_1',
          messageId: 'u_1',
          sessionId: 'sess-cache-1',
          type: 'text',
          data: { text: '今天去河边散步了，风很舒服。' }
        }
      ]
    },
    {
      id: 'a_1',
      sessionId: 'sess-cache-1',
      role: 'assistant',
      isSummary: false,
      orderIndex: 2,
      createdAt: new Date('2026-11-28T10:01:00+08:00'),
      parts: [
        {
          id: 'p_a_1',
          messageId: 'a_1',
          sessionId: 'sess-cache-1',
          type: 'text',
          data: { text: '听起来很放松呀，下次我们还可以一起走这条路。' }
        }
      ]
    }
  ]
}

const SAMPLE_ENABLED_TOOLS = {
  diary_read: {
    description: 'Read diary entries by dates',
    inputSchema: { type: 'object', properties: { dates: { type: 'array' } } },
    execute: vi.fn()
  },
  web_search: {
    description: 'Search the web',
    inputSchema: { type: 'object', properties: { query: { type: 'string' } } },
    execute: vi.fn()
  }
}

describe('Partner Self-Compaction tools prefix alignment & normal-turn append-only cache protection', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useRealTimers()
    resetContextEpochStoreForTests()
    setContextEpochStore(new MemoryContextEpochStore())
    resetSharedContextEpochForTests()
    PrecomputedCompactionStore.resetForTests()
    vi.spyOn(ModelPricingService.getInstance(), 'calculateCostMicros').mockResolvedValue(0)
  })

  it('strips execute from compaction tools and only enables toolChoice=none for Anthropic/OpenAI official', () => {
    const schemaOnly = buildSchemaOnlyToolsForCompaction(SAMPLE_ENABLED_TOOLS) as Record<
      string,
      Record<string, unknown>
    >
    expect(Object.keys(schemaOnly)).toEqual(['diary_read', 'web_search'])
    expect(schemaOnly.diary_read?.description).toBe('Read diary entries by dates')
    expect(schemaOnly.diary_read?.execute).toBeUndefined()

    expect(shouldPassToolChoiceNoneForCompaction('anthropic')).toBe(true)
    expect(shouldPassToolChoiceNoneForCompaction('openai')).toBe(true)
    expect(shouldPassToolChoiceNoneForCompaction('openai', 'https://api.openai.com/v1')).toBe(true)
    expect(shouldPassToolChoiceNoneForCompaction('openai', 'https://proxy.example.com/v1')).toBe(
      false
    )
    expect(shouldPassToolChoiceNoneForCompaction('deepseek')).toBe(false)
    expect(shouldPassToolChoiceNoneForCompaction('openrouter')).toBe(false)
  })

  it('passes schema-only tools + toolChoice=none + stopWhen for Anthropic/OpenAI official, omits toolChoice for compatible gateways, and falls back on HTTP 400', async () => {
    const handbook = '## 我们的近期脉络与心境\n- 河边散步很放松。'
    streamTextMock.mockReturnValueOnce(createMockStream(handbook))

    await generateCompressionSummaryText(
      createProvider('anthropic'),
      'claude-sonnet-4-5',
      'sess-cache-1',
      makeConversation(),
      { threshold: 50_000, keepTurns: 4, modelContextWindow: 200_000, reservedTokens: 20_000 },
      null,
      'anthropic',
      undefined,
      {
        wrapMessageTime: false,
        partnerSystemPrompt: '你是伙伴',
        enabledTools: SAMPLE_ENABLED_TOOLS,
        dialogueModelId: 'claude-sonnet-4-5'
      }
    )

    const anthropicCall = streamTextMock.mock.calls[0]?.[0] as {
      tools?: Record<string, { execute?: unknown }>
      toolChoice?: string
      stopWhen?: unknown
    }
    expect(Object.keys(anthropicCall.tools ?? {})).toEqual(['diary_read', 'web_search'])
    expect(anthropicCall.tools?.diary_read?.execute).toBeUndefined()
    expect(anthropicCall.toolChoice).toBe('none')
    expect(anthropicCall.stopWhen).toBeDefined()

    // Compatible gateway: sends tools without toolChoice; if 400 rejected, retries cleanly without tools
    streamTextMock.mockReset()
    const gateway400 = Object.assign(new Error('Invalid parameter: tools not supported here'), {
      statusCode: 400
    })
    expect(isCompactionToolsParamError(gateway400)).toBe(true)
    streamTextMock
      .mockReturnValueOnce(createErrorStream(gateway400))
      .mockReturnValueOnce(createMockStream(handbook))

    const recovered = await generateCompressionSummaryText(
      createProvider('deepseek', 'https://api.deepseek.com/v1'),
      'deepseek-chat',
      'sess-cache-1',
      makeConversation(),
      { threshold: 50_000, keepTurns: 4, modelContextWindow: 128_000, reservedTokens: 16_000 },
      null,
      'deepseek',
      undefined,
      {
        wrapMessageTime: false,
        partnerSystemPrompt: '你是伙伴',
        enabledTools: SAMPLE_ENABLED_TOOLS,
        dialogueModelId: 'deepseek-chat'
      }
    )

    expect(recovered?.text).toBe(handbook)
    expect(streamTextMock).toHaveBeenCalledTimes(2)
    const firstCall = streamTextMock.mock.calls[0]?.[0] as {
      tools?: Record<string, unknown>
      toolChoice?: unknown
    }
    const fallbackCall = streamTextMock.mock.calls[1]?.[0] as {
      tools?: Record<string, unknown>
      toolChoice?: unknown
    }
    expect(Object.keys(firstCall.tools ?? {})).toEqual(['diary_read', 'web_search'])
    expect(firstCall.toolChoice).toBeUndefined()
    expect(fallbackCall.tools).toBeUndefined()
    expect(fallbackCall.toolChoice).toBeUndefined()
  })

  it('retries without tools when a compatible gateway produces empty text (e.g. attempted tool call)', async () => {
    const handbook = '## 我们的近期脉络与心境\n- 降级重跑产出完整手札。'
    streamTextMock
      .mockReturnValueOnce(createMockStream(''))
      .mockReturnValueOnce(createMockStream(handbook))

    const result = await generateCompressionSummaryText(
      createProvider('openrouter', 'https://openrouter.ai/api/v1'),
      'deepseek/deepseek-chat',
      'sess-cache-1',
      makeConversation(),
      { threshold: 50_000, keepTurns: 4, modelContextWindow: 128_000, reservedTokens: 16_000 },
      null,
      'openrouter',
      undefined,
      {
        wrapMessageTime: false,
        partnerSystemPrompt: '你是伙伴',
        enabledTools: SAMPLE_ENABLED_TOOLS,
        dialogueModelId: 'deepseek/deepseek-chat'
      }
    )

    expect(result?.text).toBe(handbook)
    expect(streamTextMock).toHaveBeenCalledTimes(2)
    expect((streamTextMock.mock.calls[1]?.[0] as { tools?: unknown }).tools).toBeUndefined()
  })

  it('finishAgentSessionStream does not run post-compress DB prune on normal turns and forwards Epoch-aligned systemForModel + enabledTools to precompute', async () => {
    vi.useFakeTimers()
    const pruneSpy = vi.spyOn(CompressionPruneService, 'pruneSession')
    const messages = makePrecomputeTurnMessages(5, 180)
    const repos = createInMemoryPrecomputeRepos({
      initialMessages: messages,
      threshold: 1_200,
      keepTurns: 2
    })
    const builtSystemPrompt = SystemPromptBuilder.build({
      vaultName: 'Personal',
      tools: SAMPLE_ENABLED_TOOLS,
      customPersona: '你是测试伙伴。'
    })
    const alignedSystemForModel = prepareSystemPromptWithEpoch({
      sessionId: 'sess-idle-1',
      fullSystemPrompt: builtSystemPrompt
    }).systemPrompt

    streamTextMock.mockImplementation(({ abortSignal }: { abortSignal?: AbortSignal }) =>
      createPrecomputeStreamResult('## 我们的近期脉络与心境\n- 预压缩命中缓存', abortSignal)
    )

    await finishAgentSessionStream({
      options: {
        sessionId: 'sess-idle-1',
        userText: '第5轮问题',
        userMessageId: 'u_5',
        skipUserMessageRecording: true,
        sessionRepo: repos.sessionRepo,
        snapshotRepo: repos.snapshotRepo,
        provider: createPrecomputeMockProvider(),
        modelId: 'claude-sonnet-4-5',
        toolRegistry: {} as never
      },
      streamResult: { totalUsage: Promise.resolve({ inputTokens: 1_050, outputTokens: 80 }) },
      streamError: null,
      accumulator: {
        timeline: [{ kind: 'text', text: '第5轮回复' }],
        text: '第5轮回复',
        reasoning: '',
        sanitizedText: '第5轮回复',
        toolCalls: [{ toolCallId: 'tc-1', toolName: 'diary_read', input: {} }],
        toolResults: [{ toolCallId: 'tc-1', toolName: 'diary_read', output: 'diary body' }],
        usage: { inputTokens: 1_050, outputTokens: 80 }
      } as never,
      assistantCheckpoint: {
        assistantMessageId: 'a_5',
        drain: vi.fn().mockResolvedValue('a_5'),
        discard: vi.fn().mockResolvedValue(undefined)
      } as never,
      doomTripped: false,
      dbHistory: messages,
      builtSystemPrompt,
      systemForModel: alignedSystemForModel,
      enabledTools: SAMPLE_ENABLED_TOOLS,
      mergedUserConfig: {},
      gateSessionBuffer: { buildPartDataList: () => [] } as never,
      runtimeRecorder: { record: vi.fn() } as never,
      recordRuntimeInterrupted: vi.fn()
    })

    // Normal turn MUST NOT mutate DB tool payloads
    expect(pruneSpy).not.toHaveBeenCalled()

    const inFlight = PrecomputedCompactionStore.getInFlight('sess-idle-1')
    expect(inFlight).not.toBeNull()
    await vi.advanceTimersByTimeAsync(1_500)
    await inFlight?.promise

    expect(streamTextMock).toHaveBeenCalledTimes(1)
    const precomputeCall = streamTextMock.mock.calls[0]?.[0] as {
      system: { content?: string }
      tools?: Record<string, unknown>
      toolChoice?: string
    }
    expect(precomputeCall.system.content).toBe(alignedSystemForModel)
    expect(Object.keys(precomputeCall.tools ?? {})).toEqual(['diary_read', 'web_search'])
    expect(precomputeCall.toolChoice).toBe('none')
  })

  it('manual contextCompressionRunner passes full Epoch-aligned builtSystemPrompt and enabledTools', async () => {
    const tryCompressSpy = vi
      .spyOn(ContextCompressorService, 'tryCompress')
      .mockResolvedValue(false)
    let capturedRunner:
      | { run: (phase: 'upstream' | 'downstream', opts?: { force?: boolean }) => Promise<string> }
      | undefined

    const fakeToolRegistry = {
      getEnabledToolsAsVercel: vi.fn(
        (ctx: { contextCompressionRunner?: typeof capturedRunner }) => {
          capturedRunner = ctx.contextCompressionRunner
          return { ...SAMPLE_ENABLED_TOOLS }
        }
      )
    }
    const fakeSessionRepo = {
      db: {},
      getMessagesBySession: vi.fn().mockResolvedValue(makeConversation()),
      getSessionById: vi.fn().mockResolvedValue({ id: 'sess-manual-1', vaultId: 'vlt_1' })
    }

    const { builtSystemPrompt } = await buildAgentSessionToolsAndPrompt({
      options: {
        sessionId: 'sess-manual-1',
        userText: '帮我压缩一下记忆',
        provider: createProvider('anthropic'),
        modelId: 'claude-sonnet-4-5',
        toolRegistry: fakeToolRegistry as never,
        sessionRepo: fakeSessionRepo as never,
        snapshotRepo: {} as never
      },
      mergedUserConfig: { compressTokenThreshold: 50_000, compressKeepTurns: 4 },
      effectiveSystemPrompt: '简洁人设',
      assistantKind: 'companion',
      injectMessageTime: true,
      configRecentCount: 0,
      vaultId: 'vlt_1',
      vaultName: 'Personal',
      saveDiaryBeforeCompression: vi.fn().mockResolvedValue(undefined),
      interruptOnGateReject: false
    })

    expect(capturedRunner).toBeDefined()
    await capturedRunner!.run('upstream', { force: true })

    expect(tryCompressSpy).toHaveBeenCalledTimes(1)
    const runOptions = tryCompressSpy.mock.calls[0]?.[7] as {
      systemPrompt?: string
      enabledTools?: Record<string, unknown>
    }
    const expectedEpochSystem = getSharedContextEpoch().get('sess-manual-1')?.composedSystemPrompt
    expect(expectedEpochSystem).toBeDefined()
    expect(runOptions.systemPrompt).toBe(expectedEpochSystem)
    expect(runOptions.systemPrompt).toContain('<output_protocol>')
    expect(runOptions.systemPrompt).toContain('<available_tools>')
    expect(runOptions.systemPrompt).not.toBe('简洁人设')
    expect(Object.keys(runOptions.enabledTools ?? {})).toEqual(['diary_read', 'web_search'])
    expect(builtSystemPrompt.trim()).toBe(expectedEpochSystem)
  })
})
