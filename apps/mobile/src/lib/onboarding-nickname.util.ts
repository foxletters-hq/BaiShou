import AsyncStorage from '@react-native-async-storage/async-storage'
import {
  GRAPH_SELF_NAME_CONFIGURED_SETTINGS_KEY,
  getUserProfileFromSettings,
  normalizeGraphAwakenNickname,
  saveUserProfileToSettings,
  type UserGender,
  type UserProfile,
  type UserProfileSettingsStore
} from '@baishou/shared'
import {
  ONBOARDING_NICKNAME_KEY,
  ONBOARDING_BIRTHDAY_KEY,
  ONBOARDING_GENDER_KEY,
  ONBOARDING_CUSTOM_GENDER_KEY
} from '../constants/storage'

export interface OnboardingProfileInput {
  nickname: string
  birthday?: string | null
  gender?: UserGender | null
  customGender?: string | null
}

export interface PersistedOnboardingProfile {
  nickname: string | null
  birthday: string | null
  gender: UserGender | null
  customGender?: string | null
}

export function normalizeOnboardingNickname(raw: string | null | undefined): string | null {
  return normalizeGraphAwakenNickname(raw)
}

export async function persistOnboardingNickname(nickname: string): Promise<string | null> {
  const name = normalizeOnboardingNickname(nickname)
  if (!name) return null
  await AsyncStorage.setItem(ONBOARDING_NICKNAME_KEY, name)
  return name
}

export async function readOnboardingNickname(): Promise<string | null> {
  const raw = await AsyncStorage.getItem(ONBOARDING_NICKNAME_KEY)
  return normalizeOnboardingNickname(raw)
}

export async function persistOnboardingProfile(profile: OnboardingProfileInput): Promise<{
  nickname: string
  birthday: string | null
  gender: UserGender | null
  customGender: string | null
} | null> {
  const name = normalizeOnboardingNickname(profile.nickname)
  if (!name) return null
  await AsyncStorage.setItem(ONBOARDING_NICKNAME_KEY, name)

  const birthday = profile.birthday ? profile.birthday.trim() : null
  if (birthday) {
    await AsyncStorage.setItem(ONBOARDING_BIRTHDAY_KEY, birthday)
  } else {
    await AsyncStorage.removeItem(ONBOARDING_BIRTHDAY_KEY)
  }

  const gender = profile.gender ?? null
  if (gender) {
    await AsyncStorage.setItem(ONBOARDING_GENDER_KEY, gender)
  } else {
    await AsyncStorage.removeItem(ONBOARDING_GENDER_KEY)
  }

  const customGender =
    gender === 'other' && profile.customGender?.trim() ? profile.customGender.trim() : null
  if (customGender) {
    await AsyncStorage.setItem(ONBOARDING_CUSTOM_GENDER_KEY, customGender)
  } else {
    await AsyncStorage.removeItem(ONBOARDING_CUSTOM_GENDER_KEY)
  }

  return { nickname: name, birthday, gender, customGender }
}

export async function readOnboardingProfile(): Promise<PersistedOnboardingProfile> {
  const [rawName, rawBirthday, rawGender, rawCustomGender] = await Promise.all([
    AsyncStorage.getItem(ONBOARDING_NICKNAME_KEY),
    AsyncStorage.getItem(ONBOARDING_BIRTHDAY_KEY),
    AsyncStorage.getItem(ONBOARDING_GENDER_KEY),
    AsyncStorage.getItem(ONBOARDING_CUSTOM_GENDER_KEY)
  ])
  const gender = (rawGender as UserGender) || null
  const customGender = gender === 'other' && rawCustomGender?.trim() ? rawCustomGender.trim() : null
  return {
    nickname: normalizeOnboardingNickname(rawName),
    birthday: rawBirthday ? rawBirthday.trim() : null,
    gender,
    customGender
  }
}

export interface SyncOnboardingProfileOptions {
  /**
   * 挂载已有外部目录时保留磁盘上已配置的旧用户资料（头像、昵称、人设、生日、性别等），
   * 仅对磁盘缺失字段进行合并补全，避免引导页临时输入冲掉老用户配置。
   */
  preserveExistingProfile?: boolean
}

export function hasExistingConfiguredUserProfile(profile: UserProfile): boolean {
  if (normalizeOnboardingNickname(profile.nickname) !== null) return true
  if (profile.avatarPath?.trim()) return true
  if (profile.chatBackgroundPath?.trim()) return true
  if (profile.birthday?.trim()) return true
  if (profile.gender) return true
  if (profile.customGender?.trim()) return true
  const personas = profile.personas ?? {}
  return Object.values(personas).some((p) => Object.keys(p?.facts ?? {}).length > 0)
}

export async function syncOnboardingNicknameToVault(
  nickname: string,
  settingsManager: Pick<UserProfileSettingsStore, 'get' | 'set'>,
  options?: SyncOnboardingProfileOptions
): Promise<void> {
  await syncOnboardingProfileToVault({ nickname }, settingsManager, options)
}

export async function syncOnboardingProfileToVault(
  profile: OnboardingProfileInput,
  settingsManager: Pick<UserProfileSettingsStore, 'get' | 'set'>,
  options?: SyncOnboardingProfileOptions
): Promise<void> {
  const name = normalizeOnboardingNickname(profile.nickname)
  if (!name) return
  const current = await getUserProfileFromSettings(settingsManager)
  const keepExisting = Boolean(
    options?.preserveExistingProfile && hasExistingConfiguredUserProfile(current)
  )

  const inputBirthday = profile.birthday?.trim() || null
  const inputGender = profile.gender ?? null
  const inputCustomGender = inputGender === 'other' ? profile.customGender?.trim() || null : null

  const existingValidNickname = normalizeOnboardingNickname(current.nickname)
  const nextNickname = keepExisting ? (existingValidNickname ?? name) : name
  const existingBirthday = current.birthday?.trim() || null
  const nextBirthday = keepExisting
    ? (existingBirthday ?? inputBirthday)
    : (inputBirthday ?? existingBirthday)
  const nextGender = keepExisting
    ? (current.gender ?? inputGender)
    : (inputGender ?? current.gender ?? null)
  const existingCustomGender = current.customGender?.trim() || null
  const nextCustomGender =
    nextGender === 'other'
      ? keepExisting
        ? (existingCustomGender ?? inputCustomGender)
        : (inputCustomGender ?? existingCustomGender)
      : null

  if (
    current.nickname.trim() !== nextNickname ||
    (current.birthday?.trim() || null) !== nextBirthday ||
    (current.gender ?? null) !== nextGender ||
    (current.customGender?.trim() || null) !== nextCustomGender
  ) {
    await saveUserProfileToSettings(settingsManager, {
      ...current,
      nickname: nextNickname,
      birthday: nextBirthday,
      gender: nextGender,
      customGender: nextCustomGender
    })
  }
  const existingSelfNameFlag = await settingsManager.get<boolean>(
    GRAPH_SELF_NAME_CONFIGURED_SETTINGS_KEY
  )
  if (existingSelfNameFlag !== true) {
    await settingsManager.set(GRAPH_SELF_NAME_CONFIGURED_SETTINGS_KEY, true)
  }
}
