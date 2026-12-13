import { beforeEach, describe, expect, it, vi } from 'vitest'
import AsyncStorage from '@react-native-async-storage/async-storage'
import {
  DEFAULT_USER_PROFILE,
  GRAPH_SELF_NAME_CONFIGURED_SETTINGS_KEY,
  USER_PROFILE_SETTINGS_KEY
} from '@baishou/shared'
import {
  ONBOARDING_NICKNAME_KEY,
  ONBOARDING_BIRTHDAY_KEY,
  ONBOARDING_GENDER_KEY
} from '../../constants/storage'
import {
  normalizeOnboardingNickname,
  persistOnboardingNickname,
  readOnboardingNickname,
  syncOnboardingNicknameToVault,
  persistOnboardingProfile,
  readOnboardingProfile,
  syncOnboardingProfileToVault
} from '../onboarding-nickname.util'
import { syncOnboardingUiLanguageToVault } from '../onboarding-language.util'

vi.mock('@baishou/core-mobile', () => ({
  ensureDefaultLatteAssistant: vi.fn().mockResolvedValue(undefined),
  syncDefaultLatteAssistantLocale: vi.fn().mockResolvedValue(undefined)
}))

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(),
    setItem: vi.fn(),
    removeItem: vi.fn()
  }
}))

describe('onboarding nickname util', () => {
  beforeEach(() => {
    vi.mocked(AsyncStorage.getItem).mockReset()
    vi.mocked(AsyncStorage.setItem).mockReset()
    vi.mocked(AsyncStorage.removeItem).mockReset()
  })

  it('should reject the default profile nickname', () => {
    expect(normalizeOnboardingNickname(DEFAULT_USER_PROFILE.nickname)).toBe(null)
    expect(normalizeOnboardingNickname('  小明  ')).toBe('小明')
  })

  it('should persist a trimmed custom nickname', async () => {
    vi.mocked(AsyncStorage.setItem).mockResolvedValue(undefined)
    await expect(persistOnboardingNickname('  阿守  ')).resolves.toBe('阿守')
    expect(AsyncStorage.setItem).toHaveBeenCalledWith(ONBOARDING_NICKNAME_KEY, '阿守')
  })

  it('should read a persisted nickname', async () => {
    vi.mocked(AsyncStorage.getItem).mockResolvedValue('阿守')
    await expect(readOnboardingNickname()).resolves.toBe('阿守')
  })

  it('should write nickname and self-name flag into vault settings', async () => {
    const data: Record<string, unknown> = {
      [USER_PROFILE_SETTINGS_KEY]: { ...DEFAULT_USER_PROFILE }
    }
    const store = {
      get: async <T>(key: string) => (key in data ? (data[key] as T) : null),
      set: async <T>(key: string, value: T) => {
        data[key] = value
      }
    }
    await syncOnboardingNicknameToVault('阿守', store)
    const profile = data[USER_PROFILE_SETTINGS_KEY] as { nickname: string }
    expect(profile.nickname).toBe('阿守')
    expect(data[GRAPH_SELF_NAME_CONFIGURED_SETTINGS_KEY]).toBe(true)
  })

  it('should persist and read onboarding profile with birthday and gender', async () => {
    vi.mocked(AsyncStorage.setItem).mockResolvedValue(undefined)
    const saved = await persistOnboardingProfile({
      nickname: '  阿守  ',
      birthday: ' 2000-01-01 ',
      gender: 'male'
    })
    expect(saved).toEqual({
      nickname: '阿守',
      birthday: '2000-01-01',
      gender: 'male',
      customGender: null
    })
    expect(AsyncStorage.setItem).toHaveBeenCalledWith(ONBOARDING_NICKNAME_KEY, '阿守')
    expect(AsyncStorage.setItem).toHaveBeenCalledWith(ONBOARDING_BIRTHDAY_KEY, '2000-01-01')
    expect(AsyncStorage.setItem).toHaveBeenCalledWith(ONBOARDING_GENDER_KEY, 'male')

    vi.mocked(AsyncStorage.getItem).mockImplementation(async (key: string) => {
      if (key === ONBOARDING_NICKNAME_KEY) return '阿守'
      if (key === ONBOARDING_BIRTHDAY_KEY) return '2000-01-01'
      if (key === ONBOARDING_GENDER_KEY) return 'male'
      return null
    })

    const loaded = await readOnboardingProfile()
    expect(loaded).toEqual({
      nickname: '阿守',
      birthday: '2000-01-01',
      gender: 'male',
      customGender: null
    })
  })

  it('should persist and sync custom gender when gender is other', async () => {
    vi.mocked(AsyncStorage.setItem).mockResolvedValue(undefined)
    const saved = await persistOnboardingProfile({
      nickname: '阿守',
      birthday: '2000-01-01',
      gender: 'other',
      customGender: ' 沃尔玛购物袋 '
    })
    expect(saved).toEqual({
      nickname: '阿守',
      birthday: '2000-01-01',
      gender: 'other',
      customGender: '沃尔玛购物袋'
    })
  })

  it('should sync full profile to vault settings', async () => {
    const data: Record<string, unknown> = {
      [USER_PROFILE_SETTINGS_KEY]: { ...DEFAULT_USER_PROFILE }
    }
    const store = {
      get: async <T>(key: string) => (key in data ? (data[key] as T) : null),
      set: async <T>(key: string, value: T) => {
        data[key] = value
      }
    }
    await syncOnboardingProfileToVault(
      {
        nickname: '阿守',
        birthday: '1998-05-20',
        gender: 'female'
      },
      store
    )
    const profile = data[USER_PROFILE_SETTINGS_KEY] as {
      nickname: string
      birthday: string
      gender: string
    }
    expect(profile.nickname).toBe('阿守')
    expect(profile.birthday).toBe('1998-05-20')
    expect(profile.gender).toBe('female')
    expect(data[GRAPH_SELF_NAME_CONFIGURED_SETTINGS_KEY]).toBe(true)
  })

  it('preserves existing avatar, personas, nickname, birthday and gender when mounting an existing root with preserveExistingProfile', async () => {
    const existingProfile = {
      ...DEFAULT_USER_PROFILE,
      nickname: 'Alice',
      birthday: '1997-08-15',
      gender: 'female' as const,
      avatarPath: 'avatars/alice.png',
      chatBackgroundPath: 'backgrounds/bg.jpg',
      personas: {
        default: { id: 'default', facts: { 职业: '设计师' } }
      }
    }
    const data: Record<string, unknown> = {
      [USER_PROFILE_SETTINGS_KEY]: existingProfile,
      [GRAPH_SELF_NAME_CONFIGURED_SETTINGS_KEY]: true
    }
    const setSpy = vi.fn(async (key: string, value: unknown) => {
      data[key] = value
    })
    const store = {
      get: async <T>(key: string) => (key in data ? (data[key] as T) : null),
      set: setSpy
    }

    await syncOnboardingProfileToVault(
      {
        nickname: '临时名字',
        birthday: '',
        gender: null,
        customGender: ''
      },
      store,
      { preserveExistingProfile: true }
    )

    // 已有完整旧配置时零覆盖写盘，全部字段原样保留
    expect(setSpy).not.toHaveBeenCalled()
    expect(data[USER_PROFILE_SETTINGS_KEY]).toEqual(existingProfile)

    // 若旧配置缺省了 birthday，仅合并补齐缺失字段，不覆盖旧昵称与头像/人设
    await syncOnboardingProfileToVault(
      {
        nickname: '临时名字',
        birthday: '2001-01-01',
        gender: 'male',
        customGender: ''
      },
      {
        get: async <T>(key: string) =>
          key === USER_PROFILE_SETTINGS_KEY
            ? ({ ...existingProfile, birthday: null } as T)
            : ((data[key] as T) ?? null),
        set: setSpy
      },
      { preserveExistingProfile: true }
    )

    const merged = data[USER_PROFILE_SETTINGS_KEY] as typeof existingProfile
    expect(merged.nickname).toBe('Alice')
    expect(merged.avatarPath).toBe('avatars/alice.png')
    expect(merged.gender).toBe('female')
    expect(merged.birthday).toBe('2001-01-01')
    expect(merged.personas.default.facts).toEqual({ 职业: '设计师' })
  })

  it('preserves existing disk settings and language when syncing onboarding language onto an existing root', async () => {
    const data: Record<string, unknown> = {
      settings: {
        language: 'en',
        themeMode: 'dark',
        seedColor: '#336699'
      },
      summary_config: {
        promptLocale: 'en',
        instructions: { weekly: 'custom prompt' }
      }
    }
    const setSpy = vi.fn(async (key: string, value: unknown) => {
      data[key] = value
    })
    const settingsManager = {
      get: async <T>(key: string) => (key in data ? (data[key] as T) : null),
      set: setSpy
    } as any
    const assistantManager = {} as any

    // 老目录已有完整 settings 与 language='en'，引导页自动同步 zh 时保留旧配置不覆盖
    await syncOnboardingUiLanguageToVault(
      'zh',
      { settingsManager, assistantManager },
      { preserveExistingSettings: true }
    )

    expect(setSpy).not.toHaveBeenCalled()
    expect(data.settings).toEqual({
      language: 'en',
      themeMode: 'dark',
      seedColor: '#336699'
    })
    expect(data.summary_config).toEqual({
      promptLocale: 'en',
      instructions: { weekly: 'custom prompt' }
    })

    // 若旧目录 settings 仅含 themeMode 但缺 language，仅合并写入 language 并保留 themeMode
    delete (data.settings as Record<string, unknown>).language
    delete (data.summary_config as Record<string, unknown>).promptLocale
    await syncOnboardingUiLanguageToVault(
      'zh',
      { settingsManager, assistantManager },
      { preserveExistingSettings: true }
    )
    expect(data.settings).toEqual({
      themeMode: 'dark',
      seedColor: '#336699',
      language: 'zh'
    })
    expect((data.summary_config as Record<string, unknown>).instructions).toEqual({
      weekly: 'custom prompt'
    })
    expect((data.summary_config as Record<string, unknown>).promptLocale).toBe('zh')
  })
})
