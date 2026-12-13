import * as nodeCrypto from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  aes256GcmDecryptCrossPlatform,
  aes256GcmEncryptCrossPlatform,
  aes256GcmEncryptPure,
  bytesToHex,
  pbkdf2Sha256CrossPlatform,
  registerCrossPlatformCryptoProvider
} from '../baishou-cloud-aes-gcm.util'
import {
  createMasterKeyEnvelope,
  unlockEnvelopeWithMasterPassword
} from '../baishou-cloud-e2ee.util'

async function withHermesLikeNoSubtle<T>(fn: () => Promise<T>): Promise<T> {
  const origCrypto = globalThis.crypto
  try {
    Object.defineProperty(globalThis, 'crypto', {
      value: { getRandomValues: origCrypto.getRandomValues.bind(origCrypto) },
      configurable: true
    })
    return await fn()
  } finally {
    Object.defineProperty(globalThis, 'crypto', {
      value: origCrypto,
      configurable: true
    })
  }
}

describe('CrossPlatformCryptoProvider (Hermes native crypto acceleration & fallback)', () => {
  afterEach(() => {
    registerCrossPlatformCryptoProvider(null)
  })

  it('uses registered native PBKDF2 provider when crypto.subtle is unavailable', async () => {
    const nativePbkdf2 = vi.fn(
      async (password: string, saltBytes: Uint8Array, iterations: number, keyByteLength: number) =>
        new Uint8Array(
          nodeCrypto.pbkdf2Sync(
            Buffer.from(password, 'utf8'),
            Buffer.from(saltBytes),
            iterations,
            keyByteLength,
            'sha256'
          )
        )
    )
    registerCrossPlatformCryptoProvider({ pbkdf2Sha256: nativePbkdf2 })

    const password = 'BaiShou-Native-PBKDF2-中文😀'
    const salt = new Uint8Array(nodeCrypto.randomBytes(32))
    const expectedHex = nodeCrypto
      .pbkdf2Sync(Buffer.from(password, 'utf8'), Buffer.from(salt), 210_000, 32, 'sha256')
      .toString('hex')

    const actual = await withHermesLikeNoSubtle(() =>
      pbkdf2Sha256CrossPlatform(password, salt, 210_000, 32)
    )

    expect(nativePbkdf2).toHaveBeenCalledTimes(1)
    expect(bytesToHex(actual)).toBe(expectedHex)
  })

  it('falls back to pure JS PBKDF2 when native provider returns null or throws', async () => {
    const salt = new Uint8Array(nodeCrypto.randomBytes(16))
    const expectedHex = nodeCrypto
      .pbkdf2Sync(Buffer.from('FallbackPwd!2026', 'utf8'), Buffer.from(salt), 1000, 32, 'sha256')
      .toString('hex')

    const nullProvider = vi.fn(async () => null)
    registerCrossPlatformCryptoProvider({ pbkdf2Sha256: nullProvider })
    const resFromNull = await withHermesLikeNoSubtle(() =>
      pbkdf2Sha256CrossPlatform('FallbackPwd!2026', salt, 1000, 32)
    )
    expect(nullProvider).toHaveBeenCalledTimes(1)
    expect(bytesToHex(resFromNull)).toBe(expectedHex)

    const throwingProvider = vi.fn(async () => {
      throw new Error('native pbkdf2 unavailable')
    })
    registerCrossPlatformCryptoProvider({ pbkdf2Sha256: throwingProvider })
    const resFromThrow = await withHermesLikeNoSubtle(() =>
      pbkdf2Sha256CrossPlatform('FallbackPwd!2026', salt, 1000, 32)
    )
    expect(throwingProvider).toHaveBeenCalledTimes(1)
    expect(bytesToHex(resFromThrow)).toBe(expectedHex)
  })

  it('uses native AES-256-GCM provider and does NOT swallow decryption auth errors', async () => {
    const dek = new Uint8Array(nodeCrypto.randomBytes(32))
    const iv = new Uint8Array(nodeCrypto.randomBytes(12))
    const plain = new TextEncoder().encode('Hello Native AES-GCM')

    const nativeEncrypt = vi.fn(async (k: Uint8Array, n: Uint8Array, p: Uint8Array) => {
      const cipher = nodeCrypto.createCipheriv('aes-256-gcm', k, n)
      return new Uint8Array(Buffer.concat([cipher.update(p), cipher.final(), cipher.getAuthTag()]))
    })
    const nativeDecrypt = vi.fn(async (k: Uint8Array, n: Uint8Array, c: Uint8Array) => {
      const body = c.subarray(0, c.length - 16)
      const tag = c.subarray(c.length - 16)
      const decipher = nodeCrypto.createDecipheriv('aes-256-gcm', k, n)
      decipher.setAuthTag(tag)
      return new Uint8Array(Buffer.concat([decipher.update(body), decipher.final()]))
    })

    registerCrossPlatformCryptoProvider({
      aes256GcmEncrypt: nativeEncrypt,
      aes256GcmDecrypt: nativeDecrypt
    })

    await withHermesLikeNoSubtle(async () => {
      const encrypted = await aes256GcmEncryptCrossPlatform(dek, iv, plain)
      expect(nativeEncrypt).toHaveBeenCalledTimes(1)
      expect(encrypted).toEqual(aes256GcmEncryptPure(dek, iv, plain))

      const decrypted = await aes256GcmDecryptCrossPlatform(dek, iv, encrypted)
      expect(nativeDecrypt).toHaveBeenCalledTimes(1)
      expect(new TextDecoder().decode(decrypted)).toBe('Hello Native AES-GCM')

      const tampered = new Uint8Array(encrypted)
      tampered[tampered.length - 1] = (tampered[tampered.length - 1] ?? 0) ^ 0xff
      await expect(aes256GcmDecryptCrossPlatform(dek, iv, tampered)).rejects.toThrow()
      expect(nativeDecrypt).toHaveBeenCalledTimes(2)
    })
  })

  it('falls back to pure JS AES-256-GCM encrypt when native encrypt throws', async () => {
    const dek = new Uint8Array(nodeCrypto.randomBytes(32))
    const iv = new Uint8Array(nodeCrypto.randomBytes(12))
    const plain = new TextEncoder().encode('Encrypt Fallback Sample')

    const failingEncrypt = vi.fn(async () => {
      throw new Error('native aes failed')
    })
    registerCrossPlatformCryptoProvider({ aes256GcmEncrypt: failingEncrypt })

    const encrypted = await withHermesLikeNoSubtle(() =>
      aes256GcmEncryptCrossPlatform(dek, iv, plain)
    )
    expect(failingEncrypt).toHaveBeenCalledTimes(1)
    expect(encrypted).toEqual(aes256GcmEncryptPure(dek, iv, plain))
  })

  it('completes full E2EE envelope create & unlock flow through native provider', async () => {
    const nativePbkdf2 = vi.fn(
      async (password: string, saltBytes: Uint8Array, iterations: number, keyByteLength: number) =>
        new Uint8Array(
          nodeCrypto.pbkdf2Sync(
            Buffer.from(password, 'utf8'),
            Buffer.from(saltBytes),
            iterations,
            keyByteLength,
            'sha256'
          )
        )
    )
    registerCrossPlatformCryptoProvider({ pbkdf2Sha256: nativePbkdf2 })

    await withHermesLikeNoSubtle(async () => {
      const created = await createMasterKeyEnvelope({
        masterPassword: 'Alice-Master-Pwd-2026!',
        iterations: 210_000
      })
      const unlocked = await unlockEnvelopeWithMasterPassword(
        {
          ...created.request,
          keyVersion: 1,
          updatedAt: '2026-11-24T00:00:00.000Z'
        },
        'Alice-Master-Pwd-2026!'
      )
      expect(unlocked.dekHex).toBe(created.dekHex)
      expect(nativePbkdf2).toHaveBeenCalledTimes(2)
    })
  })
})
