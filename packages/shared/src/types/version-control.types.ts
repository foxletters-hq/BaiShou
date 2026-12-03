// ── Git 版本控制类型 ─────────────────────────────────────────

/** Git 提交记录 */
export interface GitCommit {
  hash: string
  message: string
  date: Date
  files: string[]
}

/** 文件变更状态 */
export type FileChangeStatus = 'added' | 'modified' | 'deleted' | 'renamed'

/** 文件变更详情 */
export interface FileChange {
  path: string
  status: FileChangeStatus
  additions: number
  deletions: number
}

/** diff 块 */
export interface DiffHunk {
  oldStart: number
  oldLines: number
  newStart: number
  newLines: number
  content: string
}

/** 单个文件的 diff */
export interface FileDiff {
  path: string
  hunks: DiffHunk[]
}

/** Git 远程仓库配置 */
export interface GitRemoteConfig {
  /** 远程仓库地址 */
  url: string
  /** 分支名 */
  branch: string
  /** 用户名 */
  username?: string
  /** 密码或个人访问令牌 */
  token?: string
}

/** Git 同步配置 */
export interface GitSyncConfig {
  /** 是否启用 Git 版本管理 */
  enabled: boolean
  /** 提交用户名 */
  userName?: string
  /** 提交邮箱 */
  userEmail?: string
  /** 远程仓库配置（可选） */
  remote?: GitRemoteConfig
}

/** Git 远程同步状态（供版本控制页展示） */
export interface GitRemoteStatus {
  /** 是否已填写远程地址 */
  configured: boolean
  /** 最近一次 fetch 是否成功；未 fetch 时为 false */
  connected: boolean
  /** 远程尚不存在当前分支（从未成功推送） */
  unpublished: boolean
  /** 当前跟踪的远程分支名 */
  branch: string
  /** 远程地址（不含凭据） */
  remoteUrl?: string
  /** 本地领先远程的提交数 */
  ahead: number
  /** 本地落后远程的提交数 */
  behind: number
  /** fetch 失败时的错误信息 */
  fetchError?: string
}

// ── S3 增量同步类型 ──────────────────────────────────────────

/** S3 增量同步配置 */
export interface S3SyncConfig {
  /** 是否启用同步 */
  enabled: boolean
  /** 目标类型：s3、webdav 或官方云 baishou-cloud */
  target?: 's3' | 'webdav' | 'baishou-cloud'
  /** S3 端点 */
  endpoint: string
  /** S3 区域 */
  region: string
  /** S3 桶名 */
  bucket: string
  /** 当前 target 的运行时路径前缀（由分端字段投影） */
  path: string
  /** 当前 target 的运行时访问密钥 / WebDAV 用户名 / 官方云 AccessToken（由分端字段投影） */
  accessKey: string
  /** 当前 target 的运行时秘密密钥 / WebDAV 密码 / 官方云 DEK Hex（由分端字段投影） */
  secretKey: string
  /** WebDAV URL（仅 target=webdav 时使用） */
  webdavUrl?: string
  /** 官方云 API 基础地址（仅 target=baishou-cloud 时使用，如 https://sync.foxletters.com） */
  cloudApiBaseUrl?: string
  /** 当前绑定的官方云账户 ID（用于多账号同步存储隔离标识，不含敏感凭据） */
  cloudUserId?: string
  /** 官方云 JWT Access Token（仅保存在本机内存/安全凭据库，禁止落盘 .baishou-s3.json） */
  cloudAccessToken?: string
  /** 官方云 Refresh Token（仅保存在本机内存/安全凭据库，禁止落盘 .baishou-s3.json） */
  cloudRefreshToken?: string
  /** 官方云零知识 E2EE 256-bit DEK（64 位 Hex，仅保存在本机内存/安全凭据库，禁止落盘 .baishou-s3.json） */
  cloudDekHex?: string
  /** 本机安全凭据库是否已完成官方云账号登录且解锁 E2EE 主密钥（仅运行时投影，禁止落盘 .baishou-s3.json） */
  cloudReady?: boolean
  /** 分端持久化：S3 Access Key（与 WebDAV 隔离） */
  s3AccessKey?: string
  /** 分端持久化：S3 Secret Key */
  s3SecretKey?: string
  /** 分端持久化：S3 路径前缀 */
  s3Path?: string
  /** 分端持久化：WebDAV 用户名 */
  webdavUsername?: string
  /** 分端持久化：WebDAV 密码 */
  webdavPassword?: string
  /** 分端持久化：WebDAV 路径前缀 */
  webdavPath?: string
  /** 大文件切片分块上传的并发度，默认 5 */
  chunkConcurrency?: number
  /** 文件级别并发上传下载度，默认 5 */
  fileConcurrency?: number
  /**
   * 双向同步允许的最大本地/远端差异比例（0–100）。
   * 100 表示关闭差异保护；默认 100。历史 `null` 按 100 处理。
   */
  maxDivergencePercent?: number | null
}

/** 删除传播冲突时用户选择的处理方式 */
export type SyncDeletePropagationChoice = 'follow-remote' | 'push-local' | 'skip-deletes'

/** 增量同步执行选项（双向同步） */
export type IncrementalSyncRunOptions = {
  /** 用户已确认本机首次连接时本地与远端差异较大 */
  highDivergenceConfirmed?: boolean
  /**
   * 删除传播保护触发后用户选择的处理方式。
   * 未提供时若存在冲突将中止同步，不会默认上传或删除。
   */
  deletePropagationChoice?: SyncDeletePropagationChoice
  /** 确认同步后待补登记的工作区（避免执行前再次全量 plan） */
  unknownVaultPaths?: string[]
  /** 只读拉取模式（例如官方云 30 天只读宽限期：仅执行远端下载与本地删除，跳过上传与远端删除） */
  downloadOnly?: boolean
}

/** 文件清单条目 */
export interface ManifestEntry {
  /** 文件内容 MD5（官方云模式下为 clientContentHash 明文指纹） */
  hash: string
  /** 文件大小（字节） */
  size: number
  /** 最后修改时间戳（毫秒） */
  lastModified: number
  /** 可选：官方云单文件 CAS 乐观锁版本号（revision） */
  revision?: number
}

/**
 * 远端 manifest 中的显式「已移除」记录（随 manifest 同步到各端）。
 * 每个路径最多一条；再次删除同一路径会覆盖为最新记录。
 */
export interface RemovedManifestEntry {
  /** 移除时的内容 hash */
  hash: string
  /** 移除时的文件大小（字节） */
  size: number
  /** 移除时间戳（毫秒） */
  removedAt: number
  /** 发起移除的设备 ID */
  deviceId: string
}

/**
 * 增量同步文件清单
 * `files` 为当前仍存在的文件快照；`removed` 为近期在云端显式移除的路径（有条数上限）。
 */
export interface SyncManifest {
  /** 清单格式版本号（当前为 1） */
  version: number
  /** 最后更新时间戳（毫秒） */
  updatedAt: number
  /** 最后更新的设备 ID */
  deviceId: string
  /** 文件清单（key 为 vault 内相对路径） */
  files: Record<string, ManifestEntry>
  /** 已移除记录（key 为路径；旧客户端无此字段时按空对象处理） */
  removed?: Record<string, RemovedManifestEntry>
  /** 写入端支持的新能力；旧客户端不写该字段 */
  capabilities?: string[]
  /** 可选：官方云全局单调递增同步游标（headRevision，用于 GET /v1/sync/files?sinceRevision=） */
  headRevision?: number
}

/** 官方云 GET /v1/sync/files 复合游标分页查询参数 */
export interface BaiShouCloudFilesCursorQuery {
  /** 可选路径前缀过滤 */
  prefix?: string
  /** 增量同步起始游标 */
  sinceRevision?: number
  /** 单页拉取上限（1~2000） */
  limit: number
  /** 复合分页游标（格式 <changedAtHeadRevision>:<id>） */
  cursor?: string
}

/** 官方云 GET /v1/sync/files 复合游标分页响应 */
export interface BaiShouCloudFilesCursorPageResponse<TFile = unknown> {
  /** 本次拉取时刻对应的云端最新全局游标 */
  headRevision: number
  /** 本页文件元数据列表 */
  files: TFile[]
  /** 是否还有更多未拉取的文件记录 */
  hasMore?: boolean
  /** 下一页复合分页游标（hasMore 为 true 时返回 <changedAtHeadRevision>:<id>，否则为 null） */
  nextCursor?: string | null
}

/** 同步操作类型 */
export type SyncOperationType =
  | 'upload'
  | 'download'
  | 'delete-remote'
  | 'delete-local'
  | 'conflict-resolved'

/** 单条操作记录 */
export interface SyncOperationEntry {
  /** 操作 ID (UUID v4) */
  id: string
  /** 操作类型 */
  type: SyncOperationType
  /** 文件相对路径（相对于 vault 根） */
  filePath: string
  /** 操作前 hash（用于追溯） */
  hashBefore: string | null
  /** 操作后 hash */
  hashAfter: string | null
  /** 文件大小（字节） */
  size: number
  /** 操作时间 (ISO 8601) */
  timestamp: string
  /** 冲突时被备份的版本路径 */
  backupPath?: string
}

/** 同步方向 */
export type SyncDirection = 'full-sync' | 'upload-only' | 'download-only'

/** 同步摘要 */
export interface SyncSummary {
  uploaded: number
  downloaded: number
  deletedRemote: number
  deletedLocal: number
  conflicts: number
  skipped: number
}

/** 一次同步会话的记录 */
export interface SyncSessionLog {
  /** 会话 ID */
  sessionId: string
  /** 设备 ID */
  deviceId: string
  /** 同步方向 */
  direction: SyncDirection
  /** 开始时间 (ISO 8601) */
  startedAt: string
  /** 结束时间 (ISO 8601) */
  completedAt: string
  /** 是否成功 */
  success: boolean
  /** 操作条目列表 */
  operations: SyncOperationEntry[]
  /** 文件计数摘要 */
  summary: SyncSummary
  /** 错误信息（仅在失败时有值） */
  error?: string
}

/** 增量同步结果 */
export interface IncrementalSyncResult {
  /** 上传的文件列表 */
  uploaded: string[]
  /** 下载的文件列表 */
  downloaded: string[]
  /** 冲突的文件列表（mtime 决策已自动处理） */
  conflicted: string[]
  /** 跳过的文件列表（无变更） */
  skipped: string[]
  /** 删除的远程文件列表 */
  deletedRemote: string[]
  /** 删除的本地文件列表 */
  deletedLocal: string[]
  /** 同步耗时（毫秒） */
  duration: number
  /** 本次同步会话 ID */
  sessionId: string
  /** 可选：因 409 SYNC_REVISION_CONFLICT 乐观锁冲突而暂缓提交、留待下一轮合并的单文件路径列表 */
  revisionConflicts?: string[]
  /** 可选：本轮同步完成后，已观测到更新的远端 `headRevision`（高于本机同步后的本地游标），需立即续跑一轮拉取 */
  pendingRemoteHeadRevision?: number
}

// ── 版本管理类型 ─────────────────────────────────────────────

/** 版本快照 */
export interface VersionSnapshot {
  /** 版本 ID（时间戳） */
  id: number
  /** 文件相对路径 */
  filePath: string
  /** 文件大小（字节） */
  size: number
  /** 创建时间 */
  createdAt: Date
  /** 备份原因 */
  reason: 'sync' | 'edit' | 'conflict'
}

/** 版本历史条目（UI 展示用） */
export interface VersionHistoryEntry {
  /** 提交记录 */
  commit: GitCommit
  /** 文件变更列表 */
  changes: FileChange[]
  /** 是否为当前版本 */
  isCurrent: boolean
}

// ── 同步进度类型 ──────────────────────────────────────────────

/** 同步进度事件 */
export interface SyncProgressEvent {
  /** 当前阶段 */
  phase: 'scanning' | 'comparing' | 'syncing' | 'finalizing'
  /** 当前已处理文件数 */
  current: number
  /** 总文件数 */
  total: number
  /** 当前操作的文件相对路径 */
  fileName?: string
  /** 操作类型 */
  action?: 'upload' | 'download' | 'delete' | 'skip'
  /** 状态描述文本 */
  statusText?: string
  /** 当前文件已传输字节（大文件分片上传/下载） */
  fileBytesDone?: number
  /** 当前文件总字节 */
  fileBytesTotal?: number
}

/** 同步进度回调 */
export type SyncProgressCallback = (event: SyncProgressEvent) => void

// ── Git 状态类型 ──────────────────────────────────────────────

/** Git 工作区文件状态 */
export interface GitStatusFile {
  path: string
  stagedStatus: FileChangeStatus | ''
  unstagedStatus: FileChangeStatus | ''
}

/** Git 工作区状态 */
export interface GitStatus {
  staged: GitStatusFile[]
  unstaged: GitStatusFile[]
  untracked: string[]
  conflicted: string[]
  hasChanges: boolean
}

/** Git stash 条目 */
export interface GitStashEntry {
  index: number
  message: string
  date: Date
  branch: string
}

/** 整库回滚前的上下文（用于确认提示） */
export interface GitRollbackAllContext {
  /** 是否已配置远程仓库 */
  hasRemote: boolean
  /** 工作区是否有未提交修改 */
  hasUncommittedChanges: boolean
  /** 目标提交之后、当前 HEAD 之前的提交数量 */
  commitsAfterTarget: number
}
