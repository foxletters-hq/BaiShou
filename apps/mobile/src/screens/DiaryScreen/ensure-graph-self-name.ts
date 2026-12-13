import {
  applyGraphAwakenToProfile,
  GRAPH_SELF_NAME_CONFIGURED_SETTINGS_KEY,
  getUserProfileFromSettings,
  isGraphAwakenProfileComplete,
  normalizeGraphAwakenNickname,
  saveUserProfileToSettings,
  type UserGender,
  type UserProfile,
  type UserProfileSettingsStore
} from '@baishou/shared'
import { notifyUserProfileRefresh } from '../../lib/user-profile-refresh-signal'

export type GraphAwakenProfileFields = {
  nickname: string
  birthday: string
  gender: UserGender
  customGender?: string | null
}

/** 读取当前图谱唤醒状态；需 flag + 有效昵称 + 有效生日 + 有效性别齐全才视为已完成唤醒 */
export async function loadMobileGraphAwakenSelfName(
  settingsManager: Pick<UserProfileSettingsStore, 'get' | 'set'>
): Promise<{
  ready: boolean
  selfName: string | null
  profile: UserProfile
  flag: boolean
}> {
  const flag =
    (await settingsManager.get<boolean>(GRAPH_SELF_NAME_CONFIGURED_SETTINGS_KEY)) === true
  const profile = await getUserProfileFromSettings(settingsManager)
  if (isGraphAwakenProfileComplete(flag, profile)) {
    return { ready: true, selfName: profile.nickname.trim(), profile, flag }
  }
  return { ready: false, selfName: null, profile, flag }
}

export async function saveMobileGraphAwakenProfile(
  settingsManager: Pick<UserProfileSettingsStore, 'get' | 'set'>,
  fields: GraphAwakenProfileFields
): Promise<string> {
  const current = await getUserProfileFromSettings(settingsManager)
  const next = applyGraphAwakenToProfile(current, fields)
  await saveUserProfileToSettings(settingsManager, next)
  await settingsManager.set(GRAPH_SELF_NAME_CONFIGURED_SETTINGS_KEY, true)
  notifyUserProfileRefresh()
  return next.nickname.trim()
}

/** 抽取前检查最低前置状态：图谱抽取本身只需存在有效自称昵称即可运行 */
export async function ensureMobileGraphSelfName(opts: {
  settingsManager: Pick<UserProfileSettingsStore, 'get' | 'set'>
}): Promise<string | null> {
  const profile = await getUserProfileFromSettings(opts.settingsManager)
  return normalizeGraphAwakenNickname(profile.nickname)
}
