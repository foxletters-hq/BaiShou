import {
  CHAT_BACKGROUND_CROP_ASPECT,
  collectSessionAttachmentFileNames,
  extractReferencedFileNames,
  isAttachmentPoolFolderName,
  normalizePersistedAvatarPath
} from '@baishou/shared'
import {
  joinPath,
  basename,
  type IAttachmentManager,
  type AttachmentItem,
  type SessionAttachmentGroup,
  type DiaryAttachmentFileItem,
  type IFileSystem,
  type IStoragePathService,
  type EmojiImportResult
} from '@baishou/core-mobile'
import {
  compressImageForAvatarImport,
  compressImageForBackgroundImport
} from '../utils/mobile-attachment-image-resolver'
import {
  importUriToPath,
  inferImageExtension,
  tryImportInlineOrRemoteAvatarUri
} from './mobile-uri-import'
import { toFileUri } from './android-external-fs'
import {
  deleteMobileEmoji,
  importMobileEmoji,
  listMobileEmojiAttachmentFiles,
  listMobileEmojis,
  pickAndImportMobileEmojis,
  recoverPendingMobileEmojiPickerResult,
  resolveMobileEmojiPath
} from './mobile-attachment-manager.emoji'
import {
  isUserAvatarPrefix,
  listMobileAvatarCandidateDirs,
  mirrorUserAvatarToRootIfNeeded,
  resolveMobileAvatarPathWithHeal
} from './mobile-user-avatar-mirror.util'
/** 移动端附件管理，所有 vault 读写经 IFileSystem。 */
export class MobileAttachmentManagerService implements IAttachmentManager {
  constructor(
    private readonly pathService: IStoragePathService,
    private readonly fileSystem: IFileSystem
  ) {}

  private emojiDeps() {
    return { pathService: this.pathService, fileSystem: this.fileSystem }
  }

  async importAvatar(
    absoluteSourcePath: string,
    prefix = 'agent',
    sourceByteSize?: number
  ): Promise<string> {
    const avatarsDir = isUserAvatarPrefix(prefix)
      ? await this.pathService.getUserAvatarsDirectory()
      : await this.pathService.getAvatarsDirectory()

    const persisted = normalizePersistedAvatarPath(absoluteSourcePath)
    if (persisted?.startsWith('avatars/')) {
      const filename = basename(persisted)
      const existingPath = joinPath(avatarsDir, filename)
      if (await this.fileSystem.exists(existingPath)) {
        await mirrorUserAvatarToRootIfNeeded(
          this.pathService,
          this.fileSystem,
          prefix,
          existingPath,
          filename
        )
        return `avatars/${filename}`
      }
    }
    const inlineOrRemote = await tryImportInlineOrRemoteAvatarUri(
      absoluteSourcePath,
      avatarsDir,
      prefix,
      this.fileSystem
    )
    if (inlineOrRemote) {
      const filename = basename(inlineOrRemote)
      await mirrorUserAvatarToRootIfNeeded(
        this.pathService,
        this.fileSystem,
        prefix,
        joinPath(avatarsDir, filename),
        filename
      )
      return inlineOrRemote
    }
    const compressedSource = await compressImageForAvatarImport(absoluteSourcePath, sourceByteSize)
    const ext = inferImageExtension(compressedSource)
    const name = `${prefix}_${Date.now()}.${ext}`
    const targetPath = joinPath(avatarsDir, name)
    await importUriToPath(compressedSource, targetPath, this.fileSystem)
    await mirrorUserAvatarToRootIfNeeded(
      this.pathService,
      this.fileSystem,
      prefix,
      targetPath,
      name
    )
    return `avatars/${name}`
  }

  async resolveAvatarPath(relativePath: string): Promise<string> {
    return resolveMobileAvatarPathWithHeal(this.pathService, this.fileSystem, relativePath)
  }

  async deleteAvatar(relativePath: string): Promise<boolean> {
    const persisted = normalizePersistedAvatarPath(relativePath)
    if (!persisted?.startsWith('avatars/')) return false
    const filename = basename(persisted)
    if (!filename || filename.includes('..')) return false

    let anyDeleted = false
    for (const candidateDir of await listMobileAvatarCandidateDirs(
      this.pathService,
      this.fileSystem,
      persisted
    )) {
      const targetFile = joinPath(candidateDir, filename)
      try {
        const present = await this.fileSystem.exists(targetFile)
        if (!present) continue
        await this.fileSystem.unlink(targetFile)
        anyDeleted = true
      } catch (err) {
        console.warn(`[MobileAttachmentManager] Failed to delete avatar: ${targetFile}`, err)
      }
    }
    return anyDeleted
  }

  async listOrphans(activeSessionIds: Set<string>): Promise<AttachmentItem[]> {
    const groups = await this.listSessionGroups(activeSessionIds)
    return groups
      .filter((g) => g.isOrphan)
      .map((g) => ({
        id: g.sessionId,
        name: g.sessionTitle || g.sessionId,
        sizeMB: g.totalSizeMB,
        isOrphan: true,
        fileCount: g.fileCount,
        date: new Date().toISOString()
      }))
  }

  async listSessionGroups(activeSessionIds: Set<string>): Promise<SessionAttachmentGroup[]> {
    const attDir = await this.pathService.getAttachmentsBaseDirectory()
    if (!(await this.fileSystem.exists(attDir))) return []

    const sessionIds = await this.fileSystem.readdir(attDir)
    const out: SessionAttachmentGroup[] = []

    for (const sessionId of sessionIds) {
      if (isAttachmentPoolFolderName(sessionId)) continue

      const sessionDir = joinPath(attDir, sessionId)
      const dirStat = await this.fileSystem.stat(sessionDir).catch(() => null)
      if (!dirStat?.isDirectory) continue

      const files = await this.fileSystem.readdir(sessionDir)
      let total = 0
      const items = []
      for (const name of files) {
        if (name === '.nomedia') continue
        const fp = joinPath(sessionDir, name)
        const st = await this.fileSystem.stat(fp).catch(() => null)
        if (!st?.isFile) continue
        const sizeMB = (st.size ?? 0) / (1024 * 1024)
        total += sizeMB
        items.push({
          name,
          path: fp,
          sizeMB,
          birthtime: new Date().toISOString()
        })
      }

      if (items.length === 0) {
        await this.fileSystem.rm(sessionDir, { recursive: true, force: true }).catch(() => {})
        continue
      }

      out.push({
        sessionId,
        isOrphan: !activeSessionIds.has(sessionId),
        totalSizeMB: total,
        fileCount: items.length,
        files: items
      })
    }
    return out
  }

  async deleteFile(sessionId: string, fileName: string): Promise<void> {
    const attDir = await this.pathService.getAttachmentsBaseDirectory()
    const safeSessionId = sessionId.replace(/[/\\]/g, '')
    const safeFileName = fileName.replace(/[/\\]/g, '')
    if (
      isAttachmentPoolFolderName(safeSessionId) ||
      safeSessionId.trim() === '' ||
      safeFileName.trim() === '' ||
      safeFileName === '.' ||
      safeFileName === '..' ||
      safeFileName === '.nomedia'
    ) {
      return
    }

    const sessionDir = joinPath(attDir, safeSessionId)
    const fp = joinPath(sessionDir, safeFileName)
    // 二次确认未逃出会话目录（防御 joinPath 解析异常）
    if (!fp.startsWith(sessionDir + '/') && fp !== sessionDir) {
      return
    }

    try {
      await this.fileSystem.unlink(fp)
    } catch {
      return
    }

    if (await this.fileSystem.exists(sessionDir)) {
      const remaining = await this.fileSystem.readdir(sessionDir)
      if (remaining.length === 0) {
        await this.fileSystem.rm(sessionDir, { recursive: true, force: true }).catch(() => {})
      }
    }
  }

  async deleteFilesReferencedByParts(
    sessionId: string,
    parts: ReadonlyArray<{ type?: string; data?: unknown }>
  ): Promise<void> {
    const fileNames = collectSessionAttachmentFileNames(sessionId, parts)
    for (const fileName of fileNames) {
      await this.deleteFile(sessionId, fileName).catch(() => {})
    }
  }

  async deleteBatch(ids: string[]): Promise<void> {
    const attDir = await this.pathService.getAttachmentsBaseDirectory()
    for (const id of ids) {
      const safeId = id.replace(/[/\\]/g, '')
      if (isAttachmentPoolFolderName(safeId) || safeId.trim() === '') continue
      const fp = joinPath(attDir, safeId)
      await this.fileSystem.rm(fp, { recursive: true, force: true })
    }
  }

  async listDiaryAttachments(): Promise<DiaryAttachmentFileItem[]> {
    const journalsDir = await this.pathService.getJournalsBaseDirectory()
    if (!(await this.fileSystem.exists(journalsDir))) return []

    const list: DiaryAttachmentFileItem[] = []
    const years = await this.fileSystem.readdir(journalsDir)

    for (const year of years) {
      if (!/^\d{4}$/.test(year)) continue
      const yearPath = joinPath(journalsDir, year)
      const yearStat = await this.fileSystem.stat(yearPath).catch(() => null)
      if (!yearStat?.isDirectory) continue

      const months = await this.fileSystem.readdir(yearPath)
      for (const month of months) {
        if (!/^\d{2}$/.test(month)) continue
        const monthPath = joinPath(yearPath, month)
        const monthStat = await this.fileSystem.stat(monthPath).catch(() => null)
        if (!monthStat?.isDirectory) continue

        const attachDir = joinPath(monthPath, 'attachment')
        if (!(await this.fileSystem.exists(attachDir))) continue

        const attachEntries = await this.fileSystem.readdir(attachDir)
        const monthFileStats = (
          await Promise.all(
            attachEntries.map(async (name) => {
              const fullFilePath = joinPath(attachDir, name)
              const st = await this.fileSystem.stat(fullFilePath).catch(() => null)
              return st?.isFile ? { name, fullFilePath, size: st.size ?? 0 } : null
            })
          )
        ).filter((item): item is { name: string; fullFilePath: string; size: number } =>
          Boolean(item)
        )
        if (monthFileStats.length === 0) continue

        const referencedNames = new Set<string>()
        const diaryLowerTexts: string[] = []
        const siblingFiles = await this.fileSystem.readdir(monthPath)
        const diaryFiles = siblingFiles.filter((f) => /^\d{4}-\d{2}-\d{2}\.md$/.test(f))

        await Promise.all(
          diaryFiles.map(async (df) => {
            try {
              const content = await this.fileSystem.readFile(joinPath(monthPath, df))
              diaryLowerTexts.push(content.toLowerCase())
              for (const ref of extractReferencedFileNames(content)) {
                referencedNames.add(ref)
              }
            } catch {
              // ignore
            }
          })
        )

        for (const { name, fullFilePath, size } of monthFileStats) {
          const relativePath = fullFilePath
            .slice(journalsDir.length)
            .replace(/^[/\\]/, '')
            .replace(/\\/g, '/')
          const lowerFileName = name.toLowerCase()
          let isOrphan = !referencedNames.has(lowerFileName)
          if (isOrphan && diaryLowerTexts.length > 0) {
            isOrphan = !diaryLowerTexts.some((lowerContent) => lowerContent.includes(lowerFileName))
          }

          list.push({
            name,
            path: fullFilePath,
            relativePath,
            sizeMB: size / (1024 * 1024),
            birthtime: new Date().toISOString(),
            yearMonth: `${year}-${month}`,
            isOrphan
          })
        }
      }
    }

    return list
  }

  async deleteDiaryAttachment(filePath: string): Promise<void> {
    try {
      if (await this.fileSystem.exists(filePath)) {
        await this.fileSystem.unlink(filePath)
      }

      let currentDir = joinPath(filePath, '..')
      const journalsDir = await this.pathService.getJournalsBaseDirectory()

      while (currentDir !== journalsDir && currentDir.startsWith(journalsDir)) {
        if (await this.fileSystem.exists(currentDir)) {
          const files = await this.fileSystem.readdir(currentDir)
          if (files.length === 0) {
            await this.fileSystem.rm(currentDir, { recursive: true, force: true })
            currentDir = joinPath(currentDir, '..')
          } else {
            break
          }
        } else {
          break
        }
      }
    } catch (e) {
      console.error(`[MobileAttachmentManager] Failed to delete diary attachment ${filePath}:`, e)
      throw e
    }
  }

  /** 将相册原图压缩后归档至活跃工作区 `backgrounds/` 目录并返回相对键 */
  async importBackground(sourceUri: string): Promise<string> {
    const trimmed = sourceUri?.trim() ?? ''
    if (!trimmed || trimmed.startsWith('backgrounds/')) {
      return sourceUri
    }

    const [poolDir, preparedUri] = await Promise.all([
      this.pathService.getChatBackgroundsDirectory(),
      compressImageForBackgroundImport(trimmed)
    ])
    const fileExtension = inferImageExtension(preparedUri)
    const leafName = `bg_${Date.now()}.${fileExtension}`
    await importUriToPath(preparedUri, joinPath(poolDir, leafName), this.fileSystem)
    return `backgrounds/${leafName}`
  }

  /** 将 `backgrounds/` 相对存储键还原为移动端 Image 可读取的 file:// 地址 */
  async resolveBackgroundPath(storedKey: string): Promise<string> {
    if (!storedKey || !storedKey.startsWith('backgrounds/')) {
      return storedKey
    }

    const leafName = basename(storedKey)
    const poolDir = await this.pathService.getChatBackgroundsDirectory()
    const targetFile = joinPath(poolDir, leafName)
    if (await this.fileSystem.exists(targetFile)) {
      return toFileUri(targetFile)
    }
    throw new Error(`BACKGROUND_FILE_NOT_FOUND: ${storedKey}`)
  }

  /** 从相册选取头像并导入 */
  static async pickAndImportAvatar(
    manager: MobileAttachmentManagerService
  ): Promise<string | null> {
    const ImagePicker = await import('expo-image-picker')
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync()
    if (!perm.granted) return null
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.9
    })
    if (result.canceled || !result.assets[0]?.uri) return null
    return manager.importAvatar(result.assets[0].uri, 'user_avatar')
  }

  /** 打开系统图库裁剪（默认 3:4 纵横比）并将选定壁纸归档至工作区 */
  static async pickAndImportBackground(
    service: MobileAttachmentManagerService
  ): Promise<string | null> {
    const pickerModule = await import('expo-image-picker')
    const permission = await pickerModule.requestMediaLibraryPermissionsAsync()
    if (!permission.granted) return null

    const picked = await pickerModule.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [CHAT_BACKGROUND_CROP_ASPECT[0], CHAT_BACKGROUND_CROP_ASPECT[1]],
      quality: 0.9
    })
    const chosenUri = picked.canceled ? undefined : picked.assets[0]?.uri
    return chosenUri ? service.importBackground(chosenUri) : null
  }

  importEmoji(
    sourceUri: string,
    originalFileName?: string,
    mimeType?: string
  ): Promise<EmojiImportResult> {
    return importMobileEmoji(this.emojiDeps(), sourceUri, { originalFileName, mimeType })
  }

  resolveEmojiPath(storedKey: string): Promise<string> {
    return resolveMobileEmojiPath(this.emojiDeps(), storedKey)
  }

  listEmojiAttachmentFiles() {
    return listMobileEmojiAttachmentFiles(this.emojiDeps())
  }

  listEmojis(): Promise<string[]> {
    return listMobileEmojis(this.emojiDeps())
  }

  deleteEmoji(storedKey: string): Promise<boolean> {
    return deleteMobileEmoji(this.emojiDeps(), storedKey)
  }

  static pickAndImportEmojis(
    service: MobileAttachmentManagerService
  ): Promise<EmojiImportResult[]> {
    return pickAndImportMobileEmojis(service)
  }

  static recoverPendingEmojiPickerResult(
    service: MobileAttachmentManagerService
  ): Promise<EmojiImportResult[]> {
    return recoverPendingMobileEmojiPickerResult(service)
  }
}
