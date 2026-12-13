import * as ExpoCrypto from 'expo-crypto'
import { isNativePbkdf2Sha256Available, pbkdf2Sha256NativeAsync } from 'expo-baishou-server'
import {
  base64ToBytes,
  bytesToBase64,
  bytesToHex,
  registerCrossPlatformCryptoProvider,
  type CrossPlatformCryptoProvider
} from '@baishou/shared'

/** 小于该阈值的 SHA-256 直接留给纯 JS（微秒级），避免小数据跨原生桥接开销 */
const NATIVE_SHA256_MIN_BYTES = 4096

interface NativeAesKeyLike {
  readonly size?: number
}

interface NativeAesSealedDataLike {
  ciphertext(options?: { includeTag?: boolean; encoding?: 'bytes' }): Promise<Uint8Array>
}

export interface MobileNativeCryptoDeps {
  isPbkdf2Available: () => boolean
  pbkdf2Sha256Base64: (
    password: string,
    saltBase64: string,
    iterations: number,
    keyByteLength: number
  ) => Promise<string>
  importAesKey?: (keyBase64: string, encoding: 'base64') => Promise<NativeAesKeyLike>
  aesEncryptAsync?: (
    plaintext: Uint8Array,
    key: NativeAesKeyLike,
    options: { nonce: { bytes: string }; tagLength: 16 }
  ) => Promise<NativeAesSealedDataLike>
  aesDecryptAsync?: (
    sealed: NativeAesSealedDataLike,
    key: NativeAesKeyLike,
    options: { output: 'bytes' }
  ) => Promise<Uint8Array>
  sealedDataFromParts?: (
    ivBase64: string,
    ciphertextWithTag: Uint8Array,
    tagLength: number
  ) => NativeAesSealedDataLike
  digestSha256?: (data: Uint8Array) => Promise<ArrayBuffer>
}

function toExactUint8Array(bytes: Uint8Array): Uint8Array {
  if (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) {
    return bytes
  }
  return bytes.slice()
}

function constantTimeEquals32(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== 32 || b.byteLength !== 32) return false
  let diff = 0
  for (let i = 0; i < 32; i++) {
    diff |= a[i]! ^ b[i]!
  }
  return diff === 0
}

function createDefaultDeps(): MobileNativeCryptoDeps {
  const cryptoMod = ExpoCrypto as unknown as {
    AESEncryptionKey?: {
      import?: (keyBase64: string, encoding: 'base64') => Promise<NativeAesKeyLike>
    }
    AESSealedData?: {
      fromParts?: (
        ivBase64: string,
        ciphertextWithTag: Uint8Array,
        tagLength: number
      ) => NativeAesSealedDataLike
    }
    aesEncryptAsync?: MobileNativeCryptoDeps['aesEncryptAsync']
    aesDecryptAsync?: MobileNativeCryptoDeps['aesDecryptAsync']
    digest?: (algorithm: ExpoCrypto.CryptoDigestAlgorithm, data: Uint8Array) => Promise<ArrayBuffer>
    CryptoDigestAlgorithm?: typeof ExpoCrypto.CryptoDigestAlgorithm
  }

  const hasAes =
    typeof cryptoMod.AESEncryptionKey?.import === 'function' &&
    typeof cryptoMod.AESSealedData?.fromParts === 'function' &&
    typeof cryptoMod.aesEncryptAsync === 'function' &&
    typeof cryptoMod.aesDecryptAsync === 'function'

  const sha256Algo = cryptoMod.CryptoDigestAlgorithm?.SHA256

  return {
    isPbkdf2Available: isNativePbkdf2Sha256Available,
    pbkdf2Sha256Base64: pbkdf2Sha256NativeAsync,
    ...(hasAes
      ? {
          importAesKey: (keyBase64: string, encoding: 'base64') =>
            cryptoMod.AESEncryptionKey!.import!(keyBase64, encoding),
          aesEncryptAsync: cryptoMod.aesEncryptAsync!,
          aesDecryptAsync: cryptoMod.aesDecryptAsync!,
          sealedDataFromParts: (
            ivBase64: string,
            ciphertextWithTag: Uint8Array,
            tagLength: number
          ) => cryptoMod.AESSealedData!.fromParts!(ivBase64, ciphertextWithTag, tagLength)
        }
      : {}),
    ...(typeof cryptoMod.digest === 'function' && sha256Algo
      ? {
          digestSha256: (data: Uint8Array) => cryptoMod.digest!(sha256Algo, data)
        }
      : {})
  }
}

/**
 * 构造移动端原生加密提供者：
 * - PBKDF2-HMAC-SHA256：走 `expo-baishou-server` Android 原生 Conscrypt/BoringSSL（后台线程，旧 APK 自动返回 `null` 回退纯 JS）；
 * - AES-256-GCM & 大块 SHA-256：走 `expo-crypto` 原生实现（Android/iOS 双端）。
 */
export function createMobileNativeCryptoProvider(
  deps: MobileNativeCryptoDeps = createDefaultDeps()
): CrossPlatformCryptoProvider {
  let cachedKeyBytes: Uint8Array | null = null
  let cachedNativeKey: NativeAesKeyLike | null = null

  const getCachedAesKey = async (keyBytes32: Uint8Array): Promise<NativeAesKeyLike | null> => {
    if (!deps.importAesKey || keyBytes32.byteLength !== 32) return null
    if (cachedKeyBytes && cachedNativeKey && constantTimeEquals32(cachedKeyBytes, keyBytes32)) {
      return cachedNativeKey
    }
    const copy = new Uint8Array(keyBytes32)
    const imported = await deps.importAesKey(bytesToBase64(copy), 'base64')
    cachedKeyBytes = copy
    cachedNativeKey = imported
    return imported
  }

  return {
    async pbkdf2Sha256(password, saltBytes, iterations, keyByteLength) {
      if (!deps.isPbkdf2Available()) {
        return null
      }
      const derivedBase64 = await deps.pbkdf2Sha256Base64(
        password,
        bytesToBase64(saltBytes),
        iterations,
        keyByteLength
      )
      const derivedBytes = base64ToBytes(derivedBase64)
      return derivedBytes.byteLength === keyByteLength ? derivedBytes : null
    },

    async aes256GcmEncrypt(keyBytes32, nonceBytes12, plaintext) {
      if (!deps.aesEncryptAsync || !deps.importAesKey) {
        return null
      }
      if (keyBytes32.byteLength !== 32 || nonceBytes12.byteLength !== 12) {
        return null
      }
      const nativeKey = await getCachedAesKey(keyBytes32)
      if (!nativeKey) return null
      const sealed = await deps.aesEncryptAsync(toExactUint8Array(plaintext), nativeKey, {
        nonce: { bytes: bytesToBase64(nonceBytes12) },
        tagLength: 16
      })
      const out = await sealed.ciphertext({ includeTag: true, encoding: 'bytes' })
      return out instanceof Uint8Array ? out : new Uint8Array(out)
    },

    async aes256GcmDecrypt(keyBytes32, nonceBytes12, ciphertextWithTag) {
      if (!deps.aesDecryptAsync || !deps.importAesKey || !deps.sealedDataFromParts) {
        return null
      }
      if (keyBytes32.byteLength !== 32 || nonceBytes12.byteLength !== 12) {
        return null
      }
      if (ciphertextWithTag.byteLength < 16) {
        throw new Error('AES-256-GCM ciphertext is shorter than the 16-byte authentication tag')
      }
      const nativeKey = await getCachedAesKey(keyBytes32)
      if (!nativeKey) return null
      const sealed = deps.sealedDataFromParts(
        bytesToBase64(nonceBytes12),
        toExactUint8Array(ciphertextWithTag),
        16
      )
      const plain = await deps.aesDecryptAsync(sealed, nativeKey, { output: 'bytes' })
      return plain instanceof Uint8Array ? plain : new Uint8Array(plain)
    },

    async sha256HexAsync(bytes) {
      if (!deps.digestSha256 || bytes.byteLength < NATIVE_SHA256_MIN_BYTES) {
        return null
      }
      const digestBuf = await deps.digestSha256(toExactUint8Array(bytes))
      return bytesToHex(new Uint8Array(digestBuf))
    }
  }
}

/** 在移动端启动早期注册原生加密加速提供者 */
export function installMobileNativeCryptoProvider(deps?: MobileNativeCryptoDeps): void {
  registerCrossPlatformCryptoProvider(createMobileNativeCryptoProvider(deps))
}
