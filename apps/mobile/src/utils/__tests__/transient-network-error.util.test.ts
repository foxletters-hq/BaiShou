import { describe, expect, it } from 'vitest'
import { isTransientNetworkError, withTransientNetworkRetry } from '../transient-network-error.util'

describe('isTransientNetworkError', () => {
  it('detects common mobile network failures', () => {
    expect(isTransientNetworkError(new Error('Network request failed'))).toBe(true)
    expect(isTransientNetworkError(new Error('fetch failed'))).toBe(true)
    expect(isTransientNetworkError(new Error('Request timed out'))).toBe(true)
  })

  it('detects Android OkHttp and OEM background socket-cut failures', () => {
    expect(isTransientNetworkError(new Error('Software caused connection abort'))).toBe(true)
    expect(isTransientNetworkError(new Error('Connection reset by peer'))).toBe(true)
    expect(
      isTransientNetworkError(new Error('unexpected end of stream on https://api.example.com'))
    ).toBe(true)
    expect(isTransientNetworkError(new Error('stream was reset: CANCEL'))).toBe(true)
    expect(isTransientNetworkError(new Error('Unable to resolve host "api.example.com"'))).toBe(
      true
    )
    expect(
      isTransientNetworkError(
        new Error('Read error: ssl=0x7f0000: I/O error during system call, Broken pipe')
      )
    ).toBe(true)
    expect(isTransientNetworkError(new Error('Socket closed'))).toBe(true)
  })

  it('ignores non-network errors', () => {
    expect(isTransientNetworkError(new Error('invalid api key'))).toBe(false)
  })
})

describe('withTransientNetworkRetry', () => {
  it('retries transient failures', async () => {
    let attempts = 0
    const result = await withTransientNetworkRetry(
      async () => {
        attempts += 1
        if (attempts < 2) throw new Error('Network request failed')
        return 'ok'
      },
      { retries: 2, baseDelayMs: 1 }
    )
    expect(result).toBe('ok')
    expect(attempts).toBe(2)
  })
})
