import i18n from 'i18next'
import { dialog } from 'electron'
import { USER_DEFAULT_AVATAR_SENTINEL, isBuiltinUserAvatarPath } from '@baishou/shared'
import { DesktopAttachmentManagerService } from './desktop-attachment-manager.service'
import { DesktopStoragePathService } from './path.service'

const AVATAR_IMAGE_EXTENSIONS = ['jpg', 'png', 'jpeg', 'webp', 'gif']
const WALLPAPER_IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp']

function isNonEmptyText(candidate: unknown): candidate is string {
  return typeof candidate === 'string' && candidate.trim().length > 0
}

/**
 * 桌面端用户个人资料与视觉媒体物理文件桥接服务：
 * 在 Electron 主进程侧完成头像与对话壁纸的选取、归档入池与渲染协议解析。
 */
export class ProfileService {
  private readonly pathService = new DesktopStoragePathService()
  private readonly attachmentManager = new DesktopAttachmentManagerService(this.pathService)

  async pickAndSaveAvatar(): Promise<string | null> {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: i18n.t('auto.apps.desktop.src.main.services.profile.service.L22', '选择新头像'),
      buttonLabel: i18n.t('auto.apps.desktop.src.main.services.profile.service.L23', '确定'),
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: AVATAR_IMAGE_EXTENSIONS }]
    })

    const pickedFile = !canceled ? filePaths[0] : undefined
    if (!pickedFile) return null

    const relativeAvatarKey = await this.attachmentManager.importAvatar(pickedFile, 'user_avatar')
    return this.attachmentManager.resolveAvatarPath(relativeAvatarKey)
  }

  /** 打开系统图片选择器选取对话壁纸（保持原图画质归档至 `backgrounds/` 并返回 `local://` 预览地址） */
  async pickAndSaveBackground(): Promise<string | null> {
    const selection = await dialog.showOpenDialog({
      title: i18n.t('settings.chat_background_select', '选取图片'),
      buttonLabel: i18n.t('common.confirm', '确定'),
      properties: ['openFile'],
      filters: [{ name: 'Wallpaper', extensions: WALLPAPER_IMAGE_EXTENSIONS }]
    })

    const chosenFile = selection.canceled ? undefined : selection.filePaths[0]
    if (!chosenFile) return null

    const storedWallpaperKey = await this.attachmentManager.importBackground(chosenFile)
    if (!storedWallpaperKey) return null
    return this.attachmentManager.resolveBackgroundPath(storedWallpaperKey)
  }

  async processProfileInput(draftProfile: Record<string, any>): Promise<void> {
    const rawAvatar = draftProfile.avatarPath
    if (
      isNonEmptyText(rawAvatar) &&
      !rawAvatar.startsWith('avatars/') &&
      !isBuiltinUserAvatarPath(rawAvatar) &&
      rawAvatar !== USER_DEFAULT_AVATAR_SENTINEL
    ) {
      draftProfile.avatarPath = await this.attachmentManager.importAvatar(rawAvatar, 'user_avatar')
    }

    const rawWallpaper = draftProfile.chatBackgroundPath
    if (isNonEmptyText(rawWallpaper) && !rawWallpaper.startsWith('backgrounds/')) {
      draftProfile.chatBackgroundPath = await this.attachmentManager.importBackground(rawWallpaper)
    }
  }

  async mapProfileOutput<T extends Record<string, any> | null | undefined>(
    storedProfile: T
  ): Promise<T> {
    if (!storedProfile) return storedProfile

    if (
      typeof storedProfile.avatarPath === 'string' &&
      storedProfile.avatarPath.startsWith('avatars/')
    ) {
      try {
        ;(storedProfile as Record<string, any>).avatarPath =
          await this.attachmentManager.resolveAvatarPath(storedProfile.avatarPath)
      } catch (err) {
        if (err instanceof Error && err.message === 'AVATAR_FILE_NOT_FOUND') {
          ;(storedProfile as Record<string, any>).avatarPath = USER_DEFAULT_AVATAR_SENTINEL
          ;(storedProfile as Record<string, any>).avatarFileMissing = true
        }
      }
    }

    const wallpaperKey = storedProfile.chatBackgroundPath
    if (typeof wallpaperKey === 'string' && wallpaperKey.startsWith('backgrounds/')) {
      ;(storedProfile as Record<string, any>).chatBackgroundPath = await this.attachmentManager
        .resolveBackgroundPath(wallpaperKey)
        .catch(() => null)
    }

    return storedProfile
  }
}

export const profileService = new ProfileService()
