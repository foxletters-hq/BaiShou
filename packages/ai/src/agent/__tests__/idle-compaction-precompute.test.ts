import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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
import { resetCompressionCircuitBreaker } from '../compression-circuit-breaker'
import { onCompressionLifecycle, type CompressionLifecycleEvent } from '../compression-lifecycle'
import { resetCompressionSessionLockForTests } from '../compression-session-lock'
import { ContextCompressorService } from '../context-compressor.service'
import { prepareAgentSessionContext } from '../agent-session-context'
import { finishAgentSessionStream } from '../agent-session-stream-finish'
import {
  coordinateIncomingTurnWithPrecompute,
  maybeScheduleIdleCompactionPrecompute
} from '../idle-compaction-precompute.service'
import type { MessageWithParts } from '../message.adapter'
import { PrecomputedCompactionStore } from '../precomputed-compaction.store'
import { reconcileCompressionStateAfterTruncate } from '../session-truncate.utils'
import { resetAgentStreamSessionGuardForTests } from '../stream-session-guard'
import {
  createInMemoryPrecomputeRepos,
  createPrecomputeMockProvider,
  createPrecomputeStreamResult,
  makePrecomputeTurnMessages
} from './idle-compaction-precompute.fixtures'

describe('80% Watermark Idle Precompute & 0ms Instant Swap-In', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    PrecomputedCompactionStore.resetForTests()
    resetCompressionSessionLockForTests()
    resetCompressionCircuitBreaker('sess-idle-1')
    resetAgentStreamSessionGuardForTests()
    vi.spyOn(ModelPricingService.getInstance(), 'calculateCostMicros').mockResolvedValue(0)
  })

  afterEach(() => {
    PrecomputedCompactionStore.resetForTests()
    vi.useRealTimers()
  })

  it('triggers silent background precompute after 1500ms at >=80% watermark via finishAgentSessionStream, and skips below 80%', async () => {
    const lifecycleEvents: CompressionLifecycleEvent[] = []
    const off = onCompressionLifecycle((ev) => lifecycleEvents.push(ev))

    try {
      const messages = makePrecomputeTurnMessages(5, 180)
      const lowRepos = createInMemoryPrecomputeRepos({
        initialMessages: messages,
        threshold: 5_000,
        keepTurns: 2
      })

      const scheduledLow = await maybeScheduleIdleCompactionPrecompute({
        sessionId: 'sess-idle-1',
        provider: createPrecomputeMockProvider(),
        modelId: 'claude-sonnet-4-5',
        sessionRepo: lowRepos.sessionRepo,
        snapshotRepo: lowRepos.snapshotRepo,
        builtSystemPrompt: '你是拉提',
        hasToolCalls: false
      })
      expect(scheduledLow).toBe(false)
      expect(PrecomputedCompactionStore.getInFlight('sess-idle-1')).toBeNull()

      const highRepos = createInMemoryPrecomputeRepos({
        initialMessages: messages,
        threshold: 1_200,
        keepTurns: 2
      })
      const precomputedMarkdown =
        '## 我们的近期脉络与心境\n- 银杏叶散步记忆\n## 关键约定与待办跟进\n- 周末再去看看\n## 具体事实、偏好与重要结论\n- 11月14日\n## 聊过的照片与回溯索引\n- 暂无照片记录'
      streamTextMock.mockImplementation(({ abortSignal }: { abortSignal?: AbortSignal }) =>
        createPrecomputeStreamResult(precomputedMarkdown, abortSignal)
      )

      await finishAgentSessionStream({
        options: {
          sessionId: 'sess-idle-1',
          userText: '第5轮问题',
          userMessageId: 'u_5',
          skipUserMessageRecording: true,
          sessionRepo: highRepos.sessionRepo,
          snapshotRepo: highRepos.snapshotRepo,
          provider: createPrecomputeMockProvider(),
          modelId: 'claude-sonnet-4-5',
          toolRegistry: {} as never
        },
        streamResult: { totalUsage: Promise.resolve({ inputTokens: 1_000, outputTokens: 60 }) },
        streamError: null,
        accumulator: {
          timeline: [{ kind: 'text', text: '第5轮回复' }],
          text: '第5轮回复',
          reasoning: '',
          sanitizedText: '第5轮回复',
          toolCalls: [],
          toolResults: [],
          usage: { inputTokens: 1_000, outputTokens: 60 }
        } as never,
        assistantCheckpoint: {
          assistantMessageId: 'a_5',
          drain: vi.fn().mockResolvedValue('a_5'),
          discard: vi.fn().mockResolvedValue(undefined)
        } as never,
        doomTripped: false,
        dbHistory: messages,
        builtSystemPrompt: '你是拉提',
        mergedUserConfig: {},
        gateSessionBuffer: { buildPartDataList: () => [] } as never,
        runtimeRecorder: { record: vi.fn() } as never,
        recordRuntimeInterrupted: vi.fn()
      })

      const inFlight = PrecomputedCompactionStore.getInFlight('sess-idle-1')
      expect(inFlight).not.toBeNull()
      expect(inFlight?.phase).toBe('scheduled')
      expect(streamTextMock).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(1_500)
      await inFlight?.promise

      expect(streamTextMock).toHaveBeenCalledTimes(1)
      expect(lifecycleEvents).toHaveLength(0)

      const ready = PrecomputedCompactionStore.getReady('sess-idle-1')
      expect(ready?.assistantId).toBe('ast-latte')
      expect(ready?.coveredUpToMessageId).toBe('a_4')
      expect(ready?.tailStartMessageId).toBe('u_5')
      expect(ready?.summaryText).toContain('银杏叶散步记忆')
    } finally {
      off()
    }
  })

  it('immediately aborts in-flight background precompute when user sends a fast reply below 100% threshold', async () => {
    const messages = makePrecomputeTurnMessages(5, 180)
    const repos = createInMemoryPrecomputeRepos({
      initialMessages: messages,
      threshold: 1_200,
      keepTurns: 2
    })

    let releaseStream!: () => void
    const holdPromise = new Promise<void>((resolve) => {
      releaseStream = resolve
    })
    let capturedSignal: AbortSignal | undefined
    streamTextMock.mockImplementation(({ abortSignal }: { abortSignal?: AbortSignal }) => {
      capturedSignal = abortSignal
      return createPrecomputeStreamResult('## 手札', abortSignal, holdPromise)
    })

    await maybeScheduleIdleCompactionPrecompute({
      sessionId: 'sess-idle-1',
      provider: createPrecomputeMockProvider(),
      modelId: 'claude-sonnet-4-5',
      sessionRepo: repos.sessionRepo,
      snapshotRepo: repos.snapshotRepo,
      builtSystemPrompt: '你是拉提',
      lastTurnInputTokens: 1_000,
      lastTurnOutputTokens: 20,
      hasToolCalls: false
    })

    await vi.advanceTimersByTimeAsync(1_500)
    expect(PrecomputedCompactionStore.getInFlight('sess-idle-1')?.phase).toBe('running')
    expect(capturedSignal?.aborted).toBe(false)

    await coordinateIncomingTurnWithPrecompute({
      sessionId: 'sess-idle-1',
      assistantId: 'ast-latte',
      reachedHardThreshold: false
    })

    expect(capturedSignal?.aborted).toBe(true)
    expect(PrecomputedCompactionStore.getInFlight('sess-idle-1')).toBeNull()
    releaseStream()
    expect(PrecomputedCompactionStore.getReady('sess-idle-1')).toBeNull()
  })

  it('commits ready precomputed memory in 0ms without calling LLM when hitting 100% threshold, and writes compactionRecord', async () => {
    const baseMessages = makePrecomputeTurnMessages(5, 180)
    const repos = createInMemoryPrecomputeRepos({
      initialMessages: baseMessages,
      threshold: 1_100,
      keepTurns: 2
    })

    const precomputedText =
      '## 我们的近期脉络与心境\n- 前四轮温暖记忆\n## 关键约定与待办跟进\n- 周末约会\n## 具体事实、偏好与重要结论\n- 埃塞俄比亚咖啡\n## 聊过的照片与回溯索引\n- 暂无照片记录'
    streamTextMock.mockImplementation(({ abortSignal }: { abortSignal?: AbortSignal }) =>
      createPrecomputeStreamResult(precomputedText, abortSignal)
    )

    await maybeScheduleIdleCompactionPrecompute({
      sessionId: 'sess-idle-1',
      provider: createPrecomputeMockProvider(),
      modelId: 'claude-sonnet-4-5',
      sessionRepo: repos.sessionRepo,
      snapshotRepo: repos.snapshotRepo,
      builtSystemPrompt: '你是拉提',
      lastTurnInputTokens: 950,
      lastTurnOutputTokens: 50,
      hasToolCalls: false
    })

    const job = PrecomputedCompactionStore.getInFlight('sess-idle-1')
    await vi.advanceTimersByTimeAsync(1_500)
    await job?.promise
    expect(streamTextMock).toHaveBeenCalledTimes(1)

    streamTextMock.mockClear()
    const user6: MessageWithParts = {
      id: 'u_6',
      sessionId: 'sess-idle-1',
      role: 'user',
      isSummary: false,
      orderIndex: 11,
      createdAt: new Date(2026, 10, 14, 10, 10, 0),
      parts: [
        {
          id: 'p_u_6',
          messageId: 'u_6',
          sessionId: 'sess-idle-1',
          type: 'text',
          data: { text: '今天工作终于忙完啦，我来找你兑现周末散步的约定啦！'.repeat(8) }
        }
      ]
    }
    const updatedMessages = [...baseMessages, user6]
    repos.setMessages(updatedMessages)

    const compressed = await ContextCompressorService.tryCompress(
      createPrecomputeMockProvider(),
      'claude-sonnet-4-5',
      repos.sessionRepo,
      repos.snapshotRepo,
      'sess-idle-1',
      {
        threshold: 1_100,
        keepTurns: 2,
        modelContextWindow: 200_000,
        reservedTokens: 20_000
      },
      'anthropic',
      {
        triggerUserMessageId: 'u_6',
        prefetchedMessages: updatedMessages,
        systemPrompt: '你是拉提',
        assistantId: 'ast-latte',
        dialogueModelId: 'claude-sonnet-4-5'
      }
    )

    expect(compressed).toBe(true)
    expect(streamTextMock).not.toHaveBeenCalled()
    expect(PrecomputedCompactionStore.getReady('sess-idle-1')).toBeNull()
    expect(repos.snapshots).toHaveLength(1)
    expect(repos.snapshots[0]?.coveredUpToMessageId).toBe('a_4')
    expect(repos.snapshots[0]?.tailStartMessageId).toBe('u_5')
    expect(repos.snapshots[0]?.summaryText).toContain('前四轮温暖记忆')

    const triggerMsgAfter = repos.getMessages().find((m) => m.id === 'u_6')
    const compactionPart = triggerMsgAfter?.parts.find((p) => p.type === 'compaction')
    expect(compactionPart).toBeDefined()
    expect((compactionPart?.data as { snapshotId?: number })?.snapshotId).toBe(1)
  })

  it('reuses and awaits an already-running in-flight precompute promise when user hits 100% threshold mid-flight', async () => {
    const baseMessages = makePrecomputeTurnMessages(5, 180)
    const repos = createInMemoryPrecomputeRepos({
      initialMessages: baseMessages,
      threshold: 1_100,
      keepTurns: 2
    })

    let finishStream!: () => void
    const holdPromise = new Promise<void>((resolve) => {
      finishStream = resolve
    })
    streamTextMock.mockImplementation(({ abortSignal }: { abortSignal?: AbortSignal }) =>
      createPrecomputeStreamResult(
        '## 我们的近期脉络与心境\n- 飞行中复用的预压缩手札\n## 关键约定与待办跟进\n- 无\n## 具体事实、偏好与重要结论\n- 复用成功\n## 聊过的照片与回溯索引\n- 暂无照片记录',
        abortSignal,
        holdPromise
      )
    )

    await maybeScheduleIdleCompactionPrecompute({
      sessionId: 'sess-idle-1',
      provider: createPrecomputeMockProvider(),
      modelId: 'claude-sonnet-4-5',
      sessionRepo: repos.sessionRepo,
      snapshotRepo: repos.snapshotRepo,
      builtSystemPrompt: '你是拉提',
      lastTurnInputTokens: 960,
      lastTurnOutputTokens: 40,
      hasToolCalls: false
    })

    await vi.advanceTimersByTimeAsync(1_500)
    expect(PrecomputedCompactionStore.getInFlight('sess-idle-1')?.phase).toBe('running')

    const coordPromise = coordinateIncomingTurnWithPrecompute({
      sessionId: 'sess-idle-1',
      assistantId: 'ast-latte',
      reachedHardThreshold: true
    })
    finishStream()
    await coordPromise

    const user6: MessageWithParts = {
      id: 'u_6',
      sessionId: 'sess-idle-1',
      role: 'user',
      isSummary: false,
      orderIndex: 11,
      createdAt: new Date(),
      parts: [
        {
          id: 'p_u_6',
          messageId: 'u_6',
          sessionId: 'sess-idle-1',
          type: 'text',
          data: { text: '继续聊下去达到硬阈值！'.repeat(12) }
        }
      ]
    }
    const updatedMessages = [...baseMessages, user6]
    repos.setMessages(updatedMessages)

    const compressed = await ContextCompressorService.tryCompress(
      createPrecomputeMockProvider(),
      'claude-sonnet-4-5',
      repos.sessionRepo,
      repos.snapshotRepo,
      'sess-idle-1',
      {
        threshold: 1_100,
        keepTurns: 2,
        modelContextWindow: 200_000,
        reservedTokens: 20_000
      },
      'anthropic',
      {
        triggerUserMessageId: 'u_6',
        prefetchedMessages: updatedMessages,
        systemPrompt: '你是拉提',
        assistantId: 'ast-latte',
        dialogueModelId: 'claude-sonnet-4-5'
      }
    )

    expect(compressed).toBe(true)
    expect(streamTextMock).toHaveBeenCalledTimes(1)
    expect(repos.snapshots[0]?.summaryText).toContain('飞行中复用的预压缩手札')
  })

  it('invalidates precomputed cache on message truncate, manual recompress, and assistant switch', async () => {
    const baseMessages = makePrecomputeTurnMessages(4, 150)
    const repos = createInMemoryPrecomputeRepos({
      initialMessages: baseMessages,
      threshold: 1_000,
      keepTurns: 2
    })
    const sampleEntry = {
      sessionId: 'sess-idle-1',
      assistantId: 'ast-latte',
      modelId: 'claude-sonnet-4-5',
      coveredUpToMessageId: 'a_2',
      tailStartMessageId: 'u_3',
      compressedMessageCount: 4,
      priorSnapshotId: null,
      summaryText: '旧预压缩手札',
      completionTokens: 30,
      thoughtDurationMs: 0,
      summaryDurationMs: 100,
      createdAt: Date.now()
    }

    PrecomputedCompactionStore.setReady({ ...sampleEntry })
    await reconcileCompressionStateAfterTruncate(
      repos.sessionRepo,
      repos.snapshotRepo,
      'sess-idle-1',
      5
    )
    expect(PrecomputedCompactionStore.getReady('sess-idle-1')).toBeNull()

    PrecomputedCompactionStore.setReady({ ...sampleEntry })
    await coordinateIncomingTurnWithPrecompute({
      sessionId: 'sess-idle-1',
      assistantId: 'ast-assistant-b',
      reachedHardThreshold: true
    })
    expect(PrecomputedCompactionStore.getReady('sess-idle-1')).toBeNull()

    PrecomputedCompactionStore.setReady({ ...sampleEntry })
    await ContextCompressorService.recompressCurrentSnapshot(
      createPrecomputeMockProvider(),
      'claude-sonnet-4-5',
      repos.sessionRepo,
      repos.snapshotRepo,
      'sess-idle-1'
    )
    expect(PrecomputedCompactionStore.getReady('sess-idle-1')).toBeNull()
  })

  it('prepareAgentSessionContext swaps precomputed memory in 0ms and injects <partner-session-memory> into messagesForModel', async () => {
    const baseMessages = makePrecomputeTurnMessages(5, 180)
    const user6: MessageWithParts = {
      id: 'u_6',
      sessionId: 'sess-idle-1',
      role: 'user',
      isSummary: false,
      orderIndex: 11,
      createdAt: new Date(),
      parts: [
        {
          id: 'p_u_6',
          messageId: 'u_6',
          sessionId: 'sess-idle-1',
          type: 'text',
          data: { text: '还记得我们前几天银杏叶散步聊了什么吗？'.repeat(8) }
        }
      ]
    }
    const allMessages = [...baseMessages, user6]
    const repos = createInMemoryPrecomputeRepos({
      initialMessages: allMessages,
      threshold: 1_100,
      keepTurns: 2
    })

    PrecomputedCompactionStore.setReady({
      sessionId: 'sess-idle-1',
      assistantId: 'ast-latte',
      modelId: 'claude-sonnet-4-5',
      coveredUpToMessageId: 'a_4',
      tailStartMessageId: 'u_5',
      compressedMessageCount: 8,
      priorSnapshotId: null,
      summaryText: '## 我们的近期脉络与心境\n- 银杏叶散步约定',
      completionTokens: 42,
      thoughtDurationMs: 0,
      summaryDurationMs: 90,
      createdAt: Date.now()
    })

    const prepared = await prepareAgentSessionContext({
      options: {
        sessionId: 'sess-idle-1',
        userText: '还记得吗',
        userMessageId: 'u_6',
        provider: createPrecomputeMockProvider(),
        modelId: 'claude-sonnet-4-5',
        sessionRepo: repos.sessionRepo,
        snapshotRepo: repos.snapshotRepo,
        toolRegistry: {} as never
      },
      builtSystemPrompt: '你是拉提'
    })

    expect(streamTextMock).not.toHaveBeenCalled()
    expect(repos.snapshots).toHaveLength(1)
    expect(prepared.messagesForModel[0]?.role).toBe('system')
    expect(String(prepared.messagesForModel[0]?.content)).toContain(
      '<partner-session-memory covered_up_to_msg="a_4">'
    )
    expect(String(prepared.messagesForModel[0]?.content)).toContain('银杏叶散步约定')
  })
})
