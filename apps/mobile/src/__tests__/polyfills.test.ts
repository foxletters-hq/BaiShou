import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { randomBytesCrossPlatform } from '@baishou/shared'
import { ensureWebCryptoPolyfill } from '../web-crypto.polyfill'

const FALLBACK_RANDOM_UUID_MARKER = Symbol.for('baishou.crypto.fallbackRandomUUID')

describe('ensureWebCryptoPolyfill', () => {
  const origCryptoDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto')

  function setGlobalCrypto(value: unknown): void {
    Object.defineProperty(globalThis, 'crypto', {
      configurable: true,
      writable: true,
      value
    })
  }

  beforeEach(() => {
    setGlobalCrypto(undefined)
  })

  afterEach(() => {
    if (origCryptoDescriptor) {
      Object.defineProperty(globalThis, 'crypto', origCryptoDescriptor)
    } else {
      delete (globalThis as { crypto?: Crypto }).crypto
    }
  })

  it('installs getRandomValues and randomUUID when globalThis.crypto is undefined', () => {
    ensureWebCryptoPolyfill()

    expect(typeof globalThis.crypto?.getRandomValues).toBe('function')
    expect(typeof globalThis.crypto?.randomUUID).toBe('function')

    const bytes = randomBytesCrossPlatform(16)
    expect(bytes).toBeInstanceOf(Uint8Array)
    expect(bytes).toHaveLength(16)
    expect(bytes.some((b) => b !== 0)).toBe(true)

    const uuid = globalThis.crypto.randomUUID()
    expect(uuid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i)
  })

  it('mutates existing crypto object from polyfill.js in place and upgrades fallback randomUUID', () => {
    const fallbackUuid = Object.assign(() => '00000000-0000-4000-8000-000000000000', {
      [FALLBACK_RANDOM_UUID_MARKER]: true
    })
    const earlyRef = { randomUUID: fallbackUuid }
    setGlobalCrypto(earlyRef)

    ensureWebCryptoPolyfill()

    expect(globalThis.crypto).toBe(earlyRef)
    expect(typeof (earlyRef as unknown as Crypto).getRandomValues).toBe('function')
    expect(earlyRef.randomUUID()).not.toBe('00000000-0000-4000-8000-000000000000')
  })

  it('preserves existing native getRandomValues and non-fallback randomUUID', () => {
    const nativeGetRandomValues = vi.fn(<T extends ArrayBufferView>(arr: T): T => arr)
    const nativeRandomUuid = vi.fn(() => '11111111-1111-4111-8111-111111111111' as const)
    const nativeCrypto = {
      getRandomValues: nativeGetRandomValues,
      randomUUID: nativeRandomUuid
    }
    setGlobalCrypto(nativeCrypto)

    ensureWebCryptoPolyfill()

    expect(globalThis.crypto.getRandomValues).toBe(nativeGetRandomValues)
    expect(globalThis.crypto.randomUUID).toBe(nativeRandomUuid)
  })

  it('rejects non-integer TypedArrays and returns empty TypedArrays unchanged', () => {
    ensureWebCryptoPolyfill()

    const empty = new Uint8Array(0)
    expect(globalThis.crypto.getRandomValues(empty)).toBe(empty)
    expect(() => globalThis.crypto.getRandomValues(new Float32Array(4))).toThrow(TypeError)
    expect(() => globalThis.crypto.getRandomValues(new DataView(new ArrayBuffer(4)))).toThrow(
      TypeError
    )
  })
})
