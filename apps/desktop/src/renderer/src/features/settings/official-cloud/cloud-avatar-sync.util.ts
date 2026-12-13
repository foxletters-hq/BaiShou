import { CLOUD_AVATAR_SYNC_SIG_KEY, buildSyncedCloudAvatarSignature } from '@baishou/shared'
import { useUserProfileStore } from '@baishou/store'

export function readDesktopLastSyncedCloudAvatarSig(): string | null {
  try {
    return typeof localStorage !== 'undefined'
      ? localStorage.getItem(CLOUD_AVATAR_SYNC_SIG_KEY)
      : null
  } catch {
    return null
  }
}

export function writeDesktopLastSyncedCloudAvatarSig(params: {
  userId?: string | null
  cloudAvatarUrl: string
  localAvatarPath?: string | null
}): void {
  try {
    if (typeof localStorage === 'undefined') return
    const sig = buildSyncedCloudAvatarSignature(params)
    localStorage.setItem(CLOUD_AVATAR_SYNC_SIG_KEY, sig)
  } catch {
    // ignore localStorage errors
  }
}

/**
 * 将官方云账号头像写入桌面端本地个人资料（经 profile:save 导入到全局用户头像目录），
 * 并刷新 useUserProfileStore 使侧边栏左下角头像、个人资料卡片与伙伴会话气泡实时更新。
 */
export async function applyCloudAvatarToDesktopProfile(params: {
  userId?: string | null
  cloudAvatarUrl: string
}): Promise<void> {
  const trimmedUrl = params.cloudAvatarUrl.trim()
  if (!trimmedUrl) {
    throw new Error('EMPTY_CLOUD_AVATAR_URL')
  }

  const initialStore = useUserProfileStore.getState()
  if (!initialStore.profile && initialStore.loadProfile) {
    await initialStore.loadProfile()
  }

  const currentProfile = useUserProfileStore.getState().profile || { nickname: '' }
  if (typeof window !== 'undefined' && window.electron) {
    await window.electron.ipcRenderer.invoke('profile:save', {
      ...currentProfile,
      avatarPath: trimmedUrl
    })
  }

  const postStore = useUserProfileStore.getState()
  if (postStore.loadProfile) {
    await postStore.loadProfile()
  }

  const updatedAvatarPath = useUserProfileStore.getState().profile?.avatarPath ?? trimmedUrl
  writeDesktopLastSyncedCloudAvatarSig({
    userId: params.userId,
    cloudAvatarUrl: trimmedUrl,
    localAvatarPath: updatedAvatarPath
  })
}
