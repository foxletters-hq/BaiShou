import * as ExpoFS from 'expo-file-system/legacy'
import {
  applyBaiShouCloudChangesToManifest,
  assertSafeSyncRelPath,
  attachFileTooLargeForPlanMetadata,
  BAISHOU_CLOUD_SYNC_FILES_PAGE_LIMIT,
  bytesToBase64,
  createEmptySyncManifest,
  decryptPayloadWithDekHex,
  encryptPayloadWithDekHex,
  inspectBaiShouCloudBaselineUsability,
  isFileTooLargeForPlanError,
  isIncrementalSyncRemoteFileNotFoundError,
  isKeyedContentHashHex,
  isPlaintextMd5Hex,
  isSyncRevisionConflictError,
  isSyncRevisionConflictRemoteAbsentError,
  normalizeBaiShouCloudContentHash,
  projectSyncManifestToBaiShouCloudKeyedHashes,
  sha256HexAsyncCrossPlatform,
  type BaiShouCloudFilesCursorPageResponse,
  type BaiShouCloudSyncFileItemDto,
  type BaiShouCloudSyncHeadDto,
  type S3SyncConfig,
  type SyncManifest
} from '@baishou/shared'
import { toFileUri } from './android-external-fs'
import type {
  IncrementalCloudOpsHost,
  IncrementalSyncRecord,
  MobileUploadFileHint
} from './mobile-incremental-cloud-ops.types'
import { md5HexFromBytes } from './mobile-sync-file-md5.util'
import { readSyncFileChunk } from './mobile-sync-file-read.util'
import { mobileBaiShouCloudSessionStore } from './mobile-baishou-cloud-session.store'
import { requestBaiShouSyncApi } from './mobile-incremental-cloud-baishou-http.helper'
import {
  getCloudFileRevisions,
  recordBaiShouCloudCommittedHeadRevision,
  resetBaiShouCloudHeadTracker,
  resolveBaiShouCloudMobileDekHex,
  seedBaiShouCloudStateFromManifest,
  seedCloudFileRevisionsFromManifest,
  tryResolveBaiShouCloudMobileDekHex
} from './mobile-incremental-cloud-baishou-state.helper'
import {
  canUseNativeBaiShouCloudDownload,
  canUseNativeBaiShouCloudUpload,
  downloadBaiShouCloudViaNativeStream,
  uploadBaiShouCloudViaNativeStream,
  type BaiShouCloudPreparedUpload,
  type BaiShouCloudUploadPreparePayload
} from './mobile-incremental-cloud-baishou-stream.helper'

export {
  resolveBaiShouCloudMobileDekHex,
  seedBaiShouCloudStateFromManifest,
  tryResolveBaiShouCloudMobileDekHex
}

export async function testBaiShouCloudMobile(config: S3SyncConfig): Promise<void> {
  await mobileBaiShouCloudSessionStore.ensureLoaded()
  resolveBaiShouCloudMobileDekHex(config)
  await requestBaiShouSyncApi<BaiShouCloudSyncHeadDto>(
    {
      config,
      fetchWithAbort: async (url, init) => {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), 15_000)
        try {
          return await fetch(url, { ...init, signal: controller.signal })
        } finally {
          clearTimeout(timer)
        }
      }
    },
    'GET',
    '/v1/sync/head'
  )
}

async function pullAllMobileSyncFiles(
  host: IncrementalCloudOpsHost,
  sinceRevision?: number
): Promise<{ headRevision: number; files: BaiShouCloudSyncFileItemDto[] }> {
  let cursor: string | undefined
  let latestHead = 0
  const byPath = new Map<string, BaiShouCloudSyncFileItemDto>()

  for (let pageIdx = 0; pageIdx < 500; pageIdx++) {
    const params = new URLSearchParams({ limit: String(BAISHOU_CLOUD_SYNC_FILES_PAGE_LIMIT) })
    if (sinceRevision !== undefined) params.set('sinceRevision', String(sinceRevision))
    if (cursor) params.set('cursor', cursor)

    const page = await requestBaiShouSyncApi<
      BaiShouCloudFilesCursorPageResponse<BaiShouCloudSyncFileItemDto>
    >(host, 'GET', `/v1/sync/files?${params.toString()}`)

    latestHead = Math.max(latestHead, page.headRevision)
    for (const item of page.files) {
      const norm = item.filePath.replace(/\\/g, '/')
      byPath.set(norm, { ...item, filePath: norm })
    }
    if (
      !page.hasMore ||
      page.files.length === 0 ||
      !page.nextCursor ||
      page.nextCursor === cursor
    ) {
      break
    }
    cursor = page.nextCursor
  }

  return { headRevision: latestHead, files: Array.from(byPath.values()) }
}

export async function fetchAuthoritativeBaiShouCloudManifest(
  host: IncrementalCloudOpsHost,
  deviceId: string,
  baseline?: SyncManifest | null
): Promise<SyncManifest> {
  await mobileBaiShouCloudSessionStore.ensureLoaded()
  const dekHex = tryResolveBaiShouCloudMobileDekHex(host.config)
  const projectedBaseline =
    baseline && dekHex ? projectSyncManifestToBaiShouCloudKeyedHashes(baseline, dekHex) : baseline
  const head = await requestBaiShouSyncApi<BaiShouCloudSyncHeadDto>(host, 'GET', '/v1/sync/head')
  const baselineCheck = inspectBaiShouCloudBaselineUsability(projectedBaseline, head.headRevision, {
    remoteStorageUsedBytes: head.storageUsedBytes
  })
  const hasBaseline = baselineCheck.usable

  if (!hasBaseline && baselineCheck.reason !== 'empty') {
    console.warn(
      `[BaiShouCloud] Mobile falling back to full manifest reconcile (${baselineCheck.reason}, baselineHead=${projectedBaseline?.headRevision}, remoteHead=${head.headRevision}, storageUsedBytes=${head.storageUsedBytes}, missingRevisions=${baselineCheck.missingRevisionCount}).`
    )
  }

  if (hasBaseline && projectedBaseline!.headRevision === head.headRevision) {
    seedCloudFileRevisionsFromManifest(host, projectedBaseline)
    resetBaiShouCloudHeadTracker(host, head.headRevision)
    return projectedBaseline!
  }

  const revisions = hasBaseline
    ? seedCloudFileRevisionsFromManifest(host, projectedBaseline)
    : (() => {
        const map = getCloudFileRevisions(host)
        map.clear()
        return map
      })()

  const pulled = await pullAllMobileSyncFiles(
    host,
    hasBaseline ? projectedBaseline!.headRevision : undefined
  )
  const resolvedHead = Math.max(head.headRevision, pulled.headRevision)
  resetBaiShouCloudHeadTracker(host, resolvedHead)
  for (const f of pulled.files) {
    if (f.isDeleted) revisions.delete(f.filePath)
    else revisions.set(f.filePath, f.revision)
  }

  const base = hasBaseline ? projectedBaseline! : createEmptySyncManifest(deviceId)
  const merged = applyBaiShouCloudChangesToManifest(
    base,
    {
      headRevision: resolvedHead,
      files: pulled.files
    },
    {
      isFullSnapshot: !hasBaseline
    }
  )
  return dekHex ? projectSyncManifestToBaiShouCloudKeyedHashes(merged, dekHex) : merged
}

export async function listBaiShouCloud(
  host: IncrementalCloudOpsHost
): Promise<IncrementalSyncRecord[]> {
  const pulled = await pullAllMobileSyncFiles(host)
  const revisions = getCloudFileRevisions(host)
  revisions.clear()
  resetBaiShouCloudHeadTracker(host, pulled.headRevision)
  const out: IncrementalSyncRecord[] = []
  for (const item of pulled.files) {
    if (item.isDeleted) continue
    revisions.set(item.filePath, item.revision)
    const ts =
      typeof item.clientMtimeMs === 'number' && Number.isFinite(item.clientMtimeMs)
        ? item.clientMtimeMs
        : Date.parse(item.lastModified)
    out.push({
      filename: item.filePath,
      lastModified: Number.isFinite(ts) ? new Date(ts) : new Date(),
      sizeInBytes: item.size,
      managed: /^BaiShou_.*\.zip$/i.test(item.filePath)
    })
  }
  return out
}

export async function uploadBaiShouCloud(
  host: IncrementalCloudOpsHost,
  rel: string,
  localFilePath: string,
  uploadHint?: MobileUploadFileHint
): Promise<void> {
  const safeRel = assertSafeSyncRelPath(rel.replace(/\\/g, '/'))
  const dekHex = resolveBaiShouCloudMobileDekHex(host.config)
  const stat = await host.fileSystem.stat(localFilePath)
  const fileSize = stat.size ?? 0
  const clientMtimeMs = Math.trunc(stat.mtimeMs ?? Date.now())

  host.reportActivity('uploading', localFilePath)
  const hintHash = uploadHint?.clientContentHash?.trim()
  const canReuseHintHash =
    Boolean(hintHash && (isPlaintextMd5Hex(hintHash) || isKeyedContentHashHex(hintHash))) &&
    (uploadHint?.clientMtimeMs == null ||
      stat.mtimeMs == null ||
      Math.trunc(stat.mtimeMs) === Math.trunc(uploadHint.clientMtimeMs))
  const reusableHintHash = canReuseHintHash ? hintHash!.toLowerCase() : null
  const revisions = getCloudFileRevisions(host)
  const expectedRevision = uploadHint?.expectedRevision ?? revisions.get(safeRel) ?? 0

  const prepareUploadWithSelfHeal = async (
    payload: BaiShouCloudUploadPreparePayload
  ): Promise<BaiShouCloudPreparedUpload> => {
    const requestUploadPrepare = (expectedRev: number) =>
      requestBaiShouSyncApi<BaiShouCloudPreparedUpload>(host, 'POST', '/v1/sync/upload-prepare', {
        filePath: safeRel,
        sizeBytes: payload.ciphertextByteLength,
        contentSha256: payload.contentSha256,
        contentType: 'application/octet-stream',
        encryptionIvHex: payload.encryptionIvHex,
        clientContentHash: payload.clientContentHash,
        clientMtimeMs,
        expectedRevision: expectedRev
      })

    try {
      return await requestUploadPrepare(expectedRevision)
    } catch (err: unknown) {
      if (isFileTooLargeForPlanError(err)) {
        throw attachFileTooLargeForPlanMetadata(err, {
          relPath: safeRel,
          sizeBytes: payload.ciphertextByteLength || fileSize
        })
      }
      if (isSyncRevisionConflictError(err)) {
        revisions.delete(safeRel)
      }
      if (expectedRevision > 0 && isSyncRevisionConflictRemoteAbsentError(err, expectedRevision)) {
        console.warn(
          `[BaiShouCloud] Mobile remote file absent on 409 conflict (expectedRevision=${expectedRevision}, currentRevision=0) for ${safeRel}; self-healing with expectedRevision=0.`
        )
        try {
          return await requestUploadPrepare(0)
        } catch (retryErr: unknown) {
          if (isFileTooLargeForPlanError(retryErr)) {
            throw attachFileTooLargeForPlanMetadata(retryErr, {
              relPath: safeRel,
              sizeBytes: payload.ciphertextByteLength || fileSize
            })
          }
          throw retryErr
        }
      }
      throw err
    }
  }

  const completeUploadAndRecord = async (uploadSessionId: string): Promise<void> => {
    const completed = await requestBaiShouSyncApi<{ revision: number; headRevision?: number }>(
      host,
      'POST',
      '/v1/sync/upload-complete',
      { uploadSessionId }
    )
    getCloudFileRevisions(host).set(safeRel, completed.revision)
    recordBaiShouCloudCommittedHeadRevision(host, completed.headRevision)
  }

  if (canUseNativeBaiShouCloudUpload()) {
    await uploadBaiShouCloudViaNativeStream({
      host,
      safeRel,
      localFilePath,
      fileSize,
      dekHex,
      reusableHintHash,
      prepareUpload: prepareUploadWithSelfHeal,
      completeUpload: completeUploadAndRecord
    })
    return
  }

  let plainBytes: Uint8Array | null =
    fileSize > 0
      ? new Uint8Array(await readSyncFileChunk(localFilePath, 0, fileSize))
      : new Uint8Array(0)
  const rawHashOrMd5 = reusableHintHash ?? (await md5HexFromBytes(plainBytes))
  const clientContentHash = normalizeBaiShouCloudContentHash(dekHex, rawHashOrMd5)
  let encrypted: {
    ciphertextWithTag: Uint8Array
    ivHex: string
    sha256Hex: string
  } | null = await encryptPayloadWithDekHex(plainBytes, dekHex)
  plainBytes = null

  const prepared = await prepareUploadWithSelfHeal({
    ciphertextByteLength: encrypted.ciphertextWithTag.byteLength,
    contentSha256: encrypted.sha256Hex,
    encryptionIvHex: encrypted.ivHex,
    clientContentHash
  })

  const putBody = encrypted.ciphertextWithTag
  encrypted = null
  const putRes = await host.fetchWithAbort(prepared.uploadUrl, {
    method: 'PUT',
    headers: prepared.requiredHeaders,
    body: putBody as unknown as BodyInit
  })
  if (!putRes.ok) {
    throw new Error(`[BaiShouCloud] COS PUT failed (${putRes.status}) for ${safeRel}`)
  }

  await completeUploadAndRecord(prepared.uploadSessionId)
  host.reportTransfer(fileSize, Math.max(1, fileSize), localFilePath)
}

export async function downloadBaiShouCloud(
  host: IncrementalCloudOpsHost,
  remoteFilename: string,
  stagedDestPath: string,
  progressDestPath: string
): Promise<void> {
  const safeRel = assertSafeSyncRelPath(remoteFilename.replace(/\\/g, '/'))
  const dekHex = resolveBaiShouCloudMobileDekHex(host.config)
  host.reportActivity('downloading', progressDestPath)

  const dlInfo = await requestBaiShouSyncApi<{
    downloadUrl: string
    contentSha256: string
    revision: number
    encryptionIvHex: string | null
  }>(host, 'POST', '/v1/sync/download-url', { filePath: safeRel })

  if (canUseNativeBaiShouCloudDownload()) {
    if (!dlInfo.encryptionIvHex) {
      throw new Error(`[BaiShouCloud] Missing encryptionIvHex for ${safeRel}`)
    }
    const { plaintextByteLength } = await downloadBaiShouCloudViaNativeStream({
      host,
      safeRel,
      stagedDestPath,
      progressDestPath,
      dekHex,
      downloadUrl: dlInfo.downloadUrl,
      contentSha256: dlInfo.contentSha256,
      encryptionIvHex: dlInfo.encryptionIvHex
    })
    getCloudFileRevisions(host).set(safeRel, dlInfo.revision)
    host.reportTransfer(plaintextByteLength, Math.max(1, plaintextByteLength), progressDestPath)
    return
  }

  const getRes = await host.fetchWithAbort(dlInfo.downloadUrl, { method: 'GET' })
  if (!getRes.ok) {
    throw new Error(`[BaiShouCloud] COS GET failed (${getRes.status}) for ${safeRel}`)
  }

  let cipherBytes: Uint8Array | null = new Uint8Array(await getRes.arrayBuffer())
  if (
    (await sha256HexAsyncCrossPlatform(cipherBytes)).toLowerCase() !==
    dlInfo.contentSha256.toLowerCase()
  ) {
    throw new Error(`[BaiShouCloud] Ciphertext SHA-256 mismatch for ${safeRel}`)
  }
  if (!dlInfo.encryptionIvHex) {
    throw new Error(`[BaiShouCloud] Missing encryptionIvHex for ${safeRel}`)
  }

  let plainBytes: Uint8Array | null = await decryptPayloadWithDekHex(
    cipherBytes,
    dekHex,
    dlInfo.encryptionIvHex
  )
  cipherBytes = null
  const plainLen = plainBytes.byteLength
  const b64Out = bytesToBase64(plainBytes)
  plainBytes = null
  await ExpoFS.writeAsStringAsync(toFileUri(stagedDestPath), b64Out, {
    encoding: ExpoFS.EncodingType.Base64
  })
  getCloudFileRevisions(host).set(safeRel, dlInfo.revision)
  host.reportTransfer(plainLen, Math.max(1, plainLen), progressDestPath)
}

export async function deleteBaiShouCloud(
  host: IncrementalCloudOpsHost,
  remoteFilename: string,
  expectedRevision?: number
): Promise<void> {
  const safeRel = assertSafeSyncRelPath(remoteFilename.replace(/\\/g, '/'))
  const revisions = getCloudFileRevisions(host)
  const rev = expectedRevision ?? revisions.get(safeRel)
  try {
    const deleted = await requestBaiShouSyncApi<{ deleted?: boolean; headRevision?: number }>(
      host,
      'POST',
      '/v1/sync/delete',
      {
        filePath: safeRel,
        ...(typeof rev === 'number' ? { expectedRevision: rev } : {})
      }
    )
    revisions.delete(safeRel)
    if (deleted?.deleted !== false) {
      recordBaiShouCloudCommittedHeadRevision(host, deleted?.headRevision)
    }
  } catch (err: unknown) {
    if (isIncrementalSyncRemoteFileNotFoundError(err)) {
      revisions.delete(safeRel)
      console.warn(
        `[BaiShouCloud] Mobile remote file already absent during delete (404 SYNC_FILE_NOT_FOUND): ${safeRel}. Converging idempotently.`
      )
      return
    }
    throw err
  }
}

export async function renameBaiShouCloud(
  host: IncrementalCloudOpsHost,
  oldRel: string,
  newRel: string
): Promise<void> {
  const safeOld = assertSafeSyncRelPath(oldRel.replace(/\\/g, '/'))
  const safeNew = assertSafeSyncRelPath(newRel.replace(/\\/g, '/'))
  const rev = getCloudFileRevisions(host).get(safeOld)
  const res = await requestBaiShouSyncApi<{ revision: number; headRevision?: number }>(
    host,
    'POST',
    '/v1/sync/rename',
    {
      oldFilePath: safeOld,
      newFilePath: safeNew,
      overwrite: true,
      ...(rev !== undefined ? { expectedRevision: rev } : {})
    }
  )
  const revisions = getCloudFileRevisions(host)
  revisions.delete(safeOld)
  revisions.set(safeNew, res.revision)
  recordBaiShouCloudCommittedHeadRevision(host, res.headRevision)
}
