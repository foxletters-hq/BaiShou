import { describe, expect, it } from 'vitest'
import { createTextSafetyMiddleware } from '../middleware/text-safety.middleware'

type Transform = (input: { params: Record<string, unknown> }) => Promise<Record<string, unknown>>

function transform(middleware: unknown, params: Record<string, unknown>) {
  return (middleware as { transformParams: Transform }).transformParams({ params })
}

describe('createTextSafetyMiddleware', () => {
  it('replaces lone surrogates inside prompt parts', async () => {
    const middleware = createTextSafetyMiddleware()
    const params = {
      prompt: [
        { role: 'user', content: '前文 \ud83d 后文' },
        {
          role: 'tool',
          content: [{ type: 'tool-result', toolName: 't', toolCallId: 'c', output: 'bad \ude00' }]
        }
      ]
    }

    const result = await transform(middleware, params)

    expect(result.prompt).toEqual([
      { role: 'user', content: '前文 \uFFFD 后文' },
      {
        role: 'tool',
        content: [{ type: 'tool-result', toolName: 't', toolCallId: 'c', output: 'bad \uFFFD' }]
      }
    ])
  })

  it('keeps valid emoji intact', async () => {
    const middleware = createTextSafetyMiddleware()
    const params = { prompt: [{ role: 'user', content: '你好 😀' }] }

    const result = await transform(middleware, params)

    expect(result).toBe(params)
  })

  it('sanitizes system and tools strings too', async () => {
    const middleware = createTextSafetyMiddleware()
    const params = {
      prompt: [],
      system: 'system \ud83d',
      tools: [{ type: 'function', name: 't', description: 'desc \ude00', inputSchema: {} }]
    }

    const result = await transform(middleware, params)

    expect(result.system).toBe('system \uFFFD')
    expect(result.tools).toEqual([
      { type: 'function', name: 't', description: 'desc \uFFFD', inputSchema: {} }
    ])
  })

  it('skips scanning binary image/pdf file part data while still sanitizing sibling text', async () => {
    const middleware = createTextSafetyMiddleware()
    // 故意在 binary data 字段中放入孤立代理字符，验证中间件直接跳过该字段扫描且零复制保留引用
    const binaryData = `fakeBase64\ud83dPayload`
    const params = {
      prompt: [
        {
          role: 'user',
          content: [
            { type: 'text', text: '看看这张图 \ud83d' },
            { type: 'file', mediaType: 'image/jpeg', data: binaryData },
            { type: 'file', mediaType: 'application/pdf', data: binaryData }
          ]
        }
      ]
    }

    const result = await transform(middleware, params)
    const content = (result.prompt as Array<{ content: Array<Record<string, unknown>> }>)[0]!
      .content

    expect(content[0]?.text).toBe('看看这张图 \uFFFD')
    expect(content[1]?.data).toBe(binaryData)
    expect(content[2]?.data).toBe(binaryData)
  })

  it('skips scanning AI SDK v4 nested { type: "data", data } file payloads and data: URLs', async () => {
    const middleware = createTextSafetyMiddleware()
    const v4Data = { type: 'data', data: `hugeBase64\ud83dPayload` }
    const dataUrl = `data:image/jpeg;base64,hugeBase64\ud83dPayload`
    const params = {
      prompt: [
        {
          role: 'user',
          content: [
            { type: 'text', text: '日记长图 \ud83d' },
            { type: 'file', mediaType: 'image/jpeg', data: v4Data },
            { type: 'image_url', image_url: { url: dataUrl } }
          ]
        }
      ]
    }

    const result = await transform(middleware, params)
    const content = (result.prompt as Array<{ content: Array<Record<string, unknown>> }>)[0]!
      .content

    expect(content[0]?.text).toBe('日记长图 \uFFFD')
    expect(content[1]?.data).toBe(v4Data)
    expect((content[2]?.image_url as { url: string })?.url).toBe(dataUrl)
  })
})
