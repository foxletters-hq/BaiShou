// 跨平台云同步客户端协议抽象
import type { SyncManifest } from '@baishou/shared'

export type SyncTarget = 'local' | 's3' | 'webdav' | 'baishou-cloud'

export interface SyncRecord {
  filename: string
  lastModified: Date
  sizeInBytes: number
  /** 是否为系统自动管理的备份（符合 BaiShou_*.zip 命名规范） */
  managed: boolean
}

export interface CloudSyncUploadMetadata {
  /** 客户端计算的本地明文文件指纹（如 MD5），解决 E2EE 随机 IV 导致密文 SHA-256 变化的问题 */
  clientContentHash?: string
  /** 客户端本地文件真实修改时间戳（毫秒） */
  clientMtimeMs?: number
  /** CAS 乐观锁期望的远端当前 revision */
  expectedRevision?: number
}

export interface SyncConfig {
  target: SyncTarget
  maxBackupCount: number
  maxSnapshotCount: number

  // WebDAV
  webdavUrl: string
  webdavUsername: string
  webdavPassword: string
  webdavPath: string

  // S3
  s3Endpoint: string
  s3Region: string
  s3Bucket: string
  s3Path: string
  s3AccessKey: string
  s3SecretKey: string
}

export interface ICloudSyncClient {
  /**
   * 是否为具备服务端权威文件清单的官方云客户端（如 BaiShou-Cloud）。
   * 为 true 时无需向远端上传 `.baishou/manifest.json`，直接通过 `fetchAuthoritativeRemoteManifest` 合成 `remoteManifest`。
   */
  readonly isAuthoritativeManifestClient?: boolean

  /**
   * 上传本地文件到云端。
   * @param remoteRelPath 增量同步时显式指定 manifest 相对路径（虚拟路径）；省略时由客户端从 localFilePath 推导。
   * @param metadata 可选：客户端明文指纹、修改时间与 CAS 期望版本号（供 BaiShou-Cloud 官方云同步使用）
   */
  uploadFile(
    localFilePath: string,
    remoteRelPath?: string,
    metadata?: CloudSyncUploadMetadata
  ): Promise<void>

  /** 从云端下载指定文件到本地指定路径 */
  downloadFile(remoteFilename: string, localDestPath: string): Promise<void>

  /** 列出远端目录下所有已存备份，返回按时间倒序排列的元记录 */
  listFiles(): Promise<SyncRecord[]>

  /** 删除指定的云端文件（可选携带 CAS 乐观锁 expectedRevision） */
  deleteFile(remoteFilename: string, expectedRevision?: number): Promise<void>

  /** 重命名云端文件 (S3 = copy+delete, WebDAV = move, BaiShou-Cloud = 零拷贝重命名) */
  renameFile(oldFilename: string, newFilename: string): Promise<void>

  /**
   * 可选：目录前缀批量原子重命名（BaiShou-Cloud POST /v1/sync/rename-prefix，小窝改名 O(1) 完成）
   */
  renamePrefix?(oldPrefix: string, newPrefix: string): Promise<void>

  /**
   * 可选：从官方云服务端增量拉取并合成权威 `remoteManifest`（支持 GET /v1/sync/head 10ms 预检与 ?sinceRevision= 增量拉取）
   */
  fetchAuthoritativeRemoteManifest?(baselineManifest?: SyncManifest | null): Promise<SyncManifest>

  /**
   * 可选：获取客户端在本次同步会话中推进后的最新云端全局游标 `headRevision` 及文件 `revision` 映射
   */
  getLatestSyncedState?(): {
    headRevision?: number
    fileRevisions?: ReadonlyMap<string, number>
  }
}
