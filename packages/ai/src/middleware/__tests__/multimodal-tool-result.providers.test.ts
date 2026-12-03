import { describe, it, expect } from 'vitest'
import { generateText, stepCountIs } from 'ai'
import { z } from 'zod'
import { createOpenAI } from '@ai-sdk/openai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { wrapLanguageModelWithMiddlewares } from '../middleware-factory'
import { wrapGoogleLanguageModelWithSafetySettings } from '../../providers/google-safety-settings.util'

const ONE_PIXEL_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

function createJsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  })
}

async function runSingleImageGenerate(
  providerType: string,
  createModel: (customFetch: typeof fetch) => unknown,
  step1Json: unknown,
  step2Json: unknown
): Promise<Record<string, unknown>> {
  const sentBodies: Array<Record<string, unknown>> = []
  let step = 0
  const mockFetch: typeof fetch = async (_url, init) => {
    sentBodies.push(JSON.parse(String(init?.body ?? '{}')))
    return createJsonResponse(step++ === 0 ? step1Json : step2Json)
  }
  const wrapped = wrapLanguageModelWithMiddlewares(createModel(mockFetch), { providerType })
  const fakeTool = {
    description: 'recall',
    inputSchema: z.object({ id: z.string() }),
    execute: async () => '[已重新查看历史图片: sample.png]',
    toModelOutput: ({ output }: { output: string }) => ({
      type: 'content' as const,
      value: [
        { type: 'text' as const, text: output },
        {
          type: 'file' as const,
          data: { type: 'data' as const, data: ONE_PIXEL_PNG_BASE64 },
          mediaType: 'image/png',
          filename: 'sample.png'
        } as unknown as {
          type: 'file-data'
          data: string
          mediaType: string
          filename?: string
        }
      ]
    })
  }

  await generateText({
    model: wrapped,
    prompt: '看图',
    stopWhen: stepCountIs(3),
    tools: { session_recall: fakeTool }
  })

  return sentBodies[1]!
}

describe('multimodalToolResultMiddleware provider wire formats (V3 SDKs)', () => {
  it('bridges image outputs cleanly for @ai-sdk/openai chat completions', async () => {
    const oaiChatBody = await runSingleImageGenerate(
      'openai',
      (fetch) => createOpenAI({ apiKey: 'k', fetch }).chat('gpt-4o'),
      {
        id: 'c1',
        object: 'chat.completion',
        model: 'gpt-4o',
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              tool_calls: [
                {
                  id: 'tc-oai',
                  type: 'function',
                  function: { name: 'session_recall', arguments: '{"id":"1"}' }
                }
              ]
            },
            finish_reason: 'tool_calls'
          }
        ],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }
      },
      {
        id: 'c2',
        object: 'chat.completion',
        model: 'gpt-4o',
        choices: [
          { index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }
        ],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }
      }
    )

    const oaiMsgs = oaiChatBody.messages as Array<{ role: string; content: unknown }>
    const oaiTool = oaiMsgs.find((m) => m.role === 'tool')!
    expect(String(oaiTool.content)).not.toContain(ONE_PIXEL_PNG_BASE64)
    const oaiUserImg = oaiMsgs[oaiMsgs.length - 1]!.content as Array<{
      type: string
      image_url?: { url: string }
    }>
    expect(oaiUserImg[1]?.image_url?.url).toBe(`data:image/png;base64,${ONE_PIXEL_PNG_BASE64}`)
  })

  it('bridges image outputs cleanly for @ai-sdk/openai responses API', async () => {
    const oaiRespBody = await runSingleImageGenerate(
      'openai',
      (fetch) => createOpenAI({ apiKey: 'k', fetch }).responses('gpt-4o'),
      {
        id: 'r1',
        object: 'response',
        created_at: 1,
        model: 'gpt-4o',
        output: [
          {
            type: 'function_call',
            id: 'fc_1',
            call_id: 'tc-resp',
            name: 'session_recall',
            arguments: '{"id":"1"}'
          }
        ],
        usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 }
      },
      {
        id: 'r2',
        object: 'response',
        created_at: 2,
        model: 'gpt-4o',
        output: [
          {
            type: 'message',
            id: 'm_1',
            role: 'assistant',
            content: [{ type: 'output_text', text: 'ok', annotations: [] }]
          }
        ],
        usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 }
      }
    )

    const respInput = oaiRespBody.input as Array<Record<string, unknown>>
    const respLastUser = respInput[respInput.length - 1]!
    expect(respLastUser.role).toBe('user')
    const respParts = respLastUser.content as Array<{ type: string; image_url?: string }>
    expect(respParts[1]?.type).toBe('input_image')
    expect(respParts[1]?.image_url).toBe(`data:image/png;base64,${ONE_PIXEL_PNG_BASE64}`)
  })

  it('bridges image outputs cleanly for @ai-sdk/anthropic messages API', async () => {
    const antBody = await runSingleImageGenerate(
      'anthropic',
      (fetch) => createAnthropic({ apiKey: 'k', fetch })('claude-sonnet-4-5'),
      {
        id: 'm1',
        type: 'message',
        role: 'assistant',
        model: 'claude-sonnet-4-5',
        stop_reason: 'tool_use',
        content: [{ type: 'tool_use', id: 'tc-ant', name: 'session_recall', input: { id: '1' } }],
        usage: { input_tokens: 1, output_tokens: 1 }
      },
      {
        id: 'm2',
        type: 'message',
        role: 'assistant',
        model: 'claude-sonnet-4-5',
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: 'ok' }],
        usage: { input_tokens: 1, output_tokens: 1 }
      }
    )

    const antMsgs = antBody.messages as Array<{
      role: string
      content: Array<{ type: string; source?: { type: string; media_type: string; data: unknown } }>
    }>
    const antUserParts = antMsgs[antMsgs.length - 1]!.content
    const antImagePart = antUserParts.find((p) => p.type === 'image')
    expect(antImagePart?.source).toEqual({
      type: 'base64',
      media_type: 'image/png',
      data: ONE_PIXEL_PNG_BASE64
    })
  })

  it('bridges image outputs cleanly for @ai-sdk/google generative AI', async () => {
    const gooBody = await runSingleImageGenerate(
      'gemini',
      (fetch) => createGoogleGenerativeAI({ apiKey: 'k', fetch })('gemini-2.5-flash'),
      {
        candidates: [
          {
            content: {
              role: 'model',
              parts: [{ functionCall: { name: 'session_recall', args: { id: '1' } } }]
            },
            finishReason: 'STOP'
          }
        ],
        usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 }
      },
      {
        candidates: [
          {
            content: { role: 'model', parts: [{ text: 'ok' }] },
            finishReason: 'STOP'
          }
        ],
        usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 }
      }
    )

    const gooContents = gooBody.contents as Array<{
      role: string
      parts: Array<{ functionResponse?: { response?: { content?: string } }; inlineData?: unknown }>
    }>
    const fnRespContent = gooContents[2]?.parts[0]?.functionResponse?.response?.content
    expect(fnRespContent).not.toContain(ONE_PIXEL_PNG_BASE64)
    expect(gooContents[3]?.parts[1]?.inlineData).toEqual({
      mimeType: 'image/png',
      data: ONE_PIXEL_PNG_BASE64
    })
  })

  it('keeps V3 inlineData string format when @ai-sdk/google is pre-wrapped by wrapGoogleLanguageModelWithSafetySettings', async () => {
    const gooBody = await runSingleImageGenerate(
      'gemini',
      (fetch) =>
        wrapGoogleLanguageModelWithSafetySettings(
          createGoogleGenerativeAI({ apiKey: 'k', fetch })('gemini-2.5-flash') as never
        ),
      {
        candidates: [
          {
            content: {
              role: 'model',
              parts: [{ functionCall: { name: 'session_recall', args: { id: '1' } } }]
            },
            finishReason: 'STOP'
          }
        ],
        usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 }
      },
      {
        candidates: [
          {
            content: { role: 'model', parts: [{ text: 'ok' }] },
            finishReason: 'STOP'
          }
        ],
        usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 }
      }
    )

    const gooContents = gooBody.contents as Array<{
      role: string
      parts: Array<{ inlineData?: { mimeType?: string; data?: unknown } }>
    }>
    const inlineData = gooContents[3]?.parts[1]?.inlineData
    expect(typeof inlineData?.data).toBe('string')
    expect(inlineData).toEqual({ mimeType: 'image/png', data: ONE_PIXEL_PNG_BASE64 })
  })

  it('keeps V4 image_url payload when providerType is openai but model uses @ai-sdk/openai-compatible gateway', async () => {
    const compatBody = await runSingleImageGenerate(
      'openai',
      (fetch) =>
        createOpenAICompatible({
          name: 'openaiCompatible',
          baseURL: 'https://relay.example.com/v1',
          apiKey: 'k',
          fetch
        })('gpt-4o'),
      {
        id: 'c1',
        object: 'chat.completion',
        model: 'gpt-4o',
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              tool_calls: [
                {
                  id: 'tc-relay',
                  type: 'function',
                  function: { name: 'session_recall', arguments: '{"id":"1"}' }
                }
              ]
            },
            finish_reason: 'tool_calls'
          }
        ],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }
      },
      {
        id: 'c2',
        object: 'chat.completion',
        model: 'gpt-4o',
        choices: [
          { index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }
        ],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }
      }
    )

    const msgs = compatBody.messages as Array<{ role: string; content: unknown }>
    const toolMsg = msgs.find((m) => m.role === 'tool')!
    expect(String(toolMsg.content)).not.toContain(ONE_PIXEL_PNG_BASE64)
    const userParts = msgs[msgs.length - 1]!.content as Array<{
      type: string
      image_url?: { url: string }
    }>
    expect(userParts[1]?.image_url?.url).toBe(`data:image/png;base64,${ONE_PIXEL_PNG_BASE64}`)
  })
})
