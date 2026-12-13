import { pbkdf2Sha256Pure, pbkdf2Sha256PureAsync, sha256Pure } from '../utils/sha256-pure'
import { logger } from '../utils/logger'
import {
  computeAes256GcmTagFromGhash,
  gctrProcessSliceInto,
  ghashUpdateSlice,
  initAes256GcmPureContext
} from './baishou-cloud-aes256-pure.util'
import {
  getCrossPlatformCryptoProvider,
  registerCrossPlatformCryptoProvider,
  type CrossPlatformCryptoProvider
} from './baishou-cloud-crypto-provider'

export {
  pbkdf2Sha256Pure,
  pbkdf2Sha256PureAsync,
  registerCrossPlatformCryptoProvider,
  type CrossPlatformCryptoProvider
}

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const HEX_TABLE: string[] = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'))
const BASE64_DECODE_TABLE = new Int16Array(128).fill(-1)
for (let i = 0; i < BASE64_CHARS.length; i++) {
  BASE64_DECODE_TABLE[BASE64_CHARS.charCodeAt(i)] = i
}

/** 异步纯 JS AES-GCM 退避粒度：每 256 KB 让出一次事件循环 */
const AES_GCM_ASYNC_CHUNK_BYTES = 256 * 1024

interface MinimalNodeCrypto {
  createHash?: (algorithm: string) => {
    update: (data: Uint8Array) => { digest: (encoding: 'hex') => string }
  }
}

let cachedNodeCryptoResolved = false
let cachedNodeCrypto: MinimalNodeCrypto | null = null

function getOptionalNodeCrypto(): MinimalNodeCrypto | null {
  if (cachedNodeCryptoResolved) return cachedNodeCrypto
  cachedNodeCryptoResolved = true
  try {
    const proc = (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } })
      .process
    if (typeof proc?.getBuiltinModule === 'function') {
      cachedNodeCrypto = (proc.getBuiltinModule('node:crypto') as MinimalNodeCrypto | null) ?? null
    }
  } catch {
    cachedNodeCrypto = null
  }
  return cachedNodeCrypto
}

function yieldMacrotask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

export function bytesToHex(bytes: Uint8Array): string {
  const len = bytes.length
  if (len === 0) return ''
  if (len <= 4096) {
    let out = ''
    for (let i = 0; i < len; i++) {
      out += HEX_TABLE[bytes[i]!]!
    }
    return out
  }
  const parts: string[] = []
  for (let offset = 0; offset < len; offset += 4096) {
    const end = Math.min(len, offset + 4096)
    let chunk = ''
    for (let i = offset; i < end; i++) {
      chunk += HEX_TABLE[bytes[i]!]!
    }
    parts.push(chunk)
  }
  return parts.join('')
}

function hexCharToNibble(code: number): number {
  if (code >= 48 && code <= 57) return code - 48
  if (code >= 97 && code <= 102) return code - 87
  if (code >= 65 && code <= 70) return code - 55
  return -1
}

export function hexToBytes(hex: string): Uint8Array {
  const trimmed = hex.trim()
  if (trimmed.length % 2 !== 0) {
    throw new Error('无效的十六进制字符串格式')
  }
  const out = new Uint8Array(trimmed.length / 2)
  for (let i = 0; i < out.length; i++) {
    const hi = hexCharToNibble(trimmed.charCodeAt(i * 2))
    const lo = hexCharToNibble(trimmed.charCodeAt(i * 2 + 1))
    if (hi < 0 || lo < 0) {
      throw new Error('无效的十六进制字符串格式')
    }
    out[i] = (hi << 4) | lo
  }
  return out
}

export function bytesToBase64(bytes: Uint8Array): string {
  const len = bytes.length
  if (len === 0) return ''

  const Buf = (
    globalThis as {
      Buffer?: {
        from?: (
          buf: ArrayBufferLike,
          byteOffset: number,
          byteLength: number
        ) => { toString: (enc: 'base64') => string }
      }
    }
  ).Buffer
  if (typeof Buf?.from === 'function') {
    return Buf.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')
  }

  const chunkTriplets = 8192 * 3
  const parts: string[] = []
  for (let chunkStart = 0; chunkStart < len; chunkStart += chunkTriplets) {
    const chunkEnd = Math.min(len, chunkStart + chunkTriplets)
    let segment = ''
    let i = chunkStart
    const fullTripletEnd = chunkEnd - ((chunkEnd - chunkStart) % 3)
    for (; i < fullTripletEnd; i += 3) {
      const triple = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!
      segment +=
        BASE64_CHARS[(triple >>> 18) & 0x3f]! +
        BASE64_CHARS[(triple >>> 12) & 0x3f]! +
        BASE64_CHARS[(triple >>> 6) & 0x3f]! +
        BASE64_CHARS[triple & 0x3f]!
    }
    if (i < chunkEnd) {
      const b0 = bytes[i]!
      const hasB1 = i + 1 < chunkEnd
      const b1 = hasB1 ? bytes[i + 1]! : 0
      const triple = (b0 << 16) | (b1 << 8)
      segment +=
        BASE64_CHARS[(triple >>> 18) & 0x3f]! +
        BASE64_CHARS[(triple >>> 12) & 0x3f]! +
        (hasB1 ? BASE64_CHARS[(triple >>> 6) & 0x3f]! : '=') +
        '='
    }
    parts.push(segment)
  }
  return parts.length === 1 ? parts[0]! : parts.join('')
}

function hasAsciiWhitespace(str: string): boolean {
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i)
    if (c <= 32 || c === 160) return true
  }
  return false
}

export function base64ToBytes(base64: string): Uint8Array {
  const clean = hasAsciiWhitespace(base64) ? base64.replace(/[\r\n\s]/g, '') : base64
  const len = clean.length
  if (len === 0) return new Uint8Array(0)
  if ((len & 3) !== 0) {
    throw new Error('无效的 Base64 密文编码长度')
  }
  const pad = clean.charCodeAt(len - 1) === 61 ? (clean.charCodeAt(len - 2) === 61 ? 2 : 1) : 0
  const out = new Uint8Array((len * 3) / 4 - pad)
  let outIdx = 0
  const mainEnd = pad > 0 ? len - 4 : len

  for (let i = 0; i < mainEnd; i += 4) {
    const k0 = clean.charCodeAt(i)
    const k1 = clean.charCodeAt(i + 1)
    const k2 = clean.charCodeAt(i + 2)
    const k3 = clean.charCodeAt(i + 3)
    const c0 = k0 < 128 ? BASE64_DECODE_TABLE[k0]! : -1
    const c1 = k1 < 128 ? BASE64_DECODE_TABLE[k1]! : -1
    const c2 = k2 < 128 ? BASE64_DECODE_TABLE[k2]! : -1
    const c3 = k3 < 128 ? BASE64_DECODE_TABLE[k3]! : -1
    if ((c0 | c1 | c2 | c3) < 0) {
      throw new Error('无效的 Base64 字符')
    }
    const triple = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3
    out[outIdx++] = (triple >>> 16) & 0xff
    out[outIdx++] = (triple >>> 8) & 0xff
    out[outIdx++] = triple & 0xff
  }

  if (pad > 0) {
    const i = len - 4
    const k0 = clean.charCodeAt(i)
    const k1 = clean.charCodeAt(i + 1)
    const k2 = clean.charCodeAt(i + 2)
    const c0 = k0 < 128 ? BASE64_DECODE_TABLE[k0]! : -1
    const c1 = k1 < 128 ? BASE64_DECODE_TABLE[k1]! : -1
    const c2 = pad === 2 ? 0 : k2 < 128 ? BASE64_DECODE_TABLE[k2]! : -1
    if ((c0 | c1 | c2) < 0) {
      throw new Error('无效的 Base64 字符')
    }
    const triple = (c0 << 18) | (c1 << 12) | (c2 << 6)
    out[outIdx++] = (triple >>> 16) & 0xff
    if (pad === 1) {
      out[outIdx++] = (triple >>> 8) & 0xff
    }
  }

  return out
}

export function sha256HexCrossPlatform(bytes: Uint8Array): string {
  const nodeCrypto = getOptionalNodeCrypto()
  if (typeof nodeCrypto?.createHash === 'function') {
    return nodeCrypto.createHash('sha256').update(bytes).digest('hex')
  }
  return bytesToHex(sha256Pure(bytes))
}

export async function sha256HexAsyncCrossPlatform(bytes: Uint8Array): Promise<string> {
  const nodeCrypto = getOptionalNodeCrypto()
  if (typeof nodeCrypto?.createHash === 'function') {
    return nodeCrypto.createHash('sha256').update(bytes).digest('hex')
  }
  if (typeof globalThis.crypto?.subtle?.digest === 'function') {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', toBufferSource(bytes))
    return bytesToHex(new Uint8Array(digest))
  }
  const nativeSha256 = getCrossPlatformCryptoProvider()?.sha256HexAsync
  if (typeof nativeSha256 === 'function') {
    try {
      const hex = await nativeSha256(bytes)
      if (typeof hex === 'string' && hex.length === 64) {
        return hex
      }
    } catch (err) {
      logger.warn(
        '[BaiShouCloud] 原生 SHA-256 计算失败，回退纯 JS 实现',
        err instanceof Error ? err : String(err)
      )
    }
  }
  return bytesToHex(sha256Pure(bytes))
}

export function randomBytesCrossPlatform(length: number): Uint8Array {
  const out = new Uint8Array(length)
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(out)
    return out
  }
  throw new Error('当前运行时缺少安全随机数生成器 crypto.getRandomValues')
}

function getSubtleCrypto(): SubtleCrypto | null {
  if (typeof globalThis.crypto?.subtle?.importKey === 'function') {
    return globalThis.crypto.subtle
  }
  return null
}

/**
 * 转换为 WebCrypto `BufferSource`：当底层已是 `ArrayBuffer` 时直接返回零拷贝视图，避免整块内存复制。
 */
function toBufferSource(bytes: Uint8Array): BufferSource {
  if (bytes.buffer instanceof ArrayBuffer) {
    if (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) {
      return bytes.buffer
    }
    return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  }
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy.buffer
}

export async function pbkdf2Sha256CrossPlatform(
  password: string,
  saltBytes: Uint8Array,
  iterations: number,
  keyByteLength = 32
): Promise<Uint8Array> {
  if (iterations < 1) {
    throw new Error('PBKDF2 iterations must be >= 1')
  }
  const subtle = getSubtleCrypto()
  if (subtle) {
    const passwordBytes = new TextEncoder().encode(password)
    const baseKey = await subtle.importKey('raw', toBufferSource(passwordBytes), 'PBKDF2', false, [
      'deriveBits'
    ])
    const bits = await subtle.deriveBits(
      {
        name: 'PBKDF2',
        hash: 'SHA-256',
        salt: toBufferSource(saltBytes),
        iterations
      },
      baseKey,
      keyByteLength * 8
    )
    return new Uint8Array(bits)
  }
  const nativePbkdf2 = getCrossPlatformCryptoProvider()?.pbkdf2Sha256
  if (typeof nativePbkdf2 === 'function') {
    try {
      const derived = await nativePbkdf2(password, saltBytes, iterations, keyByteLength)
      if (derived instanceof Uint8Array && derived.byteLength === keyByteLength) {
        return derived
      }
    } catch (err) {
      logger.warn(
        '[BaiShouCloud] 原生 PBKDF2-SHA256 派生失败，回退纯 JS 实现',
        err instanceof Error ? err : String(err)
      )
    }
  }
  const passwordBytes = new TextEncoder().encode(password)
  return pbkdf2Sha256PureAsync(passwordBytes, saltBytes, iterations, keyByteLength)
}

function assertConstantTimeTagMatch(receivedTag: Uint8Array, expectedTag: Uint8Array): void {
  let diff = 0
  for (let i = 0; i < 16; i++) {
    diff |= receivedTag[i]! ^ expectedTag[i]!
  }
  if (diff !== 0) {
    throw new Error('AES-256-GCM 认证标签校验失败：密钥不匹配或密文已被篡改')
  }
}

/** 纯 JS AES-256-GCM 加密（输出 `ciphertext || 16-byte authTag`，12 字节标准 IV） */
export function aes256GcmEncryptPure(
  keyBytes32: Uint8Array,
  nonceBytes12: Uint8Array,
  plaintext: Uint8Array
): Uint8Array {
  const ctx = initAes256GcmPureContext(keyBytes32, nonceBytes12)
  const out = new Uint8Array(plaintext.length + 16)
  const ksWords = new Uint32Array(4)

  gctrProcessSliceInto(
    ctx.rkWords,
    ctx.cb0,
    ctx.cb1,
    ctx.cb2,
    2,
    plaintext,
    0,
    plaintext.length,
    out,
    0,
    ksWords
  )

  const yWords = new Uint32Array(4)
  const ciphertext = out.subarray(0, plaintext.length)
  ghashUpdateSlice(yWords, ctx.hTable, ciphertext, 0, ciphertext.length)
  out.set(
    computeAes256GcmTagFromGhash(ctx, nonceBytes12, yWords, ciphertext.length),
    plaintext.length
  )
  return out
}

/** 纯 JS AES-256-GCM 解密与恒定时间 Tag 完整性验证（输入 `ciphertext || 16-byte authTag`） */
export function aes256GcmDecryptPure(
  keyBytes32: Uint8Array,
  nonceBytes12: Uint8Array,
  ciphertextWithTag: Uint8Array
): Uint8Array {
  if (ciphertextWithTag.length < 16) {
    throw new Error('AES-256-GCM 密文长度不足，缺少 16 字节认证标签')
  }
  const ctx = initAes256GcmPureContext(keyBytes32, nonceBytes12)
  const cipherLen = ciphertextWithTag.length - 16
  const ciphertext = ciphertextWithTag.subarray(0, cipherLen)
  const receivedTag = ciphertextWithTag.subarray(cipherLen)

  const yWords = new Uint32Array(4)
  ghashUpdateSlice(yWords, ctx.hTable, ciphertext, 0, cipherLen)
  assertConstantTimeTagMatch(
    receivedTag,
    computeAes256GcmTagFromGhash(ctx, nonceBytes12, yWords, cipherLen)
  )

  const out = new Uint8Array(cipherLen)
  const ksWords = new Uint32Array(4)
  gctrProcessSliceInto(
    ctx.rkWords,
    ctx.cb0,
    ctx.cb1,
    ctx.cb2,
    2,
    ciphertext,
    0,
    cipherLen,
    out,
    0,
    ksWords
  )
  return out
}

async function aes256GcmEncryptPureAsync(
  keyBytes32: Uint8Array,
  nonceBytes12: Uint8Array,
  plaintext: Uint8Array
): Promise<Uint8Array> {
  if (plaintext.length <= AES_GCM_ASYNC_CHUNK_BYTES) {
    return aes256GcmEncryptPure(keyBytes32, nonceBytes12, plaintext)
  }
  const ctx = initAes256GcmPureContext(keyBytes32, nonceBytes12)
  const out = new Uint8Array(plaintext.length + 16)
  const ciphertext = out.subarray(0, plaintext.length)
  const ksWords = new Uint32Array(4)
  const yWords = new Uint32Array(4)
  let counter = 2

  for (let offset = 0; offset < plaintext.length; offset += AES_GCM_ASYNC_CHUNK_BYTES) {
    const end = Math.min(plaintext.length, offset + AES_GCM_ASYNC_CHUNK_BYTES)
    counter = gctrProcessSliceInto(
      ctx.rkWords,
      ctx.cb0,
      ctx.cb1,
      ctx.cb2,
      counter,
      plaintext,
      offset,
      end,
      out,
      offset,
      ksWords
    )
    ghashUpdateSlice(yWords, ctx.hTable, ciphertext, offset, end)
    if (end < plaintext.length) {
      await yieldMacrotask()
    }
  }

  out.set(
    computeAes256GcmTagFromGhash(ctx, nonceBytes12, yWords, ciphertext.length),
    plaintext.length
  )
  return out
}

async function aes256GcmDecryptPureAsync(
  keyBytes32: Uint8Array,
  nonceBytes12: Uint8Array,
  ciphertextWithTag: Uint8Array
): Promise<Uint8Array> {
  if (ciphertextWithTag.length <= AES_GCM_ASYNC_CHUNK_BYTES + 16) {
    return aes256GcmDecryptPure(keyBytes32, nonceBytes12, ciphertextWithTag)
  }
  const ctx = initAes256GcmPureContext(keyBytes32, nonceBytes12)
  const cipherLen = ciphertextWithTag.length - 16
  const ciphertext = ciphertextWithTag.subarray(0, cipherLen)
  const receivedTag = ciphertextWithTag.subarray(cipherLen)

  const yWords = new Uint32Array(4)
  for (let offset = 0; offset < cipherLen; offset += AES_GCM_ASYNC_CHUNK_BYTES) {
    const end = Math.min(cipherLen, offset + AES_GCM_ASYNC_CHUNK_BYTES)
    ghashUpdateSlice(yWords, ctx.hTable, ciphertext, offset, end)
    if (end < cipherLen) {
      await yieldMacrotask()
    }
  }
  assertConstantTimeTagMatch(
    receivedTag,
    computeAes256GcmTagFromGhash(ctx, nonceBytes12, yWords, cipherLen)
  )

  const out = new Uint8Array(cipherLen)
  const ksWords = new Uint32Array(4)
  let counter = 2

  for (let offset = 0; offset < cipherLen; offset += AES_GCM_ASYNC_CHUNK_BYTES) {
    const end = Math.min(cipherLen, offset + AES_GCM_ASYNC_CHUNK_BYTES)
    counter = gctrProcessSliceInto(
      ctx.rkWords,
      ctx.cb0,
      ctx.cb1,
      ctx.cb2,
      counter,
      ciphertext,
      offset,
      end,
      out,
      offset,
      ksWords
    )
    if (end < cipherLen) {
      await yieldMacrotask()
    }
  }
  return out
}

let cachedAesKeyBytes: Uint8Array | null = null
let cachedAesCryptoKey: CryptoKey | null = null
let cachedAesSubtle: SubtleCrypto | null = null

async function getImportedAesGcmKey(
  subtle: SubtleCrypto,
  keyBytes32: Uint8Array
): Promise<CryptoKey> {
  if (
    cachedAesSubtle === subtle &&
    cachedAesCryptoKey &&
    cachedAesKeyBytes &&
    cachedAesKeyBytes.length === keyBytes32.length
  ) {
    let diff = 0
    for (let i = 0; i < keyBytes32.length; i++) {
      diff |= cachedAesKeyBytes[i]! ^ keyBytes32[i]!
    }
    if (diff === 0) {
      return cachedAesCryptoKey
    }
  }

  const keyCopy = new Uint8Array(keyBytes32)
  const imported = await subtle.importKey('raw', keyCopy.buffer, 'AES-GCM', false, [
    'encrypt',
    'decrypt'
  ])
  cachedAesSubtle = subtle
  cachedAesKeyBytes = keyCopy
  cachedAesCryptoKey = imported
  return imported
}

export async function aes256GcmEncryptCrossPlatform(
  keyBytes32: Uint8Array,
  nonceBytes12: Uint8Array,
  plaintext: Uint8Array
): Promise<Uint8Array> {
  const subtle = getSubtleCrypto()
  if (subtle) {
    const cryptoKey = await getImportedAesGcmKey(subtle, keyBytes32)
    const encrypted = await subtle.encrypt(
      { name: 'AES-GCM', iv: toBufferSource(nonceBytes12), tagLength: 128 },
      cryptoKey,
      toBufferSource(plaintext)
    )
    return new Uint8Array(encrypted)
  }
  const nativeEncrypt = getCrossPlatformCryptoProvider()?.aes256GcmEncrypt
  if (
    typeof nativeEncrypt === 'function' &&
    keyBytes32.byteLength === 32 &&
    nonceBytes12.byteLength === 12
  ) {
    try {
      const encrypted = await nativeEncrypt(keyBytes32, nonceBytes12, plaintext)
      if (encrypted instanceof Uint8Array && encrypted.byteLength === plaintext.byteLength + 16) {
        return encrypted
      }
    } catch (err) {
      logger.warn(
        '[BaiShouCloud] 原生 AES-256-GCM 加密失败，回退纯 JS 实现',
        err instanceof Error ? err : String(err)
      )
    }
  }
  return aes256GcmEncryptPureAsync(keyBytes32, nonceBytes12, plaintext)
}

export async function aes256GcmDecryptCrossPlatform(
  keyBytes32: Uint8Array,
  nonceBytes12: Uint8Array,
  ciphertextWithTag: Uint8Array
): Promise<Uint8Array> {
  const subtle = getSubtleCrypto()
  if (subtle) {
    const cryptoKey = await getImportedAesGcmKey(subtle, keyBytes32)
    const decrypted = await subtle.decrypt(
      { name: 'AES-GCM', iv: toBufferSource(nonceBytes12), tagLength: 128 },
      cryptoKey,
      toBufferSource(ciphertextWithTag)
    )
    return new Uint8Array(decrypted)
  }
  const nativeDecrypt = getCrossPlatformCryptoProvider()?.aes256GcmDecrypt
  if (typeof nativeDecrypt === 'function') {
    const decrypted = await nativeDecrypt(keyBytes32, nonceBytes12, ciphertextWithTag)
    if (decrypted instanceof Uint8Array) {
      return decrypted
    }
  }
  return aes256GcmDecryptPureAsync(keyBytes32, nonceBytes12, ciphertextWithTag)
}
