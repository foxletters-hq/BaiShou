import { describe, expect, it } from 'vitest'
import { createSanitizedFetch } from '../fetch-header.util'
import {
  OPENAI_THINKING_INJECT_HEADER,
  applyOpenAiThinkingBodyInject,
  consumeOpenAiThinkingInjectFromHeaders,
  createFallbackInjectStoreForTest,
  encodeOpenAiThinkingInjectHeaders
} from '../reasoning/openai-thinking-inject'

describe('RN OpenAI thinking inject lifecycle & isolation', () => {
  it('keeps RN fallback store alive across lazy stream consumption and avoids clobbering overlapping frames', async () => {
    const store = createFallbackInjectStoreForTest()
    const observed: Array<Record<string, unknown>> = []

    // Simulate lazy streamText(): factory returns synchronously, fetch happens only when fullStream is iterated
    const createLazyStream = () => ({
      async consume() {
        await new Promise((resolve) => setTimeout(resolve, 10))
        const body: Record<string, unknown> = {}
        applyOpenAiThinkingBodyInject(body, store.getStore())
        observed.push(body)
      }
    })

    await store.run({ enableThinking: true, budgetTokens: 4096 }, async () => {
      const lazy = createLazyStream()
      await lazy.consume()
    })

    expect(observed[0]).toEqual({
      enable_thinking: true,
      budget_tokens: 4096,
      thinking_budget: 4096
    })
    expect(store.getStore()).toBeUndefined()

    // Overlapping async tasks: A starts first, B starts second, A finishes while B is still active
    let resolveA!: () => void
    let resolveB!: () => void
    const taskA = store.run(
      { reasoningEffort: 'high' },
      () => new Promise<void>((r) => (resolveA = r))
    )
    const taskB = store.run(
      { enableThinking: false },
      () => new Promise<void>((r) => (resolveB = r))
    )

    resolveA()
    await taskA
    // B is still running — A finishing must NOT wipe B's frame back to undefined!
    expect(store.getStore()).toEqual({ enableThinking: false })

    resolveB()
    await taskB
    expect(store.getStore()).toBeUndefined()
  })

  it('encodes per-request thinking inject headers without concurrency crosstalk and strips internal header before wire fetch', async () => {
    const wireRequests: Array<{ headers: Headers; body: Record<string, unknown> }> = []
    const wireFetch = createSanitizedFetch(async (_url, init) => {
      wireRequests.push({
        headers: new Headers(init?.headers),
        body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}
      })
      return new Response('{}', { status: 200 })
    })

    const sendChat = async (headers?: Record<string, string>) => {
      const { inject, headers: cleanHeaders } = consumeOpenAiThinkingInjectFromHeaders(headers)
      const body: Record<string, unknown> = { model: 'qwen-plus', messages: [] }
      applyOpenAiThinkingBodyInject(body, inject)
      await wireFetch('https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions', {
        method: 'POST',
        headers: cleanHeaders,
        body: JSON.stringify(body)
      })
    }

    await Promise.all([
      sendChat(encodeOpenAiThinkingInjectHeaders({ enableThinking: true, budgetTokens: 2048 })),
      sendChat(encodeOpenAiThinkingInjectHeaders({ enableThinking: false }))
    ])

    expect(wireRequests).toHaveLength(2)
    expect(wireRequests[0]!.headers.get(OPENAI_THINKING_INJECT_HEADER)).toBeNull()
    expect(wireRequests[1]!.headers.get(OPENAI_THINKING_INJECT_HEADER)).toBeNull()
    expect(wireRequests[0]!.body).toMatchObject({
      enable_thinking: true,
      budget_tokens: 2048
    })
    expect(wireRequests[1]!.body).toMatchObject({
      enable_thinking: false
    })

    // Direct passthrough to non-OpenAI provider also strips internal header
    await wireFetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: encodeOpenAiThinkingInjectHeaders({ thinkingType: 'enabled' }),
      body: '{}'
    })
    expect(wireRequests[2]!.headers.get(OPENAI_THINKING_INJECT_HEADER)).toBeNull()
  })
})
