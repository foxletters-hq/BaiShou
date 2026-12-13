import { DEFAULT_USER_PROFILE } from '../constants/user-profile.constants'
import type { UserProfile, VaultIdentityProfile } from '../types/user-profile.types'
import { normalizeGraphAwakenNickname } from './graph-awaken.util'
import { USER_DEFAULT_AVATAR_SENTINEL } from './user-avatar.util'

export function hasPersonas(
  profile: Partial<UserProfile> | null | undefined
): profile is UserProfile {
  return Boolean(profile?.personas && Object.keys(profile.personas).length > 0)
}

export function hasConfiguredPersonas(profile: Partial<UserProfile> | null | undefined): boolean {
  const personas = profile?.personas
  if (!personas || typeof personas !== 'object') return false
  const keys = Object.keys(personas)
  if (keys.length === 0) return false
  if (keys.length > 1) return true
  const onlyKey = keys[0]!
  if (onlyKey !== DEFAULT_USER_PROFILE.activePersonaId) return true
  const facts = personas[onlyKey]?.facts
  return Boolean(facts && typeof facts === 'object' && Object.keys(facts).length > 0)
}

/**
 * 判断一份个人身份字段是否包含用户已配置的非默认数据
 */
export function hasLegacyVaultIdentity(
  raw: Partial<UserProfile> | Partial<VaultIdentityProfile> | null | undefined,
  legacyGraphConfiguredFlag?: boolean | null
): boolean {
  if (!raw && !legacyGraphConfiguredFlag) return false
  if (legacyGraphConfiguredFlag) return true
  if (normalizeGraphAwakenNickname(raw?.nickname)) return true
  if (typeof raw?.birthday === 'string' && raw.birthday.trim().length > 0) return true
  if (raw?.gender) return true
  if (typeof raw?.customGender === 'string' && raw.customGender.trim().length > 0) return true
  if (raw?.showIdentityInProfile === false) return true
  if (raw?.shareIdentityWithCompanion === false) return true
  return false
}

/**
 * 判断一份 UserProfile 是否包含用户真实配置的非默认内容（身份卡/事实、个人身份、自定义头像或小窝独立身份）
 */
export function hasConfiguredUserProfileContent(
  raw: Partial<UserProfile> | null | undefined
): boolean {
  if (!raw || typeof raw !== 'object') return false
  if (hasConfiguredPersonas(raw)) return true
  if (hasLegacyVaultIdentity(raw)) return true
  const avatar = typeof raw.avatarPath === 'string' ? raw.avatarPath.trim() : ''
  if (avatar && avatar !== USER_DEFAULT_AVATAR_SENTINEL) return true
  if (raw.vaultProfiles && typeof raw.vaultProfiles === 'object') {
    for (const entry of Object.values(raw.vaultProfiles)) {
      if (entry && hasLegacyVaultIdentity(entry, entry.graphSelfNameConfigured)) {
        return true
      }
    }
  }
  return false
}

/**
 * 磁盘 `user_profile.json` 含用户真实配置而 SQLite 仅是默认空档案时，优先采用磁盘配置，
 * 防止升级/冷启动抢先写入默认空档案后按 mtime 跳过读盘甚至反写覆盖磁盘。
 */
export function shouldPreferDiskUserProfileOverSqlite(
  diskValue: unknown,
  sqliteValue: unknown
): boolean {
  if (!diskValue || typeof diskValue !== 'object') return false
  if (!hasConfiguredUserProfileContent(diskValue as Partial<UserProfile>)) return false
  return !hasConfiguredUserProfileContent(
    sqliteValue && typeof sqliteValue === 'object' ? (sqliteValue as Partial<UserProfile>) : null
  )
}

/**
 * 规范化原始 UserProfile：若缺少 `personas` 但包含其他用户真实资料（昵称/生日/性别/头像/小窝资料），
 * 自动补齐默认身份卡并保留已有字段，避免整份档案被丢弃回退默认值。
 */
export function normalizeRawUserProfile(
  raw: Partial<UserProfile> | null | undefined
): UserProfile | null {
  if (!raw || typeof raw !== 'object') return null
  if (hasPersonas(raw)) {
    return { ...DEFAULT_USER_PROFILE, ...raw }
  }
  if (hasConfiguredUserProfileContent(raw)) {
    return {
      ...DEFAULT_USER_PROFILE,
      ...raw,
      personas: DEFAULT_USER_PROFILE.personas,
      activePersonaId: DEFAULT_USER_PROFILE.activePersonaId
    }
  }
  return null
}
