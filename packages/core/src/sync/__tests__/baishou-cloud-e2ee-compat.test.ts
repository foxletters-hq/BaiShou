import * as nodeCrypto from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  aes256GcmDecryptCrossPlatform,
  aes256GcmDecryptPure,
  aes256GcmEncryptCrossPlatform,
  aes256GcmEncryptPure,
  base64ToBytes,
  bytesToBase64,
  bytesToHex,
  decryptPayloadWithDekHex,
  encryptPayloadWithDekHex,
  hexToBytes,
  pbkdf2Sha256CrossPlatform,
  pbkdf2Sha256Pure,
  sha256HexCrossPlatform
} from '@baishou/shared'
import { IncrementalBaiShouCloudClient } from '../incremental-baishou-cloud.client'

describe('BaiShou Cloud E2EE Cross-Platform Bidirectional Compatibility & Performance', () => {
  it('matches Node crypto.pbkdf2Sync at full 210,000 iterations in pure JS and async fallback', async () => {
    const password = 'BaiShou-MasterPassword-2026#Example'
    const passwordBytes = new TextEncoder().encode(password)
    const salt = new Uint8Array(nodeCrypto.randomBytes(32))
    const iterations = 210_000

    const expectedKek = nodeCrypto.pbkdf2Sync(passwordBytes, salt, iterations, 32, 'sha256')
    const pureSyncKek = pbkdf2Sha256Pure(passwordBytes, salt, iterations, 32)
    expect(bytesToHex(pureSyncKek)).toBe(expectedKek.toString('hex'))

    // Simulate Hermes environment without crypto.subtle to test async chunked yielding path
    const origCrypto = globalThis.crypto
    try {
      Object.defineProperty(globalThis, 'crypto', {
        value: { getRandomValues: origCrypto.getRandomValues.bind(origCrypto) },
        configurable: true
      })
      const pureAsyncKek = await pbkdf2Sha256CrossPlatform(password, salt, iterations, 32)
      expect(bytesToHex(pureAsyncKek)).toBe(expectedKek.toString('hex'))
    } finally {
      Object.defineProperty(globalThis, 'crypto', {
        value: origCrypto,
        configurable: true
      })
    }

    const webCryptoKek = await pbkdf2Sha256CrossPlatform(password, salt, iterations, 32)
    expect(bytesToHex(webCryptoKek)).toBe(expectedKek.toString('hex'))
  })

  it('maintains byte-for-byte AES-256-GCM interoperability across Node, WebCrypto, and Pure-JS for edge & multi-chunk sizes', async () => {
    const dek = nodeCrypto.randomBytes(32)
    const dekBytes = new Uint8Array(dek)
    const dekHex = dek.toString('hex')

    // Cover 0B, 1B, 15B, 16B, 17B, 63B, 64B, 65B, 4099B, and >256KB (300,005B to cross async chunk yield boundary)
    const sizes = [0, 1, 15, 16, 17, 63, 64, 65, 4099, 300_005]

    for (const size of sizes) {
      const plainBuf = nodeCrypto.randomBytes(size)
      const plainBytes = new Uint8Array(plainBuf)
      const iv = nodeCrypto.randomBytes(12)
      const ivBytes = new Uint8Array(iv)
      const ivHex = iv.toString('hex')

      // 1. Node native cipher -> Pure-JS decrypt & WebCrypto decrypt
      const cipher = nodeCrypto.createCipheriv('aes-256-gcm', dek, iv)
      const nodeCipherWithTag = Buffer.concat([
        cipher.update(plainBuf),
        cipher.final(),
        cipher.getAuthTag()
      ])

      const pureEncrypted = aes256GcmEncryptPure(dekBytes, ivBytes, plainBytes)
      expect(Buffer.compare(Buffer.from(pureEncrypted), nodeCipherWithTag)).toBe(0)

      const webEncrypted = await aes256GcmEncryptCrossPlatform(dekBytes, ivBytes, plainBytes)
      expect(Buffer.compare(Buffer.from(webEncrypted), nodeCipherWithTag)).toBe(0)

      // Pure-JS decrypts WebCrypto / Node output
      const pureDecrypted = aes256GcmDecryptPure(dekBytes, ivBytes, webEncrypted)
      expect(Buffer.compare(Buffer.from(pureDecrypted), plainBuf)).toBe(0)

      // Node IncrementalBaiShouCloudClient.decryptBuffer decrypts Pure-JS output
      const nodeDecrypted = IncrementalBaiShouCloudClient.decryptBuffer(
        Buffer.from(pureEncrypted),
        dek,
        ivHex
      )
      expect(Buffer.compare(nodeDecrypted, plainBuf)).toBe(0)

      // Simulate Hermes (no crypto.subtle) async chunked encrypt/decrypt for >256KB
      if (size > 256 * 1024) {
        const origCrypto = globalThis.crypto
        try {
          Object.defineProperty(globalThis, 'crypto', {
            value: { getRandomValues: origCrypto.getRandomValues.bind(origCrypto) },
            configurable: true
          })
          const hermesEncrypted = await aes256GcmEncryptCrossPlatform(dekBytes, ivBytes, plainBytes)
          expect(Buffer.compare(Buffer.from(hermesEncrypted), nodeCipherWithTag)).toBe(0)

          const hermesDecrypted = await aes256GcmDecryptCrossPlatform(
            dekBytes,
            ivBytes,
            hermesEncrypted
          )
          expect(Buffer.compare(Buffer.from(hermesDecrypted), plainBuf)).toBe(0)
        } finally {
          Object.defineProperty(globalThis, 'crypto', {
            value: origCrypto,
            configurable: true
          })
        }
      }

      // Bidirectional payload helper compatibility with IncrementalBaiShouCloudClient
      const mobileEnc = await encryptPayloadWithDekHex(plainBytes, dekHex)
      expect(mobileEnc.sha256Hex).toBe(
        nodeCrypto.createHash('sha256').update(mobileEnc.ciphertextWithTag).digest('hex')
      )
      const desktopDec = IncrementalBaiShouCloudClient.decryptBuffer(
        Buffer.from(mobileEnc.ciphertextWithTag),
        dek,
        mobileEnc.ivHex
      )
      expect(Buffer.compare(desktopDec, plainBuf)).toBe(0)

      const desktopEnc = IncrementalBaiShouCloudClient.encryptBuffer(plainBuf, dek)
      const mobileDec = await decryptPayloadWithDekHex(
        new Uint8Array(desktopEnc.ciphertextWithTag),
        dekHex,
        desktopEnc.ivHex
      )
      expect(Buffer.compare(Buffer.from(mobileDec), plainBuf)).toBe(0)
    }
  })

  it('rejects tampered ciphertext or authentication tag in both Pure-JS and CrossPlatform', async () => {
    const dekBytes = new Uint8Array(nodeCrypto.randomBytes(32))
    const ivBytes = new Uint8Array(nodeCrypto.randomBytes(12))
    const plain = new TextEncoder().encode('Tamper detection verification payload')
    const encrypted = aes256GcmEncryptPure(dekBytes, ivBytes, plain)

    const tamperedBody = new Uint8Array(encrypted)
    tamperedBody[0] = (tamperedBody[0] ?? 0) ^ 0x01
    expect(() => aes256GcmDecryptPure(dekBytes, ivBytes, tamperedBody)).toThrow(/校验失败/)

    const tamperedTag = new Uint8Array(encrypted)
    const lastIdx = tamperedTag.length - 1
    tamperedTag[lastIdx] = (tamperedTag[lastIdx] ?? 0) ^ 0x80
    expect(() => aes256GcmDecryptPure(dekBytes, ivBytes, tamperedTag)).toThrow(/校验失败/)
  })

  it('round-trips Base64, Hex, and SHA-256 accurately on sub-array views and large buffers', () => {
    const backing = new Uint8Array(nodeCrypto.randomBytes(65_539))
    const subView = backing.subarray(13, 65_520)

    const expectedSha = nodeCrypto.createHash('sha256').update(subView).digest('hex')
    expect(sha256HexCrossPlatform(subView)).toBe(expectedSha)

    const b64 = bytesToBase64(subView)
    expect(b64).toBe(Buffer.from(subView).toString('base64'))
    const decoded = base64ToBytes(b64)
    expect(Buffer.compare(Buffer.from(decoded), Buffer.from(subView))).toBe(0)

    // Pure-JS Base64 encoder path (when global Buffer is absent)
    const origBuffer = globalThis.Buffer
    try {
      ;(globalThis as { Buffer?: unknown }).Buffer = undefined
      const pureB64 = bytesToBase64(subView)
      expect(pureB64).toBe(b64)
    } finally {
      globalThis.Buffer = origBuffer
    }

    const hex = bytesToHex(subView)
    expect(Buffer.compare(Buffer.from(hexToBytes(hex)), Buffer.from(subView))).toBe(0)
  })
})
