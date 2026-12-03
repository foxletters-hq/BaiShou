import * as nodeCrypto from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  aes256GcmEncryptPure,
  bytesToBase64,
  bytesToHex,
  registerCrossPlatformCryptoProvider
} from '@baishou/shared'
import {
  createMobileNativeCryptoProvider,
  type MobileNativeCryptoDeps
} from '../mobile-native-crypto'

function createNodeBackedAesDeps() {
  const importAesKey = vi.fn(async (keyBase64: string) => ({
    rawKey: Buffer.from(keyBase64, 'base64')
  }))
  const aesEncryptAsync = vi.fn(
    async (
      plaintext: Uint8Array,
      key: { rawKey?: Buffer },
      options: { nonce: { bytes: string }; tagLength: 16 }
    ) => {
      const iv = Buffer.from(options.nonce.bytes, 'base64')
      const cipher = nodeCrypto.createCipheriv('aes-256-gcm', key.rawKey!, iv)
      const combined = new Uint8Array(
        Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()])
      )
      return {
        async ciphertext() {
          return combined
        }
      }
    }
  )
  const sealedDataFromParts = vi.fn(
    (ivBase64: string, ciphertextWithTag: Uint8Array, tagLength: number) => ({
      ivBase64,
      ciphertextWithTag,
      tagLength,
      async ciphertext() {
        return ciphertextWithTag
      }
    })
  )
  const aesDecryptAsync = vi.fn(
    async (
      sealed: { ivBase64?: string; ciphertextWithTag?: Uint8Array; tagLength?: number },
      key: { rawKey?: Buffer }
    ) => {
      const iv = Buffer.from(sealed.ivBase64!, 'base64')
      const full = sealed.ciphertextWithTag!
      const body = full.subarray(0, full.length - 16)
      const tag = full.subarray(full.length - 16)
      const decipher = nodeCrypto.createDecipheriv('aes-256-gcm', key.rawKey!, iv)
      decipher.setAuthTag(tag)
      return new Uint8Array(Buffer.concat([decipher.update(body), decipher.final()]))
    }
  )
  return { importAesKey, aesEncryptAsync, sealedDataFromParts, aesDecryptAsync }
}

describe('createMobileNativeCryptoProvider', () => {
  afterEach(() => {
    registerCrossPlatformCryptoProvider(null)
  })

  it('delegates PBKDF2-SHA256 to native bridge with exact subarray salt bytes and decodes result', async () => {
    const pbkdf2Sha256Base64 = vi.fn(
      async (password: string, saltBase64: string, iterations: number, keyByteLength: number) =>
        nodeCrypto
          .pbkdf2Sync(
            Buffer.from(password, 'utf8'),
            Buffer.from(saltBase64, 'base64'),
            iterations,
            keyByteLength,
            'sha256'
          )
          .toString('base64')
    )

    const provider = createMobileNativeCryptoProvider({
      isPbkdf2Available: () => true,
      pbkdf2Sha256Base64
    })

    const backing = new Uint8Array(48)
    for (let i = 0; i < backing.length; i++) backing[i] = i
    const saltSubarray = backing.subarray(7, 39)

    const derived = await provider.pbkdf2Sha256!('AlicePwd-中文😀', saltSubarray, 210_000, 32)
    expect(derived).toBeInstanceOf(Uint8Array)
    expect(pbkdf2Sha256Base64).toHaveBeenCalledWith(
      'AlicePwd-中文😀',
      bytesToBase64(saltSubarray),
      210_000,
      32
    )

    const expected = nodeCrypto.pbkdf2Sync(
      Buffer.from('AlicePwd-中文😀', 'utf8'),
      Buffer.from(saltSubarray),
      210_000,
      32,
      'sha256'
    )
    expect(bytesToHex(derived!)).toBe(expected.toString('hex'))
  })

  it('returns null for PBKDF2 on legacy APK without native pbkdf2Sha256Async', async () => {
    const pbkdf2Sha256Base64 = vi.fn()
    const provider = createMobileNativeCryptoProvider({
      isPbkdf2Available: () => false,
      pbkdf2Sha256Base64
    })

    const derived = await provider.pbkdf2Sha256!('AnyPwd123', new Uint8Array(32), 210_000, 32)
    expect(derived).toBeNull()
    expect(pbkdf2Sha256Base64).not.toHaveBeenCalled()
  })

  it('caches imported AES key across calls, handles subarray & empty plaintext, and rejects invalid tag', async () => {
    const aesDeps = createNodeBackedAesDeps()
    const deps: MobileNativeCryptoDeps = {
      isPbkdf2Available: () => false,
      pbkdf2Sha256Base64: vi.fn(),
      importAesKey: aesDeps.importAesKey as MobileNativeCryptoDeps['importAesKey'],
      aesEncryptAsync: aesDeps.aesEncryptAsync as MobileNativeCryptoDeps['aesEncryptAsync'],
      aesDecryptAsync: aesDeps.aesDecryptAsync as MobileNativeCryptoDeps['aesDecryptAsync'],
      sealedDataFromParts:
        aesDeps.sealedDataFromParts as MobileNativeCryptoDeps['sealedDataFromParts']
    }
    const provider = createMobileNativeCryptoProvider(deps)

    const dek1 = new Uint8Array(nodeCrypto.randomBytes(32))
    const dek2 = new Uint8Array(nodeCrypto.randomBytes(32))
    const iv = new Uint8Array(nodeCrypto.randomBytes(12))

    // 1. Subarray plaintext
    const bigBacking = new Uint8Array(nodeCrypto.randomBytes(100))
    const plainSub = bigBacking.subarray(11, 77)
    const enc1 = await provider.aes256GcmEncrypt!(dek1, iv, plainSub)
    expect(enc1).toEqual(aes256GcmEncryptPure(dek1, iv, plainSub))

    // Ensure exact standalone Uint8Array was passed to native
    const passedPlain = aesDeps.aesEncryptAsync.mock.calls[0]![0]!
    expect(passedPlain.byteOffset).toBe(0)
    expect(passedPlain.byteLength).toBe(plainSub.byteLength)

    // 2. Same key reuses cached native AES key + supports empty 0-byte payload
    const encEmpty = await provider.aes256GcmEncrypt!(dek1, iv, new Uint8Array(0))
    expect(encEmpty).toEqual(aes256GcmEncryptPure(dek1, iv, new Uint8Array(0)))
    expect(aesDeps.importAesKey).toHaveBeenCalledTimes(1)

    const dec1 = await provider.aes256GcmDecrypt!(dek1, iv, enc1!)
    expect(dec1).toEqual(plainSub)
    expect(aesDeps.importAesKey).toHaveBeenCalledTimes(1)

    // 3. Different key re-imports
    const enc2 = await provider.aes256GcmEncrypt!(dek2, iv, plainSub)
    expect(enc2).toEqual(aes256GcmEncryptPure(dek2, iv, plainSub))
    expect(aesDeps.importAesKey).toHaveBeenCalledTimes(2)

    // 4. Short ciphertext & tampered tag throw directly
    await expect(provider.aes256GcmDecrypt!(dek1, iv, new Uint8Array(15))).rejects.toThrow(
      /authentication tag/i
    )
    const tampered = new Uint8Array(enc1!)
    tampered[0] = (tampered[0] ?? 0) ^ 1
    await expect(provider.aes256GcmDecrypt!(dek1, iv, tampered)).rejects.toThrow()
  })

  it('uses native SHA-256 only for buffers >= 4KB and returns null for small payloads', async () => {
    const digestSha256 = vi.fn(async (data: Uint8Array) => {
      const buf = nodeCrypto.createHash('sha256').update(data).digest()
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
    })
    const provider = createMobileNativeCryptoProvider({
      isPbkdf2Available: () => false,
      pbkdf2Sha256Base64: vi.fn(),
      digestSha256
    })

    const small = new Uint8Array(128).fill(7)
    expect(await provider.sha256HexAsync!(small)).toBeNull()
    expect(digestSha256).not.toHaveBeenCalled()

    const backing = new Uint8Array(nodeCrypto.randomBytes(5000))
    const largeSub = backing.subarray(17, 4500)
    const hex = await provider.sha256HexAsync!(largeSub)
    expect(digestSha256).toHaveBeenCalledTimes(1)
    expect(hex).toBe(nodeCrypto.createHash('sha256').update(largeSub).digest('hex'))
  })
})
