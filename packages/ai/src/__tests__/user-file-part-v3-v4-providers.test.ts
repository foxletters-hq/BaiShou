import { describe, expect, it, vi } from 'vitest'
import { generateText } from 'ai'
import { createOpenAI } from '@ai-sdk/openai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { wrapLanguageModelWithMiddlewares } from '../middleware/middleware-factory'

const SAMPLE_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

function jsonRes(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  })
}

describe('user image FilePart wire serialization across V3 & V4 providers (zero URL-parse stall)', () => {
  it('unwraps V4 tagged { type: "data", data } FilePart cleanly for V3 OpenAI Chat, Responses, Google, Anthropic and preserves V4 for OpenAI-Compatible without calling new URL(base64)', async () => {
    const NativeURL = globalThis.URL
    const urlConstructorSpy = vi.fn()
    class GuardedURL extends NativeURL {
      constructor(input: string | URL, base?: string | URL) {
        urlConstructorSpy(String(input).length)
        super(input, base)
      }
    }
    vi.stubGlobal('URL', GuardedURL)

    try {
      const userMessage = {
        role: 'user' as const,
        content: [
          { type: 'text' as const, text: '这个月3日的日记，看看吧' },
          {
            type: 'file' as const,
            data: { type: 'data' as const, data: SAMPLE_PNG_B64 },
            mediaType: 'image/png'
          }
        ]
      }

      // 1. OpenAI Chat (V3)
      let oaiChatBody: Record<string, unknown> = {}
      await generateText({
        model: wrapLanguageModelWithMiddlewares(
          createOpenAI({
            apiKey: 'k',
            fetch: async (_u, init) => {
              oaiChatBody = JSON.parse(String(init?.body ?? '{}'))
              return jsonRes({
                id: 'c1',
                object: 'chat.completion',
                model: 'gpt-4o',
                choices: [
                  { index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }
                ],
                usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }
              })
            }
          }).chat('gpt-4o'),
          { providerType: 'openai', modelId: 'gpt-4o' }
        ),
        messages: [userMessage as never]
      })
      expect(JSON.stringify(oaiChatBody)).toContain(`data:image/png;base64,${SAMPLE_PNG_B64}`)
      expect(JSON.stringify(oaiChatBody)).not.toContain('[object Object]')

      // 2. OpenAI Responses (V3)
      let oaiRespBody: Record<string, unknown> = {}
      await generateText({
        model: wrapLanguageModelWithMiddlewares(
          createOpenAI({
            apiKey: 'k',
            fetch: async (_u, init) => {
              oaiRespBody = JSON.parse(String(init?.body ?? '{}'))
              return jsonRes({
                id: 'r1',
                object: 'response',
                created_at: 1,
                model: 'gpt-4o',
                output: [
                  {
                    type: 'message',
                    id: 'm1',
                    role: 'assistant',
                    content: [{ type: 'output_text', text: 'ok', annotations: [] }]
                  }
                ],
                usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 }
              })
            }
          }).responses('gpt-4o'),
          { providerType: 'openai', modelId: 'gpt-4o' }
        ),
        messages: [userMessage as never]
      })
      expect(JSON.stringify(oaiRespBody)).toContain(`data:image/png;base64,${SAMPLE_PNG_B64}`)
      expect(JSON.stringify(oaiRespBody)).not.toContain('[object Object]')

      // 3. Google Gemini (V3)
      let googleBody: Record<string, unknown> = {}
      await generateText({
        model: wrapLanguageModelWithMiddlewares(
          createGoogleGenerativeAI({
            apiKey: 'k',
            fetch: async (_u, init) => {
              googleBody = JSON.parse(String(init?.body ?? '{}'))
              return jsonRes({
                candidates: [
                  {
                    content: { role: 'model', parts: [{ text: 'ok' }] },
                    finishReason: 'STOP'
                  }
                ],
                usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 }
              })
            }
          })('gemini-2.5-flash'),
          { providerType: 'gemini', modelId: 'gemini-2.5-flash' }
        ),
        messages: [userMessage as never]
      })
      expect(JSON.stringify(googleBody)).toContain(`"data":"${SAMPLE_PNG_B64}"`)

      // 4. Anthropic Messages (V3)
      let anthropicBody: Record<string, unknown> = {}
      await generateText({
        model: wrapLanguageModelWithMiddlewares(
          createAnthropic({
            apiKey: 'k',
            fetch: async (_u, init) => {
              anthropicBody = JSON.parse(String(init?.body ?? '{}'))
              return jsonRes({
                id: 'msg_1',
                type: 'message',
                role: 'assistant',
                model: 'claude-3-5-sonnet-latest',
                content: [{ type: 'text', text: 'ok' }],
                stop_reason: 'end_turn',
                usage: { input_tokens: 1, output_tokens: 1 }
              })
            }
          })('claude-3-5-sonnet-latest'),
          { providerType: 'anthropic', modelId: 'claude-3-5-sonnet-latest' }
        ),
        messages: [userMessage as never]
      })
      expect(JSON.stringify(anthropicBody)).toContain(`"data":"${SAMPLE_PNG_B64}"`)

      // 5. OpenAI-Compatible (V4)
      let compatBody: Record<string, unknown> = {}
      await generateText({
        model: wrapLanguageModelWithMiddlewares(
          createOpenAICompatible({
            name: 'compat',
            baseURL: 'https://relay.example.com/v1',
            apiKey: 'k',
            fetch: async (_u, init) => {
              compatBody = JSON.parse(String(init?.body ?? '{}'))
              return jsonRes({
                id: 'c1',
                object: 'chat.completion',
                model: 'deepseek-v4-flash',
                choices: [
                  { index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }
                ],
                usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }
              })
            }
          })('deepseek-v4-flash'),
          { providerType: 'deepseek', modelId: 'deepseek-v4-flash' }
        ),
        messages: [userMessage as never]
      })
      expect(JSON.stringify(compatBody)).toContain(`data:image/png;base64,${SAMPLE_PNG_B64}`)

      // Ensure base64 payload was NEVER passed into new URL(...)
      const calledLengths = urlConstructorSpy.mock.calls.map((args) => args[0] as number)
      expect(calledLengths).not.toContain(SAMPLE_PNG_B64.length)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
