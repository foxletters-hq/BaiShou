import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createAgentStreamTransform,
  isRawStreamFirstOutputPart,
  isReactNativeStreamRuntime
} from '../agent-stream-smooth.util'

async function runTransform(
  parts: unknown[],
  transformFactory: ReturnType<typeof createAgentStreamTransform>
): Promise<unknown[]> {
  const transform = transformFactory({ tools: {}, stopStream: () => {} })
  const source = new ReadableStream({
    start(controller) {
      for (const part of parts) {
        controller.enqueue(part)
      }
      controller.close()
    }
  })
  const reader = source.pipeThrough(transform).getReader()
  const out: unknown[] = []
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    out.push(value)
  }
  return out
}

describe('agent-stream-smooth.util', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('bypasses setTimeout delays completely when disableTimerSmoothing is true even with frozen fake timers', async () => {
    vi.useFakeTimers()
    const delaySpy = vi.fn(() => new Promise<void>((resolve) => setTimeout(resolve, 10)))
    const onFirstOutput = vi.fn()
    const segmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' })

    const out = await runTransform(
      [
        { type: 'start-step' },
        { type: 'reasoning-delta', id: 'r1', text: '先思考一下这个问题' },
        { type: 'text-delta', id: 't1', text: '你好世界，后台不断流' },
        { type: 'finish-step', finishReason: 'stop' }
      ],
      createAgentStreamTransform({
        chunking: segmenter,
        disableTimerSmoothing: true,
        onFirstOutput,
        _delay: delaySpy
      })
    )

    expect(delaySpy).not.toHaveBeenCalled()
    expect(onFirstOutput).toHaveBeenCalledTimes(2)
    expect(out).toEqual([
      { type: 'start-step' },
      { type: 'reasoning-delta', id: 'r1', text: '先思考一下这个问题' },
      { type: 'text-delta', id: 't1', text: '你好世界，后台不断流' },
      { type: 'finish-step', finishReason: 'stop' }
    ])
  })

  it('bypasses setTimeout automatically when navigator.product is ReactNative', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('navigator', { product: 'ReactNative' })
    expect(isReactNativeStreamRuntime()).toBe(true)

    const delaySpy = vi.fn(() => new Promise<void>((resolve) => setTimeout(resolve, 10)))
    const segmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' })

    const out = await runTransform(
      [
        { type: 'text-delta', id: 't1', text: '切到后台也不会卡死在第一个词' },
        { type: 'finish', totalUsage: { inputTokens: 10, outputTokens: 8 } }
      ],
      createAgentStreamTransform({
        chunking: segmenter,
        _delay: delaySpy
      })
    )

    expect(delaySpy).not.toHaveBeenCalled()
    expect(out).toHaveLength(2)
  })

  it('flushes buffered segments immediately with zero delay when shouldDelayChunk switches to false mid-stream', async () => {
    vi.stubGlobal('navigator', { product: 'Gecko' })
    let isForeground = true
    const delaySpy = vi.fn(async () => {
      // Simulate user switching app to background right after first word
      isForeground = false
    })
    const segmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' })

    const out = await runTransform(
      [{ type: 'text-delta', id: 't1', text: '今天天气真不错呀我们去散步吧' }],
      createAgentStreamTransform({
        chunking: segmenter,
        shouldDelayChunk: () => isForeground,
        _delay: delaySpy
      })
    )

    expect(delaySpy).toHaveBeenCalledTimes(1)
    const combined = out
      .filter((p): p is { type: string; text: string } => (p as any).type === 'text-delta')
      .map((p) => p.text)
      .join('')
    expect(combined).toBe('今天天气真不错呀我们去散步吧')
  })

  it('preserves CJK word-level smooth streaming on active desktop runtime', async () => {
    vi.stubGlobal('navigator', { product: 'Gecko' })
    const delaySpy = vi.fn(async () => undefined)
    const segmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' })

    const out = await runTransform(
      [
        { type: 'text-delta', id: 't1', text: '春风吹拂着樱花树' },
        { type: 'finish-step', finishReason: 'stop' }
      ],
      createAgentStreamTransform({
        chunking: segmenter,
        shouldDelayChunk: () => true,
        _delay: delaySpy
      })
    )

    const textChunks = out
      .filter((p): p is { type: string; text: string } => (p as any).type === 'text-delta')
      .map((p) => p.text)
    expect(textChunks.length).toBeGreaterThan(1)
    expect(textChunks.join('')).toBe('春风吹拂着樱花树')
    expect(delaySpy).toHaveBeenCalled()
  })

  it('identifies only genuine raw model output parts for first-output marking', () => {
    expect(isRawStreamFirstOutputPart({ type: 'start-step' })).toBe(false)
    expect(isRawStreamFirstOutputPart({ type: 'text-delta', text: '' })).toBe(false)
    expect(isRawStreamFirstOutputPart({ type: 'text-delta', text: '好' })).toBe(true)
    expect(isRawStreamFirstOutputPart({ type: 'reasoning-delta', textDelta: '想' })).toBe(true)
    expect(isRawStreamFirstOutputPart({ type: 'tool-input-start', id: 'c1', toolName: 'x' })).toBe(
      true
    )
    expect(isRawStreamFirstOutputPart({ type: 'tool-input-delta', delta: '{"a":1}' })).toBe(true)
    expect(isRawStreamFirstOutputPart({ type: 'tool-call', toolCallId: 'c1', toolName: 'x' })).toBe(
      true
    )
  })
})
