import AsyncStorage from '@react-native-async-storage/async-storage'
import { emitDomainMutation, type IAttachmentManager, type IFileSystem } from '@baishou/core-mobile'
import {
  CLOUD_AVATAR_SYNC_SIG_KEY,
  USER_PROFILE_SETTINGS_KEY,
  buildSyncedCloudAvatarSignature,
  getUserProfileFromSettings,
  saveUserProfileToSettings
} from '@baishou/shared'
import { resolveUserAvatarForMobileUi } from './user-avatar-display.util'
import { notifyUserProfileRefresh } from './user-profile-refresh-signal'

type MobileSettingsStore = Parameters<typeof getUserProfileFromSettings>[0] &
  Parameters<typeof saveUserProfileToSettings>[0]

export async function readMobileLastSyncedCloudAvatarSig(): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(CLOUD_AVATAR_SYNC_SIG_KEY)
  } catch {
    return null
  }
}

export async function writeMobileLastSyncedCloudAvatarSig(params: {
  userId?: string | null
  cloudAvatarUrl: string
  localAvatarPath?: string | null
}): Promise<void> {
  try {
    const sig = buildSyncedCloudAvatarSignature(params)
    await AsyncStorage.setItem(CLOUD_AVATAR_SYNC_SIG_KEY, sig)
  } catch {
    // ignore storage errors
  }
}

/**
 * 将官方云账号头像导入移动端本地用户头像目录并写入设置，
 * 立即刷新头像缓存与全局监听（AgentScreen / SettingsScreen 等实时更新）。
 */
export async function applyCloudAvatarToMobileProfile(params: {
  userId?: string | null
  cloudAvatarUrl: string
  services: {
    settingsManager: MobileSettingsStore
    attachmentManager: IAttachmentManager
    fileSystem: IFileSystem
  }
}): Promise<string> {
  const trimmedUrl = params.cloudAvatarUrl.trim()
  if (!trimmedUrl) {
    throw new Error('EMPTY_CLOUD_AVATAR_URL')
  }

  const importedPath = await params.services.attachmentManager.importAvatar(
    trimmedUrl,
    'user_avatar'
  )
  const userProfile = await getUserProfileFromSettings(params.services.settingsManager)
  await saveUserProfileToSettings(params.services.settingsManager, {
    ...userProfile,
    avatarPath: importedPath
  })

  emitDomainMutation({
    domain: 'settings',
    action: 'update',
    meta: { key: USER_PROFILE_SETTINGS_KEY },
    reason: 'cloud-avatar-imported'
  })
  await resolveUserAvatarForMobileUi(
    importedPath,
    params.services.attachmentManager,
    params.services.fileSystem,
    { forceReload: true }
  )
  await writeMobileLastSyncedCloudAvatarSig({
    userId: params.userId,
    cloudAvatarUrl: trimmedUrl,
    localAvatarPath: importedPath
  })
  notifyUserProfileRefresh()
  return importedPath
}
