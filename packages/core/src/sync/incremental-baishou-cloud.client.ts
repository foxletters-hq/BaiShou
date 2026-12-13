import * as path from 'path'
import * as crypto from 'crypto'
import {
  BAISHOU_CLOUD_SYNC_FILES_PAGE_LIMIT,
  assertSafeSyncRelPath,
  isIncrementalSyncRemoteFileNotFoundError,
  resolveContiguousBaiShouCloudHeadRevision,
  type BaiShouCloudFileVersionItemDto,
  type BaiShouCloudPruneVersionsResultDto,
  type BaiShouCloudSyncFileItemDto,
  type BaiShouCloudSyncHeadDto,
  type SyncManifest
} from '@baishou/shared'
import type {
  CloudSyncUploadMetadata,
  ICloudSyncClient,
  SyncRecord
} from '../network/cloud-sync.interface'
import {
  executeIncrementalBaiShouApiRequest,
  normalizeIncrementalCloudBasePath
} from './incremental-baishou-cloud-http.helper'
import {
  decryptAes256GcmBuffer,
  downloadAndDecryptBaiShouPayload,
  encryptAes256GcmBuffer,
  executeBaiShouEncryptedUpload,
  pullAllBaiShouSyncFiles,
  reconcileBaiShouRemoteManifest,
  writeDecryptedPlaintextToDisk
} from './incremental-baishou-cloud-transfer.helper'

export interface IncrementalBaiShouCloudClientOptions {
  pageLimit?: number
  /** 可选：动态读取最新 AccessToken（支持异步主动预刷新），避免同步客户端持有构造时的过期快照 */
  getAccessToken?: () => string | null | undefined | Promise<string | null | undefined>
  /** 遇到 401 AUTH_TOKEN_EXPIRED 时自动刷新并返回新 AccessToken（并发请求共享单次刷新） */
  onTokenRefresh?: (failedAccessToken?: string) => Promise<string | null | undefined>
  /** 遇到 401 DEVICE_REVOKED 或刷新失败时触发，通知上层停止同步并清理会话状态 */
  onAuthRevoked?: (reason: { code: string; message: string }) => void | Promise<void>
  /** 可选：客户端平台标识（透传 X-Client-Platform 供服务端日志中心筛选） */
  clientPlatform?: string
  /** 可选：客户端版本号（透传 X-Client-Version 供服务端日志中心筛选） */
  clientVersion?: string
}

export class IncrementalBaiShouCloudClient implements ICloudSyncClient {
  public readonly isAuthoritativeManifestClient = true

  private readonly apiBaseUrl: string
  private accessToken: string
  private dekHex: string
  private readonly basePath: string
  private readonly fetchFn: typeof fetch
  private readonly pageLimit: number
  private readonly clientPlatform?: string
  private readonly clientVersion?: string
  private readonly getAccessToken?: IncrementalBaiShouCloudClientOptions['getAccessToken']
  private readonly onTokenRefresh?: IncrementalBaiShouCloudClientOptions['onTokenRefresh']
  private readonly onAuthRevoked?: IncrementalBaiShouCloudClientOptions['onAuthRevoked']
  private refreshInFlight: Promise<string | null | undefined> | null = null
  private vaultPath: string | null = null
  private latestHeadRevision: number | undefined
  private sessionBaseHeadRevision: number | undefined
  private readonly committedHeadRevisions = new Set<number>()
  private readonly fileRevisions = new Map<string, number>()
  private readonly downloadedPlaintextMd5 = new Map<string, string>()

  constructor(
    apiBaseUrl: string,
    accessToken: string,
    dekHex: string,
    basePath?: string,
    fetchImpl?: typeof fetch,
    options?: IncrementalBaiShouCloudClientOptions
  ) {
    this.apiBaseUrl = (apiBaseUrl || '').trim().replace(/\/+$/, '')
    this.accessToken = (accessToken || '').trim()
    this.dekHex = (dekHex || '').trim()
    this.fetchFn = fetchImpl ?? globalThis.fetch.bind(globalThis)
    this.pageLimit = Math.min(
      BAISHOU_CLOUD_SYNC_FILES_PAGE_LIMIT,
      Math.max(1, options?.pageLimit ?? BAISHOU_CLOUD_SYNC_FILES_PAGE_LIMIT)
    )
    this.clientPlatform = options?.clientPlatform?.trim() || undefined
    this.clientVersion = options?.clientVersion?.trim() || undefined
    this.getAccessToken = options?.getAccessToken
    this.onTokenRefresh = options?.onTokenRefresh
    this.onAuthRevoked = options?.onAuthRevoked
    this.basePath = normalizeIncrementalCloudBasePath(basePath)
  }

  clearCredentials(): void {
    this.accessToken = ''
    this.dekHex = ''
  }

  getDekHex(): string {
    return this.dekHex
  }

  setVaultPath(vaultPath: string): void {
    this.vaultPath = vaultPath
  }

  getLatestSyncedState(): {
    headRevision?: number
    fileRevisions?: ReadonlyMap<string, number>
  } {
    return {
      ...(this.latestHeadRevision !== undefined ? { headRevision: this.latestHeadRevision } : {}),
      fileRevisions: this.fileRevisions
    }
  }

  private getDekBuffer(): Buffer {
    const buf = Buffer.from(this.dekHex, 'hex')
    if (buf.byteLength !== 32) {
      throw new Error('Invalid E2EE DEK: must be 32 bytes (64 hex chars) for AES-256-GCM')
    }
    return buf
  }

  consumeDownloadedPlaintextMd5(relPath: string): string | undefined {
    const norm = relPath.replace(/\\/g, '/')
    const md5 = this.downloadedPlaintextMd5.get(norm)
    if (md5 !== undefined) this.downloadedPlaintextMd5.delete(norm)
    return md5
  }

  private async fetchWithTimeout(
    url: string,
    init: RequestInit,
    timeoutMs: number
  ): Promise<Response> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      return await this.fetchFn(url, { ...init, signal: controller.signal })
    } finally {
      clearTimeout(timer)
    }
  }

  public static encryptBuffer(
    plaintext: Buffer,
    dek: Buffer
  ): { ciphertextWithTag: Buffer; ivHex: string; sha256Hex: string } {
    return encryptAes256GcmBuffer(plaintext, dek)
  }

  public static decryptBuffer(ciphertextWithTag: Buffer, dek: Buffer, ivHex: string): Buffer {
    return decryptAes256GcmBuffer(ciphertextWithTag, dek, ivHex)
  }

  private toRemotePath(relPath: string): string {
    const safe = assertSafeSyncRelPath(relPath.replace(/\\/g, '/'))
    return this.basePath ? `${this.basePath}${safe}` : safe
  }

  private stripBasePath(remoteFilePath: string): string {
    const normalized = remoteFilePath.replace(/\\/g, '/')
    return this.basePath && normalized.startsWith(this.basePath)
      ? normalized.slice(this.basePath.length)
      : normalized
  }

  private async refreshAccessTokenOnce(
    failedAccessToken?: string
  ): Promise<string | null | undefined> {
    if (!this.onTokenRefresh) return null
    if (!this.refreshInFlight) {
      this.refreshInFlight = (async () => {
        try {
          return await this.onTokenRefresh!(failedAccessToken)
        } finally {
          this.refreshInFlight = null
        }
      })()
    }
    return this.refreshInFlight
  }

  private async notifyAuthRevoked(code: string, message: string): Promise<void> {
    this.clearCredentials()
    try {
      await this.onAuthRevoked?.({ code, message })
    } catch {
      // ignore callback error
    }
  }

  private async resolveActiveAccessToken(): Promise<string> {
    if (this.getAccessToken) {
      const live = (await this.getAccessToken())?.trim() ?? ''
      this.accessToken = live
      return live
    }
    return this.accessToken
  }

  private async requestApi<T>(
    method: 'GET' | 'POST',
    endpointPath: string,
    body?: unknown
  ): Promise<T> {
    return executeIncrementalBaiShouApiRequest<T>({
      apiBaseUrl: this.apiBaseUrl,
      method,
      endpointPath,
      body,
      clientPlatform: this.clientPlatform,
      clientVersion: this.clientVersion,
      resolveActiveAccessToken: () => this.resolveActiveAccessToken(),
      setActiveAccessToken: (token) => {
        this.accessToken = token
      },
      hasTokenRefreshHandler: Boolean(this.onTokenRefresh),
      refreshAccessTokenOnce: (failed) => this.refreshAccessTokenOnce(failed),
      notifyAuthRevoked: (code, msg) => this.notifyAuthRevoked(code, msg),
      fetchWithTimeout: (u, init, ms) => this.fetchWithTimeout(u, init, ms)
    })
  }

  private async pullAllSyncFiles(options?: {
    sinceRevision?: number
    prefix?: string
  }): Promise<{ headRevision: number; files: BaiShouCloudSyncFileItemDto[] }> {
    return pullAllBaiShouSyncFiles({
      requestApi: (method, endpointPath, body) => this.requestApi(method, endpointPath, body),
      pageLimit: this.pageLimit,
      sinceRevision: options?.sinceRevision,
      prefix: options?.prefix
    })
  }

  async getSyncHead(): Promise<BaiShouCloudSyncHeadDto> {
    return this.requestApi<BaiShouCloudSyncHeadDto>('GET', '/v1/sync/head')
  }

  private resetSessionHeadTracker(baseHeadRevision: number | undefined): void {
    this.sessionBaseHeadRevision = baseHeadRevision
    this.committedHeadRevisions.clear()
    this.latestHeadRevision = baseHeadRevision
  }

  private recordCommittedHeadRevision(headRevision: number | undefined): void {
    if (typeof headRevision === 'number' && Number.isFinite(headRevision) && headRevision > 0) {
      this.committedHeadRevisions.add(Math.trunc(headRevision))
    }
    const resolved = resolveContiguousBaiShouCloudHeadRevision({
      baselineHeadRevision: this.sessionBaseHeadRevision,
      committedHeadRevisions: this.committedHeadRevisions
    })
    if (resolved.headRevision !== undefined) {
      this.latestHeadRevision = resolved.headRevision
    }
    if (resolved.hasRemoteGap) {
      console.warn(
        `[BaiShouCloud] Concurrent remote headRevision gap detected (contiguous=${resolved.headRevision}, committed=${headRevision}); keeping contiguous cursor.`
      )
    }
  }

  async fetchAuthoritativeRemoteManifest(
    baselineManifest?: SyncManifest | null
  ): Promise<SyncManifest> {
    const head = await this.getSyncHead()
    return reconcileBaiShouRemoteManifest({
      head,
      baselineManifest,
      dekHex: this.dekHex,
      basePath: this.basePath,
      fileRevisions: this.fileRevisions,
      stripBasePath: (p) => this.stripBasePath(p),
      resetSessionHeadTracker: (rev) => this.resetSessionHeadTracker(rev),
      pullFiles: (opts) => this.pullAllSyncFiles(opts)
    })
  }

  async uploadFile(
    localFilePath: string,
    remoteRelPath?: string,
    metadata?: CloudSyncUploadMetadata
  ): Promise<void> {
    const relPath =
      remoteRelPath?.replace(/\\/g, '/') ??
      (this.vaultPath
        ? path.relative(this.vaultPath, localFilePath).replace(/\\/g, '/')
        : path.basename(localFilePath))

    const completed = await executeBaiShouEncryptedUpload({
      localFilePath,
      relPath,
      remoteFilePath: this.toRemotePath(relPath),
      dekHex: this.dekHex,
      dek: this.getDekBuffer(),
      expectedRevision: metadata?.expectedRevision ?? this.fileRevisions.get(relPath) ?? 0,
      fileRevisions: this.fileRevisions,
      metadata,
      requestApi: (m, ep, b) => this.requestApi(m, ep, b),
      fetchWithTimeout: (u, init, ms) => this.fetchWithTimeout(u, init, ms),
      encryptFn: IncrementalBaiShouCloudClient.encryptBuffer
    })

    this.fileRevisions.set(relPath, completed.revision)
    this.recordCommittedHeadRevision(completed.headRevision)
  }

  async downloadFile(remoteFilename: string, localDestPath: string): Promise<void> {
    const relPath = remoteFilename.replace(/\\/g, '/')
    const dlInfo = await this.requestApi<{
      filePath: string
      downloadUrl: string
      sizeBytes: number
      contentSha256: string
      revision: number
      encryptionIvHex: string | null
      expiresAt: string
    }>('POST', '/v1/sync/download-url', { filePath: this.toRemotePath(relPath) })

    const plaintext = await downloadAndDecryptBaiShouPayload({
      downloadUrl: dlInfo.downloadUrl,
      expectedSha256: dlInfo.contentSha256,
      encryptionIvHex: dlInfo.encryptionIvHex,
      dek: this.getDekBuffer(),
      targetLabel: remoteFilename,
      mismatchMessage: `[BaiShouCloud] Downloaded ciphertext SHA-256 mismatch for ${remoteFilename}`,
      missingIvMessage: `[BaiShouCloud] Missing encryptionIvHex for ${remoteFilename}`,
      getFailurePrefix: '[BaiShouCloud] COS GET',
      fetchWithTimeout: (u, init, ms) => this.fetchWithTimeout(u, init, ms),
      decryptFn: IncrementalBaiShouCloudClient.decryptBuffer
    })

    const plainMd5 = crypto.createHash('md5').update(plaintext).digest('hex')
    await writeDecryptedPlaintextToDisk(localDestPath, plaintext)
    this.downloadedPlaintextMd5.set(relPath, plainMd5)
    this.fileRevisions.set(relPath, dlInfo.revision)
  }

  async listAllSyncFiles(): Promise<BaiShouCloudSyncFileItemDto[]> {
    const pulled = await this.pullAllSyncFiles({
      sinceRevision: 0,
      ...(this.basePath ? { prefix: this.basePath } : {})
    })
    return pulled.files.map((item) => {
      const relPath = this.stripBasePath(item.filePath)
      return { ...item, filename: relPath, filePath: relPath }
    })
  }

  async listFiles(): Promise<SyncRecord[]> {
    const pulled = await this.pullAllSyncFiles({
      ...(this.basePath ? { prefix: this.basePath } : {})
    })
    this.fileRevisions.clear()
    this.resetSessionHeadTracker(pulled.headRevision)
    const records: SyncRecord[] = []
    for (const item of pulled.files) {
      if (item.isDeleted) continue
      const relName = this.stripBasePath(item.filePath)
      this.fileRevisions.set(relName, item.revision)
      const ts =
        typeof item.clientMtimeMs === 'number' && Number.isFinite(item.clientMtimeMs)
          ? item.clientMtimeMs
          : Date.parse(item.lastModified)
      records.push({
        filename: relName,
        lastModified: Number.isFinite(ts) ? new Date(ts) : new Date(),
        sizeInBytes: item.size,
        managed: /^BaiShou_.*\.zip$/i.test(relName)
      })
    }
    return records.sort((a, b) => b.lastModified.getTime() - a.lastModified.getTime())
  }

  async deleteFile(remoteFilename: string, expectedRevision?: number): Promise<void> {
    const relPath = remoteFilename.replace(/\\/g, '/')
    const rev = expectedRevision ?? this.fileRevisions.get(relPath)
    try {
      const res = await this.requestApi<{
        filePath: string
        deleted: boolean
        headRevision: number
      }>('POST', '/v1/sync/delete', {
        filePath: this.toRemotePath(relPath),
        ...(rev !== undefined ? { expectedRevision: rev } : {})
      })
      this.fileRevisions.delete(relPath)
      if (res.deleted) this.recordCommittedHeadRevision(res.headRevision)
    } catch (err: unknown) {
      if (isIncrementalSyncRemoteFileNotFoundError(err)) {
        this.fileRevisions.delete(relPath)
        return
      }
      throw err
    }
  }

  async renameFile(oldFilename: string, newFilename: string): Promise<void> {
    const oldRel = oldFilename.replace(/\\/g, '/')
    const newRel = newFilename.replace(/\\/g, '/')
    const expectedRevision = this.fileRevisions.get(oldRel)
    const res = await this.requestApi<{
      oldFilePath: string
      newFilePath: string
      revision: number
      headRevision: number
    }>('POST', '/v1/sync/rename', {
      oldFilePath: this.toRemotePath(oldRel),
      newFilePath: this.toRemotePath(newRel),
      overwrite: true,
      ...(expectedRevision !== undefined ? { expectedRevision } : {})
    })
    this.fileRevisions.delete(oldRel)
    this.fileRevisions.set(newRel, res.revision)
    this.recordCommittedHeadRevision(res.headRevision)
  }

  async renamePrefix(oldPrefix: string, newPrefix: string): Promise<void> {
    const normOld = oldPrefix.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
    const normNew = newPrefix.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
    const res = await this.requestApi<{
      oldPrefix: string
      newPrefix: string
      headRevision: number
      renamedCount: number
      files: Array<{ oldFilePath: string; newFilePath: string; revision: number }>
    }>('POST', '/v1/sync/rename-prefix', {
      oldPrefix: `${this.toRemotePath(normOld)}/`,
      newPrefix: `${this.toRemotePath(normNew)}/`
    })
    for (const f of res.files) {
      this.fileRevisions.delete(this.stripBasePath(f.oldFilePath))
      this.fileRevisions.set(this.stripBasePath(f.newFilePath), f.revision)
    }
    if (res.renamedCount > 0) this.recordCommittedHeadRevision(res.headRevision)
  }

  async listFileVersions(
    filePath: string
  ): Promise<{ filePath: string; versions: BaiShouCloudFileVersionItemDto[] }> {
    const params = new URLSearchParams({
      filePath: this.toRemotePath(filePath.replace(/\\/g, '/'))
    })
    const res = await this.requestApi<{
      filePath: string
      versions: BaiShouCloudFileVersionItemDto[]
    }>('GET', `/v1/sync/versions?${params.toString()}`)
    return { filePath: this.stripBasePath(res.filePath), versions: res.versions ?? [] }
  }

  async downloadFileVersion(versionId: string, localDestPath?: string): Promise<Buffer> {
    const trimmedId = (versionId || '').trim()
    if (!trimmedId) throw new Error('[BaiShouCloud] versionId must not be empty')
    const dlInfo = await this.requestApi<{
      filePath: string
      downloadUrl: string
      sizeBytes: number
      contentSha256: string
      revision: number
      encryptionIvHex: string | null
      expiresAt: string
    }>('POST', '/v1/sync/versions/download-url', { versionId: trimmedId })

    const plaintext = await downloadAndDecryptBaiShouPayload({
      downloadUrl: dlInfo.downloadUrl,
      expectedSha256: dlInfo.contentSha256,
      encryptionIvHex: dlInfo.encryptionIvHex,
      dek: this.getDekBuffer(),
      targetLabel: `version ${trimmedId}`,
      mismatchMessage: `[BaiShouCloud] Downloaded version ciphertext SHA-256 mismatch for version ${trimmedId}`,
      missingIvMessage: `[BaiShouCloud] Missing encryptionIvHex for version ${trimmedId}`,
      getFailurePrefix: '[BaiShouCloud] COS GET version',
      fetchWithTimeout: (u, init, ms) => this.fetchWithTimeout(u, init, ms),
      decryptFn: IncrementalBaiShouCloudClient.decryptBuffer
    })
    if (localDestPath) await writeDecryptedPlaintextToDisk(localDestPath, plaintext)
    return plaintext
  }

  async pruneFileVersions(
    filePath?: string,
    keepLatestOne: boolean = true
  ): Promise<BaiShouCloudPruneVersionsResultDto> {
    const body: { filePath?: string; keepLatestOne: boolean } = { keepLatestOne }
    if (filePath && filePath.trim().length > 0) {
      body.filePath = this.toRemotePath(filePath.replace(/\\/g, '/'))
    }
    return this.requestApi<BaiShouCloudPruneVersionsResultDto>(
      'POST',
      '/v1/sync/versions/prune',
      body
    )
  }
}
