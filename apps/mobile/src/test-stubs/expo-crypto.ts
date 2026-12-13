import { createHash, randomUUID as nodeRandomUUID, webcrypto } from 'node:crypto'

/** Vitest stub：避免 expo-crypto → expo-modules-core 依赖真 RN 运行时 */
export async function digest(algorithm: string, data: unknown): Promise<ArrayBuffer> {
  // 与 Android Kotlin / iOS Swift 原生绑定对齐：仅接受 TypedArray，拒绝裸 ArrayBuffer
  if (!ArrayBuffer.isView(data) || data instanceof DataView) {
    throw new Error(
      `[digest] Cannot convert '${Object.prototype.toString.call(data)}' to a Kotlin type. no ArrayBuffer attached`
    )
  }
  const normalizedAlgo = algorithm.toLowerCase().replace(/-/g, '')
  const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  const hash = createHash(normalizedAlgo).update(bytes).digest()
  return hash.buffer.slice(hash.byteOffset, hash.byteOffset + hash.byteLength)
}

export async function digestStringAsync(
  _algorithm: string,
  data: string,
  _options?: { encoding?: string }
): Promise<string> {
  // 测试用确定性伪哈希，足够覆盖依赖该 API 的路径
  let hash = 0
  for (let i = 0; i < data.length; i++) {
    hash = (hash * 31 + data.charCodeAt(i)) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

export function getRandomValues<T extends ArrayBufferView>(typedArray: T): T {
  webcrypto.getRandomValues(
    typedArray as unknown as Parameters<typeof webcrypto.getRandomValues>[0]
  )
  return typedArray
}

export function randomUUID(): string {
  return nodeRandomUUID()
}

export const CryptoDigestAlgorithm = {
  SHA256: 'SHA-256',
  SHA1: 'SHA-1',
  MD5: 'MD5'
}

export default {
  digest,
  digestStringAsync,
  getRandomValues,
  randomUUID,
  CryptoDigestAlgorithm
}
