import { afterEach, describe, expect, it, vi } from 'vitest'
import { embed, embedMany } from 'ai'
import { ProviderType, createAiProvider, toSafeAiErrorLogMeta } from '@baishou/shared'
import { OpenAIAdaptedProvider } from '../openai.provider'
import { GeminiAdaptedProvider } from '../gemini.provider'
import { createSanitizedFetch } from '../fetch-header.util'

function encodeFloat32Base64(values: number[]): string {
  const buf = new ArrayBuffer(values.length * 4)
  const view = new DataView(buf)
  values.forEach((v, idx) => view.setFloat32(idx * 4, v, true))
  return Buffer.from(buf).toString('base64')
}

function makeProvider(baseUrl = 'https://api.example.com/v1') {
  return new OpenAIAdaptedProvider(
    createAiProvider({
      id: ProviderType.SiliconFlow,
      name: 'DemoCompat',
      type: ProviderType.SiliconFlow,
      apiKey: 'sk-demo-secret-key',
      baseUrl
    })
  )
}

describe('embedding response fetch normalization & mobile expo/fetch race guard', () => {
  const originalFetch = globalThis.fetch
  const originalExpoFetch = (globalThis as { __expoFetch?: typeof fetch }).__expoFetch

  afterEach(() => {
    globalThis.fetch = originalFetch
    if (originalExpoFetch === undefined) {
      delete (globalThis as { __expoFetch?: typeof fetch }).__expoFetch
    } else {
      ;(globalThis as { __expoFetch?: typeof fetch }).__expoFetch = originalExpoFetch
    }
    vi.restoreAllMocks()
  })

  it('normalizes non-standard usage ({}, prompt_tokens: null, total_tokens only) and providerMetadata: null', async () => {
    const payloads = [
      {
        object: 'list',
        data: [{ object: 'embedding', index: 0, embedding: [0.1, 0.2, 0.3] }],
        usage: {},
        providerMetadata: null
      },
      {
        object: 'list',
        data: [{ object: 'embedding', index: 0, embedding: [0.4, 0.5, 0.6] }],
        usage: { prompt_tokens: null, total_tokens: null }
      },
      {
        object: 'list',
        data: [{ object: 'embedding', index: 0, embedding: [0.7, 0.8, 0.9] }],
        usage: { total_tokens: 12 }
      }
    ]

    let idx = 0
    globalThis.fetch = vi.fn(async () => {
      const body = JSON.stringify(payloads[idx++])
      return new Response(body, {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    }) as unknown as typeof fetch

    const provider = makeProvider()
    const model = provider.getEmbeddingModel('demo-embed-2560')

    const r1 = await embed({ model, value: 'first' })
    expect(r1.embedding).toEqual([0.1, 0.2, 0.3])

    const r2 = await embed({ model, value: 'second' })
    expect(r2.embedding).toEqual([0.4, 0.5, 0.6])

    const r3 = await embed({ model, value: 'third' })
    expect(r3.embedding).toEqual([0.7, 0.8, 0.9])
    expect(r3.usage.tokens).toBe(12)
  })

  it('strips UTF-8 BOM, sorts out-of-order indices, and decodes base64 float32 embeddings', async () => {
    const vec0 = [0.25, -0.5, 1.0]
    const vec1 = [0.5, 0.75, -0.25]
    const rawBody =
      '\uFEFF' +
      JSON.stringify({
        data: [
          { index: 1, embedding: encodeFloat32Base64(vec1) },
          { index: 0, embedding: ['0.25', '-0.5', '1'] }
        ]
      })

    globalThis.fetch = vi.fn(async () => {
      return new Response(rawBody, {
        status: 200,
        headers: { 'content-type': 'application/json; charset=utf-8' }
      })
    }) as unknown as typeof fetch

    const provider = makeProvider()
    const res = await embedMany({
      model: provider.getEmbeddingModel('demo-embed'),
      values: ['alpha', 'beta']
    })

    expect(res.embeddings).toEqual([vec0, vec1])
  })

  it('supports Ollama native { embeddings: [...] } and { embedding: [...] } response shapes', async () => {
    const responses = [
      JSON.stringify({
        embeddings: [
          [1, 2],
          [3, 4]
        ]
      }),
      JSON.stringify({ embedding: [5, 6] })
    ]
    let call = 0
    globalThis.fetch = vi.fn(async () => {
      return new Response(responses[call++], {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    }) as unknown as typeof fetch

    const provider = makeProvider('http://localhost:11434/v1')
    const model = provider.getEmbeddingModel('nomic-embed-text')

    const batch = await embedMany({ model, values: ['a', 'b'] })
    expect(batch.embeddings).toEqual([
      [1, 2],
      [3, 4]
    ])

    const single = await embed({ model, value: 'c' })
    expect(single.embedding).toEqual([5, 6])
  })

  it('surfaces upstream error message when a gateway returns an HTTP 200 JSON error envelope', async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({ code: 30001, msg: 'Insufficient balance for embedding request' }),
        {
          status: 200,
          headers: { 'content-type': 'application/json' }
        }
      )
    }) as unknown as typeof fetch

    const provider = makeProvider()
    await expect(
      embed({ model: provider.getEmbeddingModel('demo-embed'), value: 'hello' })
    ).rejects.toThrow('Insufficient balance for embedding request')
  })

  it('throws clear sanitized diagnostic error on HTTP 200 HTML page without leaking body or secrets', async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response('<!DOCTYPE html><html><body>Gateway Login SecretToken123</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' }
      })
    }) as unknown as typeof fetch

    const provider = makeProvider('https://gateway.example.com/wrong-prefix')
    let caught: unknown
    try {
      await embed({ model: provider.getEmbeddingModel('demo-embed'), value: 'hello' })
    } catch (err) {
      caught = err
    }

    expect(caught).toBeInstanceOf(Error)
    const meta = toSafeAiErrorLogMeta(caught)
    expect(meta.message).toMatch(/HTML page with HTTP 200/i)
    expect(meta.contentType).toContain('text/html')
    expect(meta.urlPath).toBe('/wrong-prefix/embeddings')
    expect(JSON.stringify(meta)).not.toContain('SecretToken123')
    expect(JSON.stringify(meta)).not.toContain('sk-demo-secret-key')
  })

  it('reads via atomic response.text() when __expoFetch is active, bypassing racy response.body streaming on large 2560-dim payloads', async () => {
    const dim2560 = Array.from({ length: 2560 }, (_, i) => Number(((i % 100) / 100).toFixed(4)))
    const completeJson = JSON.stringify({
      object: 'list',
      data: [
        { object: 'embedding', index: 0, embedding: dim2560 },
        { object: 'embedding', index: 1, embedding: dim2560 }
      ],
      usage: { prompt_tokens: 18 }
    })

    const bodyGetterSpy = vi.fn(() => {
      // 模拟 Android expo/fetch NativeResponse.startStreaming() 竞态截断 JSON
      const truncated = new TextEncoder().encode(completeJson.slice(0, 512))
      return new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(truncated)
          controller.close()
        }
      })
    })
    const textSpy = vi.fn(async () => completeJson)

    const fakeExpoResponse = {
      ok: true,
      status: 200,
      statusText: 'OK',
      url: 'https://api.example.com/v1/embeddings',
      headers: new Headers({ 'content-type': 'application/json' }),
      get body() {
        return bodyGetterSpy()
      },
      text: textSpy,
      json: async () => JSON.parse(completeJson),
      arrayBuffer: async () => new TextEncoder().encode(completeJson).buffer
    } as unknown as Response

    ;(globalThis as { __expoFetch?: typeof fetch }).__expoFetch = vi.fn(
      async () => fakeExpoResponse
    ) as unknown as typeof fetch

    const provider = makeProvider()
    const res = await embedMany({
      model: provider.getEmbeddingModel('demo-embed-2560'),
      values: ['node one', 'node two']
    })

    expect(res.embeddings).toHaveLength(2)
    expect(res.embeddings[0]).toHaveLength(2560)
    expect(textSpy).toHaveBeenCalledTimes(1)
    expect(bodyGetterSpy).not.toHaveBeenCalled()
  })

  it('buffers non-SSE JSON responses in createSanitizedFetch when __expoFetch is active without touching SSE streams', async () => {
    const jsonTextSpy = vi.fn(async () => '{"ok":true}')
    const jsonBodySpy = vi.fn(() => null)
    const sseBody = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('data: {"ok":true}\n\n'))
        controller.close()
      }
    })
    const sseTextSpy = vi.fn(async () => '')

    ;(globalThis as { __expoFetch?: typeof fetch }).__expoFetch = vi.fn(async (url) => {
      const u = String(url)
      if (u.includes('stream=true')) {
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'text/event-stream' }),
          body: sseBody,
          text: sseTextSpy
        } as unknown as Response
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        get body() {
          return jsonBodySpy()
        },
        text: jsonTextSpy
      } as unknown as Response
    }) as unknown as typeof fetch

    const sanitizedFetch = createSanitizedFetch()

    const jsonRes = await sanitizedFetch('https://api.example.com/v1/chat/completions')
    expect(jsonTextSpy).toHaveBeenCalledTimes(1)
    expect(jsonBodySpy).not.toHaveBeenCalled()
    expect(jsonRes.body).not.toBeNull()
    const reader = jsonRes.body!.getReader()
    const chunk = await reader.read()
    expect(new TextDecoder().decode(chunk.value)).toBe('{"ok":true}')

    const sseRes = await sanitizedFetch('https://api.example.com/v1/chat/completions?stream=true')
    expect(sseTextSpy).not.toHaveBeenCalled()
    expect(sseRes.body).toBe(sseBody)
  })

  it('handles BOM and HTTP 200 error envelope on Gemini embedding endpoint', async () => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response('\uFEFF' + JSON.stringify({ embedding: { values: [0.1, 0.2, 0.3] } }), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: 403, message: 'API key expired' } }), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        })
      ) as unknown as typeof fetch

    const gemini = new GeminiAdaptedProvider(
      createAiProvider({
        id: ProviderType.Gemini,
        name: 'Gemini',
        type: ProviderType.Gemini,
        apiKey: 'demo-gemini-key',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta'
      })
    )
    const model = gemini.getEmbeddingModel('text-embedding-004')

    const okRes = await embed({ model, value: 'hello' })
    expect(okRes.embedding).toEqual([0.1, 0.2, 0.3])

    await expect(embed({ model, value: 'hello' })).rejects.toThrow('API key expired')
  })
})
