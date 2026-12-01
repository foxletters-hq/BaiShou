import * as nodeCrypto from 'node:crypto'
import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { getPbtParams } from '../../__tests__/pbt.helper'
import { md5HexCrossPlatform } from '../../utils/md5-pure.util'
import { pbkdf2Sha256Pure, sha256Pure } from '../../utils/sha256-pure'
import {
  aes256GcmDecryptPure,
  aes256GcmEncryptPure,
  base64ToBytes,
  bytesToBase64,
  bytesToHex,
  hexToBytes
} from '../baishou-cloud-aes-gcm.util'
import { formatRecoveryKey, parseRecoveryKeyToDekHex } from '../baishou-cloud-e2ee.util'

describe('BaiShou Cloud crypto & encoding (property-based)', () => {
  it('matches node:crypto aes-256-gcm byte-for-byte across arbitrary keys, nonces and payload lengths', () => {
    fc.assert(
      fc.property(
        fc.uint8Array({ minLength: 32, maxLength: 32 }),
        fc.uint8Array({ minLength: 12, maxLength: 12 }),
        fc.uint8Array({ minLength: 0, maxLength: 2048 }),
        (key, nonce, plaintext) => {
          const cipher = nodeCrypto.createCipheriv('aes-256-gcm', key, nonce)
          const nodeEncrypted = new Uint8Array(
            Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()])
          )

          const pureEncrypted = aes256GcmEncryptPure(key, nonce, plaintext)
          expect(pureEncrypted).toEqual(nodeEncrypted)

          const pureDecrypted = aes256GcmDecryptPure(key, nonce, pureEncrypted)
          expect(pureDecrypted).toEqual(plaintext)
        }
      ),
      getPbtParams()
    )
  })

  it('rejects any single-bit tamper in ciphertext or auth tag', () => {
    fc.assert(
      fc.property(
        fc.uint8Array({ minLength: 32, maxLength: 32 }),
        fc.uint8Array({ minLength: 12, maxLength: 12 }),
        fc.uint8Array({ minLength: 0, maxLength: 512 }),
        fc.integer({ min: 0, max: 527 }),
        fc.integer({ min: 0, max: 7 }),
        (key, nonce, plaintext, byteSeed, bitIdx) => {
          const encrypted = aes256GcmEncryptPure(key, nonce, plaintext)
          const tampered = new Uint8Array(encrypted)
          const targetIdx = byteSeed % tampered.length
          tampered[targetIdx] = tampered[targetIdx]! ^ (1 << bitIdx)

          expect(() => aes256GcmDecryptPure(key, nonce, tampered)).toThrow(/认证标签校验失败/)
        }
      ),
      getPbtParams()
    )
  })

  it('rejects decryption when key or nonce differs by any bit', () => {
    fc.assert(
      fc.property(
        fc.uint8Array({ minLength: 32, maxLength: 32 }),
        fc.uint8Array({ minLength: 12, maxLength: 12 }),
        fc.uint8Array({ minLength: 0, maxLength: 256 }),
        fc.boolean(),
        fc.integer({ min: 0, max: 31 }),
        fc.integer({ min: 0, max: 7 }),
        (key, nonce, plaintext, mutateKey, idxSeed, bitIdx) => {
          const encrypted = aes256GcmEncryptPure(key, nonce, plaintext)
          if (mutateKey) {
            const wrongKey = new Uint8Array(key)
            wrongKey[idxSeed % 32] = wrongKey[idxSeed % 32]! ^ (1 << bitIdx)
            expect(() => aes256GcmDecryptPure(wrongKey, nonce, encrypted)).toThrow(
              /认证标签校验失败/
            )
          } else {
            const wrongNonce = new Uint8Array(nonce)
            wrongNonce[idxSeed % 12] = wrongNonce[idxSeed % 12]! ^ (1 << bitIdx)
            expect(() => aes256GcmDecryptPure(key, wrongNonce, encrypted)).toThrow(
              /认证标签校验失败/
            )
          }
        }
      ),
      getPbtParams()
    )
  })

  it('matches node:crypto sha256 and md5 across arbitrary lengths including 55/56/64/128 block boundaries', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.uint8Array({ minLength: 0, maxLength: 512 }),
          fc
            .constantFrom(55, 56, 57, 63, 64, 65, 119, 120, 127, 128)
            .chain((len) => fc.uint8Array({ minLength: len, maxLength: len }))
        ),
        (bytes) => {
          const expectedSha = nodeCrypto.createHash('sha256').update(bytes).digest('hex')
          expect(bytesToHex(sha256Pure(bytes))).toBe(expectedSha)

          const expectedMd5 = nodeCrypto.createHash('md5').update(bytes).digest('hex')
          expect(md5HexCrossPlatform(bytes)).toBe(expectedMd5)
        }
      ),
      getPbtParams()
    )
  })

  it('matches node:crypto pbkdf2Sync(sha256) across arbitrary passwords, salts, small iterations and key lengths', () => {
    fc.assert(
      fc.property(
        fc.uint8Array({ minLength: 0, maxLength: 100 }),
        fc.uint8Array({ minLength: 0, maxLength: 64 }),
        fc.integer({ min: 1, max: 8 }),
        fc.integer({ min: 1, max: 96 }),
        (password, salt, iterations, keyLen) => {
          const expected = new Uint8Array(
            nodeCrypto.pbkdf2Sync(password, salt, iterations, keyLen, 'sha256')
          )
          const actual = pbkdf2Sha256Pure(password, salt, iterations, keyLen)
          expect(actual).toEqual(expected)
        }
      ),
      getPbtParams({ numRuns: 50 })
    )
  })

  it('round-trips bytesToHex/hexToBytes and bytesToBase64/base64ToBytes with whitespace tolerance', () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 0, maxLength: 512 }), (bytes) => {
        const hex = bytesToHex(bytes)
        expect(hexToBytes(hex)).toEqual(bytes)
        expect(hexToBytes(`  ${hex.toUpperCase()}  `)).toEqual(bytes)

        const b64 = bytesToBase64(bytes)
        expect(base64ToBytes(b64)).toEqual(bytes)
        const spaced = b64.length > 4 ? `${b64.slice(0, 4)}\r\n ${b64.slice(4)} ` : b64
        expect(base64ToBytes(spaced)).toEqual(bytes)
      }),
      getPbtParams()
    )
  })

  it('round-trips recovery key formatting and parsing across case and separator variations', () => {
    fc.assert(
      fc.property(
        fc.uint8Array({ minLength: 32, maxLength: 32 }),
        fc.constantFrom('-', ' ', '_', ' - '),
        fc.boolean(),
        (dekBytes, sep, lowerCase) => {
          const dekHex = bytesToHex(dekBytes)
          const formatted = formatRecoveryKey(dekHex)
          expect(formatted).toMatch(/^[0-9A-F]{8}(-[0-9A-F]{8}){7}$/)
          expect(parseRecoveryKeyToDekHex(formatted)).toBe(dekHex)

          const variant = (lowerCase ? formatted.toLowerCase() : formatted).replace(/-/g, sep)
          expect(parseRecoveryKeyToDekHex(`  ${variant}\n`)).toBe(dekHex)
        }
      ),
      getPbtParams()
    )
  })
})
