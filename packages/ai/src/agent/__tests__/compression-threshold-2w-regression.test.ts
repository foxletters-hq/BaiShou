import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MockLanguageModelV3 } from 'ai/test'
import { ProviderType } from '@baishou/shared'
import type { SessionRepository, SnapshotRepository } from '@baishou/database'
import type { IAIProvider } from '../../providers/provider.interface'
import { resetCompressionCircuitBreaker } from '../compression-circuit-breaker'
import { resetCompressionSessionLockForTests } from '../compression-session-lock'
import {
  estimateContextTokensForTrigger,
  estimateEnabledToolsTokens,
  preserveRecentTokenBudget,
  resolveCompressionTrigger,
  resolveSessionCompressionConfig,
  splitMessagesForCompression
} from '../context-compression.utils'
import { ContextCompressorService } from '../context-compressor.service'
import { maybeScheduleIdleCompactionPrecompute } from '../idle-compaction-precompute.service'
import type { MessageWithParts } from '../message.adapter'
import { PrecomputedCompactionStore } from '../precomputed-compaction.store'
import { resolveSessionAssistantContext } from '../session-assistant-context.util'

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

function makeTextMessage(params: {
  id: string
  sessionId?: string
  role: 'user' | 'assistant'
  orderIndex: number
  text: string
  createdAt?: Date
  inputTokens?: number
  outputTokens?: number
  cacheReadInputTokens?: number
  imageCount?: number
}): MessageWithParts {
  const sessionId = params.sessionId ?? 'sess-2w'
  const parts: MessageWithParts['parts'] = [
    {
      id: `p-txt-${params.id}`,
      messageId: params.id,
      sessionId,
      type: 'text',
      data: { text: params.text }
    }
  ]
  for (let i = 0; i < (params.imageCount ?? 0); i++) {
    parts.push({
      id: `p-img-${params.id}-${i}`,
      messageId: params.id,
      sessionId,
      type: 'image',
      data: { name: `photo-${i}.png`, mimeType: 'image/png', base64: TINY_PNG_BASE64 }
    })
  }
  return {
    id: params.id,
    sessionId,
    role: params.role,
    isSummary: false,
    orderIndex: params.orderIndex,
    createdAt: params.createdAt ?? new Date(2026, 10, 15, 12, params.orderIndex),
    inputTokens: params.inputTokens,
    outputTokens: params.outputTokens,
    cacheReadInputTokens: params.cacheReadInputTokens,
    parts
  }
}

function makeMockSummaryProvider(summaryText: string): IAIProvider {
  const model = new MockLanguageModelV3({
    doStream: async () => ({
      stream: new ReadableStream({
        start(controller) {
          controller.enqueue({ type: 'text-start', id: 'txt-1' })
          controller.enqueue({ type: 'text-delta', id: 'txt-1', delta: summaryText })
          controller.enqueue({ type: 'text-end', id: 'txt-1' })
          controller.enqueue({
            type: 'finish',
            finishReason: { unified: 'stop', raw: 'stop' },
            usage: {
              inputTokens: { total: 1_200, noCache: 1_200, cacheRead: 0, cacheWrite: 0 },
              outputTokens: { total: 180, text: 180, reasoning: 0 }
            }
          })
          controller.close()
        }
      })
    })
  })
  return {
    config: {
      id: 'mock-provider',
      name: 'Mock Provider',
      type: ProviderType.OpenAI,
      apiKey: 'sk-test',
      isEnabled: true
    },
    getLanguageModel: () => model,
    getEmbeddingModel: () => {
      throw new Error('unused')
    },
    fetchAvailableModels: async () => [],
    testConnection: async () => undefined
  } as unknown as IAIProvider
}

function makeReposForSession(messages: MessageWithParts[], assistantId = 'system-latte') {
  const snapshots: Array<{
    id: number
    sessionId: string
    summaryText: string
    coveredUpToMessageId: string
    tailStartMessageId: string | null
    messageCount: number
    tokenCount: number
    createdAt: Date
  }> = []
  const markerByMsgId = new Map<string, unknown>()
  const sessionRepo = {
    getSessionById: vi.fn(async (id: string) => ({
      id,
      vaultId: 'vlt_active',
      assistantId,
      modelId: 'gpt-5.4'
    })),
    getMessagesBySession: vi.fn(async () => messages),
    getPartsByMessageIds: vi.fn(async (ids: string[]) =>
      messages
        .filter((m) => ids.includes(m.id))
        .flatMap((m) =>
          markerByMsgId.has(m.id)
            ? [
                ...m.parts,
                {
                  id: `compaction-${m.id}`,
                  messageId: m.id,
                  sessionId: m.sessionId,
                  type: 'compaction',
                  data: markerByMsgId.get(m.id)
                }
              ]
            : m.parts
        )
    ),
    messageHasCompactionMarker: vi.fn(async (msgId: string) => markerByMsgId.has(msgId)),
    upsertCompactionMarker: vi.fn(async (_sid: string, msgId: string, data: unknown) => {
      markerByMsgId.set(msgId, data)
    }),
    updatePartsDataById: vi.fn(async () => undefined)
  } as unknown as SessionRepository

  const snapshotRepo = {
    getLatestSnapshot: vi.fn(async () => snapshots[snapshots.length - 1] ?? null),
    getSnapshots: vi.fn(async () => [...snapshots].reverse()),
    appendSnapshot: vi.fn(
      async (input: {
        sessionId: string
        summaryText: string
        coveredUpToMessageId: string
        tailStartMessageId?: string | null
        messageCount: number
        tokenCount: number
      }) => {
        snapshots.push({
          id: snapshots.length + 1,
          sessionId: input.sessionId,
          summaryText: input.summaryText,
          coveredUpToMessageId: input.coveredUpToMessageId,
          tailStartMessageId: input.tailStartMessageId ?? null,
          messageCount: input.messageCount,
          tokenCount: input.tokenCount,
          createdAt: new Date(2026, 10, 15, 13, snapshots.length)
        })
      }
    )
  } as unknown as SnapshotRepository

  return { sessionRepo, snapshotRepo, snapshots, markerByMsgId }
}

describe('Issue #2 regression: threshold 2w (20,000) + session 4w (40,000) MUST trigger compression', () => {
  beforeEach(() => {
    resetCompressionCircuitBreaker()
    resetCompressionSessionLockForTests()
    PrecomputedCompactionStore.resetForTests()
  })

  it('compresses when session has <= keepTurns (3 long turns = ~4w tokens, keepTurns = 6, threshold = 2w)', async () => {
    const config = {
      threshold: 20_000,
      keepTurns: 6,
      modelContextWindow: 128_000
    }
    const preserveTokens = preserveRecentTokenBudget(config)
    expect(preserveTokens).toBe(6_000)

    // 每轮约 20,000 中文字符 ≈ 13,000+ tokens；3 轮合计 ~40,000 tokens，但轮数 4 <= keepTurns(6)
    const longReply = '春天的记忆手札与代码架构细节复盘，记录每一个重要决定与数字。'.repeat(700)
    const messages: MessageWithParts[] = [
      makeTextMessage({ id: 'u1', role: 'user', orderIndex: 1, text: '第一轮长文讨论' }),
      makeTextMessage({ id: 'a1', role: 'assistant', orderIndex: 2, text: longReply }),
      makeTextMessage({ id: 'u2', role: 'user', orderIndex: 3, text: '第二轮继续深入' }),
      makeTextMessage({ id: 'a2', role: 'assistant', orderIndex: 4, text: longReply }),
      makeTextMessage({ id: 'u3', role: 'user', orderIndex: 5, text: '第三轮补充细节' }),
      makeTextMessage({ id: 'a3', role: 'assistant', orderIndex: 6, text: longReply }),
      makeTextMessage({ id: 'u4', role: 'user', orderIndex: 7, text: '现在第 4 轮发消息' })
    ]

    const triggerTokens = estimateContextTokensForTrigger(messages, null)
    expect(triggerTokens).toBeGreaterThan(38_000)
    expect(resolveCompressionTrigger(triggerTokens, config)).toBe(true)

    const split = splitMessagesForCompression(messages, config.keepTurns, preserveTokens)
    expect(split.toCompress.length).toBeGreaterThanOrEqual(2)
    expect(split.retain[0]?.id).toBe('u4')

    const { sessionRepo, snapshotRepo, snapshots } = makeReposForSession(messages)
    const provider = makeMockSummaryProvider(
      '## 我们的近期脉络与心境\n已整理前 3 轮 4w 长对话记忆。'
    )

    const compressed = await ContextCompressorService.tryCompress(
      provider,
      'gpt-5.4',
      sessionRepo,
      snapshotRepo,
      'sess-2w',
      config,
      'openai',
      {
        triggerUserMessageId: 'u4',
        prefetchedMessages: messages,
        dialogueModelId: 'gpt-5.4'
      }
    )

    expect(compressed).toBe(true)
    expect(snapshots).toHaveLength(1)
    expect(snapshots[0]?.coveredUpToMessageId).toBe('a3')
    expect(snapshots[0]?.tailStartMessageId).toBe('u4')
  })

  it('compresses even when Turn 1 alone reached 4w tokens and user sends Turn 2 (3 messages total)', async () => {
    const config = {
      threshold: 20_000,
      keepTurns: 6,
      modelContextWindow: 128_000
    }
    const massiveTurn = '这是一份完整的四万词级长文档与日志原文记录。'.repeat(3_000)
    const messages: MessageWithParts[] = [
      makeTextMessage({ id: 'u1', role: 'user', orderIndex: 1, text: massiveTurn }),
      makeTextMessage({ id: 'a1', role: 'assistant', orderIndex: 2, text: '已收到完整日志。' }),
      makeTextMessage({ id: 'u2', role: 'user', orderIndex: 3, text: '请继续分析根因' })
    ]

    const { sessionRepo, snapshotRepo, snapshots } = makeReposForSession(messages)
    const provider = makeMockSummaryProvider(
      '## 具体事实、偏好与重要结论\n首轮超长日志要点已归档。'
    )

    const compressed = await ContextCompressorService.tryCompress(
      provider,
      'gpt-5.4',
      sessionRepo,
      snapshotRepo,
      'sess-2w',
      config,
      'openai',
      {
        triggerUserMessageId: 'u2',
        prefetchedMessages: messages,
        dialogueModelId: 'gpt-5.4'
      }
    )

    expect(compressed).toBe(true)
    expect(snapshots).toHaveLength(1)
    expect(snapshots[0]?.coveredUpToMessageId).toBe('a1')
    expect(snapshots[0]?.tailStartMessageId).toBe('u2')
  })

  it('aligns with UI 4w lastRound prompt tokens (tools + system + images) and ignores pre-snapshot stale usage after compaction', async () => {
    const config = {
      threshold: 20_000,
      keepTurns: 2,
      modelContextWindow: 128_000
    }
    const baseTime = new Date(2026, 10, 15, 10, 0)
    // 消息纯文本较短，但真实模型调用含大量 MCP 工具 Schema、长系统提示词与多模态图片，UI 圆环显示 inputTokens = 40,000
    const messages: MessageWithParts[] = [
      makeTextMessage({
        id: 'u1',
        role: 'user',
        orderIndex: 1,
        text: '看看这几张照片',
        imageCount: 3,
        createdAt: new Date(baseTime.getTime() + 1_000)
      }),
      makeTextMessage({
        id: 'a1',
        role: 'assistant',
        orderIndex: 2,
        text: '照片很清晰！',
        inputTokens: 18_000,
        outputTokens: 400,
        createdAt: new Date(baseTime.getTime() + 2_000)
      }),
      makeTextMessage({
        id: 'u2',
        role: 'user',
        orderIndex: 3,
        text: '再结合日历工具帮我排一下计划',
        createdAt: new Date(baseTime.getTime() + 3_000)
      }),
      makeTextMessage({
        id: 'a2',
        role: 'assistant',
        orderIndex: 4,
        text: '好的，已经排好啦。',
        inputTokens: 40_000,
        cacheReadInputTokens: 32_000,
        outputTokens: 600,
        createdAt: new Date(baseTime.getTime() + 4_000)
      }),
      makeTextMessage({
        id: 'u3',
        role: 'user',
        orderIndex: 5,
        text: '那我们明天按这个执行！',
        createdAt: new Date(baseTime.getTime() + 5_000)
      }),
      makeTextMessage({
        id: 'a3',
        role: 'assistant',
        orderIndex: 6,
        text: '没问题，明天提醒你。',
        inputTokens: 41_200,
        cacheReadInputTokens: 38_000,
        outputTokens: 300,
        createdAt: new Date(baseTime.getTime() + 6_000)
      }),
      makeTextMessage({
        id: 'u4',
        role: 'user',
        orderIndex: 7,
        text: '继续聊',
        createdAt: new Date(baseTime.getTime() + 7_000)
      })
    ]

    const toolsTokens = estimateEnabledToolsTokens({
      diary_search: {
        description: 'Search diary entries by semantic query',
        inputSchema: { type: 'object', properties: { query: { type: 'string' } } }
      }
    })
    expect(toolsTokens).toBeGreaterThan(20)

    const calibratedTokens = estimateContextTokensForTrigger(messages, null, {
      systemPrompt: '伙伴人设系统提示词',
      toolsTokens,
      calibrateWithLastRoundUsage: true
    })
    expect(calibratedTokens).toBeGreaterThanOrEqual(41_500)
    expect(resolveCompressionTrigger(calibratedTokens, config)).toBe(true)

    const { sessionRepo, snapshotRepo, snapshots } = makeReposForSession(messages)
    const provider = makeMockSummaryProvider(
      '## 我们的近期脉络与心境\n已归档前两轮照片与排期记录。'
    )

    const compressed = await ContextCompressorService.tryCompress(
      provider,
      'gpt-5.4',
      sessionRepo,
      snapshotRepo,
      'sess-2w',
      config,
      'openai',
      {
        triggerUserMessageId: 'u4',
        prefetchedMessages: messages,
        toolsTokens,
        calibrateWithLastRoundUsage: true,
        dialogueModelId: 'gpt-5.4'
      }
    )

    expect(compressed).toBe(true)
    expect(snapshots).toHaveLength(1)

    // 压缩快照生成于 a3 之后：保留区里的 a3 虽然带有旧的 41,200 inputTokens，但下一轮评估绝不能误读旧峰值导致死循环连压
    const latestSnap = snapshots[0]!
    const postCompactionTokens = estimateContextTokensForTrigger(messages, latestSnap, {
      systemPrompt: '伙伴人设系统提示词',
      toolsTokens,
      calibrateWithLastRoundUsage: true
    })
    expect(postCompactionTokens).toBeLessThan(config.threshold)
  })

  it('reads compressTokenThreshold = 20,000 across legacy vaultId mismatch, unbound session, and userConfig fallback', async () => {
    const customPartnerRow = {
      id: 'ast-latte',
      vaultId: 'vlt_real_active',
      name: '拉提',
      compressTokenThreshold: 20_000,
      compressKeepTurns: 6,
      contextWindow: -1
    }
    const crossVaultRepo = {
      findById: vi.fn(async (_id: string, vaultId?: string | null) =>
        vaultId === 'vlt_real_active' ? customPartnerRow : null
      ),
      findAllAcrossVaults: vi.fn(async () => [customPartnerRow])
    }

    // 场景 A：历史会话残留旧版 vaultId = 'default'，但伙伴存在活跃仓 vlt_real_active
    const ctx = await resolveSessionAssistantContext({
      sessionId: 'sess-legacy-vault',
      sessionRepo: {},
      assistantRepo: crossVaultRepo,
      sessionObj: { assistantId: 'ast-latte', vaultId: 'default' }
    })
    expect(ctx.resolvedAssistant?.compressTokenThreshold).toBe(20_000)

    const cfgFromLegacyVault = await resolveSessionCompressionConfig(
      'sess-legacy-vault',
      {} as unknown as SessionRepository,
      {
        session: { assistantId: 'ast-latte', vaultId: 'default', modelId: 'gpt-5.4' },
        assistantRepo: crossVaultRepo
      }
    )
    expect(cfgFromLegacyVault.threshold).toBe(20_000)

    // 场景 B：未绑定 assistantId 的会话回退读取默认伙伴或宿主 userConfig 透传的 20,000 阈值
    const cfgFromUserConfig = await resolveSessionCompressionConfig(
      'sess-unbound',
      {} as unknown as SessionRepository,
      {
        session: { assistantId: null, vaultId: 'default', modelId: 'gpt-5.4' },
        userConfig: {
          activeVaultId: 'vlt_real_active',
          compressTokenThreshold: 20_000,
          compressKeepTurns: 4
        }
      }
    )
    expect(cfgFromUserConfig.threshold).toBe(20_000)
    expect(cfgFromUserConfig.keepTurns).toBe(4)

    // 场景 C：80% 空闲预压缩同样透传 userConfig 读到 20,000（水位 17,500 >= 16,000 即预热）
    const msgs = [
      makeTextMessage({ id: 'u1', role: 'user', orderIndex: 1, text: '讨论第一轮' }),
      makeTextMessage({
        id: 'a1',
        role: 'assistant',
        orderIndex: 2,
        text: '第一轮长回复'.repeat(600),
        inputTokens: 17_000,
        outputTokens: 600
      })
    ]
    const { sessionRepo, snapshotRepo } = makeReposForSession(msgs, '')
    const scheduled = await maybeScheduleIdleCompactionPrecompute({
      sessionId: 'sess-2w',
      provider: makeMockSummaryProvider('预压缩手札'),
      modelId: 'gpt-5.4',
      sessionRepo,
      snapshotRepo,
      builtSystemPrompt: '系统提示词',
      userConfig: { compressTokenThreshold: 20_000, compressKeepTurns: 6 },
      hasToolCalls: false,
      lastTurnInputTokens: 17_000,
      lastTurnOutputTokens: 600,
      delayMs: 0
    })
    expect(scheduled).toBe(true)
  })
})
