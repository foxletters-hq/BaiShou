import * as ExpoFS from 'expo-file-system/legacy'
import { Platform } from 'react-native'
import { base64ToBytes } from '@baishou/shared'
import {
  isHttpFileUploadNativeAvailable,
  isReadFileChunkNativeAvailable,
  cancelHttpUploadFile,
  httpUploadFileAsync,
  readFileChunkBase64
} from 'expo-baishou-server'
import { isExternalStoragePath, normalizeSyncFilePath, toFileUri } from './android-external-fs'
import { syncIoPathKey } from './mobile-sync-path.util'
import {
  raceWithIncrementalSyncAbort,
  throwIfIncrementalSyncAborted,
  isIncrementalSyncAbortedError
} from './mobile-incremental-sync-abort.util'

/** Base64 → ArrayBuffer：直接查表解码为 Uint8Array，消除 `atob` 中间全量二进制字符串分配 */
export function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const bytes = base64ToBytes(b64)
  if (
    bytes.buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength
  ) {
    return bytes.buffer
  }
  return bytes.slice().buffer
}

function nativeChunkPath(filePath: string): string {
  const normalized = normalizeSyncFilePath(filePath)
  return isExternalStoragePath(filePath) ? toFileUri(normalized) : normalized
}

function bindAbortCancel(filePath: string, signal?: AbortSignal): () => void {
  if (!signal) return () => {}
  const path = syncIoPathKey(filePath)
  if (signal.aborted) {
    cancelHttpUploadFile(path)
  }
  const onAbort = () => cancelHttpUploadFile(path)
  signal.addEventListener('abort', onAbort)
  return () => signal.removeEventListener('abort', onAbort)
}

/** 单次跨桥 Base64 分片读取安全上限（32MB）；S3/WebDAV 标准分片为 5MB，超大单文件须走流式通道 */
export const MAX_SYNC_BASE64_CHUNK_BYTES = 32 * 1024 * 1024

export function isOversizedOrOomSyncReadError(error: unknown): boolean {
  if (!error) return false
  if (typeof error === 'object' && (error as { code?: unknown }).code === 'EFBIG') {
    return true
  }
  const msg = error instanceof Error ? error.message : String(error)
  return /\bEFBIG\b|OutOfMemoryError|file too large to read into memory|Failed to allocate/i.test(
    msg
  )
}

function createOversizedChunkError(filePath: string, length: number): Error & { code: string } {
  const err = new Error(
    `EFBIG: Sync chunk read (${length} bytes) exceeds safe Base64 bridge limit (${MAX_SYNC_BASE64_CHUNK_BYTES} bytes) for ${filePath}`
  ) as Error & { code: string }
  err.code = 'EFBIG'
  return err
}

/** 增量同步分片读盘：Android 原生 RandomAccessFile，其它平台 Expo 区间读 */
export async function readSyncFileChunk(
  filePath: string,
  position: number,
  length: number
): Promise<ArrayBuffer> {
  if (length <= 0) return new ArrayBuffer(0)
  if (length > MAX_SYNC_BASE64_CHUNK_BYTES) {
    throw createOversizedChunkError(filePath, length)
  }

  if (Platform.OS === 'android' && isReadFileChunkNativeAvailable()) {
    try {
      const b64 = readFileChunkBase64(nativeChunkPath(filePath), position, length)
      return base64ToArrayBuffer(b64)
    } catch (error) {
      if (isOversizedOrOomSyncReadError(error)) {
        throw error
      }
      // 其它非 OOM 桥接异常允许回退 ExpoFS 区间读
    }
  }

  const b64 = await ExpoFS.readAsStringAsync(toFileUri(normalizeSyncFilePath(filePath)), {
    encoding: ExpoFS.EncodingType.Base64,
    position,
    length
  })
  return base64ToArrayBuffer(b64)
}

/** 从磁盘路径流式 HTTP 上传（Android 原生 OkHttp），跳过沙盒中转 */
export async function httpUploadSyncFile(
  url: string,
  filePath: string,
  method: string,
  headers: Record<string, string>,
  onProgress?: (writtenBytes: number, totalBytes: number) => void,
  signal?: AbortSignal
): Promise<{ status: number }> {
  if (Platform.OS !== 'android' || !isHttpFileUploadNativeAvailable()) {
    throw new Error('Native HTTP file upload is not available')
  }
  const path = syncIoPathKey(filePath)
  const unbindAbort = bindAbortCancel(path, signal)
  try {
    throwIfIncrementalSyncAborted(signal)
    return await raceWithIncrementalSyncAbort(
      signal,
      httpUploadFileAsync(url, path, method, headers, onProgress)
    )
  } catch (error) {
    if (signal?.aborted || isIncrementalSyncAbortedError(error)) {
      cancelHttpUploadFile(path)
    }
    throw error
  } finally {
    unbindAbort()
  }
}

export function canHttpUploadSyncFileFromPath(): boolean {
  return Platform.OS === 'android' && isHttpFileUploadNativeAvailable()
}

export function cancelHttpUploadSyncFile(filePath?: string): void {
  cancelHttpUploadFile(filePath ? syncIoPathKey(filePath) : null)
}
