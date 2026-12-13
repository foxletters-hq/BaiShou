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

import type { ModelMessage } from 'ai'
import type { SessionRepository, SnapshotRepository } from '@baishou/database'
import type { IAIProvider } from '../../providers/provider.interface'
import {
  ANTHROPIC_BREAKPOINT_CAP,
  INLINE_CACHE_PROVIDER_OPTIONS,
  applyInlineCacheMarkersToMessages
} from '../../middleware/prompt-caching.util'
import {
  isCompactionSummaryMessage,
  splitChainForCallChainView
} from '../call-chain-view-model.builder'
import { generateCompressionSummaryText } from '../context-compressor-summary.service'
import { resolveSessionCompressionConfig } from '../context-compression-config'
import { ContextWindowBuilder } from '../context-window.builder'
import { MessageAdapter, type MessageWithParts } from '../message.adapter'
import { buildPartnerSelfCompactionRequest } from '../partner-self-compaction.helper'
import { loadSessionMessagesAlignedWithSnapshots } from '../session-message-window.loader'

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

function createMockStreamResult(summaryMarkdown: string, reasoning = '') {
  const chunks: Array<{ type: string; textDelta: string }> = []
  if (reasoning) {
    chunks.push({ type: 'reasoning-delta', textDelta: reasoning })
  }
  chunks.push({ type: 'text-delta', textDelta: summaryMarkdown })

  const fullStream = new ReadableStream({
    start(controller) {
      for (const item of chunks) {
        controller.enqueue(item)
      }
      controller.close()
    }
  })

  return {
    fullStream,
    usage: Promise.resolve({ completionTokens: 64 })
  }
}

function createMockProvider(type = 'anthropic'): IAIProvider {
  return {
    config: {
      id: `${type}-main`,
      name: 'Main Provider',
      type,
      apiKey: 'sk-test',
      isEnabled: true
    },
    getLanguageModel: vi.fn().mockReturnValue({ modelId: 'mock-model' }),
    getEmbeddingModel: vi.fn(),
    listModels: vi.fn().mockResolvedValue([])
  } as unknown as IAIProvider
}

function makeTextMsg(
  id: string,
  role: 'user' | 'assistant',
  orderIndex: number,
  text: string,
  createdAt = new Date('2026-11-14T10:00:00+08:00')
): MessageWithParts {
  return {
    id,
    sessionId: 'sess-partner-1',
    role,
    isSummary: false,
    orderIndex,
    createdAt,
    parts: [
      {
        id: `p_${id}`,
        messageId: id,
        sessionId: 'sess-partner-1',
        type: 'text',
        data: { text }
      }
    ]
  }
}

describe('Partner Self-Compaction & <partner-session-memory> Injection', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('reuses builtSystemPrompt and MessageAdapter prefix (including real vision FilePart & incremental memory) without mutating history', async () => {
    const expectedHandbook = [
      '## 我们的近期脉络与心境',
      '- 用户今天下班有点累，我陪他聊了一会儿晚霞。',
      '## 关键约定与待办跟进',
      '- 周六一起去公园散步拍照。',
      '## 具体事实、偏好与重要结论',
      '- 2026-11-14 买了埃塞俄比亚手冲豆 250g。',
      '## 聊过的照片与回溯索引',
      '- [图片: sunset_walk.png, u_img_3, 2026-11-14 18:20] 橙粉色晚霞与街角便利店招牌。'
    ].join('\n')

    streamTextMock.mockReturnValue(createMockStreamResult(expectedHandbook, '先梳理心境与照片索引'))

    const imageMsg: MessageWithParts = {
      id: 'u_img_3',
      sessionId: 'sess-partner-1',
      role: 'user',
      isSummary: false,
      orderIndex: 3,
      createdAt: new Date('2026-11-14T18:20:00+08:00'),
      parts: [
        {
          id: 'p_text_3',
          messageId: 'u_img_3',
          sessionId: 'sess-partner-1',
          type: 'text',
          data: { text: '给你看我刚拍的晚霞！' }
        },
        {
          id: 'p_img_3',
          messageId: 'u_img_3',
          sessionId: 'sess-partner-1',
          type: 'image',
          data: {
            fileName: 'sunset_walk.png',
            mimeType: 'image/png',
            data: TINY_PNG_BASE64
          }
        }
      ]
    }
    const replyMsg = makeTextMsg(
      'a_reply_4',
      'assistant',
      4,
      '哇，这片橙粉色的云好温柔呀，我会好好记下来的！'
    )
    const toCompress = [imageMsg, replyMsg]
    const partnerPrompt = '你是拉提，温暖明亮，是用户最踏实的伙伴。'

    const result = await generateCompressionSummaryText(
      createMockProvider('anthropic'),
      'claude-sonnet-4-5',
      'sess-partner-1',
      toCompress,
      {
        threshold: 50_000,
        keepTurns: 4,
        modelContextWindow: 200_000,
        reservedTokens: 20_000
      },
      '## 我们的近期脉络与心境\n- 早期聊了晨跑习惯。',
      'anthropic',
      undefined,
      {
        wrapMessageTime: false,
        partnerSystemPrompt: partnerPrompt,
        dialogueModelId: 'claude-sonnet-4-5',
        priorSnapshot: {
          id: 7,
          coveredUpToMessageId: 'a_early_2',
          createdAt: new Date('2026-11-14T09:00:00+08:00')
        }
      }
    )

    expect(result?.text).toBe(expectedHandbook)
    expect(result?.reasoning).toBe('先梳理心境与照片索引')
    expect(toCompress).toHaveLength(2)
    expect(imageMsg.parts).toHaveLength(2)

    expect(streamTextMock).toHaveBeenCalledTimes(1)
    const callArg = streamTextMock.mock.calls[0]?.[0] as {
      system: { role: string; content: string; providerOptions?: Record<string, unknown> }
      messages: ModelMessage[]
    }

    // 1. System prompt reuses builtSystemPrompt with inline cache breakpoint
    expect(callArg.system.content).toBe(partnerPrompt)
    expect(callArg.system.providerOptions?.anthropic).toEqual(
      INLINE_CACHE_PROVIDER_OPTIONS.anthropic
    )

    // 2. Prefix messages[0] is incremental <partner-session-memory>, messages[1..2] match MessageAdapter.toVercelMessages
    expect(callArg.messages).toHaveLength(4)
    const priorSysMsg = callArg.messages[0]!
    expect(priorSysMsg.role).toBe('system')
    expect(String(priorSysMsg.content)).toContain(
      '<partner-session-memory covered_up_to_msg="a_early_2">'
    )
    expect(String(priorSysMsg.content)).toContain('早期聊了晨跑习惯')

    const expectedUserAndAssistant = await MessageAdapter.toVercelMessages(
      toCompress,
      'claude-sonnet-4-5',
      'anthropic',
      { wrapMessageTime: false }
    )
    expect(callArg.messages[1]).toEqual(expectedUserAndAssistant[0])
    expect(callArg.messages[2]).toEqual(expectedUserAndAssistant[1])

    // Verify real vision FilePart was preserved in the prefix so the partner sees the photo directly
    const userContentParts = callArg.messages[1]?.content as Array<{
      type: string
      mediaType?: string
    }>
    expect(Array.isArray(userContentParts)).toBe(true)
    expect(
      userContentParts.some((p) => p.type === 'file' && p.mediaType?.startsWith('image/'))
    ).toBe(true)

    // 3. Trailing internal user instruction guides first-person 4-section handbook + exact image metadata
    const trailingInstruction = callArg.messages[3]!
    expect(trailingInstruction.role).toBe('user')
    const instructionText = String(trailingInstruction.content)
    expect(instructionText).toContain('## 我们的近期脉络与心境')
    expect(instructionText).toContain('## 关键约定与待办跟进')
    expect(instructionText).toContain('## 具体事实、偏好与重要结论')
    expect(instructionText).toContain('## 聊过的照片与回溯索引')
    expect(instructionText).toContain('[图片: sunset_walk.png, u_img_3,')
  })

  it('switches to upgraded heterogeneous prompt & image index when compressionModelId !== dialogueModelId', async () => {
    streamTextMock.mockReturnValue(
      createMockStreamResult('## 异构压缩摘要\n- [图片: desk.jpg, u_1, 2026-11-14 10:00]')
    )

    const imgMsg: MessageWithParts = {
      id: 'u_1',
      sessionId: 'sess-partner-1',
      role: 'user',
      isSummary: false,
      orderIndex: 1,
      createdAt: new Date('2026-11-14T10:00:00+08:00'),
      parts: [
        {
          id: 'p_u1_txt',
          messageId: 'u_1',
          sessionId: 'sess-partner-1',
          type: 'text',
          data: { text: '看看我的桌面布置，答应我周末帮我挑台灯哦' }
        },
        {
          id: 'p_u1_img',
          messageId: 'u_1',
          sessionId: 'sess-partner-1',
          type: 'image',
          data: { fileName: 'desk.jpg', mimeType: 'image/jpeg', data: TINY_PNG_BASE64 }
        }
      ]
    }
    const asstMsg = makeTextMsg('a_2', 'assistant', 2, '好呀，周末一定陪你挑一盏护眼台灯。')

    await generateCompressionSummaryText(
      createMockProvider('openai'),
      'gpt-4o-mini',
      'sess-partner-1',
      [imgMsg, asstMsg],
      {
        threshold: 40_000,
        keepTurns: 3,
        modelContextWindow: 128_000,
        reservedTokens: 16_000
      },
      null,
      'openai',
      undefined,
      {
        wrapMessageTime: false,
        partnerSystemPrompt: '你是伙伴',
        dialogueModelId: 'claude-sonnet-4-5',
        compressionModelId: 'gpt-4o-mini'
      }
    )

    const callArg = streamTextMock.mock.calls[0]?.[0] as {
      system: string
      messages: ModelMessage[]
    }
    expect(typeof callArg.system).toBe('string')
    expect(callArg.system).toContain('必须完整保留双方情感互动细节')
    expect(callArg.system).toContain('session_recall')
    expect(callArg.messages).toHaveLength(1)
    expect(String(callArg.messages[0]?.content)).toContain('[图片: desk.jpg, u_1,')
  })

  it('injects <partner-session-memory covered_up_to_msg="..."> in ContextWindowBuilder and supports dual cache breakpoints & call-chain view', async () => {
    const messages = [
      makeTextMsg('m1', 'user', 1, '早期消息 1'),
      makeTextMsg('m2', 'assistant', 2, '早期回复 2'),
      makeTextMsg('m3', 'user', 3, '我们之前拍的那张晚霞照里便利店叫什么？')
    ]
    const snapshotRepo = {
      getLatestSnapshot: vi.fn()
    } as unknown as SnapshotRepository

    const windowMessages = await ContextWindowBuilder.buildFromMessages(
      'sess-partner-1',
      snapshotRepo,
      messages,
      { recentCount: 10 },
      {
        id: 15,
        sessionId: 'sess-partner-1',
        summaryText:
          '## 我们的近期脉络与心境\n- 一起看晚霞很开心\n## 聊过的照片与回溯索引\n- [图片: sunset.png, m1, 2026-11-14 18:00]',
        coveredUpToMessageId: 'm2',
        tailStartMessageId: 'm3',
        messageCount: 2,
        tokenCount: 80,
        createdAt: new Date()
      }
    )

    expect(windowMessages).toHaveLength(2)
    const memoryMsg = windowMessages[0]!
    expect(memoryMsg.role).toBe('system')
    expect(memoryMsg.isSummary).toBe(true)
    const memoryText = String((memoryMsg.parts[0]?.data as { text?: string })?.text ?? '')
    expect(memoryText).toContain('<partner-session-memory covered_up_to_msg="m2">')
    expect(memoryText).toContain('session_recall')
    expect(memoryText).toContain('</partner-session-memory>')

    // Dual system cache breakpoints compatibility (builtSystemPrompt + <partner-session-memory>)
    const vercelMessages = await MessageAdapter.toVercelMessages(
      windowMessages,
      'claude-sonnet-4-5',
      'anthropic',
      { wrapMessageTime: false }
    )
    const fullWithMainSystem: ModelMessage[] = [
      {
        role: 'system',
        content: '主对话伙伴人设提示词',
        providerOptions: { ...INLINE_CACHE_PROVIDER_OPTIONS }
      } as ModelMessage,
      ...vercelMessages
    ]
    const budget = { remaining: ANTHROPIC_BREAKPOINT_CAP }
    const marked = applyInlineCacheMarkersToMessages(
      fullWithMainSystem,
      { providerType: 'anthropic', modelId: 'claude-sonnet-4-5' },
      budget
    )
    const markedMemorySys = marked[1] as { providerOptions?: Record<string, unknown> }
    const markedLatestUser = marked[2] as { providerOptions?: Record<string, unknown> }
    expect(markedMemorySys.providerOptions?.anthropic).toEqual(
      INLINE_CACHE_PROVIDER_OPTIONS.anthropic
    )
    expect(markedLatestUser.providerOptions?.anthropic).toEqual(
      INLINE_CACHE_PROVIDER_OPTIONS.anthropic
    )
    expect(budget.remaining).toBe(1)

    // Call-chain view recognition compatibility
    const chainItem = { role: 'system' as const, content: memoryText }
    expect(isCompactionSummaryMessage(chainItem)).toBe(true)
    const split = splitChainForCallChainView([
      { role: 'system', content: '系统提示词', label: '系统提示词' },
      chainItem,
      { role: 'user', content: '最新提问' }
    ])
    expect(split.inlineCompactionSummary).toContain(
      '<partner-session-memory covered_up_to_msg="m2">'
    )
    expect(split.historyAfterCompaction).toHaveLength(1)
  })

  it('eliminates fixed message fetch limit blind spot by paging back until snapshot anchors are aligned', async () => {
    const total = 12
    const fullHistory = Array.from({ length: total }, (_, idx) =>
      makeTextMsg(
        `msg_${idx + 1}`,
        idx % 2 === 0 ? 'user' : 'assistant',
        idx + 1,
        `内容 ${idx + 1}`
      )
    )

    // Simulate SessionRepository.getMessagesBySession(sessionId, limit, offset) ordering newest-first per page then ascending
    const getMessagesBySession = vi.fn(
      async (_sessionId: string, limit = 5, offset = 0): Promise<MessageWithParts[]> => {
        const end = Math.max(0, fullHistory.length - offset)
        const start = Math.max(0, end - limit)
        return fullHistory.slice(start, end)
      }
    )

    const aligned = await loadSessionMessagesAlignedWithSnapshots(
      { getMessagesBySession } as Pick<SessionRepository, 'getMessagesBySession'>,
      'sess-partner-1',
      [{ coveredUpToMessageId: 'msg_3', tailStartMessageId: 'msg_4' }],
      { pageSize: 4, maxMessages: 20 }
    )

    expect(getMessagesBySession).toHaveBeenCalledTimes(3)
    expect(aligned.map((m) => m.id)).toEqual(fullHistory.map((m) => m.id))
  })

  it('prefers active dialogue modelId over stale session.modelId when resolving model context window', async () => {
    const cfg = await resolveSessionCompressionConfig('sess-switch-model', {} as never, {
      session: { assistantId: null, vaultId: 'vlt_1', modelId: 'deepseek-v4-flash' },
      modelId: 'doubao-seed-character-260628',
      userConfig: { compressTokenThreshold: 70_000, compressKeepTurns: 6 }
    })

    expect(cfg.modelContextWindow).toBe(256_000)
    expect(cfg.threshold).toBe(70_000)
  })

  it('budgets self-compaction strictly by unified token budget (counting images, system prompt, and tools) without hardcoded image count caps', async () => {
    const photoTurns: MessageWithParts[] = []
    for (let i = 0; i < 12; i++) {
      const userId = `u_pic_${i}`
      photoTurns.push({
        id: userId,
        sessionId: 'sess-partner-1',
        role: 'user',
        isSummary: false,
        orderIndex: i * 2 + 1,
        createdAt: new Date(2026, 10, 14, 10, i),
        parts: [
          {
            id: `p_txt_${i}`,
            messageId: userId,
            sessionId: 'sess-partner-1',
            type: 'text',
            data: { text: `第 ${i + 1} 张旅途照片` }
          },
          {
            id: `p_img_${i}`,
            messageId: userId,
            sessionId: 'sess-partner-1',
            type: 'image',
            data: {
              fileName: `trip_${i + 1}.png`,
              mimeType: 'image/png',
              data: TINY_PNG_BASE64
            }
          }
        ]
      })
      photoTurns.push(makeTextMsg(`a_pic_${i}`, 'assistant', i * 2 + 2, `收到第 ${i + 1} 张照片`))
    }

    // 1. Within token budget: all 12 images stay intact (no arbitrary 8-image cap, preserving Prompt Cache)
    const withinBudget = await buildPartnerSelfCompactionRequest({
      sessionId: 'sess-partner-1',
      modelId: 'claude-sonnet-4-5',
      providerType: 'anthropic',
      partnerSystemPrompt: '你是陪伴伙伴',
      toCompress: photoTurns,
      priorSummaryText: null,
      compressionConfig: {
        threshold: 70_000,
        keepTurns: 4,
        modelContextWindow: 256_000,
        reservedTokens: 40_000
      },
      wrapMessageTime: false,
      maxInputTokens: 207_808
    })

    expect(withinBudget).not.toBeNull()
    const countInlineImages = (msgs: ModelMessage[]) => {
      let count = 0
      for (const msg of msgs) {
        if (Array.isArray(msg.content)) {
          for (const part of msg.content as Array<{ type?: string; mediaType?: string }>) {
            if (part.type === 'file' && part.mediaType?.startsWith('image/')) {
              count += 1
            }
          }
        }
      }
      return count
    }
    expect(countInlineImages(withinBudget!.messages)).toBe(12)
    const withinInstruction = String(
      withinBudget!.messages[withinBudget!.messages.length - 1]?.content ?? ''
    )
    expect(withinInstruction).not.toContain('message_search')

    // 2. Tight token budget (each image counts 1,200 tokens + system/tools subtracted): trims turns naturally by token budget
    const tightBudget = await buildPartnerSelfCompactionRequest({
      sessionId: 'sess-partner-1',
      modelId: 'claude-sonnet-4-5',
      providerType: 'anthropic',
      partnerSystemPrompt: '你是陪伴伙伴',
      toCompress: photoTurns,
      priorSummaryText: null,
      compressionConfig: {
        threshold: 70_000,
        keepTurns: 4,
        modelContextWindow: 20_000,
        reservedTokens: 4_000
      },
      wrapMessageTime: false,
      maxInputTokens: 10_000,
      toolsTokens: 1_500
    })

    expect(tightBudget).not.toBeNull()
    const tightImages = countInlineImages(tightBudget!.messages)
    expect(tightImages).toBeGreaterThanOrEqual(1)
    expect(tightImages).toBeLessThan(12)
    const tightInstruction = String(
      tightBudget!.messages[tightBudget!.messages.length - 1]?.content ?? ''
    )
    expect(tightInstruction).toContain('message_search')
    expect(tightInstruction).toContain('session_recall')
  })

  it('automatically recovers via compact text-only fallback when self-compaction hits provider context overflow', async () => {
    const overflowErr = Object.assign(
      new Error('Input exceeds the context limit (1048569 tokens). Please shorten the input.'),
      { statusCode: 400 }
    )
    const errorStream = {
      fullStream: new ReadableStream({
        start(controller) {
          controller.enqueue({ type: 'error', error: overflowErr })
          controller.close()
        }
      }),
      usage: Promise.resolve({ completionTokens: 0 })
    }
    const recoveredHandbook = '## 我们的近期脉络与心境\n- 溢出降级纯文本摘要成功恢复。'

    streamTextMock
      .mockReturnValueOnce(errorStream)
      .mockReturnValueOnce(createMockStreamResult(recoveredHandbook))

    const turns = [
      makeTextMsg('u_ov_1', 'user', 1, '这是一段很长的导入历史对话。'.repeat(200)),
      makeTextMsg('a_ov_1', 'assistant', 2, '我记下了你的所有分享。'.repeat(200)),
      makeTextMsg('u_ov_2', 'user', 3, '继续聊今天的事情'),
      makeTextMsg('a_ov_2', 'assistant', 4, '好呀，我在听。')
    ]

    const result = await generateCompressionSummaryText(
      createMockProvider('openai'),
      'doubao-seed-character-260628',
      'sess-partner-1',
      turns,
      {
        threshold: 70_000,
        keepTurns: 4,
        modelContextWindow: 256_000,
        reservedTokens: 40_000
      },
      null,
      'doubao',
      undefined,
      {
        wrapMessageTime: false,
        partnerSystemPrompt: '你是陪伴伙伴',
        enabledTools: {
          diary_read: {
            description: 'Read diary',
            inputSchema: { type: 'object', properties: {} },
            execute: vi.fn()
          }
        },
        dialogueModelId: 'doubao-seed-character-260628'
      }
    )

    expect(result?.text).toBe(recoveredHandbook)
    expect(streamTextMock).toHaveBeenCalledTimes(2)
    const fallbackCall = streamTextMock.mock.calls[1]?.[0] as {
      tools?: unknown
      messages: ModelMessage[]
    }
    expect(fallbackCall.tools).toBeUndefined()
    expect(fallbackCall.messages).toHaveLength(1)
    expect(fallbackCall.messages[0]?.role).toBe('user')
  })
})
