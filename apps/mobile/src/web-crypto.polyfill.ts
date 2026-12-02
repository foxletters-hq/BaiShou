import * as ExpoCrypto from 'expo-crypto'

const FALLBACK_RANDOM_UUID_MARKER = Symbol.for('baishou.crypto.fallbackRandomUUID')

type MarkedRandomUuid = (() => ReturnType<NonNullable<Crypto['randomUUID']>>) & {
  [FALLBACK_RANDOM_UUID_MARKER]?: boolean
}

function setCryptoProperty(
  target: Record<string, unknown>,
  key: 'getRandomValues' | 'randomUUID',
  value: unknown
): void {
  try {
    target[key] = value
  } catch {
    Object.defineProperty(target, key, {
      configurable: true,
      writable: true,
      value
    })
  }
}

/**
 * 在 RN/Hermes 上补齐 Web Crypto 运行面：
 * - `getRandomValues`：E2EE、云会话密钥封装与 PKCE 依赖的安全随机数（来自 expo-crypto 原生 SecureRandom）
 * - `randomUUID`：MCP SDK 等依赖的标准 UUID v4（并替换 polyfill.js 早期的 Math.random 占位）
 */
export function ensureWebCryptoPolyfill(): void {
  const g = globalThis as typeof globalThis & { crypto?: Crypto }

  // 原地增强已有对象，确保早期已捕获 globalThis.crypto 引用的模块（如 pkce-challenge）同步获得 getRandomValues
  let cryptoObj = g.crypto
  if (!cryptoObj || typeof cryptoObj !== 'object') {
    cryptoObj = {} as Crypto
    try {
      g.crypto = cryptoObj
    } catch {
      Object.defineProperty(g, 'crypto', {
        configurable: true,
        writable: true,
        value: cryptoObj
      })
    }
  }

  const target = cryptoObj as unknown as Record<string, unknown>

  if (
    typeof cryptoObj.getRandomValues !== 'function' &&
    typeof ExpoCrypto.getRandomValues === 'function'
  ) {
    const getRandomValues: Crypto['getRandomValues'] = <T extends ArrayBufferView>(array: T): T => {
      if (
        !ArrayBuffer.isView(array) ||
        array instanceof DataView ||
        array instanceof Float32Array ||
        array instanceof Float64Array
      ) {
        throw new TypeError('crypto.getRandomValues requires an integer TypedArray')
      }
      if (array.byteLength === 0) {
        return array
      }
      return ExpoCrypto.getRandomValues(
        array as unknown as Parameters<typeof ExpoCrypto.getRandomValues>[0]
      ) as unknown as T
    }
    setCryptoProperty(target, 'getRandomValues', getRandomValues)
  }

  const currentRandomUuid = cryptoObj.randomUUID as MarkedRandomUuid | undefined
  const shouldUpgradeRandomUuid =
    typeof currentRandomUuid !== 'function' ||
    Boolean(currentRandomUuid[FALLBACK_RANDOM_UUID_MARKER])
  if (shouldUpgradeRandomUuid && typeof ExpoCrypto.randomUUID === 'function') {
    const randomUUID = () =>
      ExpoCrypto.randomUUID() as ReturnType<NonNullable<Crypto['randomUUID']>>
    setCryptoProperty(target, 'randomUUID', randomUUID)
  }
}
