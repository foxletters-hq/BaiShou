import type { IStoragePathService } from '../vault/storage-path.types'
import type {
  AttachmentItem,
  DiaryAttachmentFileItem,
  EmojiAttachmentFileItem,
  EmojiImportResult,
  IAttachmentManager,
  SessionAttachmentGroup
} from './attachment-manager.types'
import { AttachmentAvatarOps } from './attachment-manager.avatar'
import { AttachmentBackgroundOps } from './attachment-manager.background'
import { AttachmentDiaryOps } from './attachment-manager.diary'
import { AttachmentEmojiOps } from './attachment-manager.emoji'
import { AttachmentSessionOps } from './attachment-manager.session'

interface AttachmentDomainModules {
  readonly avatar: AttachmentAvatarOps
  readonly session: AttachmentSessionOps
  readonly diary: AttachmentDiaryOps
  readonly wallpaper: AttachmentBackgroundOps
  readonly sticker: AttachmentEmojiOps
}

export class AttachmentManagerService implements IAttachmentManager {
  private readonly domains: AttachmentDomainModules

  constructor(storagePaths: IStoragePathService) {
    this.domains = {
      avatar: new AttachmentAvatarOps(storagePaths),
      session: new AttachmentSessionOps(storagePaths),
      diary: new AttachmentDiaryOps(storagePaths),
      wallpaper: new AttachmentBackgroundOps(storagePaths),
      sticker: new AttachmentEmojiOps(storagePaths)
    }
  }

  importAvatar(sourcePath: string, prefix?: string, _sourceByteSize?: number): Promise<string> {
    return this.domains.avatar.importAvatar(sourcePath, prefix)
  }

  resolveAvatarPath(relativePath: string): Promise<string> {
    return this.domains.avatar.resolveAvatarPath(relativePath)
  }

  deleteAvatar(relativePath: string): Promise<boolean> {
    return this.domains.avatar.deleteAvatar(relativePath)
  }

  listOrphans(activeSessionIds: Set<string>): Promise<AttachmentItem[]> {
    return this.domains.session.listOrphans(activeSessionIds)
  }

  deleteBatch(ids: string[]): Promise<void> {
    return this.domains.session.deleteBatch(ids)
  }

  listSessionGroups(activeSessionIds: Set<string>): Promise<SessionAttachmentGroup[]> {
    return this.domains.session.listSessionGroups(activeSessionIds)
  }

  deleteFile(sessionId: string, fileName: string): Promise<void> {
    return this.domains.session.deleteFile(sessionId, fileName)
  }

  deleteFilesReferencedByParts(
    sessionId: string,
    parts: ReadonlyArray<{ type?: string; data?: unknown }>
  ): Promise<void> {
    return this.domains.session.deleteFilesReferencedByParts(sessionId, parts)
  }

  listDiaryAttachments(): Promise<DiaryAttachmentFileItem[]> {
    return this.domains.diary.listDiaryAttachments()
  }

  deleteDiaryAttachment(filePath: string): Promise<void> {
    return this.domains.diary.deleteDiaryAttachment(filePath)
  }

  importBackground(sourceUri: string): Promise<string> {
    return this.domains.wallpaper.importBackground(sourceUri)
  }

  resolveBackgroundPath(storedKey: string): Promise<string> {
    return this.domains.wallpaper.resolveBackgroundPath(storedKey)
  }

  importEmoji(sourceUri: string): Promise<EmojiImportResult> {
    return this.domains.sticker.importEmoji(sourceUri)
  }

  resolveEmojiPath(storedKey: string): Promise<string> {
    return this.domains.sticker.resolveEmojiPath(storedKey)
  }

  listEmojis(): Promise<string[]> {
    return this.domains.sticker.listEmojis()
  }

  listEmojiAttachmentFiles(): Promise<EmojiAttachmentFileItem[]> {
    return this.domains.sticker.listEmojiAttachmentFiles()
  }

  deleteEmoji(storedKey: string): Promise<boolean> {
    return this.domains.sticker.deleteEmoji(storedKey)
  }
}
