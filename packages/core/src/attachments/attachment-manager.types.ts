export interface AttachmentFileItem {
  name: string
  path: string
  sizeMB: number
  birthtime: string
}

/** 表情贴纸池中的物理文件元数据项 */
export interface EmojiAttachmentFileItem {
  name: string
  path: string
  relativePath: string
  sizeMB: number
  birthtime: string
}

/** 单张表情贴纸归档入库后的返回契约 */
export interface EmojiImportResult {
  /** 入库成功后的工作区相对键（例如 'emojis/贴纸名.png'）；失败时为空串 */
  relativePath: string
  /** 去除扩展名后的源文件名语义词（例如 '贴纸名'） */
  originalName: string
  /** 失败原因文本；入库成功时为 null */
  error: string | null
}

export interface SessionAttachmentGroup {
  sessionId: string
  sessionTitle?: string
  isOrphan: boolean
  totalSizeMB: number
  fileCount: number
  files: AttachmentFileItem[]
}

export interface AttachmentItem {
  id: string // Session ID for attachments folder, or the name of the folder if orphan
  name: string
  sizeMB: number
  isOrphan: boolean
  fileCount: number
  date: string
}

export interface DiaryAttachmentFileItem {
  name: string
  path: string // 绝对物理路径 (用于打开位置/删除)
  relativePath: string // 相对 Journals 目录的路径 (如: 2026/05/attachment/pasted_123.png)
  sizeMB: number
  birthtime: string
  yearMonth: string // 格式: YYYY-MM
  isOrphan: boolean // 是否是孤立附件 (在同年月的所有日记中都没有被引用)
}

export interface IAttachmentManager {
  /**
   * 将外部图像导入工作区头像池并返回相对存储键（如 'avatars/agent_123.jpg'）。
   */
  importAvatar(
    absoluteSourcePath: string,
    prefix?: string,
    /** 已知原图字节数时可跳过为测大小重复读取 content://（移动端 ImagePicker fileSize） */
    sourceByteSize?: number
  ): Promise<string>

  /**
   * 将工作区相对头像路径还原为当前平台渲染器可加载的本地 URI。
   */
  resolveAvatarPath(relativePath: string): Promise<string>

  /**
   * 删除自定义头像文件（vault 内，桌面端含全局镜像）。
   * 仅处理 `avatars/` 相对路径；内置头像 / 不存在文件时安全忽略。
   */
  deleteAvatar(relativePath: string): Promise<boolean>

  /**
   * 扫描附件目录并筛出不再关联活跃会话的孤立会话目录。
   */
  listOrphans(activeSessionIds: Set<string>): Promise<AttachmentItem[]>

  /**
   * 按会话聚合附件目录文件列表与体积统计。
   */
  listSessionGroups(activeSessionIds: Set<string>): Promise<SessionAttachmentGroup[]>

  /**
   * 删除指定会话附件子目录下的单个文件。
   */
  deleteFile(sessionId: string, fileName: string): Promise<void>

  /**
   * 按消息 parts 删除会话附件目录内被引用的本地文件（跳过共享资源池）
   */
  deleteFilesReferencedByParts(
    sessionId: string,
    parts: ReadonlyArray<{ type?: string; data?: unknown }>
  ): Promise<void>

  /**
   * 批量清理指定会话 ID 对应的附件目录。
   */
  deleteBatch(ids: string[]): Promise<void>

  /**
   * 扫描日记所有的附件文件，并进行孤立状态的脏检查
   */
  listDiaryAttachments(): Promise<DiaryAttachmentFileItem[]>

  /**
   * 物理删除指定的日记附件文件，并清理可能产生空子文件夹
   */
  deleteDiaryAttachment(filePath: string): Promise<void>

  /** 将选择的图片归档至当前工作区 `backgrounds/` 壁纸池并返回相对键 */
  importBackground(sourceUri: string): Promise<string>

  /** 将 `backgrounds/` 相对壁纸键解析为可渲染的本地协议 URI */
  resolveBackgroundPath(storedKey: string): Promise<string>

  /** 将外部贴纸图片归档至 `emojis/` 目录（保留源文件名语义，同名冲突不覆盖） */
  importEmoji(sourceUri: string): Promise<EmojiImportResult>

  /** 将 `emojis/` 相对贴纸键解析为可渲染的本地协议 URI */
  resolveEmojiPath(storedKey: string): Promise<string>

  /** 列举当前工作区 `emojis/` 池内全部贴纸相对路径 */
  listEmojis(): Promise<string[]>

  /** 扫描贴纸池目录并返回附带体积与时间信息的文件清单 */
  listEmojiAttachmentFiles(): Promise<EmojiAttachmentFileItem[]>

  /** 按 `emojis/` 相对路径移除贴纸物理文件 */
  deleteEmoji(storedKey: string): Promise<boolean>
}
