import type { IFileSystem } from '@baishou/core-mobile'
import type { S3SyncConfig } from '@baishou/shared'

export type TransferProgressCallback = (
  bytesDone: number,
  bytesTotal: number,
  filePath: string
) => void

export type TransferActivity = 'preparing' | 'reading' | 'uploading' | 'downloading' | 'writing'

export type TransferActivityCallback = (activity: TransferActivity, filePath: string) => void

export type IncrementalCloudOpsHost = {
  config: S3SyncConfig
  fileSystem: IFileSystem
  abortSignal?: AbortSignal
  transferProgressDestPath: string
  /** 当前客户端持有的白守云文件 revision 映射（按实例隔离，替代模块级全局缓存） */
  cloudFileRevisions?: Map<string, number>
  /** 当前客户端已知最新的白守云 headRevision */
  cloudLatestHeadRevision?: number
  /** 本轮同步拉取到的白守云连续基线 headRevision（用于并发写防跳号） */
  cloudSessionBaseHeadRevision?: number
  /** 本轮由本机写入提交拿到的白守云 headRevision 集合（用于连续游标推进） */
  cloudCommittedHeadRevisions?: Set<number>
  onTransferProgress?: TransferProgressCallback
  onTransferActivity?: TransferActivityCallback
  basePath(): string
  relFromLocal(localFilePath: string): string
  reportActivity(activity: TransferActivity, ioPath?: string): void
  reportTransfer(bytesDone: number, bytesTotal: number, ioPath?: string): void
  fetchWithAbort(url: string, init?: RequestInit): Promise<Response>
  transferWithAbort<T>(run: () => Promise<T>): Promise<T>
  signAndFetch(
    method: string,
    url: string,
    extraHeaders?: Record<string, string>
  ): Promise<Response>
  readFileChunk(localFilePath: string, position: number, length: number): Promise<ArrayBuffer>
  s3ObjectKey(rel: string): string
  s3UrlOptions(rel: string): {
    endpoint: string
    bucket: string
    objectKey: string
  }
  isSyncManifestRel(rel: string): boolean
  webdavAuth(): string
  /** 当前生效的 WebDAV 根 URL（可能已从 HTTPS 回退到 HTTP） */
  webdavConfiguredBaseUrl(): string
  /** 本轮同步内改用其他 WebDAV 根（例如群晖 5006→5005） */
  adoptWebDavBaseUrl(url: string): void
  webdavFileUrl(rel: string): string
  needsHttpStaging(localPath: string): boolean
  httpStagingPath(localPath: string, prefix: 'dl' | 'ul'): string
}

export type IncrementalSyncRecord = {
  filename: string
  lastModified: Date
  sizeInBytes: number
  managed: boolean
}

export type MobileUploadFileHint = {
  clientContentHash?: string
  clientMtimeMs?: number
  expectedRevision?: number
}

/** 超过此大小的文件走分片下载；8MB 以内走原生 downloadAsync 直写磁盘，避免 JS Base64 分块拼接开销 */
export const MOBILE_SYNC_PROGRESS_CHUNK_THRESHOLD = 8 * 1024 * 1024
/** 大文件分片下载粒度 */
export const MOBILE_SYNC_DOWNLOAD_PART_SIZE = 2 * 1024 * 1024

export function mobileSyncDownloadPartSize(fileSize: number, chunkMax: number): number {
  if (fileSize <= MOBILE_SYNC_PROGRESS_CHUNK_THRESHOLD) return fileSize
  if (fileSize <= chunkMax) return MOBILE_SYNC_DOWNLOAD_PART_SIZE
  return chunkMax
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  const step = 8192
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step))
  }
  return btoa(binary)
}
