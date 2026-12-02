import { NATIVE_REBUILD_HINT, requireNative } from './expo-baishou-server.native'

/**
 * 在 Android 原生后台线程执行 PBKDF2-HMAC-SHA256 密钥派生，返回 Base64 编码结果。
 * 供 `@baishou/shared` 移动端加密加速层调用，避免 Hermes 纯 JS 执行 210,000 轮耗时数秒。
 */
export async function pbkdf2Sha256NativeAsync(
  password: string,
  saltBase64: string,
  iterations: number,
  keyByteLength = 32
): Promise<string> {
  const mod = requireNative()
  if (typeof mod.pbkdf2Sha256Async !== 'function') {
    throw new Error(`${NATIVE_REBUILD_HINT}（缺少 pbkdf2Sha256Async）`)
  }
  return mod.pbkdf2Sha256Async(password, saltBase64, iterations, keyByteLength)
}
