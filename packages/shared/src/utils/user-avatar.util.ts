import type { BaiShouCloudUserTitleDto } from '../sync/baishou-cloud-account.types'
import {
  USER_DEFAULT_AVATAR_SENTINEL,
  BUILTIN_USER_AVATAR_PREFIX,
  BUILTIN_USER_AVATAR_IDS,
  type BuiltinUserAvatarId,
  DEFAULT_BUILTIN_USER_AVATAR_ID,
  DEFAULT_BUILTIN_USER_AVATAR_PATH,
  isBuiltinUserAvatarPath,
  parseBuiltinUserAvatarId,
  toBuiltinUserAvatarPath
} from '../constants/builtin-user-avatars.constants'

export {
  USER_DEFAULT_AVATAR_SENTINEL,
  BUILTIN_USER_AVATAR_PREFIX,
  BUILTIN_USER_AVATAR_IDS,
  type BuiltinUserAvatarId,
  DEFAULT_BUILTIN_USER_AVATAR_ID,
  DEFAULT_BUILTIN_USER_AVATAR_PATH,
  isBuiltinUserAvatarPath,
  parseBuiltinUserAvatarId,
  toBuiltinUserAvatarPath
}

export interface CloudAccountAvatarOption {
  isLoggedIn: boolean
  avatarUrl?: string | null
  accountName?: string | null
  equippedTitle?: BaiShouCloudUserTitleDto | null
  onUseCloudAvatar?: () => Promise<void> | void
}

export const CLOUD_AVATAR_SYNC_SIG_KEY = 'baishou_last_synced_cloud_avatar_sig'

/** 是否为用户自定义上传的头像（非空且非默认/内置预设） */
export function isCustomUserAvatar(avatarPath: string | null | undefined): boolean {
  if (!avatarPath) return false
  const trimmed = avatarPath.trim()
  if (trimmed === '' || trimmed === USER_DEFAULT_AVATAR_SENTINEL) return false
  if (isBuiltinUserAvatarPath(trimmed)) return false
  return true
}

/** 计算云头像 URL / DataURL 的轻量稳定指纹，避免直接存储大体积 Base64 */
export function computeCloudAvatarFingerprint(avatarUrl: string): string {
  const trimmed = avatarUrl.trim()
  let hash = 0x811c9dc5
  for (let i = 0; i < trimmed.length; i++) {
    hash ^= trimmed.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return `${trimmed.length}:${(hash >>> 0).toString(16)}`
}

/** 归一化本地头像路径（将 local:///.../avatars/foo.png 统一为 avatars/foo.png） */
export function normalizeAvatarComparisonKey(avatarPath?: string | null): string {
  const raw = (avatarPath || '').trim().replace(/\\/g, '/')
  const idx = raw.toLowerCase().lastIndexOf('avatars/')
  return idx >= 0 ? raw.slice(idx) : raw
}

export function buildSyncedCloudAvatarSignature(params: {
  userId?: string | null
  cloudAvatarUrl: string
  localAvatarPath?: string | null
}): string {
  const uid = (params.userId || 'anon').trim()
  const fp = computeCloudAvatarFingerprint(params.cloudAvatarUrl)
  const localKey = normalizeAvatarComparisonKey(params.localAvatarPath)
  return `${uid}|${fp}|${localKey}`
}

/**
 * 登录后是否弹窗询问用户「使用云账号头像」还是「保留本地头像」：
 * - 云端未设置头像时不提示；
 * - 本地头像与云端头像已一致（或就是上一次从同一云端头像导入的本地副本且未被修改）时不重复提示。
 */
export function shouldPromptPostLoginCloudAvatarChoice(params: {
  userId?: string | null
  cloudAvatarUrl?: string | null
  localAvatarPath?: string | null
  lastSyncedSignature?: string | null
}): boolean {
  const cloudUrl = params.cloudAvatarUrl?.trim() ?? ''
  if (!cloudUrl) return false
  const localRaw = params.localAvatarPath?.trim() ?? ''
  if (localRaw === cloudUrl) return false
  if (params.lastSyncedSignature) {
    const expected = buildSyncedCloudAvatarSignature({
      userId: params.userId,
      cloudAvatarUrl: cloudUrl,
      localAvatarPath: localRaw
    })
    if (params.lastSyncedSignature === expected) return false
  }
  return true
}
