import { describe, expect, it } from 'vitest'
import { modelMessageSchema } from 'ai'
import { z } from 'zod'
import { MessageAdapter, type MessageWithParts } from '../agent/message.adapter'
import {
  COMPANION_STICKER_REPLAY_OVERHEAD_TOKENS,
  COMPANION_STICKER_TOOL_NAME
} from '../agent/companion-sticker-replay.util'
import { estimateWindowMessageTokens, extractMessageText } from '../agent/context-compression-text'
import { estimateTextTokens } from '../agent/call-chain-view-model.builder'
import { GeminiThoughtSignatureMiddleware } from '../middleware/gemini-thought-signature'
import {
  makeAssistantMsg,
  makeTextPart,
  makeToolPart,
  makeUserMsg
} from './message.adapter.test.fixtures'

function makeStickerImagePart(
  id: string,
  data: Record<string, unknown>,
  messageId = 'msg-1'
): MessageWithParts['parts'][number] {
  return {
    id,
    messageId,
    sessionId: 'sess-1',
    type: 'image' as const,
    data
  }
}

describe('MessageAdapter companion sticker replay', () => {
  it('replays multi-turn assistant sticker image parts as paired emoji_send tool-call and tool-result', async () => {
    const dbMessages: MessageWithParts[] = [
      makeUserMsg('早上好！', { id: 'u1', orderIndex: 0 }),
      makeAssistantMsg(
        [
          makeTextPart('应该发一张早安猫贴纸', true),
          makeTextPart('早安呀，今天也要加油！'),
          makeStickerImagePart(
            '550e8400-e29b-41d4-a716-446655440001',
            {
              type: 'image',
              filePath: 'emojis/morning_cat.png',
              url: 'local:///emojis/morning_cat.png',
              isImage: true,
              isCompanionSticker: true,
              emojiId: 'morning_cat',
              fileName: 'morning_cat.png',
              name: '早安猫'
            },
            'a1'
          )
        ],
        { id: 'a1', orderIndex: 1 }
      ),
      makeUserMsg('中午吃什么？', { id: 'u2', orderIndex: 2 }),
      makeAssistantMsg(
        [
          makeTextPart('附一张馋嘴贴纸（存量历史格式无 isCompanionSticker/emojiId）', true),
          makeTextPart('去吃热腾腾的拉面吧！'),
          makeStickerImagePart(
            '550e8400-e29b-41d4-a716-446655440002',
            {
              type: 'image',
              filePath: 'emojis/hungry.webp',
              url: 'local:///emojis/hungry.webp',
              isImage: true,
              fileName: 'hungry.webp',
              name: '馋嘴'
            },
            'a2'
          )
        ],
        { id: 'a2', orderIndex: 3 }
      ),
      makeUserMsg('晚安啦', { id: 'u3', orderIndex: 4 }),
      makeAssistantMsg(
        [
          makeTextPart('晚安好梦！'),
          makeStickerImagePart(
            'sticker-legacy-win',
            {
              type: 'image',
              filePath: 'emojis\\goodnight.gif',
              isImage: true,
              fileName: 'goodnight.gif'
            },
            'a3'
          )
        ],
        { id: 'a3', orderIndex: 5 }
      ),
      makeUserMsg('明天见', { id: 'u4', orderIndex: 6 })
    ]

    const firstRun = await MessageAdapter.toVercelMessages(dbMessages)
    const secondRun = await MessageAdapter.toVercelMessages(dbMessages)

    // 确定性回放：两轮生成的消息结构与 toolCallId 完全一致，不破坏 Prompt Cache
    expect(secondRun).toEqual(firstRun)
    expect(z.array(modelMessageSchema).safeParse(firstRun).success).toBe(true)

    // 角色序列：user -> assistant -> tool -> user -> assistant -> tool -> user -> assistant -> tool -> user
    expect(firstRun.map((m) => m.role)).toEqual([
      'user',
      'assistant',
      'tool',
      'user',
      'assistant',
      'tool',
      'user',
      'assistant',
      'tool',
      'user'
    ])

    // 第 1 轮（新落盘元数据）
    const turn1Calls = (firstRun[1]!.content as any[]).filter((p) => p.type === 'tool-call')
    const turn1Results = firstRun[2]!.content as any[]
    expect(turn1Calls).toHaveLength(1)
    expect(turn1Calls[0]).toMatchObject({
      type: 'tool-call',
      toolName: COMPANION_STICKER_TOOL_NAME,
      args: { emoji_id: 'morning_cat' },
      input: { emoji_id: 'morning_cat' }
    })
    expect(turn1Calls[0].toolCallId.length).toBeLessThanOrEqual(40)
    expect(turn1Calls[0].toolCallId).toMatch(/^[a-zA-Z0-9_-]+$/)
    expect(turn1Results[0]).toMatchObject({
      type: 'tool-result',
      toolCallId: turn1Calls[0].toolCallId,
      toolName: COMPANION_STICKER_TOOL_NAME,
      output: { type: 'text', value: 'Sticker attached: 早安猫' }
    })

    // 第 2 轮（存量历史贴纸，回退 name）
    const turn2Calls = (firstRun[4]!.content as any[]).filter((p) => p.type === 'tool-call')
    const turn2Results = firstRun[5]!.content as any[]
    expect(turn2Calls[0]).toMatchObject({
      toolName: COMPANION_STICKER_TOOL_NAME,
      args: { emoji_id: '馋嘴' }
    })
    expect(turn2Results[0]).toMatchObject({
      toolCallId: turn2Calls[0].toolCallId,
      toolName: COMPANION_STICKER_TOOL_NAME,
      output: { type: 'text', value: 'Sticker attached: 馋嘴' }
    })

    // 第 3 轮（存量历史贴纸 Windows 反斜杠路径且无 name，回退 fileName）
    const turn3Calls = (firstRun[7]!.content as any[]).filter((p) => p.type === 'tool-call')
    const turn3Results = firstRun[8]!.content as any[]
    expect(turn3Calls[0]).toMatchObject({
      toolCallId: 'call_emoji_sticker-legacy-win',
      toolName: COMPANION_STICKER_TOOL_NAME,
      args: { emoji_id: 'goodnight.gif' }
    })
    expect(turn3Results[0]).toMatchObject({
      toolCallId: 'call_emoji_sticker-legacy-win',
      output: { type: 'text', value: 'Sticker attached: goodnight.gif' }
    })
  })

  it('preserves sticker-only assistant message without visible text and passes metadata wrapping', async () => {
    const sentAt = new Date(2026, 5, 15, 18, 0)
    const dbMessages: MessageWithParts[] = [
      makeUserMsg('发个贴纸给我看', { id: 'u1', orderIndex: 0, createdAt: sentAt }),
      makeAssistantMsg(
        [
          makeStickerImagePart(
            'sticker-only-1',
            {
              type: 'image',
              filePath: 'emojis/wave.png',
              url: 'local:///emojis/wave.png',
              isImage: true,
              name: '挥手'
            },
            'a1'
          )
        ],
        { id: 'a1', orderIndex: 1, createdAt: sentAt }
      ),
      makeUserMsg('收到了！', { id: 'u2', orderIndex: 2, createdAt: sentAt })
    ]

    const plain = await MessageAdapter.toVercelMessages(dbMessages)
    expect(plain.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'user'])
    expect(z.array(modelMessageSchema).safeParse(plain).success).toBe(true)

    const wrapped = await MessageAdapter.toVercelMessages(dbMessages, undefined, undefined, {
      wrapMessageTime: true
    })
    expect(wrapped.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'user'])
    expect(z.array(modelMessageSchema).safeParse(wrapped).success).toBe(true)
  })

  it('pairs normal tool calls and companion sticker replay cleanly across middlewares', async () => {
    const dbMessages: MessageWithParts[] = [
      makeUserMsg('帮我查天气然后发个开心贴纸', { id: 'u1', orderIndex: 0 }),
      makeAssistantMsg(
        [
          makeTextPart('先查天气再发贴纸', true),
          makeToolPart({
            callId: 'call_weather_1',
            name: 'web_search',
            arguments: JSON.stringify({ query: 'weather' }),
            result: '晴天 24℃',
            status: 'completed'
          }),
          makeTextPart('今天天气很晴朗！'),
          makeStickerImagePart(
            'sticker-mix-1',
            {
              type: 'image',
              filePath: 'emojis/sunny.png',
              url: 'local:///emojis/sunny.png',
              isImage: true,
              isCompanionSticker: true,
              emojiId: 'sunny',
              name: '开心太阳'
            },
            'a1'
          )
        ],
        { id: 'a1', orderIndex: 1 }
      )
    ]

    const baseMessages = await MessageAdapter.toVercelMessages(dbMessages)
    expect(baseMessages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool'])
    const assistantCalls = (baseMessages[1]!.content as any[]).filter((p) => p.type === 'tool-call')
    const toolResults = baseMessages[2]!.content as any[]
    expect(assistantCalls.map((c) => c.toolName)).toEqual(['web_search', 'emoji_send'])
    expect(toolResults.map((r) => r.toolCallId)).toEqual(assistantCalls.map((c) => c.toolCallId))

    const geminiMessages = new GeminiThoughtSignatureMiddleware().process(baseMessages)
    const geminiCalls = (geminiMessages[1]!.content as any[]).filter((p) => p.type === 'tool-call')
    expect(geminiCalls).toHaveLength(2)
    for (const call of geminiCalls) {
      expect(call.providerOptions?.google?.thoughtSignature).toBe(
        'skip_thought_signature_validator'
      )
    }
  })

  it('does not treat non-sticker assistant image parts as emoji_send and avoids duplicate replay when tool part already exists', async () => {
    const dbMessages: MessageWithParts[] = [
      makeUserMsg('画一张图', { id: 'u1', orderIndex: 0 }),
      makeAssistantMsg(
        [
          makeTextPart('这是普通图片'),
          makeStickerImagePart(
            'normal-img-1',
            {
              type: 'image',
              filePath: 'Attachments/session/diagram.png',
              url: 'local:///Attachments/session/diagram.png',
              isImage: true,
              name: 'diagram.png'
            },
            'a1'
          )
        ],
        { id: 'a1', orderIndex: 1 }
      ),
      makeUserMsg('再测试旧数据同时含 emoji_send tool 与 sticker image', {
        id: 'u2',
        orderIndex: 2
      }),
      makeAssistantMsg(
        [
          makeToolPart({
            callId: 'legacy_emoji_call',
            name: 'emoji_send',
            arguments: JSON.stringify({ emoji_id: 'cat' }),
            result: 'Sticker attached: 猫猫',
            status: 'completed'
          }),
          makeTextPart('来啦'),
          makeStickerImagePart(
            'legacy-dup-img',
            {
              type: 'image',
              filePath: 'emojis/cat.png',
              url: 'local:///emojis/cat.png',
              isImage: true,
              name: '猫猫'
            },
            'a2'
          )
        ],
        { id: 'a2', orderIndex: 3 }
      )
    ]

    const result = await MessageAdapter.toVercelMessages(dbMessages)
    // 第一条 assistant 没有 tool 消息；第二条 assistant 只有 1 次 emoji_send
    expect(result.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant', 'tool'])
    const turn2Calls = (result[3]!.content as any[]).filter((p) => p.type === 'tool-call')
    expect(turn2Calls).toHaveLength(1)
    expect(turn2Calls[0].toolCallId).toBe('legacy_emoji_call')
  })

  it('estimates assistant companion sticker tokens as lightweight tool replay instead of 1200 vision tokens', () => {
    const assistantStickerMsg = makeAssistantMsg([
      makeTextPart('哈哈太棒了！'),
      makeStickerImagePart('s1', {
        type: 'image',
        filePath: 'emojis/cat.png',
        url: 'local:///emojis/cat.png',
        isImage: true,
        name: '开心猫'
      })
    ])

    const expectedStickerTokens =
      estimateTextTokens(extractMessageText(assistantStickerMsg)) +
      COMPANION_STICKER_REPLAY_OVERHEAD_TOKENS
    expect(estimateWindowMessageTokens(assistantStickerMsg)).toBe(expectedStickerTokens)
    expect(estimateWindowMessageTokens(assistantStickerMsg)).toBeLessThan(200)

    const userPhotoMsg: MessageWithParts = {
      ...makeUserMsg('看这张图'),
      parts: [
        ...makeUserMsg('看这张图').parts,
        makeStickerImagePart(
          'u-img-1',
          {
            type: 'image',
            filePath: 'emojis/cat.png',
            url: 'local:///emojis/cat.png',
            isImage: true,
            name: 'cat.png'
          },
          'msg-user'
        )
      ]
    }
    expect(estimateWindowMessageTokens(userPhotoMsg)).toBe(
      estimateTextTokens(extractMessageText(userPhotoMsg)) + 1_200
    )
  })
})
