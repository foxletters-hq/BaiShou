import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as lifecycle from '../compression-lifecycle'
import { consumeCompressionModelStream } from '../compression-stream.utils'

function createNoOutputError(): Error {
  return Object.assign(new Error('No output generated. Check the stream for errors.'), {
    name: 'AI_NoOutputGeneratedError',
    [Symbol.for('vercel.ai.error.AI_NoOutputGeneratedError')]: true
  })
}

describe('consumeCompressionModelStream', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.spyOn(lifecycle, 'emitCompressionLifecycle').mockImplementation(() => {})
  })

  it('emits native reasoning-delta and text-delta from fullStream', async () => {
    const chunks = [
      { type: 'reasoning-delta', textDelta: 'think ' },
      { type: 'text-delta', textDelta: 'summary ' },
      { type: 'text-delta', textDelta: 'done' }
    ]
    let index = 0
    const fullStream = {
      getReader: () => ({
        read: async () => {
          if (index >= chunks.length) return { done: true, value: undefined }
          const value = chunks[index++]
          return { done: false, value }
        },
        releaseLock: () => {}
      })
    }

    const result = await consumeCompressionModelStream(
      {
        fullStream,
        textStream: (async function* () {})(),
        usage: Promise.resolve({ completionTokens: 12 })
      } as any,
      'sess-1'
    )

    expect(result.reasoningText).toBe('think ')
    expect(result.summaryText).toBe('summary done')
    expect(result.completionTokens).toBe(12)
    expect(lifecycle.emitCompressionLifecycle).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'reasoning-delta', chunk: 'think ' })
    )
    expect(lifecycle.emitCompressionLifecycle).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'delta', chunk: 'summary done' })
    )
  })

  it('should mark first output on the first reasoning or text delta', async () => {
    const onFirstOutput = vi.fn()
    const chunks = [{ type: 'text-delta', textDelta: '摘要' }]
    let index = 0
    const fullStream = {
      getReader: () => ({
        read: async () => {
          if (index >= chunks.length) return { done: true, value: undefined }
          const value = chunks[index++]
          return { done: false, value }
        },
        releaseLock: () => {}
      })
    }

    await consumeCompressionModelStream(
      {
        fullStream,
        textStream: (async function* () {})(),
        usage: Promise.resolve({ completionTokens: 1 })
      } as any,
      'sess-1',
      undefined,
      { onFirstOutput }
    )

    expect(onFirstOutput).toHaveBeenCalledOnce()
  })

  it('accesses fullStream getter only once and falls back to 0 tokens when usage rejects with AI_NoOutputGeneratedError', async () => {
    let fullStreamGetterCalls = 0
    const chunks = [{ type: 'error', error: createNoOutputError() }]
    let index = 0
    const streamResult = {
      get fullStream() {
        fullStreamGetterCalls += 1
        return {
          getReader: () => ({
            read: async () => {
              if (index >= chunks.length) return { done: true, value: undefined }
              return { done: false, value: chunks[index++] }
            },
            releaseLock: () => {}
          })
        }
      },
      get usage() {
        return Promise.reject(createNoOutputError())
      }
    }

    const result = await consumeCompressionModelStream(streamResult as never, 'sess-1')
    expect(fullStreamGetterCalls).toBe(1)
    expect(result.summaryText).toBe('')
    expect(result.completionTokens).toBe(0)
  })

  it('throws normalized error when fullStream emits a non-benign error chunk', async () => {
    const chunks = [{ type: 'error', error: new Error('Rate limit exceeded') }]
    let index = 0
    const streamResult = {
      fullStream: {
        getReader: () => ({
          read: async () => {
            if (index >= chunks.length) return { done: true, value: undefined }
            return { done: false, value: chunks[index++] }
          },
          releaseLock: () => {}
        })
      },
      get usage() {
        return Promise.reject(createNoOutputError())
      }
    }

    await expect(consumeCompressionModelStream(streamResult as never, 'sess-1')).rejects.toThrow(
      'Rate limit exceeded'
    )
  })

  it('throws AbortError when fullStream emits an abort chunk', async () => {
    const chunks = [{ type: 'abort' }]
    let index = 0
    const streamResult = {
      fullStream: {
        getReader: () => ({
          read: async () => {
            if (index >= chunks.length) return { done: true, value: undefined }
            return { done: false, value: chunks[index++] }
          },
          releaseLock: () => {}
        })
      },
      get usage() {
        return Promise.reject(createNoOutputError())
      }
    }

    await expect(
      consumeCompressionModelStream(streamResult as never, 'sess-1')
    ).rejects.toMatchObject({
      name: 'AbortError'
    })
  })
})
