export interface FileStat {
  isFile: boolean
  isDirectory: boolean
  /** File size in bytes when available */
  size?: number
  /** Last modification time (ms since epoch) when available */
  mtimeMs?: number
}

export type FileEncoding = 'utf8' | 'base64'

export interface SessionJsonStreamHeader {
  /** 流式读取句柄；当文件无 messages 数组或 messages 为空时为 null */
  handleId: string | null
  /** 嵌套 session 对象或扁平顶层提取的会话元数据 JSON 字符串 */
  sessionJson: string | null
  /** 顶层标量元数据 JSON 字符串（供扁平旧版或兜底补充） */
  topMetaJson?: string | null
  /** snapshots 数组 JSON 字符串（如有） */
  snapshotsJson?: string | null
  /** coldShards 数组 JSON 字符串（如有） */
  coldShardsJson?: string | null
  /** 文件内 messages 数组总条数 */
  messageCount: number
}

export interface SessionJsonStreamBatch {
  /** 本批消息的 JSON 数组文本 */
  messagesJson: string
  /** 本批返回的消息条数 */
  count: number
  /** 是否已到达 messages 数组末尾 */
  done: boolean
}

/**
 * Cross-platform file I/O abstraction for shared @baishou/core services.
 * Desktop uses {@link NodeFileSystem}; mobile injects an Expo or other adapter.
 */
export interface IFileSystem {
  exists(path: string): Promise<boolean>

  mkdir(path: string, options?: { recursive?: boolean }): Promise<void>

  /**
   * Read a UTF-8 text file.
   * @throws Error with `code: 'ENOENT'` when the file is missing (Node-compatible).
   */
  readFile(path: string, encoding?: FileEncoding): Promise<string>

  /**
   * 仅读取 UTF-8 文本文件前缀（最多 maxBytes 字节，多字节字符边界安全截断），
   * 用于大文件元数据嗅探，避免整文件读入内存触发 OOM。
   */
  readFileHead?(path: string, maxBytes: number): Promise<string>

  writeFile(path: string, data: string, encoding?: FileEncoding): Promise<void>

  /** Copy file or directory tree (recursive when source is a directory). */
  copyFile(src: string, dest: string): Promise<void>

  /**
   * Remove a file. Matches Node: throws `ENOENT` when missing unless the caller catches it.
   */
  unlink(path: string): Promise<void>

  /**
   * List entry names in a directory (not full paths).
   * Matches Node `fs.promises.readdir`: throws `ENOENT` when the directory does not exist.
   * Callers that need a missing directory to behave like an empty listing must catch `ENOENT`.
   */
  readdir(path: string): Promise<string[]>

  stat(path: string): Promise<FileStat>

  /** Atomic rename; used by settings atomic writes. */
  rename(oldPath: string, newPath: string): Promise<void>

  rm(path: string, options?: { recursive?: boolean; force?: boolean }): Promise<void>

  /** 向文本文件末尾追加内容（用于流式写大 JSON，避免整包驻留内存） */
  appendFile(path: string, data: string, encoding?: FileEncoding): Promise<void>

  /** 计算文件内容的 MD5（hex）。支持大文件流式计算，避免整文件读入内存导致 OOM。 */
  md5Hex?(path: string): Promise<string>

  /** 当前运行环境是否支持原生超大会话流式分批读取（省略时按 openSessionJsonStream 是否存在判定） */
  canStreamSessionJson?(): boolean

  /** 打开超大会话 JSON 流式分批读取句柄（原生 JsonReader，不将整文件装入堆） */
  openSessionJsonStream?(path: string): Promise<SessionJsonStreamHeader | null>

  /** 从已打开的会话 JSON 流中顺序读取下一批消息 */
  readSessionJsonStreamBatch?(
    handleId: string,
    maxCount: number,
    maxChars: number
  ): Promise<SessionJsonStreamBatch>

  /** 关闭并释放会话 JSON 流式句柄 */
  closeSessionJsonStream?(handleId: string): Promise<void>

  /** 原生 64KB 缓冲流式重写大体积会话 JSON 的 vaultName/vaultId/assistantId（不进 JS 堆） */
  rewriteSessionJsonMeta?(
    path: string,
    targetVaultName: string,
    targetVaultId: string
  ): Promise<boolean>
}
