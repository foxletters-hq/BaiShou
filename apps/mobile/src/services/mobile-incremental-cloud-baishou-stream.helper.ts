import * as ExpoFS from 'expo-file-system/legacy'
import { Platform } from 'react-native'
import * as BaishouServer from 'expo-baishou-server'
import { normalizeBaiShouCloudContentHash, parseRecoveryKeyToDekHex } from '@baishou/shared'
import * as AndroidExternalFs from './android-external-fs'
import * as AppPaths from './mobile-app-paths'
import type { IncrementalCloudOpsHost } from './mobile-incremental-cloud-ops.types'
import {
  IncrementalSyncAbortedError,
  isIncrementalSyncAbortedError,
  raceWithIncrementalSyncAbort,
  throwIfIncrementalSyncAborted
} from './mobile-incremental-sync-abort.util'
import * as SyncReadUtil from './mobile-sync-file-read.util'
import { syncIoPathKey } from './mobile-sync-path.util'

export interface BaiShouCloudPreparedUpload {
  uploadSessionId: string
  uploadUrl: string
  requiredHeaders: Record<string, string>
}

export interface BaiShouCloudUploadPreparePayload {
  ciphertextByteLength: number
  contentSha256: string
  encryptionIvHex: string
  clientContentHash: string
}

let tempCipherSeq = 0

function resolveTempCacheDir(): string {
  const raw =
    typeof AppPaths.getAppCacheDirectory === 'function'
      ? AppPaths.getAppCacheDirectory()
      : 'file:///tmp/cache/'
  return raw.endsWith('/') ? raw : `${raw}/`
}

function toSafeUri(filePath: string): string {
  return typeof AndroidExternalFs.toFileUri === 'function'
    ? AndroidExternalFs.toFileUri(filePath)
    : filePath
}

function resolveNativeSourcePath(filePath: string): string {
  const isExt =
    typeof AndroidExternalFs.isExternalStoragePath === 'function' &&
    AndroidExternalFs.isExternalStoragePath(filePath)
  const norm =
    typeof AndroidExternalFs.normalizeSyncFilePath === 'function'
      ? AndroidExternalFs.normalizeSyncFilePath(filePath)
      : filePath
  return isExt ? toSafeUri(norm) : toSafeUri(norm)
}

async function cleanupTempCipherFile(
  host: IncrementalCloudOpsHost,
  tempCipherPath: string
): Promise<void> {
  if (typeof host.fileSystem?.unlink === 'function') {
    await host.fileSystem.unlink(tempCipherPath).catch(() => {})
  }
  if (typeof ExpoFS.deleteAsync === 'function') {
    await ExpoFS.deleteAsync(toSafeUri(tempCipherPath), { idempotent: true }).catch(() => {})
  }
}

export function canUseNativeBaiShouCloudUpload(): boolean {
  return (
    Platform?.OS === 'android' &&
    typeof BaishouServer.isNativeE2eeFileStreamAvailable === 'function' &&
    BaishouServer.isNativeE2eeFileStreamAvailable() &&
    typeof SyncReadUtil.canHttpUploadSyncFileFromPath === 'function' &&
    SyncReadUtil.canHttpUploadSyncFileFromPath()
  )
}

export function canUseNativeBaiShouCloudDownload(): boolean {
  return (
    Platform?.OS === 'android' &&
    typeof BaishouServer.isNativeE2eeFileStreamAvailable === 'function' &&
    BaishouServer.isNativeE2eeFileStreamAvailable()
  )
}

export async function uploadBaiShouCloudViaNativeStream(params: {
  host: IncrementalCloudOpsHost
  safeRel: string
  localFilePath: string
  fileSize: number
  dekHex: string
  reusableHintHash: string | null
  prepareUpload: (payload: BaiShouCloudUploadPreparePayload) => Promise<BaiShouCloudPreparedUpload>
  completeUpload: (uploadSessionId: string) => Promise<void>
}): Promise<void> {
  const {
    host,
    safeRel,
    localFilePath,
    fileSize,
    dekHex,
    reusableHintHash,
    prepareUpload,
    completeUpload
  } = params
  const cleanDekHex = parseRecoveryKeyToDekHex(dekHex)
  const randSuffix = Math.random().toString(36).slice(2, 8)
  const tempCipherPath = `${resolveTempCacheDir()}e2ee_ul_${Date.now()}_${++tempCipherSeq}_${randSuffix}.enc`

  try {
    throwIfIncrementalSyncAborted(host.abortSignal)
    const encrypted = await raceWithIncrementalSyncAbort(
      host.abortSignal,
      BaishouServer.e2eeEncryptFileAsync(
        resolveNativeSourcePath(localFilePath),
        tempCipherPath,
        cleanDekHex
      )
    )
    const rawHashOrMd5 = reusableHintHash
      ? reusableHintHash.toLowerCase()
      : encrypted.plaintextMd5Hex.toLowerCase()
    const clientContentHash = normalizeBaiShouCloudContentHash(cleanDekHex, rawHashOrMd5)

    const prepared = await prepareUpload({
      ciphertextByteLength: encrypted.ciphertextByteLength,
      contentSha256: encrypted.sha256Hex,
      encryptionIvHex: encrypted.ivHex,
      clientContentHash
    })

    const putRes = await SyncReadUtil.httpUploadSyncFile(
      prepared.uploadUrl,
      tempCipherPath,
      'PUT',
      prepared.requiredHeaders,
      (written, total) => {
        const totalBytes = total > 0 ? total : Math.max(1, encrypted.ciphertextByteLength)
        host.reportTransfer(written, totalBytes, localFilePath)
      },
      host.abortSignal
    )
    if (putRes.status < 200 || putRes.status >= 300) {
      throw new Error(`[BaiShouCloud] COS PUT failed (${putRes.status}) for ${safeRel}`)
    }

    await completeUpload(prepared.uploadSessionId)
    host.reportTransfer(fileSize, Math.max(1, fileSize), localFilePath)
  } finally {
    await cleanupTempCipherFile(host, tempCipherPath)
  }
}

export async function downloadBaiShouCloudViaNativeStream(params: {
  host: IncrementalCloudOpsHost
  safeRel: string
  stagedDestPath: string
  progressDestPath: string
  dekHex: string
  downloadUrl: string
  contentSha256: string
  encryptionIvHex: string
}): Promise<{ plaintextByteLength: number }> {
  const {
    host,
    safeRel,
    stagedDestPath,
    progressDestPath,
    dekHex,
    downloadUrl,
    contentSha256,
    encryptionIvHex
  } = params
  const cleanDekHex = parseRecoveryKeyToDekHex(dekHex)
  const destPathKey = syncIoPathKey(stagedDestPath)
  const signal = host.abortSignal

  const cancelNative = () => {
    if (typeof BaishouServer.cancelHttpUploadFile === 'function') {
      BaishouServer.cancelHttpUploadFile(destPathKey)
    }
  }
  if (signal?.aborted) {
    cancelNative()
    throw new IncrementalSyncAbortedError()
  }
  const onAbort = () => cancelNative()
  signal?.addEventListener('abort', onAbort)

  try {
    throwIfIncrementalSyncAborted(signal)
    const result = await raceWithIncrementalSyncAbort(
      signal,
      BaishouServer.e2eeHttpDownloadAndDecryptFileAsync(
        downloadUrl,
        toSafeUri(stagedDestPath),
        cleanDekHex,
        encryptionIvHex,
        contentSha256,
        undefined,
        (written, total) => {
          if (total > 0) {
            host.reportTransfer(written, total, progressDestPath)
          }
        }
      )
    )
    return { plaintextByteLength: result.plaintextByteLength }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    if (
      signal?.aborted ||
      isIncrementalSyncAbortedError(error) ||
      /HTTP download canceled|E2EE decrypt canceled/i.test(msg)
    ) {
      cancelNative()
      throw new IncrementalSyncAbortedError()
    }
    const cosMatch = /\[BaiShouCloud\] COS GET failed \((\d+)\)/i.exec(msg)
    if (cosMatch) {
      throw new Error(`[BaiShouCloud] COS GET failed (${cosMatch[1]}) for ${safeRel}`)
    }
    if (/Ciphertext SHA-256 mismatch/i.test(msg)) {
      throw new Error(`[BaiShouCloud] Ciphertext SHA-256 mismatch for ${safeRel}`)
    }
    throw error
  } finally {
    signal?.removeEventListener('abort', onAbort)
  }
}
