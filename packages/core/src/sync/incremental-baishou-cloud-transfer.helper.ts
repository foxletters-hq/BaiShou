import * as path from 'path'
import * as fs from 'fs'
import * as crypto from 'crypto'
import {
  applyBaiShouCloudChangesToManifest,
  attachFileTooLargeForPlanMetadata,
  inspectBaiShouCloudBaselineUsability,
  isFileTooLargeForPlanError,
  isKeyedContentHashHex,
  isPlaintextMd5Hex,
  isSyncRevisionConflictError,
  isSyncRevisionConflictRemoteAbsentError,
  normalizeBaiShouCloudContentHash,
  projectSyncManifestToBaiShouCloudKeyedHashes,
  type BaiShouCloudFilesCursorPageResponse,
  type BaiShouCloudSyncFileItemDto,
  type BaiShouCloudSyncHeadDto,
  type SyncManifest
} from '@baishou/shared'
import type { CloudSyncUploadMetadata } from '../network/cloud-sync.interface'

export const AES_GCM_IV_BYTE_LENGTH = 12
export const AES_GCM_TAG_BYTE_LENGTH = 16
export const API_REQUEST_TIMEOUT_MS = 30_000
export const OBJECT_TRANSFER_TIMEOUT_MS = 120_000

export type BaiShouRequestApiFn = <T>(
  method: 'GET' | 'POST',
  endpointPath: string,
  body?: unknown
) => Promise<T>

export type BaiShouFetchWithTimeoutFn = (
  url: string,
  init: RequestInit,
  timeoutMs: number
) => Promise<Response>

export function encryptAes256GcmBuffer(
  plaintext: Buffer,
  dek: Buffer
): { ciphertextWithTag: Buffer; ivHex: string; sha256Hex: string } {
  const iv = crypto.randomBytes(AES_GCM_IV_BYTE_LENGTH)
  const cipher = crypto.createCipheriv('aes-256-gcm', dek, iv)
  const part1 = cipher.update(plaintext)
  const part2 = cipher.final()
  const authTag = cipher.getAuthTag()
  const ciphertextWithTag = Buffer.concat(
    [part1, part2, authTag],
    part1.byteLength + part2.byteLength + authTag.byteLength
  )
  const sha256Hex = crypto.createHash('sha256').update(ciphertextWithTag).digest('hex')
  return {
    ciphertextWithTag,
    ivHex: iv.toString('hex'),
    sha256Hex
  }
}

export function decryptAes256GcmBuffer(
  ciphertextWithTag: Buffer,
  dek: Buffer,
  ivHex: string
): Buffer {
  if (ciphertextWithTag.byteLength < AES_GCM_TAG_BYTE_LENGTH) {
    throw new Error('Encrypted payload is shorter than AES-GCM auth tag')
  }
  const iv = Buffer.from(ivHex, 'hex')
  const authTag = ciphertextWithTag.subarray(ciphertextWithTag.byteLength - AES_GCM_TAG_BYTE_LENGTH)
  const encrypted = ciphertextWithTag.subarray(
    0,
    ciphertextWithTag.byteLength - AES_GCM_TAG_BYTE_LENGTH
  )
  const decipher = crypto.createDecipheriv('aes-256-gcm', dek, iv)
  decipher.setAuthTag(authTag)
  const part1 = decipher.update(encrypted)
  const part2 = decipher.final()
  return part2.byteLength === 0
    ? part1
    : Buffer.concat([part1, part2], part1.byteLength + part2.byteLength)
}

export async function pullAllBaiShouSyncFiles(params: {
  requestApi: BaiShouRequestApiFn
  pageLimit: number
  sinceRevision?: number
  prefix?: string
}): Promise<{ headRevision: number; files: BaiShouCloudSyncFileItemDto[] }> {
  let currentSinceRevision = params.sinceRevision
  let currentCursor: string | undefined
  let latestHeadRevision = 0
  const byPath = new Map<string, BaiShouCloudSyncFileItemDto>()
  const maxPages = 500

  for (let pageIdx = 0; pageIdx < maxPages; pageIdx += 1) {
    const query = new URLSearchParams()
    query.set('limit', String(params.pageLimit))
    if (currentSinceRevision !== undefined) {
      query.set('sinceRevision', String(currentSinceRevision))
    }
    if (params.prefix) {
      query.set('prefix', params.prefix)
    }
    if (currentCursor) {
      query.set('cursor', currentCursor)
    }

    const page = await params.requestApi<
      BaiShouCloudFilesCursorPageResponse<BaiShouCloudSyncFileItemDto>
    >('GET', `/v1/sync/files?${query.toString()}`)

    latestHeadRevision = Math.max(latestHeadRevision, page.headRevision)

    let pageMaxChangedRev = currentSinceRevision ?? 0
    for (const item of page.files) {
      const normalizedPath = item.filePath.replace(/\\/g, '/')
      const existing = byPath.get(normalizedPath)
      if (
        !existing ||
        item.changedAtHeadRevision > existing.changedAtHeadRevision ||
        (item.changedAtHeadRevision === existing.changedAtHeadRevision &&
          item.revision >= existing.revision)
      ) {
        byPath.set(normalizedPath, { ...item, filePath: normalizedPath })
      }
      if (item.changedAtHeadRevision > pageMaxChangedRev) {
        pageMaxChangedRev = item.changedAtHeadRevision
      }
    }

    if (!page.hasMore || page.files.length === 0) {
      break
    }

    if (typeof page.nextCursor === 'string' && page.nextCursor.length > 0) {
      if (page.nextCursor === currentCursor) {
        break
      }
      currentCursor = page.nextCursor
      continue
    }

    const nextSince =
      currentSinceRevision !== undefined && pageMaxChangedRev > currentSinceRevision + 1
        ? pageMaxChangedRev - 1
        : pageMaxChangedRev

    if (currentSinceRevision !== undefined && nextSince <= currentSinceRevision) {
      break
    }
    currentSinceRevision = nextSince
  }

  return {
    headRevision: latestHeadRevision,
    files: Array.from(byPath.values())
  }
}

export async function reconcileBaiShouRemoteManifest(params: {
  head: BaiShouCloudSyncHeadDto
  baselineManifest?: SyncManifest | null
  dekHex: string
  basePath: string
  fileRevisions: Map<string, number>
  stripBasePath: (remoteFilePath: string) => string
  resetSessionHeadTracker: (baseHeadRevision: number | undefined) => void
  pullFiles: (options?: {
    sinceRevision?: number
    prefix?: string
  }) => Promise<{ headRevision: number; files: BaiShouCloudSyncFileItemDto[] }>
}): Promise<SyncManifest> {
  const { head, baselineManifest, dekHex, basePath, fileRevisions } = params
  const baselineCheck = inspectBaiShouCloudBaselineUsability(baselineManifest, head.headRevision, {
    remoteStorageUsedBytes: head.storageUsedBytes
  })
  const hasBaselineState = baselineCheck.usable
  const baselineHeadRev = baselineManifest?.headRevision

  if (!hasBaselineState && baselineCheck.reason !== 'empty') {
    console.warn(
      `[BaiShouCloud] Falling back to full manifest reconcile (${baselineCheck.reason}, baselineHead=${baselineHeadRev}, remoteHead=${head.headRevision}, storageUsedBytes=${head.storageUsedBytes}, missingRevisions=${baselineCheck.missingRevisionCount}).`
    )
  }

  fileRevisions.clear()
  if (hasBaselineState && baselineManifest?.files) {
    for (const [filePath, entry] of Object.entries(baselineManifest.files)) {
      if (typeof entry.revision === 'number') {
        fileRevisions.set(filePath, entry.revision)
      }
    }
  }

  if (hasBaselineState && baselineHeadRev === head.headRevision) {
    params.resetSessionHeadTracker(head.headRevision)
    return projectSyncManifestToBaiShouCloudKeyedHashes(baselineManifest!, dekHex)
  }

  const sinceRevision = hasBaselineState ? baselineHeadRev : undefined
  const pulled = await params.pullFiles({
    ...(sinceRevision !== undefined ? { sinceRevision } : {}),
    ...(basePath ? { prefix: basePath } : {})
  })

  const resolvedHead = Math.max(head.headRevision, pulled.headRevision)
  params.resetSessionHeadTracker(resolvedHead)

  const unprefixedFiles: BaiShouCloudSyncFileItemDto[] = pulled.files.map((item) => {
    const relPath = params.stripBasePath(item.filePath)
    if (item.isDeleted) {
      fileRevisions.delete(relPath)
    } else {
      fileRevisions.set(relPath, item.revision)
    }
    return {
      ...item,
      filename: relPath,
      filePath: relPath
    }
  })

  const projectedBaseline =
    hasBaselineState && baselineManifest
      ? projectSyncManifestToBaiShouCloudKeyedHashes(baselineManifest, dekHex)
      : undefined
  const mergedManifest = applyBaiShouCloudChangesToManifest(
    projectedBaseline,
    {
      headRevision: resolvedHead,
      files: unprefixedFiles
    },
    {
      deviceId: baselineManifest?.deviceId,
      isFullSnapshot: !hasBaselineState || sinceRevision === undefined
    }
  )
  return projectSyncManifestToBaiShouCloudKeyedHashes(mergedManifest, dekHex)
}

export async function executeBaiShouEncryptedUpload(params: {
  localFilePath: string
  relPath: string
  remoteFilePath: string
  dekHex: string
  dek: Buffer
  expectedRevision: number
  fileRevisions?: Map<string, number>
  metadata?: CloudSyncUploadMetadata
  requestApi: BaiShouRequestApiFn
  fetchWithTimeout: BaiShouFetchWithTimeoutFn
  encryptFn: (
    plaintext: Buffer,
    dek: Buffer
  ) => { ciphertextWithTag: Buffer; ivHex: string; sha256Hex: string }
}): Promise<{ revision: number; headRevision: number }> {
  let plaintext: Buffer | null = await fs.promises.readFile(params.localFilePath)

  const rawCandidateHash = params.metadata?.clientContentHash?.trim()
  const rawHashOrMd5 =
    rawCandidateHash &&
    (isPlaintextMd5Hex(rawCandidateHash) || isKeyedContentHashHex(rawCandidateHash))
      ? rawCandidateHash
      : crypto.createHash('md5').update(plaintext).digest('hex')
  const clientContentHash = normalizeBaiShouCloudContentHash(params.dekHex, rawHashOrMd5)

  let clientMtimeMs = params.metadata?.clientMtimeMs
  if (clientMtimeMs === undefined) {
    const stat = await fs.promises.stat(params.localFilePath)
    clientMtimeMs = Math.trunc(stat.mtimeMs)
  } else {
    clientMtimeMs = Math.trunc(clientMtimeMs)
  }

  const { ciphertextWithTag, ivHex, sha256Hex } = params.encryptFn(plaintext, params.dek)
  plaintext = null

  const requestUploadPrepare = (expectedRev: number) =>
    params.requestApi<{
      uploadSessionId: string
      uploadUrl: string
      requiredHeaders: Record<string, string>
      expiresAt: string
      currentRevision: number
    }>('POST', '/v1/sync/upload-prepare', {
      filePath: params.remoteFilePath,
      sizeBytes: ciphertextWithTag.byteLength,
      contentSha256: sha256Hex,
      contentType: 'application/octet-stream',
      encryptionIvHex: ivHex,
      clientContentHash,
      clientMtimeMs,
      expectedRevision: expectedRev
    })

  let prepared: Awaited<ReturnType<typeof requestUploadPrepare>>
  try {
    prepared = await requestUploadPrepare(params.expectedRevision)
  } catch (err: unknown) {
    if (isFileTooLargeForPlanError(err)) {
      throw attachFileTooLargeForPlanMetadata(err, {
        relPath: params.relPath,
        sizeBytes: ciphertextWithTag.byteLength
      })
    }
    if (isSyncRevisionConflictError(err)) {
      params.fileRevisions?.delete(params.relPath)
    }
    if (
      params.expectedRevision > 0 &&
      isSyncRevisionConflictRemoteAbsentError(err, params.expectedRevision)
    ) {
      console.warn(
        `[BaiShouCloud] Remote file absent on 409 conflict (expectedRevision=${params.expectedRevision}, currentRevision=0) for ${params.relPath}; self-healing with expectedRevision=0.`
      )
      try {
        prepared = await requestUploadPrepare(0)
      } catch (retryErr: unknown) {
        if (isFileTooLargeForPlanError(retryErr)) {
          throw attachFileTooLargeForPlanMetadata(retryErr, {
            relPath: params.relPath,
            sizeBytes: ciphertextWithTag.byteLength
          })
        }
        throw retryErr
      }
    } else {
      throw err
    }
  }

  const bodyView = new Uint8Array(
    ciphertextWithTag.buffer,
    ciphertextWithTag.byteOffset,
    ciphertextWithTag.byteLength
  )
  const putRes = await params.fetchWithTimeout(
    prepared.uploadUrl,
    {
      method: 'PUT',
      headers: prepared.requiredHeaders,
      body: bodyView as unknown as BodyInit
    },
    OBJECT_TRANSFER_TIMEOUT_MS
  )

  if (!putRes.ok) {
    throw new Error(
      `[BaiShouCloud] COS PUT failed with status ${putRes.status} for ${params.relPath}`
    )
  }

  return params.requestApi<{
    filePath: string
    revision: number
    headRevision: number
    storageUsedBytes: number
    historyUsedBytes: number
  }>('POST', '/v1/sync/upload-complete', {
    uploadSessionId: prepared.uploadSessionId
  })
}

export async function downloadAndDecryptBaiShouPayload(params: {
  downloadUrl: string
  expectedSha256: string
  encryptionIvHex: string | null
  dek: Buffer
  targetLabel: string
  mismatchMessage: string
  missingIvMessage: string
  getFailurePrefix: string
  fetchWithTimeout: BaiShouFetchWithTimeoutFn
  decryptFn: (ciphertextWithTag: Buffer, dek: Buffer, ivHex: string) => Buffer
}): Promise<Buffer> {
  const getRes = await params.fetchWithTimeout(
    params.downloadUrl,
    { method: 'GET' },
    OBJECT_TRANSFER_TIMEOUT_MS
  )
  if (!getRes.ok) {
    throw new Error(
      `${params.getFailurePrefix} failed with status ${getRes.status} for ${params.targetLabel}`
    )
  }

  const arrayBuf = await getRes.arrayBuffer()
  let ciphertextWithTag: Buffer | null = Buffer.from(arrayBuf)
  const actualSha256 = crypto.createHash('sha256').update(ciphertextWithTag).digest('hex')
  if (actualSha256.toLowerCase() !== params.expectedSha256.toLowerCase()) {
    throw new Error(params.mismatchMessage)
  }
  if (!params.encryptionIvHex) {
    throw new Error(params.missingIvMessage)
  }

  const plaintext = params.decryptFn(ciphertextWithTag, params.dek, params.encryptionIvHex)
  ciphertextWithTag = null
  return plaintext
}

export async function writeDecryptedPlaintextToDisk(
  localDestPath: string,
  plaintext: Buffer
): Promise<void> {
  await fs.promises.mkdir(path.dirname(localDestPath), { recursive: true })
  await fs.promises.writeFile(localDestPath, plaintext)
}
