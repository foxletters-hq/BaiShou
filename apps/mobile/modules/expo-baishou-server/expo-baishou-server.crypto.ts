import { syncIoPathKey } from '../../src/services/mobile-sync-path.util'

import { onSyncHttpTransferProgress } from './expo-baishou-server.events'
import { NATIVE_REBUILD_HINT, requireNative } from './expo-baishou-server.native'
import type {
  NativeE2eeDownloadDecryptResult,
  NativeE2eeEncryptFileResult
} from './expo-baishou-server.types'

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

/**
 * Android 原生后台线程 64KB 流式 AES-256-GCM 文件加密：
 * 同时流式产出明文 MD5、密文（含 16B GCM Tag）SHA-256 与 12B 随机 IV，零大数组进入 JS 堆。
 */
export async function e2eeEncryptFileAsync(
  srcPath: string,
  destCipherPath: string,
  dekHex: string
): Promise<NativeE2eeEncryptFileResult> {
  const mod = requireNative()
  if (typeof mod.e2eeEncryptFileAsync !== 'function') {
    throw new Error(`${NATIVE_REBUILD_HINT}（缺少 e2eeEncryptFileAsync）`)
  }
  return mod.e2eeEncryptFileAsync(srcPath, destCipherPath, dekHex)
}

/**
 * Android 原生后台线程 OkHttp 64KB 流式下载 + SHA-256 严格前置校验 + AES-256-GCM 流式解密原子落盘。
 */
export async function e2eeHttpDownloadAndDecryptFileAsync(
  downloadUrl: string,
  destPlainPath: string,
  dekHex: string,
  ivHex: string,
  expectedSha256Hex: string,
  headers?: Record<string, string>,
  onProgress?: (writtenBytes: number, totalBytes: number) => void
): Promise<NativeE2eeDownloadDecryptResult> {
  const mod = requireNative()
  if (typeof mod.e2eeHttpDownloadAndDecryptFileAsync !== 'function') {
    throw new Error(`${NATIVE_REBUILD_HINT}（缺少 e2eeHttpDownloadAndDecryptFileAsync）`)
  }
  const pathKey = syncIoPathKey(destPlainPath)
  const subscription = onProgress
    ? onSyncHttpTransferProgress((event) => {
        if (syncIoPathKey(event.filePath) === pathKey) {
          onProgress(event.writtenBytes, event.totalBytes)
        }
      })
    : null
  try {
    return await mod.e2eeHttpDownloadAndDecryptFileAsync(
      downloadUrl,
      destPlainPath,
      dekHex,
      ivHex,
      String(expectedSha256Hex),
      headers ?? null
    )
  } finally {
    subscription?.remove()
  }
}
