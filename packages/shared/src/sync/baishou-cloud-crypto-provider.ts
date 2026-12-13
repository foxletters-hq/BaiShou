/**
 * 可选原生加密提供者（供无 WebCrypto `crypto.subtle` 的 React Native / Hermes 运行时注入）。
 *
 * 约定：
 * - 任一方法返回 `null` 表示当前运行时或 APK 未具备该原生能力，调用方自动回退到纯 JS 实现；
 * - 解密认证标签不匹配等真实密码学失败应直接抛错，切勿返回 `null` 触发重复回退计算。
 */
export interface CrossPlatformCryptoProvider {
  pbkdf2Sha256?: (
    password: string,
    saltBytes: Uint8Array,
    iterations: number,
    keyByteLength: number
  ) => Promise<Uint8Array | null>
  aes256GcmEncrypt?: (
    keyBytes32: Uint8Array,
    nonceBytes12: Uint8Array,
    plaintext: Uint8Array
  ) => Promise<Uint8Array | null>
  aes256GcmDecrypt?: (
    keyBytes32: Uint8Array,
    nonceBytes12: Uint8Array,
    ciphertextWithTag: Uint8Array
  ) => Promise<Uint8Array | null>
  sha256HexAsync?: (bytes: Uint8Array) => Promise<string | null>
}

let registeredCryptoProvider: CrossPlatformCryptoProvider | null = null

/** 注册（或传 `null` 清除）跨平台原生加密提供者 */
export function registerCrossPlatformCryptoProvider(
  provider: CrossPlatformCryptoProvider | null
): void {
  registeredCryptoProvider = provider
}

export function getCrossPlatformCryptoProvider(): CrossPlatformCryptoProvider | null {
  return registeredCryptoProvider
}
