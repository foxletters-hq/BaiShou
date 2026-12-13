import { NativeModule } from 'expo-modules-core'

type ServerEvents = {
  onFileReceived: (event: { path: string }) => void
  onMcpHttpRequest: (event: {
    requestId: string
    method: string
    /** 含 query 的路径；旧版原生可能缺失，默认按 /mcp */
    path?: string
    headers: Record<string, string>
    body: string
  }) => void
  onLanUploadStarted: (event: { totalBytes: number }) => void
  onLanUploadProgress: (event: { writtenBytes: number; totalBytes: number }) => void
  onLanUploadFailed: (event: { reason: string }) => void
  onLanSendProgress: (event: { writtenBytes: number; totalBytes: number }) => void
  onHttpServerPortChanged: (event: {
    port: number
    requestedPort?: number
    /** 新原生模块会区分 MCP / LAN；旧版 APK 不返回此字段 */
    server?: 'mcp' | 'lan'
  }) => void
  onStorageRootCopyProgress: (event: { itemName: string }) => void
  onArchiveImportProgress: (event: {
    phase: string
    current: number
    total: number
    detail: string
  }) => void
  onSyncHttpTransferProgress: (event: {
    filePath: string
    writtenBytes: number
    totalBytes: number
  }) => void
}

export type ExternalPathInfo = {
  exists: boolean
  isDirectory: boolean
  modificationTime: number
  size: number
}

export type ExternalIncrementalSyncScanEntry = {
  relPath: string
  size: number
  mtimeMs: number
  isFile: boolean
}

export type NativeSessionJsonStreamHeader = {
  handleId: string | null
  sessionJson: string | null
  topMetaJson?: string | null
  snapshotsJson?: string | null
  coldShardsJson?: string | null
  messageCount: number
}

export type NativeSessionJsonStreamBatch = {
  messagesJson: string
  count: number
  done: boolean
}

export type PickDirectoryResult =
  | { canceled: true }
  | { canceled: false; path: string; uri: string }

export type MirrorProductionLegacyResult = {
  mirrored?: boolean
  productionInstalled?: boolean
  journalFilesCopied?: number
  reason?: string
}

export type McpHttpResponseEnvelope = {
  statusCode: number
  headers: Record<string, string>
  body: string
}

export type StoragePermissionState = {
  allFilesManager: boolean
  appOpsAllFiles: boolean
  standardStorage: boolean
  probeWritable: boolean
  safTree: boolean
  effectiveAccess: boolean
}

export type NativeZipArchiveExportResult = {
  outputPath: string
  entryCount: number
  uncompressedBytes: number
  zipBytes: number
}

export type NativeE2eeEncryptFileResult = {
  ciphertextByteLength: number
  sha256Hex: string
  ivHex: string
  plaintextMd5Hex: string
}

export type NativeE2eeDownloadDecryptResult = {
  plaintextByteLength: number
  status: number
}

export type HistoricalProcessExitReason = {
  timestamp: number
  pid: number
  reason: number
  reasonName: string
  status: number
  importance: number
  pssKb: number
  rssKb: number
  description: string
  /** Android 11+ CRASH / CRASH_NATIVE / ANR 退出附带的受控截断堆栈（旧版 APK 或无 trace 时为空/缺省） */
  trace?: string
}

export type BackgroundKeepAliveOemKey =
  | 'honor'
  | 'huawei'
  | 'xiaomi'
  | 'oppo'
  | 'vivo'
  | 'samsung'
  | 'generic'

export type BackgroundKeepAliveStatus = {
  ignoringBatteryOptimizations: boolean
  notificationsEnabled: boolean
  keepAliveActive: boolean
  oemKey: BackgroundKeepAliveOemKey
  sdkInt: number
}

/**
 * 原生模块方法表。拆到独立类型文件，是为了让探测 / 文件 / 传输实现能共用同一份声明，
 * 而不把 50+ 方法签名复制进每个能力文件。
 */
export declare class ExpoBaishouServerModule extends NativeModule<ServerEvents> {
  startServer(port: number, authToken?: string | null): number
  getServerPort(): number
  stopServer(): void
  startLanServer(port: number): number
  getLanServerPort(): number
  stopLanServer(): void
  hasIndependentLanServer(): boolean
  resolveMcpHttpResponse(requestId: string, responseBody: string): boolean
  beginMcpHttpStream(requestId: string, responseBody: string): boolean
  pushMcpHttpStreamChunk(requestId: string, chunk: string): boolean
  endMcpHttpStream(requestId: string): boolean
  hasAllFilesAccess(): boolean
  openAllFilesAccessSettings(): boolean
  getStoragePermissionOemKey(): string
  getStoragePermissionState(): Record<string, boolean>
  probeExternalStorageWritable(): boolean
  getLegacyFlutterStorageRoots(): string[]
  readLegacyFlutterSharedPreferencesXml(): string | null
  getLegacyFlutterAvatarsDirectory(): string | null
  externalGetInfo(path: string): ExternalPathInfo
  externalGetInfoAsync?(path: string): Promise<ExternalPathInfo>
  externalMakeDirectory(path: string, intermediates: boolean): void
  externalMakeDirectoryAsync?(path: string, intermediates: boolean): Promise<void>
  externalWriteString(path: string, content: string): void
  externalWriteStringAsync?(path: string, content: string): Promise<void>
  externalAppendString(path: string, content: string): void
  externalAppendStringAsync?(path: string, content: string): Promise<void>
  externalWriteBase64(path: string, base64: string): void
  externalWriteBase64Async?(path: string, base64: string): Promise<void>
  externalReadString(path: string): string
  externalReadStringAsync?(path: string): Promise<string>
  externalReadHeadString?(path: string, maxBytes: number): string
  externalReadHeadStringAsync?(path: string, maxBytes: number): Promise<string>
  localReadHeadString?(path: string, maxBytes: number): string
  localReadHeadStringAsync?(path: string, maxBytes: number): Promise<string>
  openSessionJsonStreamAsync?(path: string): Promise<NativeSessionJsonStreamHeader>
  readSessionJsonStreamBatchAsync?(
    handleId: string,
    maxCount: number,
    maxChars: number
  ): Promise<NativeSessionJsonStreamBatch>
  closeSessionJsonStreamAsync?(handleId: string): Promise<void>
  rewriteSessionJsonMetaAsync?(
    path: string,
    targetVaultName: string,
    targetVaultId: string
  ): Promise<boolean>
  externalReadBase64(path: string): string
  externalReadBase64Async?(path: string): Promise<string>
  externalDelete(path: string, idempotent: boolean): void
  externalDeleteAsync?(path: string, idempotent: boolean): Promise<void>
  externalReadDirectory(path: string): string[]
  externalReadDirectoryAsync?(path: string): Promise<string[]>
  externalScanIncrementalSyncFiles(
    path: string
  ): Promise<ExternalIncrementalSyncScanEntry[]> | ExternalIncrementalSyncScanEntry[]
  externalScanIncrementalSyncFilesScoped?(
    path: string,
    allowedVaultDirs: string[]
  ): Promise<ExternalIncrementalSyncScanEntry[]> | ExternalIncrementalSyncScanEntry[]
  localGetInfo(path: string): ExternalPathInfo
  localGetInfoAsync?(path: string): Promise<ExternalPathInfo>
  localReadDirectory(path: string): string[]
  localReadDirectoryAsync?(path: string): Promise<string[]>
  localScanIncrementalSyncFiles(
    path: string
  ): Promise<ExternalIncrementalSyncScanEntry[]> | ExternalIncrementalSyncScanEntry[]
  localScanIncrementalSyncFilesScoped?(
    path: string,
    allowedVaultDirs: string[]
  ): Promise<ExternalIncrementalSyncScanEntry[]> | ExternalIncrementalSyncScanEntry[]
  localMd5Hex(path: string): Promise<string> | string
  externalMd5Hex(path: string): Promise<string> | string
  readFileChunkBase64(path: string, position: number, length: number): string
  cancelHttpUploadFile(filePath?: string | null): void
  httpUploadFileAsync(
    url: string,
    filePath: string,
    method: string,
    headers: Record<string, string>
  ): Promise<{ status: number }>
  localAppendString(path: string, content: string): void
  localAppendStringAsync?(path: string, content: string): Promise<void>
  nativeUnzipArchive(zipPath: string, destDir: string): Promise<void>
  nativeZipArchiveExport(
    storageRoot: string,
    supplementRoot: string | null,
    outputZip: string
  ): Promise<{
    outputPath: string
    entryCount: number
    uncompressedBytes: number
    zipBytes: number
  }>
  nativeCopyArchiveExtractToRoot(extractDir: string, rootDir: string): Promise<void>
  nativeCopyStorageRootAsync(sourceRoot: string, targetRoot: string): Promise<void>
  uploadLanFileAsync(url: string, filePath: string): Promise<{ status: number }>
  externalMove(fromPath: string, toPath: string): void
  externalMoveAsync?(fromPath: string, toPath: string): Promise<void>
  externalCopy(fromPath: string, toPath: string): void
  externalCopyAsync(fromPath: string, toPath: string): Promise<void>
  externalCopyFileAsync(fromPath: string, toPath: string): Promise<void>
  pickDirectoryAsync(): Promise<PickDirectoryResult>
  mirrorProductionLegacyToExternal(): MirrorProductionLegacyResult
  supportsBackgroundOnlyAgentKeepAlive?(): boolean
  startAgentKeepAlive?(sessionId?: string, title?: string, content?: string): boolean
  touchAgentKeepAlive?(sessionId?: string): boolean
  stopAgentKeepAlive?(sessionId?: string): boolean
  isAgentKeepAliveActive?(): boolean
  getHistoricalProcessExitReasons?(maxCount?: number): HistoricalProcessExitReason[]
  consumeLastNativeCrashTrace?(): string | null
  getBackgroundKeepAliveStatus?(): Record<string, unknown>
  requestIgnoreBatteryOptimizations?(): boolean
  openOemBackgroundSettings?(): boolean
  openAppNotificationSettings?(): boolean
  saveImageToGalleryAsync?(uriOrData: string): Promise<string>
  launchAppPackage?(packageName: string): boolean
  pbkdf2Sha256Async?(
    password: string,
    saltBase64: string,
    iterations: number,
    keyByteLength: number
  ): Promise<string>
  e2eeEncryptFileAsync?(
    srcPath: string,
    destCipherPath: string,
    dekHex: string
  ): Promise<NativeE2eeEncryptFileResult>
  e2eeHttpDownloadAndDecryptFileAsync?(
    downloadUrl: string,
    destPlainPath: string,
    dekHex: string,
    ivHex: string,
    expectedSha256Hex: string,
    headers?: Record<string, string> | null
  ): Promise<NativeE2eeDownloadDecryptResult>
}
