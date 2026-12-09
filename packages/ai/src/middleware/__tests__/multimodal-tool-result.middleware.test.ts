import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { stepCountIs, streamText } from 'ai'
import type { LanguageModelV3Prompt } from '@ai-sdk/provider'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import {
  createMultimodalToolResultMiddleware,
  transformMultimodalToolPrompt
} from '../multimodal-tool-result.middleware'
import { wrapLanguageModelWithMiddlewares } from '../middleware-factory'
import { SessionRecallTool } from '../../tools/session-recall.tool'
import type { ToolContext } from '../../tools/agent.tool'

const ONE_PIXEL_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

function createSseResponse(chunks: unknown[]): Response {
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`))
      }
      controller.enqueue(encoder.encode('data: [DONE]\n\n'))
      controller.close()
    }
  })
  return new Response(stream, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' }
  })
}

describe('multimodalToolResultMiddleware', () => {
  let prevUserData: string | undefined
  let tempDir: string
  const vaultId = 'vlt_mm_test'

  beforeEach(async () => {
    prevUserData = process.env.BAISHOU_USER_DATA_DIR
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-mm-mw-'))
    process.env.BAISHOU_USER_DATA_DIR = tempDir
  })

  afterEach(async () => {
    if (prevUserData === undefined) delete process.env.BAISHOU_USER_DATA_DIR
    else process.env.BAISHOU_USER_DATA_DIR = prevUserData
    await fs.rm(tempDir, { recursive: true, force: true })
  })

  it('strips tool-result image bytes into clean text and inserts a following visual user message without mutating input', () => {
    const prompt: LanguageModelV3Prompt = [
      { role: 'user', content: [{ type: 'text', text: '帮我看看之前那张图' }] },
      {
        role: 'assistant',
        content: [
          {
            type: 'tool-call',
            toolCallId: 'tc-1',
            toolName: 'session_recall',
            input: { mode: 'image', image_file_name: 'photo.png' }
          }
        ]
      },
      {
        role: 'tool',
        content: [
          {
            type: 'tool-result',
            toolCallId: 'tc-1',
            toolName: 'session_recall',
            output: {
              type: 'content',
              value: [
                { type: 'text', text: '[已重新查看历史图片: photo.png]' },
                {
                  type: 'file',
                  data: { type: 'data', data: ONE_PIXEL_PNG_BASE64 },
                  mediaType: 'image/png',
                  filename: 'photo.png'
                } as unknown as { type: 'file-data'; data: string; mediaType: string }
              ]
            }
          }
        ]
      }
    ]

    const result = transformMultimodalToolPrompt(prompt, 'v4')
    expect(result.changed).toBe(true)
    expect(result.prompt).toHaveLength(4)

    const origToolPart = prompt[2]!.content[0]!
    expect(typeof origToolPart).toBe('object')
    if (typeof origToolPart !== 'string') {
      expect(origToolPart.type).toBe('tool-result')
      if (origToolPart.type === 'tool-result') {
        expect(origToolPart.output.type).toBe('content')
      }
    }

    const transformedToolMsg = result.prompt[2]!
    expect(transformedToolMsg.role).toBe('tool')
    if (
      transformedToolMsg.role === 'tool' &&
      transformedToolMsg.content[0]?.type === 'tool-result'
    ) {
      expect(transformedToolMsg.content[0].output.type).toBe('text')
      if (transformedToolMsg.content[0].output.type === 'text') {
        expect(transformedToolMsg.content[0].output.value).toContain(
          '[已重新查看历史图片: photo.png]'
        )
        expect(transformedToolMsg.content[0].output.value).not.toContain(ONE_PIXEL_PNG_BASE64)
      }
    }

    const injectedUserMsg = result.prompt[3]!
    expect(injectedUserMsg.role).toBe('user')
    if (injectedUserMsg.role === 'user') {
      expect(injectedUserMsg.content[0]?.type).toBe('text')
      if (injectedUserMsg.content[0]?.type === 'text') {
        expect(injectedUserMsg.content[0].text).toContain('session_recall')
        expect(injectedUserMsg.content[0].text).toContain('photo.png')
        expect(injectedUserMsg.content[0].text).not.toContain('系统注入')
      }
      expect(injectedUserMsg.content[1]?.type).toBe('file')
    }

    const secondPass = transformMultimodalToolPrompt(result.prompt, 'v4')
    expect(secondPass.changed).toBe(false)
  })

  it('merges bridged visual user parts into immediately following user turn in multi-turn history to prevent consecutive user messages', () => {
    const prompt: LanguageModelV3Prompt = [
      { role: 'user', content: [{ type: 'text', text: '看看旧图' }] },
      {
        role: 'assistant',
        content: [
          {
            type: 'tool-call',
            toolCallId: 'tc-hist-1',
            toolName: 'session_recall',
            input: { mode: 'image', image_file_name: 'cake.png' }
          }
        ]
      },
      {
        role: 'tool',
        content: [
          {
            type: 'tool-result',
            toolCallId: 'tc-hist-1',
            toolName: 'session_recall',
            output: {
              type: 'content',
              value: [
                { type: 'text', text: '[已重新查看历史图片: cake.png]' },
                {
                  type: 'file',
                  data: { type: 'data', data: ONE_PIXEL_PNG_BASE64 },
                  mediaType: 'image/png',
                  filename: 'cake.png'
                } as unknown as { type: 'file-data'; data: string; mediaType: string }
              ]
            }
          }
        ]
      },
      { role: 'user', content: [{ type: 'text', text: '下一轮继续问甜品' }] }
    ]

    const result = transformMultimodalToolPrompt(prompt, 'v4')
    expect(result.changed).toBe(true)
    expect(result.prompt.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'user'])
    const mergedUser = result.prompt[3]!
    if (mergedUser.role === 'user') {
      expect(mergedUser.content).toHaveLength(3)
      expect(mergedUser.content[1]?.type).toBe('file')
      expect(mergedUser.content[2]).toEqual({ type: 'text', text: '下一轮继续问甜品' })
    }
    expect(transformMultimodalToolPrompt(result.prompt, 'v4').changed).toBe(false)
  })

  it('keeps text, json, and non-image tool outputs untouched', () => {
    const prompt: LanguageModelV3Prompt = [
      {
        role: 'tool',
        content: [
          {
            type: 'tool-result',
            toolCallId: 'tc-text',
            toolName: 'diary_read',
            output: { type: 'text', value: '今天去了海边' }
          },
          {
            type: 'tool-result',
            toolCallId: 'tc-pdf',
            toolName: 'file_read',
            output: {
              type: 'content',
              value: [
                { type: 'text', text: 'PDF 文件' },
                {
                  type: 'file-data',
                  data: 'JVBERi0x',
                  mediaType: 'application/pdf',
                  filename: 'a.pdf'
                }
              ]
            }
          }
        ]
      }
    ]
    const res = transformMultimodalToolPrompt(prompt, 'v4')
    expect(res.changed).toBe(false)
    expect(res.prompt).toBe(prompt)
  })

  it('supports legacy image-data and data-url image-url tool parts for v3 models', async () => {
    const mw = createMultimodalToolResultMiddleware({ modelSpecificationVersion: 'v3' })
    const out = await mw.transformParams!({
      type: 'generate',
      model: { specificationVersion: 'v3', provider: 'openai.chat', modelId: 'gpt-4o' } as never,
      params: {
        prompt: [
          {
            role: 'tool',
            content: [
              {
                type: 'tool-result',
                toolCallId: 'tc-legacy',
                toolName: 'session_recall',
                output: {
                  type: 'content',
                  value: [
                    { type: 'image-data', data: ONE_PIXEL_PNG_BASE64, mediaType: 'image/png' },
                    {
                      type: 'image-url',
                      url: `data:image/jpeg;base64,${ONE_PIXEL_PNG_BASE64}`
                    }
                  ]
                }
              }
            ]
          }
        ]
      }
    })

    expect(out.prompt).toHaveLength(2)
    const userMsg = out.prompt[1]!
    expect(userMsg.role).toBe('user')
    if (userMsg.role === 'user') {
      expect(userMsg.content).toHaveLength(3)
      const part1 = userMsg.content[1]!
      const part2 = userMsg.content[2]!
      expect(part1.type).toBe('file')
      expect(part2.type).toBe('file')
      if (part1.type === 'file' && part2.type === 'file') {
        expect(part1.data).toBe(ONE_PIXEL_PNG_BASE64)
        expect(part1.mediaType).toBe('image/png')
        expect(part2.data).toBe(ONE_PIXEL_PNG_BASE64)
        expect(part2.mediaType).toBe('image/jpeg')
      }
    }
  })

  it('streams concurrent 2-image SessionRecallTool calls through @ai-sdk/openai-compatible (deepseek-v4.1-flash) with clean tool messages and image_url user parts', async () => {
    const sessionAttachDir = path.join(tempDir, 'Attachments', 'sess-stream')
    await fs.mkdir(sessionAttachDir, { recursive: true })
    const img1Path = path.join(sessionAttachDir, '05_09.jpg')
    const img2Path = path.join(sessionAttachDir, '12_01.png')
    const pngBytes = Buffer.from(ONE_PIXEL_PNG_BASE64, 'base64')
    await fs.writeFile(img1Path, pngBytes)
    await fs.writeFile(img2Path, pngBytes)

    const resolveSessionImageAttachment = vi.fn().mockImplementation(async (_v, _s, query) => {
      const isFirst = query.imageFileName?.includes('05_09') || query.messageId === 'msg-0509'
      return {
        session: {
          sessionId: 'sess-stream',
          sessionTitle: '回顾',
          providerId: 'deepseek',
          modelId: 'deepseek-v4.1-flash'
        },
        attachment: {
          partId: isFirst ? 'part-1' : 'part-2',
          messageId: isFirst ? 'msg-0509' : 'msg-1201',
          sessionId: 'sess-stream',
          fileName: isFirst ? '05_09.jpg' : '12_01.png',
          displayName: isFirst ? '05_09.jpg' : '12_01.png',
          filePath: isFirst ? img1Path : img2Path,
          mimeType: isFirst ? 'image/jpeg' : 'image/png'
        },
        sentDate: isFirst ? '2026-11-14 05:09' : '2026-11-14 12:01'
      }
    })

    const capturedRequests: Array<{ messages: Array<Record<string, unknown>> }> = []
    let step = 0
    const mockFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedRequests.push(JSON.parse(String(init?.body ?? '{}')))
      if (step++ === 0) {
        return createSseResponse([
          {
            id: 'chatcmpl-1',
            object: 'chat.completion.chunk',
            choices: [
              {
                index: 0,
                delta: {
                  role: 'assistant',
                  tool_calls: [
                    {
                      index: 0,
                      id: 'call_jpg',
                      type: 'function',
                      function: {
                        name: 'session_recall',
                        arguments: JSON.stringify({
                          mode: 'image',
                          message_id: 'msg-0509',
                          image_file_name: '05_09.jpg'
                        })
                      }
                    },
                    {
                      index: 1,
                      id: 'call_png',
                      type: 'function',
                      function: {
                        name: 'session_recall',
                        arguments: JSON.stringify({
                          mode: 'image',
                          message_id: 'msg-1201',
                          image_file_name: '12_01.png'
                        })
                      }
                    }
                  ]
                },
                finish_reason: null
              }
            ]
          },
          {
            id: 'chatcmpl-1',
            object: 'chat.completion.chunk',
            choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }]
          }
        ])
      }
      return createSseResponse([
        {
          id: 'chatcmpl-2',
          object: 'chat.completion.chunk',
          choices: [
            {
              index: 0,
              delta: { role: 'assistant', content: '我看到两张图了。' },
              finish_reason: 'stop'
            }
          ]
        }
      ])
    })

    const baseModel = createOpenAICompatible({
      name: 'deepseek',
      baseURL: 'https://api.deepseek.com/v1',
      apiKey: 'sk-test',
      fetch: mockFetch as typeof fetch
    })('deepseek-v4.1-flash')

    const model = wrapLanguageModelWithMiddlewares(baseModel, {
      providerType: 'deepseek',
      modelId: 'deepseek-v4.1-flash'
    })

    const toolContext: ToolContext = {
      sessionId: 'sess-stream',
      vaultId,
      vaultName: 'TestVault',
      modelId: 'deepseek-v4.1-flash',
      providerId: 'deepseek',
      messageSearcher: { searchMessages: vi.fn(), resolveSessionImageAttachment }
    }

    const recallTool = new SessionRecallTool().toVercelTool(toolContext)
    const stream = streamText({
      model,
      prompt: '把早上 05:09 和中午 12:01 的两张图拿来看看',
      stopWhen: stepCountIs(3),
      tools: { session_recall: recallTool }
    })

    expect(await stream.text).toBe('我看到两张图了。')
    expect(capturedRequests).toHaveLength(2)

    const step2Messages = capturedRequests[1]!.messages
    const toolMessages = step2Messages.filter((m) => m.role === 'tool')
    expect(toolMessages).toHaveLength(2)
    for (const tm of toolMessages) {
      expect(typeof tm.content).toBe('string')
      expect(String(tm.content)).toContain('[已重新查看历史图片:')
      expect(String(tm.content)).toContain('历史图片画面已随附在紧接其后的视觉消息中')
      expect(String(tm.content)).not.toContain('data:image/')
      expect(String(tm.content)).not.toContain(ONE_PIXEL_PNG_BASE64)
    }

    const lastMsg = step2Messages[step2Messages.length - 1]!
    expect(lastMsg.role).toBe('user')
    const userContent = lastMsg.content as Array<{
      type: string
      text?: string
      image_url?: { url: string }
    }>
    expect(userContent).toHaveLength(3)
    expect(userContent[0]?.type).toBe('text')
    expect(userContent[0]?.text).toContain('05_09.jpg')
    expect(userContent[0]?.text).toContain('12_01.png')
    expect(userContent[1]?.type).toBe('image_url')
    expect(userContent[1]?.image_url?.url).toMatch(/^data:image\/(jpeg|png);base64,/)
    expect(userContent[2]?.type).toBe('image_url')
    expect(userContent[2]?.image_url?.url).toMatch(/^data:image\/(jpeg|png);base64,/)
  })
})
