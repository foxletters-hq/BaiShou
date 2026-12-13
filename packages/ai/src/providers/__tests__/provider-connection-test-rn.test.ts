import { afterEach, describe, expect, it, vi } from 'vitest'

const { generateTextMock, streamTextMock } = vi.hoisted(() => ({
  generateTextMock: vi.fn(async () => ({ text: 'ok' })),
  streamTextMock: vi.fn(() => ({
    fullStream: (async function* () {
      yield { type: 'text-delta', textDelta: 'ok' }
    })()
  }))
}))

vi.mock('ai', () => ({
  generateText: generateTextMock,
  streamText: streamTextMock
}))

import { probeProviderConnection } from '../provider-connection-test.util'

describe('probeProviderConnection React Native streaming default', () => {
  const originalNavigator = globalThis.navigator

  afterEach(() => {
    vi.clearAllMocks()
    Object.defineProperty(globalThis, 'navigator', {
      value: originalNavigator,
      configurable: true,
      writable: true
    })
  })

  it('defaults to streamText when navigator.product === ReactNative and streaming is omitted', async () => {
    Object.defineProperty(globalThis, 'navigator', {
      value: { product: 'ReactNative' },
      configurable: true,
      writable: true
    })

    await probeProviderConnection({
      model: {} as never,
      modelId: 'gpt-4o-mini',
      providerType: 'openai'
    })

    expect(streamTextMock).toHaveBeenCalledTimes(1)
    expect(generateTextMock).not.toHaveBeenCalled()
  })

  it('uses generateText on non-RN runtimes when streaming is omitted', async () => {
    Object.defineProperty(globalThis, 'navigator', {
      value: { product: 'Gecko' },
      configurable: true,
      writable: true
    })

    await probeProviderConnection({
      model: {} as never,
      modelId: 'gpt-4o-mini',
      providerType: 'openai'
    })

    expect(generateTextMock).toHaveBeenCalledTimes(1)
    expect(streamTextMock).not.toHaveBeenCalled()
  })
})
